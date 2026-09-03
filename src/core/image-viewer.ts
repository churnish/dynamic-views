/**
 * Image viewer: the enlarged view opened from a card's cover or thumbnail.
 *
 * Owns the clone's lifecycle and its two mount modes — fullscreen appends to
 * `body`, constrained appends to the owning `.workspace-leaf` so the overlay
 * takes part in Obsidian's tab-drop preview — plus the open/close FLIP
 * animation, arrow navigation, drag-out, and the keymap `Scope` that carries
 * every viewer key. Both gesture backends live in `image-viewer-gestures.ts`.
 *
 * See docs/arch/image-viewer.md.
 */

import { Platform, Scope, TFile, setIcon, type App } from 'obsidian';

import { GESTURE_TIMEOUT_MS, VIEWER_DISMISS_SUPPRESS_MS } from './constants';
import {
  getImageDisplayName,
  getVaultPathFromResourceUrl,
  isExternalUrl,
} from './image';
import { brokenImageUrls, markImageBroken } from './image-loader';
import { getCachedBlobUrl } from './slideshow';
import {
  canHover,
  deferContainerHoverDrop,
  markContainerHoverCard,
  setInteractSource,
} from './hover-and-touch';
import { getNextImageIndex } from './viewer-navigation';
import {
  getVideoIdFromThumbnailUrl,
  getYouTubeThumbnailUrl,
} from './youtube-preview';
import {
  setupImageViewerGestures,
  setupTouchInterceptAll,
  type GestureMode,
  type ViewerGestureControls,
} from './image-viewer-gestures';
import { getOwnerWindow } from '../utils/owner-window';

/**
 * Open/close animation timing, read off the native lightbox's own `animate()`
 * calls. Native runs it on every platform and does not consult
 * `prefers-reduced-motion`; both are deliberate here too.
 */
const VIEWER_ANIM_DURATION_MS = 200;
const VIEWER_ANIM_EASING = 'cubic-bezier(0.4, 0, 0.22, 1)';

/**
 * Backstop for the `finish` event. `Animation.finished` is not usable here: it
 * rejects with `AbortError` on `cancel()`, and every pre-empt, second close and
 * `cleanupAllViewers` cancels — each would surface an unhandled rejection.
 * `onfinish` does not fire on cancel either, which is why the cancel paths tear
 * down explicitly rather than leaning on this timer.
 */
const VIEWER_ANIM_FALLBACK_MS = VIEWER_ANIM_DURATION_MS + 50;

/**
 * Mobile defers the open measurement until the visual viewport stops moving —
 * the on-screen keyboard, the address bar and a rotation all resize it after the
 * clone mounts, and a rect read mid-flight animates from the wrong place. Each
 * resize re-arms the settle timer; the backstop covers devices that resize once
 * and never again.
 */
const VIEWER_SETTLE_MS = 100;
const VIEWER_SETTLE_BACKSTOP_MS = 700;

/** Start state for the open animation, cleared on the frame it starts. */
const VIEWER_HIDDEN_CLASS = 'dynamic-views-viewer-hidden';
const VIEWER_MEASURING_CLASS = 'dynamic-views-viewer-measuring';

// In-flight open animation, keyed by clone. Presence means "an open is still
// running", which the close path reads to decide whether it may animate out.
const openViewerAnimations = new WeakMap<HTMLElement, Animation>();

// Clones whose teardown has already run. The latch has to live here rather than
// in a closure: each `closeImageViewer` call builds its own `runTeardown` with
// its own `restoreHoverIntent`, so a closure-local flag would let a superseded
// close's fallback timer run a second teardown — restoring hover intent onto a
// card the pointer has long left.
const viewerTeardownsDone = new WeakSet<HTMLElement>();

// Store cleanup functions for event listeners (Map for explicit lifecycle control)
const viewerListenerCleanups = new Map<HTMLElement, () => void>();

// Closes the viewer a clone belongs to, keyed by that clone. `closeImageViewer`
// needs the two view-owned maps, which a caller outside a view — a ribbon
// action, a command — has no way to reach; this is the bridge for them.
const openViewerClosers = new Map<HTMLElement, () => void>();

// Last cursor position over an open viewer, keyed by the card's embed element.
// A WeakMap rather than `dataset`, so the mousemove handler writes one object
// instead of stringifying two numbers into attributes on every move.
const viewerCursorPositions = new WeakMap<
  HTMLElement,
  { x: number; y: number }
>();

// DOM-keyed, so entries are collected when cards unmount — no explicit cleanup
const viewerImageSets = new WeakMap<HTMLElement, string[]>();

/**
 * Registers the navigable image set for a card embed.
 *
 * Stores the renderer's live array, not a copy. The snapshot that keeps indices
 * stable is taken in `openImageViewer` instead, which is both cheaper — cards
 * whose viewer is never opened no longer pay for a copy — and better ordered:
 * URLs at indices 1+ are validated only on hover or first touch, and the
 * broken ones are spliced out of this very array, so a copy taken here is
 * always pre-validation.
 */
export function setViewerImageSet(embedEl: HTMLElement, urls: string[]): void {
  viewerImageSets.set(embedEl, urls);
}

/**
 * Force cleanup all viewers - call on view destruction
 * Removes clones from DOM, runs cleanup functions, clears all maps
 */
export function cleanupAllViewers(
  viewerCleanupFns: Map<HTMLElement, () => void>,
  viewerClones: Map<HTMLElement, HTMLElement>
): void {
  const docs = new Set<Document>();
  // Remove clones from DOM and run gesture cleanup
  const clones = Array.from(viewerClones.values());
  clones.forEach((clone) => {
    docs.add(clone.ownerDocument);
    clone.remove();
  });
  viewerClones.clear();

  viewerCleanupFns.forEach((cleanup) => {
    cleanup();
  });
  viewerCleanupFns.clear();

  // Listeners (keyboard, click, touch, ResizeObserver) and closers, pruned per
  // clone. Both maps are module-scope while the two above are per-view fields,
  // so clearing them outright would tear down a viewer still open in another
  // view — popping its keymap scope and dropping its closer while its clone
  // stays mounted, leaving Escape, the backdrop, the close button and
  // `closeAllViewers` all dead at once.
  for (const clone of clones) {
    viewerListenerCleanups.get(clone)?.();
    viewerListenerCleanups.delete(clone);
    openViewerClosers.delete(clone);
  }

  // Clones are removed directly above rather than through `closeImageViewer`,
  // so the body class it would have dropped has to be dropped here too — it
  // outlives the view otherwise, suppressing card focus rings app-wide
  for (const doc of docs) dropZoomedBodyClass(doc);
}

/**
 * Closes every open viewer, wherever its owning view lives.
 *
 * Each closer captures its own clone, whose `ownerDocument` drives the body
 * class drop, so popouts need no document enumeration here.
 */
export function closeAllViewers(): void {
  // Copied: each closer deletes its own entry as it runs
  for (const close of Array.from(openViewerClosers.values())) close();
}

/**
 * True when any viewer is open, in any window.
 *
 * Lets keyboard handlers skip a document-wide `.is-zoomed` query on the common
 * path. Sound across documents: the registry is keyed by the clone, which is
 * the only element that ever carries `.is-zoomed`, so an empty map means the
 * query would have found nothing wherever it ran.
 */
export function hasOpenViewer(): boolean {
  return openViewerClosers.size > 0;
}

/**
 * Drops the body zoom class once no viewer remains in this document.
 *
 * The fake-target exclusion is load-bearing now that the constrained clone
 * lives inside the leaf: during a tab drag Obsidian deep-clones the drop
 * target, so a copy of this very clone — `.is-zoomed` and all — exists in the
 * preview tree. Without it, closing mid-drag finds the copy and strands the
 * class.
 */
function dropZoomedBodyClass(doc: Document): void {
  if (
    !doc.querySelector(
      '.dynamic-views-image-embed.is-zoomed:not(.workspace-fake-target-container .dynamic-views-image-embed)'
    )
  ) {
    doc.body.classList.remove('dynamic-views-image-zoomed');
  }
}

/**
 * Rolls back the two mutations made before a viewer is known to be open.
 *
 * The trigger sets `viewer-active` on the source card and the body zoom class
 * goes on early, so any exit before setup finishes strands both: the class
 * suppresses card focus rings app-wide and the card keeps hover deactivation
 * suppressed. Shared by the early returns and the setup `catch`, which are the
 * only paths that can leave without a viewer.
 */
function abandonViewerOpen(embedEl: HTMLElement): void {
  dropZoomedBodyClass(embedEl.ownerDocument);
  embedEl.closest('.card')?.classList.remove('viewer-active');
}

/** Extended clone element type with original embed reference */
type CloneElement = HTMLElement & { __originalEmbed?: HTMLElement };

/**
 * The card embed a viewer clone was opened from, or undefined for any other
 * element. Exported so consumers read the expando through this module's own
 * type rather than re-declaring it behind a second cast.
 */
export function getViewerSourceEmbed(el: Element): HTMLElement | undefined {
  return (el as CloneElement).__originalEmbed;
}

/**
 * Restores the source card's hover state and thumbnail scrub position after a
 * viewer closes. Electron does not re-hit-test when the overlay is removed, so
 * `:hover` and `pointerenter` are unreliable — state is reapplied from the last
 * tracked cursor position instead.
 */
function restoreViewerSource(
  original: HTMLElement,
  cursor: { x: number; y: number } | undefined
): void {
  // Gated on canHover, not Platform: whether hover intent was ever wired is a
  // canHover decision, and a tablet with a trackpad is Platform.isMobile yet
  // fully hover-capable. Gating on the platform left exactly those devices with
  // the hover state the viewer suppressed and no path back out of it.
  if (!canHover(original)) return;

  // The card and the thumbnail below ask the same question of two rects
  const contains = (rect: DOMRect): boolean =>
    !!cursor &&
    cursor.x >= rect.left &&
    cursor.x <= rect.right &&
    cursor.y >= rect.top &&
    cursor.y <= rect.bottom;

  const cardEl = original.closest<HTMLElement>('.card');
  if (cardEl && cursor) {
    if (contains(cardEl.getBoundingClientRect())) {
      // Cursor is over the card — restore without re-triggering transitions
      cardEl.classList.add('interact-restore');
      // Hover source only. This is standing in for the pointerenter the
      // overlay ate, so it may restore exactly what a real hover would —
      // re-adding interact wholesale would resurrect a press or a poster
      // reveal that ended while the viewer was open.
      setInteractSource(cardEl, 'hover', true);
      markContainerHoverCard(cardEl);
      void cardEl.offsetHeight;
      cardEl.classList.remove('interact-restore');
      // Removing the overlay makes Chromium fire a genuine mouseenter on the
      // card under the stationary cursor, which the hover zoom would read as
      // a fresh hover and animate in again. Covers only — nothing else arms
      // that zoom. Consumed by the enter handler in core/slideshow.ts rather
      // than timed out, because the enter waits on the user's next physical
      // mouse move and may arrive long after any timeout would have lapsed.
      if (original.closest('.card-cover')) cardEl.dataset.zoomResume = '1';
    } else {
      // Cursor outside card — release the hover source that was preserved
      // during viewer open (pointerleave was suppressed by viewer-active).
      // This close is the hover source's missing exit: the real pointerleave
      // already fired under the overlay and will not fire again, so without
      // it the image zoom stays on for good.
      setInteractSource(cardEl, 'hover', false);
      cardEl.classList.remove('poster-hover-active');
      deferContainerHoverDrop(cardEl);
    }
  }

  // Resume scrubbing at last cursor position, or reset if cursor is outside
  // the cover/thumbnail (e.g. dismissed via keyboard or moved away)
  const scrubEl = original.closest<HTMLElement>(
    '.card-thumbnail.multi-image, .card-cover.multi-image'
  );
  if (scrubEl && cursor) {
    // Both dispatches below must stay PointerEvents: the scrub handlers in
    // shared-renderer.ts bind `pointermove`/`pointerleave`, so a mouse
    // equivalent lands on no listener and does nothing — silently, which is
    // exactly how this regressed unnoticed once the handlers were rebound.
    // `pointerType: 'mouse'` is load-bearing too: both handlers gate on
    // `isHoverPointer(e)`, which rejects touch and pressured pen.
    if (contains(scrubEl.getBoundingClientRect())) {
      // Recalculate scrub position for current cursor coordinates
      scrubEl.dispatchEvent(
        new PointerEvent('pointermove', {
          clientX: cursor.x,
          clientY: cursor.y,
          pointerType: 'mouse',
          bubbles: false,
        })
      );
    } else {
      // Cursor outside the cover/thumbnail — trigger reset to first image
      scrubEl.dispatchEvent(
        new PointerEvent('pointerleave', {
          pointerType: 'mouse',
          bubbles: false,
        })
      );
    }
  }
}

/**
 * The card-side pose of the open/close FLIP: the transform and clip the viewer
 * image grows out of, and shrinks back into.
 */
interface ViewerFlipPose {
  transform: string;
  clipPath: string;
}

/**
 * Computes that pose. **Both directions call this, and must keep calling this.**
 *
 * Native uses `Math.max` on open and `Math.min` on close, and the asymmetry is
 * invisible there because its source is an unclipped `<img>` in a note: element
 * box and rendered-image box are the same rect, so both calls return the same
 * number. A card image is `object-fit`-ed, so the two diverge, and porting the
 * asymmetry verbatim made the image grow out of one pose and shrink into a
 * different, smaller one. One helper, one scale, no drift.
 *
 * Returns null when the geometry is unusable — an undecoded image, a collapsed
 * card — leaving each caller to take its own no-animation path.
 */
function computeViewerFlipPose(
  embedEl: HTMLElement,
  imgEl: HTMLImageElement,
  win: Window
): ViewerFlipPose | null {
  // Mirrors how the clone picks its own image. A slideshow swaps the
  // current/next classes rather than the elements, so DOM order alone can name
  // the hidden one.
  const cardImg =
    embedEl.querySelector<HTMLImageElement>('img.slideshow-img-current') ??
    embedEl.querySelector<HTMLImageElement>('img');
  if (!cardImg) return null;

  const src = cardImg.getBoundingClientRect();
  if (src.width <= 0 || src.height <= 0) return null;

  // The viewer image is `object-fit: contain` inside a padded, `box-sizing:
  // border-box` box, so the box its pixels occupy is neither its own rect nor
  // that rect minus the padding — it is the natural size fitted to the content
  // box. The two coincide whenever the element box already carries the image's
  // aspect ratio, which is the common case; they do not when anything else
  // sizes the element.
  const pad = parseFloat(win.getComputedStyle(imgEl).paddingLeft) || 0;
  const contentWidth = imgEl.offsetWidth - 2 * pad;
  const contentHeight = imgEl.offsetHeight - 2 * pad;
  const { naturalWidth, naturalHeight } = imgEl;
  if (naturalWidth <= 0 || naturalHeight <= 0) return null;
  const fitRatio = Math.min(
    contentWidth / naturalWidth,
    contentHeight / naturalHeight
  );
  if (!Number.isFinite(fitRatio) || fitRatio <= 0) return null;
  const shownWidth = naturalWidth * fitRatio;
  const shownHeight = naturalHeight * fitRatio;

  // The card's own fit decides which way the scale rounds: a cropped card shows
  // the image covering its rect, a contained one shows it fitting inside. Cards
  // crop by default (`.card-thumbnail img` / `.card-cover img` are
  // `object-fit: cover` until the container's `.image-fit-contain` flips them),
  // so `cover` is the common branch, not the exceptional one.
  const cardFit = win.getComputedStyle(cardImg).objectFit;
  const scale =
    cardFit === 'contain'
      ? Math.min(src.width / shownWidth, src.height / shownHeight)
      : Math.max(src.width / shownWidth, src.height / shownHeight);
  if (!Number.isFinite(scale) || scale <= 0) return null;

  const targetRect = imgEl.getBoundingClientRect();
  const dx =
    src.left + src.width / 2 - (targetRect.left + targetRect.width / 2);
  const dy =
    src.top + src.height / 2 - (targetRect.top + targetRect.height / 2);

  // What makes a cropped card land correctly. `clip-path` resolves against the
  // border box and scales with the transform, so an inset written in
  // untransformed pixels paints at `scale` on screen — dividing the card's rect
  // by `scale` gives the window that lands exactly on it. One formula serves
  // both fits: under `contain` it collapses to the padding, which should never
  // show anyway, and under `cover` it is the crop window the card displays.
  // Splitting the inset evenly assumes `object-position: center`, which the
  // stylesheet sets for every card image; an off-centre crop would need it
  // distributed by the position instead.
  const insetX = Math.max(0, (imgEl.offsetWidth - src.width / scale) / 2);
  const insetY = Math.max(0, (imgEl.offsetHeight - src.height / scale) / 2);

  return {
    transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
    clipPath: `inset(${insetY}px ${insetX}px)`,
  };
}

/** Viewer-side pose: identity transform, no clip. The other end of every FLIP. */
const VIEWER_FLIP_IDENTITY: ViewerFlipPose = {
  transform: 'translate(0px, 0px) scale(1)',
  clipPath: 'inset(0px)',
};

/**
 * Closes an image viewer clone, animating it back to its source card first.
 *
 * Three stages: everything that must not survive the current frame runs
 * immediately, the shrink-to-card animation runs next (or is skipped), and the
 * teardown that destroys the clone runs last. Splitting them is what lets the
 * clone stay mounted and visible for the length of the animation without also
 * staying live — its listeners, gestures and keymap scope are all gone from the
 * first stage onwards.
 *
 * @param animate - false destroys instantly. Passed by callers that mutate the
 *   view in their next statement, where an animation would play against cards
 *   already being replaced.
 */
function closeImageViewer(
  cloneEl: CloneElement,
  viewerCleanupFns: Map<HTMLElement, () => void>,
  viewerClones: Map<HTMLElement, HTMLElement>,
  restoreHoverIntent = true,
  animate = true
): void {
  // Read before the flag is written, so a second close on an already-closing
  // clone skips straight to teardown instead of animating a second time
  const wasClosing = !!cloneEl.dataset.closing;

  // Stage 1 — the clone stays mounted for the animation, so everything that
  // must not outlive this frame goes now: the keymap scope, every listener, the
  // gesture backend (which also drops the `is-grabbing` cursor), and any
  // in-flight open animation. Map entries stay in place; every member is
  // idempotent and stage 3 deletes them.
  cloneEl.dataset.closing = '1';
  viewerListenerCleanups.get(cloneEl)?.();
  viewerCleanupFns.get(cloneEl)?.();

  // O(1) lookup using stored reference instead of iterating map
  const original = cloneEl.__originalEmbed;

  // Stage 3, deferred behind the animation below when there is one
  const runTeardown = (): void => {
    if (viewerTeardownsDone.has(cloneEl)) return;
    viewerTeardownsDone.add(cloneEl);

    cloneEl.remove();

    // After the removal, not before: the guard queries for a still-present
    // `.is-zoomed`, so running it first would find this very clone and strand
    // the body class
    dropZoomedBodyClass(cloneEl.ownerDocument);

    const sourceCard = original?.closest<HTMLElement>('.card');
    if (sourceCard) {
      sourceCard.classList.remove('viewer-active');
      // Suppresses touch-press interact from the dismiss tap. Armed here rather
      // than at stage 1 so the window covers the moment the card becomes
      // reachable again, not the moment the overlay began animating away.
      sourceCard.dataset.viewerDismissing = '1';
      getOwnerWindow(sourceCard).setTimeout(
        () => delete sourceCard.dataset.viewerDismissing,
        VIEWER_DISMISS_SUPPRESS_MS
      );
    }

    openViewerClosers.delete(cloneEl);
    viewerCleanupFns.delete(cloneEl);
    viewerListenerCleanups.delete(cloneEl);

    if (original) {
      // Only while this clone is still the registered one — a pre-empting
      // viewer may already have claimed the entry for its own clone
      if (viewerClones.get(original) === cloneEl) viewerClones.delete(original);
      delete cloneEl.__originalEmbed;

      // Restore hover intent so cursor stays zoom-in/pointer after dismiss.
      // Clone overlay causes pointerleave → hover intent deactivates. After
      // removal, Electron doesn't re-hit-test so :hover and pointerenter are
      // unreliable — restore class directly using last tracked cursor position.
      // Skipped when a new viewer pre-empts this one (mouse is on a different card).
      if (restoreHoverIntent) {
        const cursor = viewerCursorPositions.get(original);
        restoreViewerSource(original, cursor);
        // Mirrors restoreViewerSource's own canHover gate — re-checked here since
        // that function returns void. Scoped to one viewer session: the open path
        // always writes a fresh position, so a leftover entry would only ever be
        // stale.
        if (canHover(original)) viewerCursorPositions.delete(original);
      }
    }
  };

  // Stage 2 — animate back into the card, or skip. Native animates only when it
  // can land on the element it grew from: the source must still be there, the
  // viewer must still show the image it opened with, and zoom must be untouched.
  // Anything else destroys instantly.
  const imgEl = cloneEl.querySelector<HTMLImageElement>('img');
  const canAnimate =
    animate &&
    !wasClosing &&
    !!imgEl &&
    !!original &&
    original.isConnected &&
    !cloneEl.dataset.navigated &&
    !cloneEl.classList.contains('is-pannable') &&
    !openViewerAnimations.has(cloneEl) &&
    !imgEl.classList.contains(VIEWER_MEASURING_CLASS);

  if (!canAnimate || !imgEl || !original) {
    runTeardown();
    return;
  }

  const closeWin = getOwnerWindow(cloneEl);
  // The zero-size source test lives inside the helper now: it measures the card
  // image rather than the embed, so the embed's own rect would answer for a
  // different box than the one being animated to.
  const cardPose = computeViewerFlipPose(original, imgEl, closeWin);
  if (!cardPose) {
    runTeardown();
    return;
  }

  const timing: KeyframeAnimationOptions = {
    duration: VIEWER_ANIM_DURATION_MS,
    easing: VIEWER_ANIM_EASING,
    fill: 'none',
  };
  cloneEl
    .querySelector<HTMLElement>('.dynamic-views-viewer-backdrop')
    ?.animate([{ opacity: 1 }, { opacity: 0 }], timing);
  cloneEl
    .querySelector<HTMLElement>('.dynamic-views-viewer-titlebar')
    ?.animate([{ opacity: 1 }, { opacity: 0 }], timing);
  // Clip travels with the transform, in the same call: the scale alone lands a
  // whole letterboxed image on a card that shows a crop of it
  const closeAnim = imgEl.animate(
    [
      {
        transform: VIEWER_FLIP_IDENTITY.transform,
        clipPath: VIEWER_FLIP_IDENTITY.clipPath,
      },
      { transform: cardPose.transform, clipPath: cardPose.clipPath },
    ],
    timing
  );
  // `fill: 'none'` stops holding the end value the instant the animation ends,
  // so the underlying style is written to match it. Without this the image snaps
  // back to full size for as long as teardown takes to run.
  imgEl.style.transform = cardPose.transform;
  imgEl.style.clipPath = cardPose.clipPath;

  const fallbackTimer = closeWin.setTimeout(
    runTeardown,
    VIEWER_ANIM_FALLBACK_MS
  );
  closeAnim.onfinish = () => {
    closeWin.clearTimeout(fallbackTimer);
    runTeardown();
  };

  // Registered where both cancel paths reach it: `cleanupAllViewers` runs this
  // entry per clone, and a second `closeImageViewer` runs it at stage 1. Without
  // it, destroying the view mid-close leaves the animation and its fallback to
  // fire afterwards — running `restoreViewerSource` against detached cards and
  // arming a dismiss timer post-mortem.
  const beforeCloseCleanup = viewerListenerCleanups.get(cloneEl);
  viewerListenerCleanups.set(cloneEl, () => {
    beforeCloseCleanup?.();
    closeAnim.cancel();
    closeWin.clearTimeout(fallbackTimer);
  });
}

/**
 * Handles image viewer click events
 * @param e - Mouse event
 * @param cardPath - Path to the card's file
 * @param app - Obsidian app instance
 * @param viewerCleanupFns - Map storing cleanup functions
 * @param viewerClones - Map storing original → clone element mappings
 * @param openOnTitle - Whether the title, rather than the card, opens the file
 */
export function handleImageViewerTrigger(
  e: MouseEvent,
  cardPath: string,
  app: App,
  viewerCleanupFns: Map<HTMLElement, () => void>,
  viewerClones: Map<HTMLElement, HTMLElement>,
  openOnTitle: boolean
): void {
  // Always stop propagation to prevent third-party plugins (e.g. Image Toolkit)
  e.stopPropagation();

  // Skip viewer when all card images are broken (discovered via preload)
  const cardEl = (e.currentTarget as HTMLElement)?.closest('.card');
  if (cardEl?.classList.contains('no-valid-images')) return;

  const viewerDoc = (e.currentTarget as HTMLElement)?.ownerDocument ?? document;

  const isViewerDisabled = viewerDoc.body.classList.contains(
    'dynamic-views-image-viewer-disabled'
  );
  if (isViewerDisabled) {
    // When viewer disabled, only open-on-card opens the file — with open-on-title
    // an image click has no action
    if (!openOnTitle) {
      const newLeaf = e.metaKey || e.ctrlKey;
      void app.workspace.openLinkText(cardPath, '', newLeaf);
    }
    return;
  }
  const embedEl = e.currentTarget as HTMLElement;

  // Check if this element already has a viewer clone
  const existingClone = viewerClones.get(embedEl);
  if (existingClone) {
    closeImageViewer(existingClone, viewerCleanupFns, viewerClones);
  } else {
    // Store click coordinates for scrub resume on viewer close
    viewerCursorPositions.set(embedEl, { x: e.clientX, y: e.clientY });
    // Suppress hover deactivation while viewer is open — the overlay's
    // pointer-events: auto triggers pointerleave on the card
    cardEl?.classList.add('viewer-active');
    openImageViewer(embedEl, app, viewerCleanupFns, viewerClones);
  }
}

/** Constrained viewer: returns true when the key event should be ignored (viewer's leaf is not active). */
function isConstrainedViewerInactive(el: CloneElement, doc: Document): boolean {
  if (!el.classList.contains('dynamic-views-viewer-constrained')) return false;
  const orig = el.__originalEmbed;
  const activeLeaf = doc.activeElement?.closest('.workspace-leaf');
  if (
    doc.activeElement !== el &&
    !orig?.closest('.workspace-leaf.mod-active') &&
    !!activeLeaf &&
    activeLeaf !== orig?.closest('.workspace-leaf')
  ) {
    return true;
  }
  // A hidden viewer never owns keys. Read last, not first: this runs on every
  // keydown while a viewer is open, and `offsetParent` forces style and layout
  // up to date, whereas the focus tests above answer the same question from
  // clean state. The two conditions OR into one result, so the order is free.
  // Safe on this branch only: the clone is `position: absolute` here, so
  // `offsetParent` is its leaf, whereas the fullscreen clone is
  // `position: fixed` and would always report null.
  return el.offsetParent === null;
}

/**
 * Opens image viewer with gesture support and close handlers
 */
function openImageViewer(
  embedEl: HTMLElement,
  app: App,
  viewerCleanupFns: Map<HTMLElement, () => void>,
  viewerClones: Map<HTMLElement, HTMLElement>
): void {
  // Validate embed has an image before proceeding
  const sourceImg = embedEl.querySelector('img');
  if (!sourceImg) {
    console.warn('Cannot open viewer - no img element found');
    abandonViewerOpen(embedEl);
    return;
  }

  const viewerDoc = embedEl.ownerDocument;
  const viewerWin = viewerDoc.defaultView ?? window;

  // Close other open viewers (clone array to avoid mutation during iteration)
  // Don't restore hover intent — mouse is on the new card, not the old one
  // Never animated: the viewer being replaced would fly back to a card the
  // pointer has already left, behind the one taking its place
  for (const clone of Array.from(viewerClones.values())) {
    closeImageViewer(clone, viewerCleanupFns, viewerClones, false, false);
  }

  // Clone the embed element for viewing (original stays on card)
  const cloneEl = embedEl.cloneNode(true) as CloneElement;
  cloneEl.classList.add('is-zoomed');
  // The dim gets its own element so the open and close animations can fade it
  // independently of the image they transform. Appended rather than prepended:
  // its `z-index: -1` decides the paint order inside the clone's own stacking
  // context, so DOM order is irrelevant.
  const backdropEl = cloneEl.createDiv('dynamic-views-viewer-backdrop');
  backdropEl.classList.add(VIEWER_HIDDEN_CLASS);
  embedEl.ownerDocument.body.classList.add('dynamic-views-image-zoomed');

  // Store reference to original for O(1) cleanup lookup
  cloneEl.__originalEmbed = embedEl;

  // For slideshows, get the current visible image; for regular embeds, get the only img
  const imgEl =
    cloneEl.querySelector<HTMLImageElement>('img.slideshow-img-current') ||
    cloneEl.querySelector<HTMLImageElement>('img');
  if (!imgEl) {
    console.warn('Cannot open viewer - cloned img element missing');
    abandonViewerOpen(embedEl);
    return;
  }

  // Remove non-current slideshow image from clone (prevents duplicate display)
  const nextImg = cloneEl.querySelector<HTMLImageElement>(
    'img.slideshow-img-next'
  );
  if (nextImg) {
    nextImg.remove();
  }

  // Hidden from the moment the clone is built, not from the moment the image
  // loads: applying it after load would leave the backdrop fully opaque for the
  // whole load window and then jump
  imgEl.classList.add(VIEWER_MEASURING_CLASS);

  // Locate the opened image within the card's navigable set. Cards render raw
  // src values, but a slideshow/scrub step may already have swapped in a blob:
  // URL, and imgEl.src returns the percent-encoded form — match all four.
  // Snapshot here rather than at registration: the renderer splices broken URLs
  // out of its array as validation discovers them, so taking the copy at open
  // both freezes indices for this viewer's lifetime and reflects every removal
  // made up to this point.
  const imageSet = viewerImageSets.get(embedEl)?.slice();
  const rawSrc = imgEl.getAttribute('src') ?? '';
  const foundIndex = imageSet
    ? imageSet.findIndex(
        (u) =>
          u === imgEl.src ||
          u === rawSrc ||
          getCachedBlobUrl(u) === imgEl.src ||
          getCachedBlobUrl(u) === rawSrc
      )
    : -1;
  let currentIndex = foundIndex < 0 ? 0 : foundIndex;

  // The original URL, kept across the blob swap below and across navigation.
  // Drag-out and the titlebar need the durable address, and `imgEl.src` is not
  // it: the card's own image is already a blob whenever a slideshow or scrub
  // step ran before the viewer opened, which is why the match above tests the
  // blob forms at all. The matched entry is that image's raw URL by
  // construction; the fallback only serves cards with no navigable set, whose
  // src is never swapped.
  let currentRawUrl =
    foundIndex >= 0 && imageSet ? imageSet[foundIndex] : imgEl.src;

  // Resolve the titlebar name from the durable URL — blob: URLs have no basename
  const displayName =
    imgEl.title || imgEl.alt || getImageDisplayName(currentRawUrl);

  // Use cached blob URL for external images to avoid re-fetching
  if (isExternalUrl(imgEl.src)) {
    imgEl.src = getCachedBlobUrl(imgEl.src);
  }

  /**
   * Swap a card's YouTube thumbnail for its full-resolution rung.
   *
   * Cards deliberately fetch the smallest rung that covers their own display
   * size, so opening one would otherwise fill the screen with a 480px image.
   * The viewer has no video ID to work from — the card only ever holds the
   * thumbnail URL — hence the reverse parse. Omitting a target width asks for
   * the maxres-first ladder.
   *
   * Necessarily late: the open path is synchronous and the probe is a network
   * round trip, so by the time it answers the viewer may have been closed, torn
   * down in bulk, or navigated away from this image. Each of those is a
   * separate guard, and none of them subsumes the others.
   */
  const upgradeYouTubeResolution = (rawUrl: string): void => {
    const videoId = getVideoIdFromThumbnailUrl(rawUrl);
    if (!videoId) return;
    const indexAtStart = currentIndex;
    void getYouTubeThumbnailUrl(videoId).then((fullUrl) => {
      if (!fullUrl || fullUrl === rawUrl) return;
      if (!imgEl.isConnected) return; // Closed, or removed by cleanupAllViewers
      if (currentIndex !== indexAtStart) return; // Arrow-navigated away
      if (currentRawUrl !== rawUrl) return; // Superseded by a later swap
      imgEl.src = getCachedBlobUrl(fullUrl);
      // Drag-out should hand over the image actually on screen. The titlebar
      // deliberately keeps the name it opened with: it is a label, not an
      // address, and rewriting it mid-view to a different rung is visible noise.
      currentRawUrl = fullUrl;
    });
  };

  upgradeYouTubeResolution(currentRawUrl);

  // Overlay chrome — mirrors the native lightbox titlebar and close button
  const titlebarEl = cloneEl.createDiv('dynamic-views-viewer-titlebar');
  titlebarEl.classList.add(VIEWER_HIDDEN_CLASS);
  const titlebarTextEl = titlebarEl.createDiv({
    cls: 'dynamic-views-viewer-titlebar-text',
    text: displayName,
  });
  // No aria-label — Obsidian derives tooltips from it, and the native close button has none
  const closeEl = cloneEl.createDiv('dynamic-views-viewer-close');
  setIcon(closeEl, 'x');

  /** Reveals what the open animation starts hidden. Every path that runs the
   *  animation, and every path that skips it, must call this — the clone still
   *  hit-tests and its keymap scope still swallows keys while invisible, so a
   *  missed call leaves the user clicking a layer they cannot see. */
  const clearOpenHiddenState = (): void => {
    backdropEl.classList.remove(VIEWER_HIDDEN_CLASS);
    titlebarEl.classList.remove(VIEWER_HIDDEN_CLASS);
    imgEl.classList.remove(VIEWER_MEASURING_CLASS);
  };

  // Append clone to appropriate container based on fullscreen setting
  // Phone: always fullscreen. Desktop/tablet: fullscreen unless explicitly disabled
  const isPhone = Platform.isPhone;
  const isMobile = Platform.isMobile; // true for phone + tablet (touch devices)
  const isFullscreen =
    isPhone ||
    !viewerDoc.body.classList.contains(
      'dynamic-views-image-viewer-constrain-to-pane'
    );

  // Wrap ALL setup in try-catch to prevent orphaned clone on error
  let resizeObserver: ResizeObserver | null = null;

  try {
    if (!isFullscreen) {
      const workspaceLeaf = embedEl.closest<HTMLElement>('.workspace-leaf');
      if (workspaceLeaf) {
        // Mounted inside the leaf rather than on `body`, so the overlay takes
        // part in Obsidian's tab-drop preview. A leaf drag has two halves, both
        // inside `Workspace.onDragLeaf`: the drop target's container is set to
        // `opacity: 0` in the real DOM (app.js:166503) and a `cloneNode(true)`
        // of it is rendered at the squeezed rect inside
        // `.workspace-fake-target-overlay` (app.js:166502, 166525-166529). A
        // `body`-level overlay belongs to neither half, so it neither dims with
        // the real pane nor squeezes with the preview; a descendant of the leaf
        // gets both for free.
        //
        // It also removes the #230 divider collision outright. The `.workspace-leaf`
        // rule makes it `position: relative` with `contain: strict` and
        // `overflow: hidden` (app.css:6394-6401), so an absolutely positioned
        // child matches the leaf box exactly and is paint-clipped to it. The
        // split resize handles live outside the leaf, so no arrangement can put
        // the overlay on top of one — previously they had to be measured and
        // dodged every frame.
        //
        // Line numbers read against Obsidian 1.13.6; re-resolve by symbol.
        const updateHeaderInset = () => {
          // The leaf's box starts at the tab title bar, so covering it outright
          // would scrim the file name and the tab actions along with the
          // content. Scoped to the leaf's own header — a bare `.view-header`
          // lookup would match one belonging to an embedded or hover-preview
          // leaf nested inside this one.
          const viewHeader = workspaceLeaf.querySelector<HTMLElement>(
            ':scope > .workspace-leaf-content > .view-header'
          );
          // Not a constant: the header collapses to `display: none` in the
          // sidebars, via the `.workspace-split.mod-left-split .view-header`
          // rule group (app.css:4320-4323 — line numbers read against Obsidian
          // 1.13.6; re-resolve by symbol), where the inset must be zero.
          // Guarded because this runs per ResizeObserver frame while the user
          // drags a split divider, and the height does not change during a drag
          const nextTop = `${viewHeader?.getBoundingClientRect().height ?? 0}px`;
          if (cloneEl.style.top !== nextTop) cloneEl.style.top = nextTop;
        };

        cloneEl.addClass('dynamic-views-viewer-constrained');
        updateHeaderInset();
        workspaceLeaf.appendChild(cloneEl);

        // The leaf resizing is the only thing that can change the header's
        // height without reopening the viewer
        resizeObserver = new viewerWin.ResizeObserver(updateHeaderInset);
        resizeObserver.observe(workspaceLeaf);
      } else {
        viewerDoc.body.appendChild(cloneEl);
      }
    } else {
      viewerDoc.body.appendChild(cloneEl);
    }

    // No modal handling: native's lightbox has no coupling to modals at all
    // (nothing in the renderer links the two), and none is needed. Obsidian's
    // `.modal-container` carries `z-index: var(--layer-modal)` — the same
    // variable the viewer reads — and is appended to `body` after it, so a modal opened over an
    // open viewer already paints on top by DOM order. The previous
    // MutationObserver closed fullscreen viewers outright and left constrained
    // ones permanently behind a `.dynamic-views-viewer-behind-modal` class it
    // never removed, since it only watched `addedNodes`.

    const gestureMode: GestureMode = isMobile ? 'mobile' : 'desktop';
    // Attachment is deferred to the open animation's completion: a gesture
    // writes `imgEl.style.transform`, which the running animation outranks, so
    // anything the user did mid-animation would be swallowed and then jump
    const gestureControls: ViewerGestureControls = setupImageViewerGestures(
      imgEl,
      cloneEl,
      gestureMode,
      !isFullscreen,
      false,
      // A committed drag-down dismiss or pinch-to-close has already animated the
      // clone off screen by the time this runs, so the FLIP shrink-back must not
      // play on top of it — hence `animate: false`
      () =>
        closeImageViewer(cloneEl, viewerCleanupFns, viewerClones, true, false)
    );

    // On mobile, block single-finger touch propagation on non-IMG elements so the
    // mobile gesture handler gets exclusive control (prevents sidebar swipe + pull-down)
    if (isMobile) {
      cloneEl.dataset.ignoreSwipe = 'true';
      const swipeController = new AbortController();
      setupTouchInterceptAll(cloneEl, swipeController.signal);
      // Obsidian runs its own long-press recogniser on the document: it stamps
      // `mobile-tap` on the pressed element, and roughly 800ms later synthesises
      // a `contextmenu` and fires a 200ms haptic. Traced on an iPhone; native's
      // own lightbox never buzzes, so this is ours to suppress. The viewer's
      // `contextmenu` handler cannot help — the haptic hangs off Obsidian's
      // timer, not off whether the event is cancelled — so the press has to be
      // hidden from the recogniser instead. Stopping propagation at the clone
      // keeps the gesture backend, whose listeners sit on this same element and
      // therefore still run, and blinds only what is above.
      // Fullscreen only: constrained mode on tablets depends on a long press
      // starting a vault drag-out, which this would kill.
      if (isFullscreen) {
        cloneEl.addEventListener(
          'touchstart',
          (e: TouchEvent) => e.stopPropagation(),
          { passive: true, signal: swipeController.signal }
        );
      }
      viewerCleanupFns.set(cloneEl, () => {
        gestureControls.cleanup();
        swipeController.abort();
      });
    } else {
      viewerCleanupFns.set(cloneEl, gestureControls.cleanup);
    }

    // Prevent context menu on image
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    imgEl.addEventListener('contextmenu', onContextMenu);

    // Pressing the image never dismisses — only the backdrop does, matching the
    // native lightbox, whose media-container click handler skips image targets.
    const existingCleanup = viewerCleanupFns.get(cloneEl);
    viewerCleanupFns.set(cloneEl, () => {
      existingCleanup?.();
      imgEl.removeEventListener('contextmenu', onContextMenu);
    });

    // Open animation: the image grows out of the card's rect while the backdrop
    // and titlebar fade in, mirroring the native lightbox.
    const animWin = getOwnerWindow(cloneEl);
    const openController = new AbortController();
    let settleTimer: number | null = null;
    let backstopTimer: number | null = null;
    let openFallbackTimer: number | null = null;
    let openFrame = 0;
    let openStarted = false;

    /**
     * Drops every deferred trigger the open path can leave behind.
     *
     * An `AbortController` alone is not enough: `signal` detaches listeners, but
     * neither clears a `setTimeout` nor cancels a `requestAnimationFrame`.
     * Closing during the mobile settle window would otherwise leave the backstop
     * live, and it would then measure a removed clone and attach gestures to it.
     */
    const clearOpenSchedulers = (): void => {
      openController.abort();
      if (settleTimer !== null) {
        animWin.clearTimeout(settleTimer);
        settleTimer = null;
      }
      if (backstopTimer !== null) {
        animWin.clearTimeout(backstopTimer);
        backstopTimer = null;
      }
      if (openFallbackTimer !== null) {
        animWin.clearTimeout(openFallbackTimer);
        openFallbackTimer = null;
      }
      if (openFrame) {
        animWin.cancelAnimationFrame(openFrame);
        openFrame = 0;
      }
      openViewerAnimations.get(cloneEl)?.cancel();
    };

    const beforeOpenCleanup = viewerCleanupFns.get(cloneEl);
    viewerCleanupFns.set(cloneEl, () => {
      beforeOpenCleanup?.();
      clearOpenSchedulers();
    });

    /** Reveal without animating, for every path that cannot measure a source. */
    const revealWithoutAnimation = (): void => {
      clearOpenHiddenState();
      gestureControls.ensureGestures();
    };

    const runOpen = (): void => {
      // One-shot, flagged before any bail: `{ once: true }` removes only the
      // listener that fired, so after an `error` the `load` listener survives —
      // and a later navigation load would replay the open against a stale rect
      if (openStarted) return;
      openStarted = true;

      // The clone is tested before the embed because the embed outlives the
      // viewer in every close: checking only the embed lets a dead clone through
      if (!cloneEl.isConnected || cloneEl.dataset.closing) return;

      if (!embedEl.isConnected) {
        revealWithoutAnimation();
        return;
      }

      // Same helper the close calls, so the pose the image grows out of is the
      // pose it shrinks back into
      const cardPose = computeViewerFlipPose(embedEl, imgEl, animWin);
      if (!cardPose) {
        revealWithoutAnimation();
        return;
      }

      // Open deliberately skips the clip the close animates, so this is not the
      // max/min drift the helper warns about — the scale is still shared, only
      // the crop is dropped. Opening the crop over the full duration reads as a
      // wipe whenever the card's frame and the image's own ratio diverge, and a
      // 149x37 thumbnail over a 1000x1500 portrait is a 6x divergence. Without
      // it the hidden strips appear in the first frame, the pixels the card was
      // already showing never move, and the rest is a uniform grow. The close
      // keeps its clip: trimming into the frame on the way out reads as the
      // image being placed back, not as a wipe.
      imgEl.style.transform = cardPose.transform;

      openFrame = animWin.requestAnimationFrame(() => {
        openFrame = 0;
        // Repeated: a close can land between the measurement above and this frame
        if (!cloneEl.isConnected || cloneEl.dataset.closing) return;

        // Revealed here rather than on finish — with `fill: 'none'` the backdrop
        // and titlebar would otherwise revert to hidden when the animation ends
        clearOpenHiddenState();

        const timing: KeyframeAnimationOptions = {
          duration: VIEWER_ANIM_DURATION_MS,
          easing: VIEWER_ANIM_EASING,
          fill: 'none',
        };
        // Explicit 0 → 1 keyframes, not a class flip: they also sidestep the
        // titlebar's own opacity transition, which would otherwise run alongside
        backdropEl.animate([{ opacity: 0 }, { opacity: 1 }], timing);
        titlebarEl.animate([{ opacity: 0 }, { opacity: 1 }], timing);
        // Transform only — the crop is resolved before the first frame
        const openAnim = imgEl.animate(
          [
            { transform: cardPose.transform },
            { transform: VIEWER_FLIP_IDENTITY.transform },
          ],
          timing
        );
        openViewerAnimations.set(cloneEl, openAnim);
        // Cleared while the animation masks it, so the `fill: 'none'` revert
        // lands on the end state rather than snapping back to the card's pose
        imgEl.style.removeProperty('transform');
        imgEl.style.removeProperty('clip-path');

        const finishOpen = (): void => {
          if (openViewerAnimations.get(cloneEl) === openAnim) {
            openViewerAnimations.delete(cloneEl);
          }
          if (openFallbackTimer !== null) {
            animWin.clearTimeout(openFallbackTimer);
            openFallbackTimer = null;
          }
          imgEl.style.removeProperty('transform');
          imgEl.style.removeProperty('clip-path');
          if (!imgEl.isConnected || cloneEl.dataset.closing) return;
          gestureControls.ensureGestures();
        };

        openAnim.onfinish = finishOpen;
        // `Animation.finished` is unusable here — it rejects on `cancel()`, and
        // every pre-empt and teardown cancels. `onfinish` does not fire on
        // cancel either, so the cancel path clears up on its own.
        openAnim.oncancel = finishOpen;
        openFallbackTimer = animWin.setTimeout(
          finishOpen,
          VIEWER_ANIM_FALLBACK_MS
        );
      });
    };

    /** Reveals without animating after a failed load, so the invisible-but-live
     *  clone can never outlast the image it was waiting on. `no-valid-images`
     *  does not cover this: it only fires for all-broken cards, while indices 1+
     *  are validated on hover or touch, so a first image can still fail here. */
    const runOpenBail = (): void => {
      openStarted = true;
      revealWithoutAnimation();
    };

    /**
     * Runs the open once the geometry it measures is stable.
     *
     * Desktop needs a single frame. Mobile waits for the visual viewport to
     * settle first — each resize re-arms a short timer, with a backstop for
     * devices that resize once and then go quiet.
     */
    const scheduleOpenAnimation = (): void => {
      const runFrame = (): void => {
        openFrame = animWin.requestAnimationFrame(() => {
          openFrame = 0;
          runOpen();
        });
      };

      if (!isMobile) {
        runFrame();
        return;
      }

      const settle = (): void => {
        openController.abort();
        if (settleTimer !== null) {
          animWin.clearTimeout(settleTimer);
          settleTimer = null;
        }
        if (backstopTimer !== null) {
          animWin.clearTimeout(backstopTimer);
          backstopTimer = null;
        }
        runFrame();
      };

      const armSettle = (): void => {
        if (settleTimer !== null) animWin.clearTimeout(settleTimer);
        settleTimer = animWin.setTimeout(settle, VIEWER_SETTLE_MS);
      };

      armSettle();
      backstopTimer = animWin.setTimeout(settle, VIEWER_SETTLE_BACKSTOP_MS);
      animWin.addEventListener('resize', armSettle, {
        signal: openController.signal,
      });
      animWin.visualViewport?.addEventListener('resize', armSettle, {
        signal: openController.signal,
      });
    };

    // A `cloneNode` of an already-decoded card image is complete immediately,
    // which is the common case — waiting for a `load` that never fires would
    // leave the viewer hidden
    if (imgEl.complete && imgEl.naturalWidth > 0) {
      scheduleOpenAnimation();
    } else if (imgEl.complete) {
      // Complete with no pixels: the card's image had already failed when the
      // clone was taken, so neither `load` nor `error` will fire again and the
      // listeners below would never reveal it
      runOpenBail();
    } else {
      imgEl.addEventListener('load', scheduleOpenAnimation, {
        once: true,
        signal: openController.signal,
      });
      imgEl.addEventListener('error', runOpenBail, {
        once: true,
        signal: openController.signal,
      });
    }

    // Track multi-touch gesture state to prevent pinch from triggering close
    let gestureInProgress = false;
    let gestureTimeoutId: number | null = null;

    const clearGestureTimeout = () => {
      if (gestureTimeoutId !== null) {
        window.clearTimeout(gestureTimeoutId);
        gestureTimeoutId = null;
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length > 1) {
        gestureInProgress = true;
        // Clear any pending reset since gesture is active
        clearGestureTimeout();
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      // Only clear gesture flag when all fingers lifted
      if (e.touches.length === 0 && gestureInProgress) {
        // Clear any existing timeout to prevent double-fire
        clearGestureTimeout();
        // Short delay to ensure click event doesn't fire during gesture completion
        gestureTimeoutId = window.setTimeout(() => {
          gestureInProgress = false;
          gestureTimeoutId = null;
        }, GESTURE_TIMEOUT_MS);
      }
    };

    if (isMobile) {
      cloneEl.addEventListener('touchstart', onTouchStart, { passive: true });
      cloneEl.addEventListener('touchend', onTouchEnd, { passive: true });
    }

    // Flag to prevent opening click from immediately closing viewer
    let isOpening = true;
    window.setTimeout(() => {
      isOpening = false;
    }, 0);

    // Click on overlay (cloneEl background, not image) closes viewer
    const onOverlayClick = (e: MouseEvent) => {
      if (isOpening) return;
      // On mobile, ignore clicks during or immediately after gesture
      if (isMobile && gestureInProgress) return;
      if (e.target === cloneEl) {
        closeImageViewer(cloneEl, viewerCleanupFns, viewerClones);
      }
    };

    // Arrow keys step through the card's navigable image set. The viewer index
    // is independent — the card underneath never advances. Phones are excluded
    // by product decision; everything else is allowed, because a device with no
    // keyboard cannot send an arrow key in the first place. Deliberately NOT
    // gated on Platform.hasPhysicalKeyboard: that flag is set by the desktop
    // boot path and never on iPadOS, so gating on it left arrow navigation and
    // the Escape close permanently dead on tablets.
    const canArrowNavigate = !isPhone;
    let stepImage: ((direction: 1 | -1) => void) | null = null;
    let pendingNavError: (() => void) | null = null;

    if (canArrowNavigate && imageSet && imageSet.length > 1) {
      const urls = imageSet;
      // The close animation lands on the card's own image, so it may only play
      // while the viewer is still showing it. Tracked two-way, as native does:
      // navigating away and back re-arms it rather than disabling it for good.
      const openingIndex = currentIndex;

      const clearPendingNavError = (): void => {
        if (pendingNavError) {
          imgEl.removeEventListener('error', pendingNavError);
          pendingNavError = null;
        }
      };

      const showIndex = (
        index: number,
        direction: 1 | -1,
        attempts = 0
      ): void => {
        // Supersede the previous step — reassigning src fires no error for the
        // aborted request, so a stale listener would survive and mark a
        // perfectly good URL broken when a later step genuinely fails
        clearPendingNavError();
        currentIndex = index;
        if (index === openingIndex) delete cloneEl.dataset.navigated;
        else cloneEl.dataset.navigated = '1';
        const url = urls[index];

        const onNavError = (): void => {
          pendingNavError = null;
          if (!imgEl.isConnected) return; // Viewer closed mid-flight
          markImageBroken(url);
          if (attempts >= urls.length) return;
          const retry = getNextImageIndex(index, direction, urls, (u) =>
            brokenImageUrls.has(u)
          );
          if (retry !== -1) showIndex(retry, direction, attempts + 1);
        };
        const onNavLoad = (): void => {
          clearPendingNavError();
          gestureControls.ensureGestures();
        };

        pendingNavError = onNavError;
        imgEl.addEventListener('error', onNavError, { once: true });
        imgEl.addEventListener('load', onNavLoad, { once: true });
        gestureControls.resetZoom();
        currentRawUrl = url;
        imgEl.src = getCachedBlobUrl(url);
        // title/alt belong to the initially embedded image — never reapply them
        titlebarTextEl.setText(getImageDisplayName(url));
        // Every index change, not just the open: this re-reads the card's raw
        // URLs, so upgrading only on open would let a single step away and back
        // drop the image to the card's rung permanently
        upgradeYouTubeResolution(url);
      };

      stepImage = (direction: 1 | -1) => {
        const next = getNextImageIndex(currentIndex, direction, urls, (url) =>
          brokenImageUrls.has(url)
        );
        if (next === -1) return;
        showIndex(next, direction);
      };
    }

    // Keyboard runs through Obsidian's keymap stack rather than a document
    // listener, because a document listener cannot win against a modal.
    // Obsidian's own keydown listener is capture-phase on `window`, registered
    // in the `Keymap` constructor (app.js:59501-59504), and the capture path
    // reaches Window before Document whatever the registration order, so every
    // document listener is downstream by construction. `Modal.onEscapeKey`
    // preventDefaults and closes synchronously (app.js:63741), and
    // `Modal.close` detaches `.modal-container` in the same tick on desktop
    // (app.js:63699), so by the time a document handler runs there is no modal
    // left to detect. Checking keymap state instead is worse: `Modal.close`
    // pops its scope first, at app.js:63689, before that detach.
    //
    // A Scope removes the question. `Modal.open` pushes a parentless scope
    // (app.js:63628, :63493) and `Scope.handleKey` only walks `parent`
    // (app.js:59475), so while a modal is up the viewer's scope is never
    // consulted at all — the first Escape closes the modal, the second reaches
    // the viewer. Registered as a catch-all, the shape Obsidian's own
    // `HotkeyManager` constructor uses (app.js:65672): in `Scope.handleKey` an
    // entry bound to a specific key swallows that key even when the callback
    // declines (app.js:59471-59472), which would eat Escape for other panes
    // when the leaf guard bails. Returning `false` makes `Keymap.onKeyEvent`
    // preventDefault + stopPropagation at the window listener
    // (app.js:59570-59571), which also keeps the event off the card's own
    // handler — the job the mobile block list was hand-rolling.
    //
    // Line numbers read against Obsidian 1.13.6; re-resolve by symbol.
    const viewerScope = new Scope(app.scope);

    viewerScope.register(null, null, (e: KeyboardEvent): false | undefined => {
      if (isConstrainedViewerInactive(cloneEl, viewerDoc)) return undefined;

      // Tested before the mobile block list, which would otherwise shadow arrow
      // navigation on keyboard-equipped tablets
      if (stepImage && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        stepImage(e.key === 'ArrowRight' ? 1 : -1);
        return false;
      }

      // Close keys act on every platform. Space would otherwise scroll the pane
      // or re-activate the card underneath.
      if (e.key === 'Escape' || e.code === 'Space') {
        closeImageViewer(cloneEl, viewerCleanupFns, viewerClones);
        return false;
      }

      // Suppression only: the rest must not reach the pane underneath while a
      // viewer is open, but there is nothing here to act on.
      if (isMobile) {
        return e.key === 'Enter' ||
          e.key === 'r' ||
          e.key === 'R' ||
          e.key === 'ArrowDown'
          ? false
          : undefined;
      }
      return undefined;
    });

    cloneEl.addEventListener('click', onOverlayClick);

    // stopPropagation keeps the click off the overlay-dismiss path
    const onCloseClick = (e: MouseEvent) => {
      e.stopPropagation();
      closeImageViewer(cloneEl, viewerCleanupFns, viewerClones);
    };
    closeEl.addEventListener('click', onCloseClick);

    // Dragging the image out into the vault. Constrained only: a fullscreen
    // viewer covers everything droppable, so there is nowhere for a drag to
    // land. Within constrained mode it is further gated on being at 1x —
    // `imgEl.draggable` is toggled by the gesture backend as zoom changes, so
    // panning keeps the pointer once zoomed. The listener re-checks rather than
    // trusting `draggable` alone, since the attribute is only refreshed when
    // the pannable state flips.
    let onDragStart: ((e: DragEvent) => void) | null = null;

    if (!isFullscreen) {
      onDragStart = (e: DragEvent) => {
        if (cloneEl.classList.contains('is-pannable')) {
          e.preventDefault();
          return;
        }

        const src = currentRawUrl;
        const vaultPath = getVaultPathFromResourceUrl(src);

        if (vaultPath) {
          const file = app.vault.getAbstractFileByPath(vaultPath);
          if (file instanceof TFile) {
            const dragData = app.dragManager.dragFile(e, file);
            app.dragManager.onDragStart(e, dragData);
          }
        } else if (isExternalUrl(src)) {
          e.dataTransfer?.clearData();
          e.dataTransfer?.setData('text/plain', `![](${src})`);
        }
      };

      imgEl.addEventListener('dragstart', onDragStart);
    }

    // Cleanup removes all listeners (removeEventListener is no-op if never added)
    viewerListenerCleanups.set(cloneEl, () => {
      // `Keymap.popScope` is inert once the scope's window reference is cleared
      // (app.js:59545-59548 — line numbers read against Obsidian 1.13.6;
      // re-resolve by symbol), so the closeImageViewer + cleanupAllViewers
      // double path is safe
      app.keymap.popScope(viewerScope);
      if (pendingNavError) imgEl.removeEventListener('error', pendingNavError);
      cloneEl.removeEventListener('click', onOverlayClick);
      closeEl.removeEventListener('click', onCloseClick);
      if (isMobile) {
        cloneEl.removeEventListener('touchstart', onTouchStart);
        cloneEl.removeEventListener('touchend', onTouchEnd);
      }
      if (onDragStart) {
        imgEl.removeEventListener('dragstart', onDragStart);
      }
      // Clear pending gesture timeout to prevent dangling callbacks
      if (gestureTimeoutId !== null) {
        window.clearTimeout(gestureTimeoutId);
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
    });

    // Focus viewer clone to prevent :focus-visible on cards during keyboard input.
    // Card loses focus → no focus ring while viewer is open or after it closes.
    // Capture-phase pointerdown re-focuses after tab switches. Nothing swallows
    // the event now that the pan handler no longer calls preventDefault, and no
    // document-level listener acts on a body-level clone — text-selection.ts
    // bails when the target has no ancestor card.
    if (!isMobile) {
      cloneEl.addEventListener(
        'pointerdown',
        () => cloneEl.focus({ preventScroll: true }),
        true
      );
      cloneEl.setAttribute('tabindex', '-1');
      cloneEl.focus({ preventScroll: true });
    }

    // Pushed after the focus above so the card's own blur-driven `popScope`
    // (shared-renderer.ts) has already unwound its scope first
    app.keymap.pushScope(viewerScope);

    // Track cursor position over overlay so closeImageViewer has fresh
    // coordinates for the synthetic pointermove that resumes scrubbing on a
    // multi-image cover or thumbnail
    cloneEl.addEventListener('mousemove', (e: MouseEvent) => {
      viewerCursorPositions.set(embedEl, { x: e.clientX, y: e.clientY });
    });

    // Register in tracking maps AFTER all setup succeeds (prevents partial state)
    viewerClones.set(embedEl, cloneEl);
    // Never animated: `closeAllViewers` is the entry point for shuffle and
    // randomize, whose callers replace the view's cards in the next statement —
    // the animation would fly back to a card that no longer exists
    openViewerClosers.set(cloneEl, () =>
      closeImageViewer(cloneEl, viewerCleanupFns, viewerClones, true, false)
    );
  } catch (error) {
    // Comprehensive cleanup in reverse order of allocation
    console.error('Failed to setup image viewer', error);

    // 1. Call and remove gesture cleanup (may have been partially set up)
    const gestureCleanup = viewerCleanupFns.get(cloneEl);
    if (gestureCleanup) {
      gestureCleanup();
    }
    viewerCleanupFns.delete(cloneEl);
    openViewerClosers.delete(cloneEl);

    // 2. Call and remove listener cleanup (may have been partially set up)
    const listenerCleanup = viewerListenerCleanups.get(cloneEl);
    if (listenerCleanup) {
      listenerCleanup();
    }
    viewerListenerCleanups.delete(cloneEl);

    // 3. Disconnect observers (may be null if error was early)
    resizeObserver?.disconnect();

    // 4. Remove DOM element last
    cloneEl.remove();

    // 5. Roll back the two mutations made before the try block
    abandonViewerOpen(embedEl);
  }
}
