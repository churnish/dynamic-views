/**
 * Image viewer: the enlarged view opened from a card's cover or thumbnail.
 *
 * Owns the clone's lifecycle — it always mounts full screen, on `body` — plus the open/close FLIP animation, arrow navigation, and the keymap `Scope` that carries every image viewer key. The gesture backend lives in `image-viewer-gestures.ts`, and the history entry that lets back close the image viewer in `history-back.ts`.
 *
 * See docs/arch/image-viewer.md.
 */

import {
  Platform,
  Scope,
  setIcon,
  type App,
  type KeymapContext,
} from 'obsidian';

import { GESTURE_TIMEOUT_MS, VIEWER_DISMISS_SUPPRESS_MS } from './constants';
import { awaitsFrame, frameRaw } from './frame-state';
import { registerHistoryBack } from './history-back';
import { getImageDisplayName, isExternalUrl } from './image';
import { brokenImageUrls, markImageBroken } from './image-loader';
import {
  focusFrame,
  getCachedBlobUrl,
  showFrameUnclaimed,
  type PreloadState,
} from './slideshow';
import {
  canHoverInput,
  deferContainerHoverDrop,
  isHoverPointer,
  markContainerHoverCard,
  setInteractSource,
} from './hover-and-touch';
import { getNextImageIndex } from './viewer-navigation';
import {
  getVideoIdFromThumbnailUrl,
  resolveYouTubeThumbnail,
} from './youtube-preview';
import {
  setupImageViewerGestures,
  type ViewerGestureControls,
} from './image-viewer-gestures';
import { getOwnerWindow } from '../utils/owner-window';

/**
 * Open/close animation timing — native's own for the same transition (app.js:97330, the same call the gesture backend's easing constants cite). Native runs it on every platform and does not consult `prefers-reduced-motion`; both are deliberate here too. Line numbers read against Obsidian 1.14.2; re-resolve by string literal.
 */
const VIEWER_ANIM_DURATION_MS = 200;
const VIEWER_ANIM_EASING = 'cubic-bezier(0.4, 0, 0.22, 1)';

/** The one timing every open and close animation runs on. `fill: 'none'`, never `'forwards'`: a forwards fill outranks inline style permanently, which would override every transform the gesture backend writes for the rest of the image viewer's life. */
const VIEWER_ANIM_TIMING: KeyframeAnimationOptions = {
  duration: VIEWER_ANIM_DURATION_MS,
  easing: VIEWER_ANIM_EASING,
  fill: 'none',
};

/**
 * Backstop for the `finish` event. `Animation.finished` is not usable here: it rejects with `AbortError` on `cancel()`, and every pre-empt, second close and `cleanupAllViewers` cancels — each would surface an unhandled rejection. `onfinish` does not fire on cancel either, which is why the cancel paths tear down explicitly rather than leaning on this timer.
 */
const VIEWER_ANIM_FALLBACK_MS = VIEWER_ANIM_DURATION_MS + 50;

/**
 * Mobile defers the open measurement until the visual viewport stops moving — the on-screen keyboard, the address bar and a rotation all resize it after the clone mounts, and a rect read mid-flight animates from the wrong place. Each resize re-arms the settle timer; the backstop covers devices that resize once and never again.
 */
const VIEWER_SETTLE_MS = 100;
const VIEWER_SETTLE_BACKSTOP_MS = 700;

/** Start state for the open animation, cleared on the frame it starts. */
const VIEWER_HIDDEN_CLASS = 'dynamic-views-viewer-hidden';
const VIEWER_MEASURING_CLASS = 'dynamic-views-viewer-measuring';
/** A picture whose file is not yet complete — a navigated one, or the one the open waits on — kept blank until its `load`, since the image viewer never paints a partial picture. */
const VIEWER_LOADING_CLASS = 'dynamic-views-viewer-loading';
/** The inset box the image sits in — native's `mediaContainerEl`. */
const VIEWER_MEDIA_CLASS = 'dynamic-views-viewer-media';
/** The live image only: a running slide's snapshot sits a level deeper, inside its own wrapper, and must never answer for it. */
const VIEWER_IMAGE_SELECTOR = `.${VIEWER_MEDIA_CLASS} > img`;

// In-flight open animation, keyed by clone. Presence means "an open is still running", which the close path reads to decide whether it may animate out.
const openViewerAnimations = new WeakMap<HTMLElement, Animation>();

// Clones whose teardown has already run. The latch has to live here rather than in a closure: each `closeImageViewer` call builds its own `runTeardown` with its own `restoreHoverIntent`, so a closure-local flag would let a superseded close's fallback timer run a second teardown — restoring hover intent onto a card the pointer has long left.
const viewerTeardownsDone = new WeakSet<HTMLElement>();

// Store cleanup functions for event listeners (Map for explicit lifecycle control)
const viewerListenerCleanups = new Map<HTMLElement, () => void>();

// Closes the image viewer a clone belongs to, keyed by that clone. `closeImageViewer` needs the two view-owned maps, which a caller outside a view — a ribbon action, a command — has no way to reach; this is the bridge for them.
const openViewerClosers = new Map<HTMLElement, () => void>();

// Each clone's gesture controls, so a close can read the zoom and exit state before its stage 1 tears the gestures down
const viewerGestureControls = new WeakMap<HTMLElement, ViewerGestureControls>();

// Releases each clone's history entry. Called at stage 3 of the close, never stage 1 — see `runTeardown`
const viewerHistoryReleases = new WeakMap<HTMLElement, () => void>();

/** Composes onto a cleanup entry instead of overwriting it, so every member registered for a clone runs, in registration order. */
function composeCleanup(
  map: Map<HTMLElement, () => void>,
  key: HTMLElement,
  fn: () => void
): void {
  const previous = map.get(key);
  map.set(key, () => {
    previous?.();
    fn();
  });
}

// Last hover pointer position over an open image viewer, keyed by the card's embed element. A WeakMap rather than `dataset`, so the pointermove handler writes one object instead of stringifying two numbers into attributes on every move.
const viewerCursorPositions = new WeakMap<
  HTMLElement,
  { x: number; y: number }
>();

// Whether the press that began the next click on each trigger embed came from a hover pointer, keyed by the embed. The click consumes its entry, so one press never answers for a later click.
const triggerPressFromHoverPointer = new WeakMap<HTMLElement, boolean>();

/** Records whether the press about to become a click on `embedEl` came from a hover pointer, which decides whether that click seeds the cursor. WebKit reports a tap's click as pointerType `mouse`, and a trackpad iPad matches `any-hover`, so only the press can tell a finger from a trackpad. */
export function noteImageViewerTriggerPress(
  embedEl: HTMLElement,
  e: PointerEvent
): void {
  triggerPressFromHoverPointer.set(embedEl, isHoverPointer(e));
}

// DOM-keyed, so entries are collected when cards unmount — no explicit cleanup
const viewerPreloadStates = new WeakMap<HTMLElement, PreloadState>();

/**
 * Registers a card's preload state for a card embed — its live `imageUrls` is the navigable image set.
 *
 * Stores the renderer's live state, not a copy. The snapshot that keeps indices stable is taken in `openImageViewer` instead, which is both cheaper — cards whose image viewer is never opened no longer pay for a copy — and better ordered: URLs at indices 1+ are validated only on hover or first touch, and the broken ones are spliced out of this very array, so a copy taken here is always pre-validation.
 */
export function setViewerImageSet(
  embedEl: HTMLElement,
  preloadState: PreloadState
): void {
  viewerPreloadStates.set(embedEl, preloadState);
}

/**
 * Force cleanup all image viewers - call on view destruction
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

  // Listeners (keyboard, click, touch) and closers, pruned per clone. Both maps are module-scope while the two above are per-view fields, so clearing them outright would tear down an image viewer still open in another view — popping its keymap scope and dropping its closer while its clone stays mounted, leaving Escape, the backdrop, the close button and `closeAllViewers` all dead at once.
  for (const clone of clones) {
    viewerListenerCleanups.get(clone)?.();
    viewerListenerCleanups.delete(clone);
    openViewerClosers.delete(clone);
    viewerHistoryReleases.get(clone)?.();
    viewerHistoryReleases.delete(clone);
  }

  // Clones are removed directly above rather than through `closeImageViewer`, so the body class it would have dropped has to be dropped here too — it outlives the view otherwise, suppressing card focus rings app-wide
  for (const doc of docs) dropZoomedBodyClass(doc);
}

/**
 * Closes every open image viewer, wherever its owning view lives.
 *
 * Each closer captures its own clone, whose `ownerDocument` drives the body class drop, so popouts need no document enumeration here.
 */
export function closeAllViewers(): void {
  // Copied: each closer deletes its own entry as it runs
  for (const close of Array.from(openViewerClosers.values())) close();
}

/**
 * True when any image viewer is open, in any window.
 *
 * Lets keyboard handlers skip a document-wide `.is-zoomed` query on the common path. Sound across documents: the registry is keyed by the clone, which is the only element that ever carries `.is-zoomed`, so an empty map means the query would have found nothing wherever it ran.
 */
export function hasOpenViewer(): boolean {
  return openViewerClosers.size > 0;
}

/**
 * Drops the body zoom class once no image viewer remains in this document.
 *
 * A plain query is enough because the clone always hangs off `body`. Obsidian's tab-drop preview deep-clones the dragged leaf's container, which no longer contains an image viewer, so no `.is-zoomed` copy can exist for it to find.
 */
function dropZoomedBodyClass(doc: Document): void {
  if (!doc.querySelector('.dynamic-views-image-embed.is-zoomed')) {
    doc.body.classList.remove('dynamic-views-image-zoomed');
  }
}

/**
 * Rolls back the two mutations made before an image viewer is known to be open.
 *
 * The trigger sets `viewer-active` on the source card and the body zoom class goes on early, so any exit before setup finishes strands both: the class suppresses card focus rings app-wide and the card keeps hover deactivation suppressed. Shared by the early returns and the setup `catch`, which are the only paths that can leave without an image viewer.
 */
function abandonViewerOpen(embedEl: HTMLElement): void {
  dropZoomedBodyClass(embedEl.ownerDocument);
  embedEl.closest('.card')?.classList.remove('viewer-active');
}

/** Extended clone element type with original embed reference */
type CloneElement = HTMLElement & { __originalEmbed?: HTMLElement };

/**
 * Restores the source card's hover state and thumbnail scrub position after an image viewer closes. Electron re-hit-tests only on a delayed timer — a trusted `pointerenter` reached the resting embed ~266ms after close (measured) — so `:hover` and `pointerenter` lag the close, and state is reapplied from the last tracked cursor position instead of waiting for one. Without one, the close counts as the pointer having left: hover is released and a scrubbed multi-image surface returns to its first image. A frame a swipe slid in stays wherever the pointer is.
 *
 * `cursor` is only ever a hovering pointer's position — the overlay tracker in `openImageViewer` records hover pointers alone, and the click seed in `handleImageViewerTrigger` is taken only when the press that began the click was a hover pointer — so a finger never supplies one.
 */
function restoreViewerSource(
  original: HTMLElement,
  cursor: { x: number; y: number } | undefined
): void {
  // The card and the thumbnail below ask the same question of two rects
  const contains = (rect: DOMRect): boolean =>
    !!cursor &&
    cursor.x >= rect.left &&
    cursor.x <= rect.right &&
    cursor.y >= rect.top &&
    cursor.y <= rect.bottom;

  const cardEl = original.closest<HTMLElement>('.card');
  // Gated on canHoverInput, the same test shared-renderer.ts uses to decide whether the card's hover intent is wired at all, and not on Platform: a tablet with a trackpad or a Pencil is Platform.isMobile yet hover-capable, and gating on the platform left exactly those devices with the hover state the image viewer suppressed and no path back out of it.
  if (cardEl && canHoverInput(original)) {
    if (contains(cardEl.getBoundingClientRect())) {
      // Cursor is over the card — restore without re-triggering transitions
      cardEl.classList.add('interact-restore');
      // Hover source only. This is standing in for the pointerenter the overlay ate, so it may restore exactly what a real hover would — re-adding interact wholesale would resurrect a press or a poster reveal that ended while the image viewer was open.
      setInteractSource(cardEl, 'hover', true);
      markContainerHoverCard(cardEl);
      void cardEl.offsetHeight;
      cardEl.classList.remove('interact-restore');
      // Removing the overlay makes Chromium fire a genuine mouseenter on the card under the stationary cursor, which the hover zoom would read as a fresh hover and animate in again. Covers only — nothing else arms that zoom. Consumed by the enter handler in core/slideshow.ts rather than timed out, because the enter waits on the user's next physical mouse move and may arrive long after any timeout would have lapsed.
      if (original.closest('.card-cover')) cardEl.dataset.zoomResume = '1';
    } else {
      // Cursor outside card — release the hover source that was preserved during image viewer open (pointerleave was suppressed by viewer-active). This close is the hover source's missing exit: the real pointerleave already fired under the overlay and will not fire again, so without it the image zoom stays on for good.
      setInteractSource(cardEl, 'hover', false);
      cardEl.classList.remove('poster-hover-active');
      deferContainerHoverDrop(cardEl);
    }
  }

  // Scrub resets, slide keeps, on every device: a frame a swipe slid in (`slidFrame`, set by the touch swipe in shared-renderer.ts) stays, and the swipe index with it. A scrubbed frame resumes at the tracked cursor, or resets if there is none or it is outside the cover/thumbnail (dismissed via keyboard, moved away, lifted out of hover range); the reset also rewinds the swipe index, so the next swipe steps on from the first image.
  const scrubEl = original.closest<HTMLElement>(
    '.card-thumbnail.multi-image, .card-cover.multi-image'
  );
  if (scrubEl && !scrubEl.dataset.slidFrame) {
    // Both dispatches below must stay PointerEvents: the scrub handlers in shared-renderer.ts bind `pointermove`/`pointerleave`, so a mouse equivalent lands on no listener and does nothing — silently, which is exactly how this regressed unnoticed once the handlers were rebound. `pointerType: 'mouse'` is load-bearing too: both handlers gate on `isHoverPointer(e)`, which rejects touch and pressured pen — so a touch device's reset must be dispatched as a mouse leave as well.
    if (cursor && contains(scrubEl.getBoundingClientRect())) {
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
      // No cursor over the cover/thumbnail — trigger reset to first image
      scrubEl.dispatchEvent(
        new PointerEvent('pointerleave', {
          pointerType: 'mouse',
          bubbles: false,
        })
      );
    }
  }
}

/** Where `object-position` puts an object-fitted image along one axis: the offset, in px, of the image's leading edge from its box's, for an image `free` px smaller than the box (negative when it overflows, as under `cover`). A computed component is a percentage of the free space or a length; anything else falls back to centred. That includes every piece of a position holding a `calc()`, whose inner spaces break the split below: `calc(50% - 10px) 50%` yields `calc(50%`, which ends in `%` yet is no percentage, then `-`. */
function objectPositionOffset(
  component: string | undefined,
  free: number
): number {
  const centred = free / 2;
  if (component === undefined || component.includes('(')) return centred;
  const amount = parseFloat(component);
  if (!Number.isFinite(amount)) return centred;
  if (component.endsWith('%')) return (free * amount) / 100;
  if (component.endsWith('px')) return amount;
  return centred;
}

/**
 * The card-side pose of the open/close FLIP: the transform and clip the image viewer's image grows out of, and shrinks back into.
 */
interface ViewerFlipPose {
  transform: string;
  clipPath: string;
}

/**
 * Computes that pose. **Both directions call this, and must keep calling this.**
 *
 * Native uses `Math.max` on open and `Math.min` on close, and the asymmetry is invisible there because its source is an unclipped `<img>` in a note: element box and rendered-image box are the same rect, so both calls return the same number. A card image is `object-fit`-ed, so the two diverge, and porting the asymmetry verbatim made the image grow out of one pose and shrink into a different, smaller one. One helper, one scale, no drift.
 *
 * Returns null when the geometry is unusable — an undecoded image, a collapsed card — leaving each caller to take its own no-animation path.
 */
function computeViewerFlipPose(
  embedEl: HTMLElement,
  imgEl: HTMLImageElement,
  win: Window
): ViewerFlipPose | null {
  // Mirrors how the clone picks its own image. A slideshow swaps the current/next classes rather than the elements, so DOM order alone can name the hidden one.
  const cardImg =
    embedEl.querySelector<HTMLImageElement>('img.slideshow-img-current') ??
    embedEl.querySelector<HTMLImageElement>('img');
  if (!cardImg) return null;

  const src = cardImg.getBoundingClientRect();
  if (src.width <= 0 || src.height <= 0) return null;

  // The image viewer's image is `object-fit: contain` inside a padded, `box-sizing: border-box` box, so the box its pixels occupy is neither its own rect nor that rect minus the padding — it is the natural size fitted to the content box. The two coincide whenever the element box already carries the image's aspect ratio, which is the common case; they do not when anything else sizes the element.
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

  // The card's own fit decides which way the scale rounds: a cropped card shows the image covering its rect, a contained one shows it fitting inside. Cards crop by default (`.card-thumbnail img` / `.card-cover img` are `object-fit: cover` until the container's `.image-fit-contain` flips them), so `cover` is the common branch, not the exceptional one.
  const cardStyle = win.getComputedStyle(cardImg);
  const cardFit = cardStyle.objectFit;
  const scale =
    cardFit === 'contain'
      ? Math.min(src.width / shownWidth, src.height / shownHeight)
      : Math.max(src.width / shownWidth, src.height / shownHeight);
  if (!Number.isFinite(scale) || scale <= 0) return null;

  // The card image as rendered: its size at `scale`, and where object-position puts it in the card's box — Crop alignment Top and Bottom move it off centre
  const renderedWidth = shownWidth * scale;
  const renderedHeight = shownHeight * scale;
  const [positionX, positionY] = cardStyle.objectPosition.split(' ');
  const offsetX = objectPositionOffset(positionX, src.width - renderedWidth);
  const offsetY = objectPositionOffset(positionY, src.height - renderedHeight);

  const targetRect = imgEl.getBoundingClientRect();
  const dx =
    src.left +
    offsetX +
    renderedWidth / 2 -
    (targetRect.left + targetRect.width / 2);
  const dy =
    src.top +
    offsetY +
    renderedHeight / 2 -
    (targetRect.top + targetRect.height / 2);

  // What makes a cropped card land correctly. `clip-path` resolves against the border box and scales with the transform, so an inset written in untransformed pixels paints at `scale` on screen — dividing the card's rect by `scale` gives the window that lands exactly on it. One formula serves both fits: under `contain` it collapses to the padding, which should never show anyway, and under `cover` it is the crop window the card displays. The window sits where the card's `object-position` puts its crop, the same offset the translate aligns by, so a top- or bottom-aligned crop lands on the rows the card shows.
  const windowLeft = (imgEl.offsetWidth - shownWidth) / 2 - offsetX / scale;
  const windowTop = (imgEl.offsetHeight - shownHeight) / 2 - offsetY / scale;
  const insetLeft = Math.max(0, windowLeft);
  const insetTop = Math.max(0, windowTop);
  const insetRight = Math.max(
    0,
    imgEl.offsetWidth - windowLeft - src.width / scale
  );
  const insetBottom = Math.max(
    0,
    imgEl.offsetHeight - windowTop - src.height / scale
  );

  return {
    transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
    clipPath: `inset(${insetTop}px ${insetRight}px ${insetBottom}px ${insetLeft}px)`,
  };
}

/** Image-viewer-side pose: identity transform, no clip. The other end of every FLIP. */
const VIEWER_FLIP_IDENTITY: ViewerFlipPose = {
  transform: 'translate(0px, 0px) scale(1)',
  clipPath: 'inset(0px)',
};

/**
 * Fades the backdrop and titlebar out for a close, each from where it stands: the backdrop from the opacity a drag-down or a fade-in still running left it at, the titlebar from its own, with no animation when a zoom or a dismiss has already hidden it. A deliberate divergence: native's `animateClose` writes its `from` values inline at once (`_w`, app.js:50022, Obsidian 1.14.2), so it pops the backdrop to `bgOpacity` and the titlebar to 1 before fading. The close button is left unanimated, as in native.
 *
 * Returns the backdrop's fade, which a close with no image to animate waits on, or null when the clone has no backdrop.
 */
function fadeOutViewerChrome(
  cloneEl: HTMLElement,
  win: Window
): Animation | null {
  const backdropEl = cloneEl.querySelector<HTMLElement>(
    '.dynamic-views-viewer-backdrop'
  );
  // Computed rather than inline: the two agree after a drag-down, which writes the opacity inline, and only the computed value sees the fade-in of an open still waiting on its picture
  const backdropFade =
    backdropEl?.animate(
      [{ opacity: win.getComputedStyle(backdropEl).opacity }, { opacity: 0 }],
      VIEWER_ANIM_TIMING
    ) ?? null;
  const titlebarEl = cloneEl.querySelector<HTMLElement>(
    '.dynamic-views-viewer-titlebar'
  );
  if (titlebarEl) {
    const titlebarOpacity = win.getComputedStyle(titlebarEl).opacity;
    if (titlebarOpacity !== '0') {
      titlebarEl.animate(
        [{ opacity: titlebarOpacity }, { opacity: 0 }],
        VIEWER_ANIM_TIMING
      );
    }
  }
  return backdropFade;
}

/**
 * Closes an image viewer clone, animating it back to its source card first.
 *
 * Three stages: everything that must not survive the current frame runs immediately, the shrink-to-card animation runs next (or is skipped), and the teardown that destroys the clone runs last. Splitting them is what lets the clone stay mounted and visible for the length of the animation without also staying live — its listeners, gestures and keymap scope are all gone from the first stage onwards.
 *
 * @param animate - false destroys instantly. Passed by callers that mutate the view in their next statement, where an animation would play against cards already being replaced.
 */
function closeImageViewer(
  cloneEl: CloneElement,
  viewerCleanupFns: Map<HTMLElement, () => void>,
  viewerClones: Map<HTMLElement, HTMLElement>,
  restoreHoverIntent = true,
  animate = true
): void {
  const closeState = viewerGestureControls.get(cloneEl)?.getCloseState() ?? {
    zoom: 1,
    exiting: false,
  };
  // A drag-down or pinch-to-close exit is already carrying the clone off, and destroys it when it lands. Native's exits clear `isOpen` first, so a close in that window no-ops there too. `animate: false` callers are teardown, and proceed.
  if (animate && closeState.exiting) return;

  // Read before the flag is written, so a second close on an already-closing clone skips straight to teardown instead of animating a second time
  const wasClosing = !!cloneEl.dataset.closing;

  // Read before stage 1, whose slide cleanup rewrites the transform: a close mid-gesture starts from the pose the finger left, not from center
  const startTransform = cloneEl.querySelector<HTMLImageElement>(
    VIEWER_IMAGE_SELECTOR
  )?.style.transform;

  // Stage 1 — the clone stays mounted for the animation, so everything that must not outlive this frame goes now: the keymap scope, every listener, the gesture backend (which also drops the `is-grabbing` cursor), and any in-flight open animation. Map entries stay in place; every member is idempotent and stage 3 deletes them.
  cloneEl.dataset.closing = '1';
  viewerListenerCleanups.get(cloneEl)?.();
  viewerCleanupFns.get(cloneEl)?.();

  // O(1) lookup using stored reference instead of iterating map
  const original = cloneEl.__originalEmbed;

  // Stage 3, deferred behind the animation below when there is one
  const runTeardown = (): void => {
    if (viewerTeardownsDone.has(cloneEl)) return;
    viewerTeardownsDone.add(cloneEl);

    // Read before the removal, which drops focus to the body
    const hadFocus = cloneEl.contains(cloneEl.ownerDocument.activeElement);

    cloneEl.remove();

    // After the removal, not before: the guard queries for a still-present `.is-zoomed`, so running it first would find this very clone and strand the body class
    dropZoomedBodyClass(cloneEl.ownerDocument);

    // Stage 3, not stage 1: native pops its history entry in `destroy`, after the close animation, so a second back during the animation is swallowed rather than navigating the pane behind or collapsing a sidebar
    viewerHistoryReleases.get(cloneEl)?.();
    viewerHistoryReleases.delete(cloneEl);

    const sourceCard = original?.closest<HTMLElement>('.card');
    if (sourceCard) {
      sourceCard.classList.remove('viewer-active');
      // Suppresses touch-press interact from the dismiss tap. Armed here rather than at stage 1 so the window covers the moment the card becomes reachable again, not the moment the overlay began animating away.
      sourceCard.dataset.viewerDismissing = '1';
      window.setTimeout(
        () => delete sourceCard.dataset.viewerDismissing,
        VIEWER_DISMISS_SUPPRESS_MS
      );
    }

    // Native's `onLightboxClose` hands focus back to what opened the native image viewer on physical-keyboard devices. `Platform.hasPhysicalKeyboard` is not public, so this is desktop-only. A false `restoreHoverIntent` means a new image viewer pre-empted this one and takes focus itself.
    if (hadFocus && restoreHoverIntent && !Platform.isMobile) {
      sourceCard?.focus({ preventScroll: true });
    }

    openViewerClosers.delete(cloneEl);
    viewerCleanupFns.delete(cloneEl);
    viewerListenerCleanups.delete(cloneEl);

    if (original) {
      // Only while this clone is still the registered one — a pre-empting image viewer may already have claimed the entry for its own clone
      if (viewerClones.get(original) === cloneEl) viewerClones.delete(original);
      delete cloneEl.__originalEmbed;

      // Restore hover intent so cursor stays zoom-in/pointer after dismiss. Clone overlay causes pointerleave → hover intent deactivates. Electron re-hit-tests only on a delayed timer — a trusted pointerenter reached the resting embed ~266ms after close (measured) — so :hover and pointerenter lag the close, and the class is restored directly using last tracked cursor position. Skipped when a new image viewer pre-empts this one (mouse is on a different card).
      if (restoreHoverIntent) {
        restoreViewerSource(original, viewerCursorPositions.get(original));
        // Scoped to one image viewer session: the open path always writes a fresh position, so a leftover entry would only ever be stale.
        viewerCursorPositions.delete(original);
      }
    }
  };

  // Stage 2 — animate back into the card, or skip. Native animates only when it can land on the element it grew from: the source must still be there, the image viewer must still show the image it opened with, and zoom must be exactly 1 (native's `zoomLevel === 1`). Anything else destroys instantly, save a close over a picture still downloading, whose chrome fades out alone. The lookup comes after stage 1, whose slide cleanup has removed any outgoing snapshot by now.
  const imgEl = cloneEl.querySelector<HTMLImageElement>(VIEWER_IMAGE_SELECTOR);
  // A picture still downloading has never shown, so it has no pose on screen to shrink back from
  const downloading = !!imgEl?.classList.contains(VIEWER_LOADING_CLASS);
  // Accepted divergence: through the 250ms pinch spring-back the zoom is still under 1, so a close there is instant, where native, whose `zoomLevel` is already 1 by then, animates
  const canAnimate =
    animate &&
    !wasClosing &&
    !!imgEl &&
    !!original &&
    original.isConnected &&
    !cloneEl.dataset.navigated &&
    closeState.zoom === 1 &&
    !openViewerAnimations.has(cloneEl) &&
    !imgEl.classList.contains(VIEWER_MEASURING_CLASS) &&
    !downloading;

  // Style reads come from the clone's own window, but the backstop timer below runs on the main window's: a popout's timers die with it
  const closeWin = getOwnerWindow(cloneEl);

  /** Stage 3 once `anim` finishes, with a timer backstop, so no close leaves a `data-closing` clone mounted. */
  const teardownAfter = (anim: Animation): void => {
    const fallbackTimer = window.setTimeout(
      runTeardown,
      VIEWER_ANIM_FALLBACK_MS
    );
    anim.onfinish = () => {
      window.clearTimeout(fallbackTimer);
      runTeardown();
    };
    // Registered where both cancel paths reach it: `cleanupAllViewers` runs this entry per clone, and a second `closeImageViewer` runs it at stage 1. Without it, destroying the view mid-close leaves the animation and its fallback to fire afterwards — running `restoreViewerSource` against detached cards and arming a dismiss timer post-mortem.
    composeCleanup(viewerListenerCleanups, cloneEl, () => {
      anim.cancel();
      window.clearTimeout(fallbackTimer);
    });
  };

  // A close while the image viewer is still on the image it opened with and that picture is still downloading — the open's own wait included — leaves the chrome up over nothing, so the chrome fades out alone rather than vanishing. After a step it stays instant, as native's close is whenever it cannot land on the card.
  if (animate && !wasClosing && downloading && !cloneEl.dataset.navigated) {
    const chromeFade = fadeOutViewerChrome(cloneEl, closeWin);
    if (chromeFade) teardownAfter(chromeFade);
    else runTeardown();
    return;
  }

  if (!canAnimate || !imgEl || !original) {
    runTeardown();
    return;
  }

  // Solved against the untransformed box, or a mid-drag close would measure the dragged rect. Removed rather than written: the lint rule rejects writing `'none'` or `''`, and the stylesheet declares no transform on the image.
  imgEl.style.removeProperty('transform');
  // The zero-size source test lives inside the helper now: it measures the card image rather than the embed, so the embed's own rect would answer for a different box than the one being animated to.
  const cardPose = computeViewerFlipPose(original, imgEl, closeWin);
  if (!cardPose) {
    runTeardown();
    return;
  }

  // Every close starts from where the chrome and the image actually are: the chrome as `fadeOutViewerChrome` reads it, and the image from its dragged pose, which native's `animateClose` pops to identity before animating
  fadeOutViewerChrome(cloneEl, closeWin);
  // Clip travels with the transform, in the same call: the scale alone lands a whole letterboxed image on a card that shows a crop of it
  const closeAnim = imgEl.animate(
    [
      {
        transform: startTransform || VIEWER_FLIP_IDENTITY.transform,
        clipPath: VIEWER_FLIP_IDENTITY.clipPath,
      },
      { transform: cardPose.transform, clipPath: cardPose.clipPath },
    ],
    VIEWER_ANIM_TIMING
  );
  // `fill: 'none'` stops holding the end value the instant the animation ends, so the underlying style is written to match it. Without this the image snaps back to full size for as long as teardown takes to run.
  imgEl.style.transform = cardPose.transform;
  imgEl.style.clipPath = cardPose.clipPath;

  teardownAfter(closeAnim);
}

/**
 * Handles image viewer click events
 * @param e - Mouse event
 * @param cardPath - Path to the card's file
 * @param app - Obsidian app instance
 * @param viewerCleanupFns - Map storing cleanup functions
 * @param viewerClones - Map storing original → clone element mappings
 * @param openOnTitle - Whether the title, rather than the card, opens the file
 * @param imageViewerDisabled - The Disable image viewer setting — an image click then opens the file, or does nothing under open-on-title
 */
export function handleImageViewerTrigger(
  e: MouseEvent,
  cardPath: string,
  app: App,
  viewerCleanupFns: Map<HTMLElement, () => void>,
  viewerClones: Map<HTMLElement, HTMLElement>,
  openOnTitle: boolean,
  imageViewerDisabled: boolean
): void {
  // Always stop propagation, to keep third-party plugins (e.g., Image Toolkit) off image clicks
  e.stopPropagation();

  const embedEl = e.currentTarget as HTMLElement;
  // Taken before any early return: one press per click, so a click that opens nothing leaves no entry for the next one to misread
  const pressFromHoverPointer =
    triggerPressFromHoverPointer.get(embedEl) === true;
  triggerPressFromHoverPointer.delete(embedEl);

  // Skip image viewer when all card images are broken (discovered via preload)
  const cardEl = embedEl.closest('.card');
  if (cardEl?.classList.contains('no-valid-images')) return;

  if (imageViewerDisabled) {
    // When image viewer disabled, only open-on-card opens the file — with open-on-title an image click has no action
    if (!openOnTitle) {
      const newLeaf = e.metaKey || e.ctrlKey;
      void app.workspace.openLinkText(cardPath, '', newLeaf);
    }
    return;
  }

  // Check if this element already has an image viewer clone
  const existingClone = viewerClones.get(embedEl);
  if (existingClone) {
    closeImageViewer(existingClone, viewerCleanupFns, viewerClones);
  } else {
    // Seed the cursor for resuming scrub and hover on close, but only when the press that began this click came from a mouse or trackpad — a finger's tap point would be taken for a cursor resting on the card. Neither the click's pointerType nor a media query can tell a tap from a trackpad click: WebKit reports every tap's click as pointerType 'mouse', and an iPad with a trackpad matches any-hover. A hovering Pencil needs no seed: WebKit reports it on the overlay with a pointerover the moment the overlay opens.
    if (pressFromHoverPointer) {
      viewerCursorPositions.set(embedEl, { x: e.clientX, y: e.clientY });
    }
    // Suppress hover deactivation while image viewer is open — the overlay's pointer-events: auto triggers pointerleave on the card
    cardEl?.classList.add('viewer-active');
    openImageViewer(embedEl, app, viewerCleanupFns, viewerClones);
  }
}

/**
 * Where the frame a card's image waits on sits in the image set, or -1 when it waits on none — or on one already spliced out of the set as broken, which the image viewer cannot show.
 *
 * A scrub or Slide step onto a frame still downloading leaves the element waiting on it while it still holds the previous frame's src, or none at all, so the src cannot name the frame the card is on; only its frame record can. Read from the card's own element, never the clone: the record is keyed by element.
 */
function findAwaitedFrameIndex(
  embedEl: HTMLElement,
  imageSet: readonly string[]
): number {
  // Mirrors how the clone picks its own image
  const cardImg =
    embedEl.querySelector<HTMLImageElement>('img.slideshow-img-current') ??
    embedEl.querySelector<HTMLImageElement>('img');
  if (!cardImg) return -1;
  const raw = frameRaw(cardImg);
  if (raw === undefined || !awaitsFrame(cardImg, raw)) return -1;
  return imageSet.indexOf(raw);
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
    console.warn('Cannot open image viewer - no img element found');
    abandonViewerOpen(embedEl);
    return;
  }

  const viewerDoc = embedEl.ownerDocument;

  // Close other open image viewers (clone array to avoid mutation during iteration)
  // Don't restore hover intent — mouse is on the new card, not the old one
  // Never animated: the image viewer being replaced would fly back to a card the pointer has already left, behind the one taking its place
  for (const clone of Array.from(viewerClones.values())) {
    closeImageViewer(clone, viewerCleanupFns, viewerClones, false, false);
  }

  // Clone the embed element for viewing (original stays on card)
  const cloneEl = embedEl.cloneNode(true) as CloneElement;
  cloneEl.classList.add('is-zoomed');
  // The dim gets its own element so the open and close animations can fade it independently of the image they transform. Appended rather than prepended: its `z-index: -1` decides the paint order inside the clone's own stacking context, so DOM order is irrelevant.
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
    console.warn('Cannot open image viewer - cloned img element missing');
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

  // The inset media box, native's `mediaContainerEl`: the clone's safe-area padding insets it, so the image centres where native's does, and the gestures listen on it and measure it
  const mediaEl = cloneEl.createDiv(VIEWER_MEDIA_CLASS);
  mediaEl.appendChild(imgEl);

  // Hidden from the moment the clone is built, not from the moment the image loads: applying it after load would leave the backdrop fully opaque for the whole load window and then jump
  imgEl.classList.add(VIEWER_MEASURING_CLASS);

  // Locate the opened image within the card's navigable set. Cards render raw src values, but a slideshow/scrub step may already have swapped in a blob: URL, and imgEl.src returns the percent-encoded form — match all four. Snapshot here rather than at registration: the renderer splices broken URLs out of its array as validation discovers them, so taking the copy at open both freezes indices for this image viewer's lifetime and reflects every removal made up to this point.
  const preloadState = viewerPreloadStates.get(embedEl);
  const imageSet = preloadState?.imageUrls.slice();
  // A frame the card's image waits on is the frame the card is on, whatever its src still names
  const awaitedIndex = imageSet ? findAwaitedFrameIndex(embedEl, imageSet) : -1;
  const rawSrc = imgEl.getAttribute('src') ?? '';
  const foundIndex =
    awaitedIndex >= 0
      ? awaitedIndex
      : imageSet
        ? imageSet.findIndex(
            (u) =>
              u === imgEl.src ||
              u === rawSrc ||
              getCachedBlobUrl(u) === imgEl.src ||
              getCachedBlobUrl(u) === rawSrc
          )
        : -1;
  let currentIndex = foundIndex < 0 ? 0 : foundIndex;

  // The original URL, kept across the blob swap below and across navigation. Drag-out and the titlebar need the durable address, and `imgEl.src` is not it: the card's own image usually holds its raw URL, and a blob only after a native failure — the case the match above still tests the blob forms for. The matched entry is that image's raw URL by construction; the fallback only serves cards with no navigable set, whose src is never swapped.
  let currentRawUrl =
    foundIndex >= 0 && imageSet ? imageSet[foundIndex] : imgEl.src;

  // Resolve the titlebar name from the durable URL — blob: URLs have no basename
  const displayName =
    imgEl.title || imgEl.alt || getImageDisplayName(currentRawUrl);

  if (awaitedIndex >= 0) {
    // Emptied before the clone mounts: the frame the card left must never paint, and the image stays hidden until the awaited frame's own source, which the frame scheduler supplies once setup succeeds, has loaded. Removed rather than set empty, which fires an error of its own.
    imgEl.removeAttribute('src');
  } else if (isExternalUrl(imgEl.src)) {
    // Use cached blob URL for external images to avoid re-fetching
    imgEl.src = getCachedBlobUrl(imgEl.src);
  }

  /**
   * Swap a card's YouTube thumbnail for its full-resolution rung.
   *
   * Cards deliberately fetch the smallest rung that covers their own display size, so opening one would otherwise fill the screen with a 480px image. The image viewer has no video ID to work from — the card only ever holds the thumbnail URL — hence the reverse parse. Omitting a target width asks for the maxres-first ladder.
   *
   * Necessarily late: the open path is synchronous and the probe is a network round trip, so by the time it answers the image viewer may have been closed, torn down in bulk, or navigated away from this image. Each of those is a separate guard, and none of them subsumes the others.
   */
  const upgradeYouTubeResolution = (rawUrl: string): void => {
    const videoId = getVideoIdFromThumbnailUrl(rawUrl);
    if (!videoId) return;
    const indexAtStart = currentIndex;
    void resolveYouTubeThumbnail(videoId).then((result) => {
      if (result.kind !== 'found' || result.url === rawUrl) return;
      const fullUrl = result.url;
      if (!imgEl.isConnected) return; // Closed, or removed by cleanupAllViewers
      if (currentIndex !== indexAtStart) return; // Arrow-navigated away
      if (currentRawUrl !== rawUrl) return; // Superseded by a later swap
      imgEl.src = getCachedBlobUrl(fullUrl);
      // Drag-out should hand over the image actually on screen. The titlebar deliberately keeps the name it opened with: it is a label, not an address, and rewriting it mid-view to a different rung is visible noise.
      currentRawUrl = fullUrl;
    });
  };

  // An awaited frame is probed once its source is applied, as a step's is: probed now, a quick answer would swap in the full resolution only for the frame's own source to overwrite it
  if (awaitedIndex < 0) upgradeYouTubeResolution(currentRawUrl);

  // Overlay chrome — mirrors the native image viewer's titlebar and close button
  const titlebarEl = cloneEl.createDiv('dynamic-views-viewer-titlebar');
  titlebarEl.classList.add(VIEWER_HIDDEN_CLASS);
  const titlebarTextEl = titlebarEl.createDiv({
    cls: 'dynamic-views-viewer-titlebar-text',
    text: displayName,
  });
  // No aria-label — Obsidian derives tooltips from it, and the native close button has none. `tappable` is Obsidian's style-free opt-in to its mobile tap recogniser, which then sets `mobile-tap` on press, the class the press dim reads.
  const closeEl = cloneEl.createDiv({
    cls: ['dynamic-views-viewer-close', 'tappable'],
  });
  setIcon(closeEl, 'x');

  /** Reveals what the open starts hidden: the chrome, and the image's measuring class or the loading class it waits for its download under. Every path that runs the animation, and every path that skips it, must call this — the clone still hit-tests and its keymap scope still swallows keys while invisible, so a missed call leaves the user clicking a layer they cannot see. */
  const clearOpenHiddenState = (): void => {
    backdropEl.classList.remove(VIEWER_HIDDEN_CLASS);
    titlebarEl.classList.remove(VIEWER_HIDDEN_CLASS);
    imgEl.classList.remove(VIEWER_MEASURING_CLASS, VIEWER_LOADING_CLASS);
  };

  // Obsidian's mobile app, phone or tablet — not an input type, which the gestures route by pointer type instead. It gates only what the mobile app itself does differently: its long-press recogniser, and the visual-viewport settle before the open animation.
  const isMobile = Platform.isMobile;

  // Wrap ALL setup in try-catch to prevent orphaned clone on error
  try {
    // Always `body`, always full screen — Obsidian's own native image viewer has no in-pane mode either, and a leaf-mounted overlay was the only reason the image viewer ever needed leaf geometry, a header inset or a ResizeObserver.
    viewerDoc.body.appendChild(cloneEl);

    // No modal handling: the native image viewer has no coupling to modals at all (nothing in the renderer links the two), and none is needed. Obsidian's `.modal-container` carries `z-index: var(--layer-modal)` — the same variable the image viewer reads — and is appended to `body` after it, so a modal opened over an open image viewer already paints on top by DOM order. The previous MutationObserver closed image viewers outright on modal open, a plugin invention with no native counterpart.

    // Attachment is deferred to the open animation's completion, or to the `load` of a picture the open waits on: a gesture writes `imgEl.style.transform`, which the running animation outranks, so anything the user did mid-animation would be swallowed and then jump, and a picture not yet complete has nothing on screen to pan
    const gestureControls: ViewerGestureControls = setupImageViewerGestures(
      imgEl,
      cloneEl,
      mediaEl,
      // A committed drag-down dismiss or pinch-to-close has already animated the clone off screen by the time this runs, so the FLIP shrink-back must not play on top of it — hence `animate: false`
      () =>
        closeImageViewer(cloneEl, viewerCleanupFns, viewerClones, true, false),
      // Reads `stepImage` at call time, since it is assigned further down. An image viewer opened on a single image passes nothing, so its swipes spring back without building a slide.
      imageSet && imageSet.length > 1
        ? (direction) => stepImage?.(direction) ?? false
        : undefined
    );
    viewerGestureControls.set(cloneEl, gestureControls);
    viewerCleanupFns.set(cloneEl, gestureControls.cleanup);

    // No sidebar-swipe opt-out (`data-ignore-swipe`) and no touch intercept: Obsidian binds its swipe recogniser on workspace containers inside `.app-container` (app.js:53630, Obsidian 1.14.2), so it never sees a touch on a clone attached to `body`.
    if (isMobile) {
      // Obsidian runs its own long-press recogniser on the document: it stamps `mobile-tap` on the pressed element, and roughly 800ms later synthesises a `contextmenu` and fires a 200ms haptic. Traced on an iPhone; the native image viewer never buzzes, so this is ours to suppress. The image viewer's `contextmenu` handler cannot help — the haptic hangs off Obsidian's timer, not off whether the event is cancelled — so the press has to be hidden from the recogniser instead. Stopping propagation at the clone keeps the gesture backend, whose listeners sit on the clone and below it and therefore still run, and blinds only what is above.
      const longPressController = new AbortController();
      cloneEl.addEventListener(
        'touchstart',
        (e: TouchEvent) => e.stopPropagation(),
        { passive: true, signal: longPressController.signal }
      );
      composeCleanup(viewerCleanupFns, cloneEl, () =>
        longPressController.abort()
      );
    }

    // Prevent context menu on image
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    imgEl.addEventListener('contextmenu', onContextMenu);

    // Pressing the image never dismisses — only a press that misses it does, matching the native image viewer, whose media-container click handler skips image targets.
    composeCleanup(viewerCleanupFns, cloneEl, () =>
      imgEl.removeEventListener('contextmenu', onContextMenu)
    );

    // Open animation: the image grows out of the card's rect while the backdrop and titlebar fade in, mirroring the native image viewer.
    // Frames, resize listeners and style reads come from the clone's own window, but every timer here runs on the main window's: a popout's timers die with it
    const animWin = getOwnerWindow(cloneEl);
    const openController = new AbortController();
    let settleTimer: number | null = null;
    let backstopTimer: number | null = null;
    let openFallbackTimer: number | null = null;
    let openFrame = 0;
    let openStarted = false;
    // The open's wait for a picture still downloading, on a controller of its own so its `load` and `error` exits disarm each other. Null whenever no wait is armed, which is how a step tells there is none left to cancel.
    let downloadWait: AbortController | null = null;

    /** Disarms the open's wait for its picture's download, so whichever of `load` and `error` comes first is the only one that runs. */
    const endDownloadWait = (): void => {
      downloadWait?.abort();
      downloadWait = null;
    };

    /**
     * Drops every deferred trigger the open path can leave behind.
     *
     * An `AbortController` alone is not enough: `signal` detaches listeners, but neither clears a `setTimeout` nor cancels a `requestAnimationFrame`. Closing during the mobile settle window would otherwise leave the backstop live, and it would then measure a removed clone and attach gestures to it.
     */
    const clearOpenSchedulers = (): void => {
      endDownloadWait();
      openController.abort();
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
      if (backstopTimer !== null) {
        window.clearTimeout(backstopTimer);
        backstopTimer = null;
      }
      if (openFallbackTimer !== null) {
        window.clearTimeout(openFallbackTimer);
        openFallbackTimer = null;
      }
      if (openFrame) {
        animWin.cancelAnimationFrame(openFrame);
        openFrame = 0;
      }
      openViewerAnimations.get(cloneEl)?.cancel();
    };

    composeCleanup(viewerCleanupFns, cloneEl, clearOpenSchedulers);

    /** Reveal without animating, for every path that cannot measure a source. */
    const revealWithoutAnimation = (): void => {
      clearOpenHiddenState();
      gestureControls.ensureGestures();
    };

    /** Fades the backdrop and titlebar in. Explicit 0 → 1 keyframes, not a class flip: they also sidestep the titlebar's own opacity transition, which would otherwise run alongside. */
    const fadeInChrome = (): void => {
      backdropEl.animate([{ opacity: 0 }, { opacity: 1 }], VIEWER_ANIM_TIMING);
      titlebarEl.animate([{ opacity: 0 }, { opacity: 1 }], VIEWER_ANIM_TIMING);
    };

    const runOpen = (): void => {
      // One-shot, flagged before any bail: the error bail and a step's cancel set the same flag, so no trigger firing after either can replay the open against a stale rect
      if (openStarted) return;
      openStarted = true;

      // The clone is tested before the embed because the embed outlives the image viewer in every close: checking only the embed lets a dead clone through
      if (!cloneEl.isConnected || cloneEl.dataset.closing) return;

      if (!embedEl.isConnected) {
        revealWithoutAnimation();
        return;
      }

      // Same helper the close calls, so the pose the image grows out of is the pose it shrinks back into
      const cardPose = computeViewerFlipPose(embedEl, imgEl, animWin);
      if (!cardPose) {
        revealWithoutAnimation();
        return;
      }

      // Open deliberately skips the clip the close animates, so this is not the max/min drift the helper warns about — the scale is still shared, only the crop is dropped. Opening the crop over the full duration reads as a wipe whenever the card's frame and the image's own ratio diverge, and a 149x37 thumbnail over a 1000x1500 portrait is a 6x divergence. Without it the hidden strips appear in the first frame, the pixels the card was already showing never move, and the rest is a uniform grow. The close keeps its clip: trimming into the frame on the way out reads as the image being placed back, not as a wipe.
      imgEl.style.transform = cardPose.transform;

      openFrame = animWin.requestAnimationFrame(() => {
        openFrame = 0;
        // Repeated: a close can land between the measurement above and this frame
        if (!cloneEl.isConnected || cloneEl.dataset.closing) return;

        // Revealed here rather than on finish — with `fill: 'none'` the backdrop and titlebar would otherwise revert to hidden when the animation ends
        clearOpenHiddenState();
        fadeInChrome();
        // Transform only — the crop is resolved before the first frame
        const openAnim = imgEl.animate(
          [
            { transform: cardPose.transform },
            { transform: VIEWER_FLIP_IDENTITY.transform },
          ],
          VIEWER_ANIM_TIMING
        );
        openViewerAnimations.set(cloneEl, openAnim);
        // Cleared while the animation masks it, so the `fill: 'none'` revert lands on the end state rather than snapping back to the card's pose
        imgEl.style.removeProperty('transform');
        imgEl.style.removeProperty('clip-path');

        const finishOpen = (): void => {
          if (openViewerAnimations.get(cloneEl) === openAnim) {
            openViewerAnimations.delete(cloneEl);
          }
          if (openFallbackTimer !== null) {
            window.clearTimeout(openFallbackTimer);
            openFallbackTimer = null;
          }
          imgEl.style.removeProperty('transform');
          imgEl.style.removeProperty('clip-path');
          if (!imgEl.isConnected || cloneEl.dataset.closing) return;
          gestureControls.ensureGestures();
        };

        openAnim.onfinish = finishOpen;
        // `Animation.finished` is unusable here — it rejects on `cancel()`, and every pre-empt and teardown cancels. `onfinish` does not fire on cancel either, so the cancel path clears up on its own.
        openAnim.oncancel = finishOpen;
        openFallbackTimer = window.setTimeout(
          finishOpen,
          VIEWER_ANIM_FALLBACK_MS
        );
      });
    };

    /** Reveals without animating after a failed load, so no part of the clone stays hidden, live and hit-testing, once the picture it was held for has failed. `no-valid-images` does not cover this: it only fires for all-broken cards, while indices 1+ are validated on hover or touch, so a first image can still fail here. */
    const runOpenBail = (): void => {
      openStarted = true;
      revealWithoutAnimation();
    };

    /** Abandons an open that has not shown its picture yet, for a step taken while it waits: the open would otherwise grow the card's pose over a different frame, or show the picture it waited on over the one stepped to. Reveals whatever is still hidden without animating, and leaves the new frame and its gestures to the step path. */
    const cancelPendingOpen = (): void => {
      if (!imgEl.classList.contains(VIEWER_MEASURING_CLASS) && !downloadWait) {
        return;
      }
      openStarted = true;
      clearOpenSchedulers();
      // `runOpen` writes the card's pose a frame ahead of the animation that would have cleared it
      imgEl.style.removeProperty('transform');
      clearOpenHiddenState();
    };

    /**
     * Runs the open once the geometry it measures is stable.
     *
     * Desktop needs a single frame. Mobile waits for the visual viewport to settle first — each resize re-arms a short timer, with a backstop for devices that resize once and then go quiet.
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
          window.clearTimeout(settleTimer);
          settleTimer = null;
        }
        if (backstopTimer !== null) {
          window.clearTimeout(backstopTimer);
          backstopTimer = null;
        }
        runFrame();
      };

      const armSettle = (): void => {
        if (settleTimer !== null) window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(settle, VIEWER_SETTLE_MS);
      };

      armSettle();
      backstopTimer = window.setTimeout(settle, VIEWER_SETTLE_BACKSTOP_MS);
      animWin.addEventListener('resize', armSettle, {
        signal: openController.signal,
      });
      animWin.visualViewport?.addEventListener('resize', armSettle, {
        signal: openController.signal,
      });
    };

    /** Shows a picture whose file is complete, in place and unanimated, and attaches its gestures — how a stepped-to frame appears when its download lands, and so how the open shows a picture it waited on too. */
    const showLoadedPicture = (): void => {
      imgEl.classList.remove(VIEWER_LOADING_CLASS);
      gestureControls.ensureGestures();
    };

    /** Opens the chrome at once over a picture not yet complete, faded in exactly as the normal open fades it, and hides the picture under the loading class a stepped-to frame downloads under, so the two look identical. The one divergence from native, which shows nothing until its picture has loaded. */
    const openChromeWhileDownloading = (): void => {
      clearOpenHiddenState();
      imgEl.classList.add(VIEWER_LOADING_CLASS);
      fadeInChrome();
    };

    // Native holds its picture until `load` (app.js:97642, Obsidian 1.14.2) and never paints a partial one on a step; the image viewer matches that, except that it opens the chrome at once
    if (awaitedIndex >= 0) {
      // The frame has no source yet: the frame scheduler supplies it once setup succeeds, and the step path shows it once it has loaded
      openChromeWhileDownloading();
    } else if (!imgEl.complete) {
      openChromeWhileDownloading();
      const wait = new AbortController();
      downloadWait = wait;
      imgEl.addEventListener(
        'load',
        () => {
          endDownloadWait();
          showLoadedPicture();
        },
        { once: true, signal: wait.signal }
      );
      imgEl.addEventListener(
        'error',
        () => {
          endDownloadWait();
          runOpenBail();
        },
        { once: true, signal: wait.signal }
      );
    } else if (imgEl.naturalWidth > 0) {
      scheduleOpenAnimation();
    } else {
      // Complete with no pixels: the image had already failed, so neither `load` nor `error` will fire again and a listener would never reveal it
      runOpenBail();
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

    // No platform gate: the gestures take touch wherever it arrives, a desktop touchscreen included, so a pinch's release must not dismiss there either
    cloneEl.addEventListener('touchstart', onTouchStart, { passive: true });
    cloneEl.addEventListener('touchend', onTouchEnd, { passive: true });

    // Flag to prevent opening click from immediately closing image viewer
    let isOpening = true;
    window.setTimeout(() => {
      isOpening = false;
    }, 0);

    // A click on the media box that misses the image closes, as native's media-container click does. A click in the safe-area padding lands on the clone and does nothing, also as in native; on the desktop the insets are 0 and the media box covers the whole clone.
    const onOverlayClick = (e: MouseEvent) => {
      if (isOpening) return;
      // Ignore clicks during or immediately after a multi-touch gesture
      if (gestureInProgress) return;
      if (e.target === mediaEl) {
        closeImageViewer(cloneEl, viewerCleanupFns, viewerClones);
      }
    };

    // Arrow keys and swipes step through the card's navigable image set, and the image viewer index is independent — the card underneath never advances. No platform gate: native's keydown handler has none, and a device without a keyboard cannot send an arrow key in the first place. Deliberately NOT gated on Platform.hasPhysicalKeyboard, which left arrow navigation and the Escape close dead on tablets when it was: Obsidian 1.14.2 sets it on mobile only once, at startup, from the Capacitor Keyboard plugin, so a keyboard attached later never counts.
    let stepImage: ((direction: 1 | -1) => boolean) | null = null;
    // The load and error listeners of the navigation step in flight, on one controller so a step and its supersession are single calls
    let navStep: AbortController | null = null;
    // The open's own fetch of the frame the card waits on, run once setup succeeds; null when it waits on none
    let showAwaitedFrame: (() => void) | null = null;

    if (preloadState && imageSet) {
      const urls = imageSet;
      // The close animation lands on the card's own image, so it may only play while the image viewer is still showing it. Tracked two-way, as native does: navigating away and back re-arms it rather than disabling it for good.
      const openingIndex = currentIndex;

      /**
       * Shows the frame at `index` through the frame scheduler: `focusFrame` with the claim, then the frame's source at once, or once its download settles — its blob when cached, a retry past it when broken, its raw URL when a worker is fetching it or after a transient failure. Whichever source it gets, the picture shows only once its file is complete.
       *
       * `opening` marks the open's own fetch of the frame the card waits on, which is not a step: it keeps the name the open resolved for the titlebar. The picture otherwise shows exactly as a step's does, under the chrome the open has already revealed for it.
       */
      const showFrame = (
        index: number,
        direction: 1 | -1,
        attempts: number,
        opening: boolean
      ): void => {
        // Supersede the previous step — reassigning src fires no error for the aborted request, so a stale listener would survive and mark a perfectly good URL broken when a later step genuinely fails
        navStep?.abort();
        const step = new AbortController();
        navStep = step;
        currentIndex = index;
        if (index === openingIndex) delete cloneEl.dataset.navigated;
        else cloneEl.dataset.navigated = '1';
        const url = urls[index];

        const onNavError = (): void => {
          if (!imgEl.isConnected) return; // Image viewer closed mid-flight
          imgEl.classList.remove(VIEWER_LOADING_CLASS);
          markImageBroken(url);
          if (attempts >= urls.length) return;
          const retry = getNextImageIndex(index, direction, urls, (u) =>
            brokenImageUrls.has(u)
          );
          // Recovery, not user navigation — calls showIndex directly and never claims, like the rest of automatic recovery navigation.
          if (retry !== -1) showIndex(retry, direction, attempts + 1);
        };
        const onNavLoad = (): void => {
          step.abort();
          showLoadedPicture();
        };

        // Attached only once the frame's source is actually applied, not at step start: until then imgEl still holds the previous source, whose late load must not reveal the wrong picture.
        const assignSource = (apply: () => void): void => {
          imgEl.addEventListener('error', onNavError, {
            once: true,
            signal: step.signal,
          });
          imgEl.addEventListener('load', onNavLoad, {
            once: true,
            signal: step.signal,
          });
          apply();
          // Native builds a fresh element per image and never paints one partially, so a picture still downloading is a blank slide; a reused img given a raw URL can stream the new picture in, and in WebKit keeps painting the previous one until it arrives, so it is hidden until its `load` — or shown at once, when its file is already complete.
          imgEl.classList.toggle(VIEWER_LOADING_CLASS, !imgEl.complete);
          // Kept here, after the source is applied, to preserve today's order: the frame's source first, then the full-resolution probe.
          upgradeYouTubeResolution(url);
        };

        gestureControls.resetZoom();
        currentRawUrl = url;
        // title/alt belong to the initially embedded image — never reapply them. The open's own frame keeps the name the open resolved for it.
        if (!opening) titlebarTextEl.setText(getImageDisplayName(url));

        if (attempts === 0) {
          // The one focusFrame call this step makes, and for the open's own frame the open's claim — wraps is true because image viewer navigation always wraps
          const request = focusFrame(preloadState, url, true);
          if ('src' in request) {
            assignSource(() => {
              imgEl.src = request.src;
            });
          } else {
            // A toggle would read the previous picture's complete, not this pending frame's
            imgEl.classList.add(VIEWER_LOADING_CLASS);
            void request.pending.then((result) => {
              // Applies only while this step is still live — a later step, the close's navStep?.abort(), and teardown all abort it
              if (step.signal.aborted || !imgEl.isConnected) return;
              if (result.kind === 'cached') {
                assignSource(() => {
                  imgEl.src = result.blobUrl;
                });
              } else if (result.kind === 'broken') {
                onNavError();
              } else {
                assignSource(() =>
                  showFrameUnclaimed(preloadState, imgEl, url)
                );
              }
            });
          }
        } else {
          // A retry after onNavError — recovery, not user navigation, so it never claims
          assignSource(() => showFrameUnclaimed(preloadState, imgEl, url));
        }
      };

      /** A step to the frame at `index`: the user's, or recovery's past a broken frame. */
      const showIndex = (
        index: number,
        direction: 1 | -1,
        attempts = 0
      ): void => {
        // A step before the open has shown its picture takes its place, so the card's pose never grows over a different frame and the picture the open waited on never shows over this one
        cancelPendingOpen();
        showFrame(index, direction, attempts, false);
      };

      if (urls.length > 1) {
        stepImage = (direction: 1 | -1): boolean => {
          const next = getNextImageIndex(currentIndex, direction, urls, (url) =>
            brokenImageUrls.has(url)
          );
          if (next === -1) return false;
          showIndex(next, direction);
          return true;
        };
      }

      // Forward, should the frame prove broken: an open has no direction of its own
      if (awaitedIndex >= 0) {
        showAwaitedFrame = () => showFrame(awaitedIndex, 1, 0, true);
      }
    }

    // Keyboard runs through Obsidian's keymap stack rather than a document listener, because a document listener cannot win against a modal. Obsidian's own keydown listener is capture-phase on `window`, registered in the `Keymap` constructor (app.js:69162-69166), and the capture path reaches Window before Document whatever the registration order, so every document listener is downstream by construction. `Modal.onEscapeKey` preventDefaults and closes synchronously (app.js:73493-73495), and `Modal.close` detaches `.modal-container` in the same tick on desktop (app.js:73441, :73447), so by the time a document handler runs there is no modal left to detect. Checking keymap state instead is worse: `Modal.close` pops its scope first, at app.js:73436, before that detach.
    //
    // A Scope removes the question. `Modal` builds a parentless scope (app.js:73276) and pushes it on open (app.js:73373), and `Scope.handleKey` only walks `parent` (app.js:69136), so while a modal is up the image viewer's scope is never consulted at all — the first Escape closes the modal, the second reaches the image viewer. Registered as a catch-all, the shape Obsidian's own `HotkeyManager` constructor uses (app.js:75429): in `Scope.handleKey` an entry bound to a specific key swallows that key even when the callback declines (app.js:69133). Returning `false` makes `Keymap.onKeyEvent` preventDefault + stopPropagation at the window listener (app.js:69231-69233), which also keeps the event off the card's own handler.
    //
    // The catch-all hands every key to `app.scope` first. Native listens on its own element, downstream of Obsidian's window keymap, so a matching hotkey always runs before it — Cmd+Alt+→ runs `app:go-forward` rather than stepping the image. `app.scope` is the keymap root and holds the hotkey catch-all, and this scope is parentless, so a key neither claims is not offered to the root twice.
    //
    // Line numbers read against Obsidian 1.14.2; re-resolve by string literal.
    const viewerScope = new Scope();
    // Native closes on the Space release, not the press, so a held Space keeps the image viewer open. The press only arms the release.
    let spaceArmed = false;

    viewerScope.register(
      null,
      null,
      (e: KeyboardEvent, ctx: KeymapContext): unknown => {
        const hotkeyResult = app.scope.handleKey(e, ctx);
        if (hotkeyResult !== undefined) return hotkeyResult;

        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          // Native's `navigateMedia` on a one-image set wraps to that same image, which resets its zoom and pan
          if (stepImage) stepImage(e.key === 'ArrowRight' ? 1 : -1);
          else gestureControls.resetZoom();
          return false;
        }

        if (e.key === 'Escape') {
          closeImageViewer(cloneEl, viewerCleanupFns, viewerClones);
          return false;
        }

        // Consumed either way, or Space would scroll the pane or re-activate the card underneath. Only a fresh press arms: the repeats of a Space held since before the image viewer opened would otherwise close it on their release.
        if (e.key === ' ') {
          if (!e.repeat) spaceArmed = true;
          return false;
        }

        if (e.key === '=' || e.key === '-') {
          gestureControls.zoomByStep(e.key === '=' ? 1 : -1);
          return false;
        }

        return undefined;
      }
    );

    cloneEl.addEventListener('click', onOverlayClick);

    // stopPropagation keeps the click off the overlay-dismiss path
    const onCloseClick = (e: MouseEvent) => {
      e.stopPropagation();
      closeImageViewer(cloneEl, viewerCleanupFns, viewerClones);
    };
    closeEl.addEventListener('click', onCloseClick);

    // No drag-out listener. The overlay covers the whole window, so there is nowhere in the vault for a drag started on it to land; the image is held inert by `draggable = false` in the gesture backend instead.

    // Cleanup removes all listeners (removeEventListener is no-op if never added)
    viewerListenerCleanups.set(cloneEl, () => {
      // `Keymap.popScope` is inert once the scope's window reference is cleared (app.js:69206-69216 — line numbers read against Obsidian 1.14.2; re-resolve by string literal), so the closeImageViewer + cleanupAllViewers double path is safe
      app.keymap.popScope(viewerScope);
      navStep?.abort();
      cloneEl.removeEventListener('click', onOverlayClick);
      closeEl.removeEventListener('click', onCloseClick);
      cloneEl.removeEventListener('touchstart', onTouchStart);
      cloneEl.removeEventListener('touchend', onTouchEnd);
      // Clear pending gesture timeout to prevent dangling callbacks
      if (gestureTimeoutId !== null) {
        window.clearTimeout(gestureTimeoutId);
      }
    });

    // The Space release that closes, armed by the keydown above. On the window, capture phase, so the release is seen wherever focus sits by then.
    const keyWin = getOwnerWindow(cloneEl);
    const onSpaceKeyUp = (e: KeyboardEvent): void => {
      if (e.key !== ' ' || !spaceArmed) return;
      spaceArmed = false;
      closeImageViewer(cloneEl, viewerCleanupFns, viewerClones);
    };
    keyWin.addEventListener('keyup', onSpaceKeyUp, true);
    composeCleanup(viewerListenerCleanups, cloneEl, () =>
      keyWin.removeEventListener('keyup', onSpaceKeyUp, true)
    );

    // Focused on every platform, as native's `open()` focuses its own element. Keys then reach the clone rather than the card, whose keydown listener (shared-renderer.ts) never sees them and whose scope is popped on blur, and the card shows no `:focus-visible` ring while the image viewer is up. Capture-phase pointerdown re-focuses after tab switches. Nothing swallows the event now that the pan handler no longer calls preventDefault, and no document-level listener acts on a body-level clone — text-selection.ts bails when the target has no ancestor card.
    cloneEl.addEventListener(
      'pointerdown',
      () => cloneEl.focus({ preventScroll: true }),
      true
    );
    cloneEl.setAttribute('tabindex', '-1');
    cloneEl.focus({ preventScroll: true });

    // Pushed after the focus above so the card's own blur-driven `popScope` (shared-renderer.ts) has already unwound its scope first
    app.keymap.pushScope(viewerScope);

    // Back closes the image viewer, as it closes the native image viewer. A back during the close animation still reaches this entry, which stays until stage 3; it is swallowed there rather than cutting the animation short.
    viewerHistoryReleases.set(
      cloneEl,
      registerHistoryBack(app, () => {
        if (!cloneEl.dataset.closing) {
          closeImageViewer(cloneEl, viewerCleanupFns, viewerClones);
        }
      })
    );

    // Track the hovering pointer over the overlay so closeImageViewer can resume where it rests — scrubbing a multi-image cover or thumbnail, and the card's hover. Hover pointers only: a mouse, a trackpad, or a Pencil in range. Not mousemove, whose events carry no pointerType, so WebKit's compatibility events from a Pencil and a finger look alike. pointerover too, so a Pencil already hovering where the overlay opens is recorded before it moves.
    const trackHoverPointer = (e: PointerEvent): void => {
      if (!isHoverPointer(e)) return;
      viewerCursorPositions.set(embedEl, { x: e.clientX, y: e.clientY });
    };
    cloneEl.addEventListener('pointerover', trackHoverPointer);
    cloneEl.addEventListener('pointermove', trackHoverPointer);
    // A hover pointer leaving the overlay has left the card as well: a mouse leaving the window, or a Pencil lifted out of hover range, which WebKit reports as a pen pointerleave. A Pencil tap fires one too, but the Pencil's hover moves resume straight after and record the position again.
    cloneEl.addEventListener('pointerleave', (e: PointerEvent) => {
      if (isHoverPointer(e)) viewerCursorPositions.delete(embedEl);
    });

    // Register in tracking maps AFTER all setup succeeds (prevents partial state)
    viewerClones.set(embedEl, cloneEl);
    // Opening takes the preload slot with the opened frame as focus, so the set warms outward from it. Claimed only here, once setup has succeeded, so no failed open claims — whether it fails at an early bail or in the setup `catch`. A frame the card waits on is fetched through that same claim, since the clone has no source for it. Any other claim's result is discarded, because the clone already carries the opened frame's source, taken from the card, and finishes downloading it itself when the file is not yet complete.
    if (showAwaitedFrame) {
      showAwaitedFrame();
    } else {
      const openUrl = imageSet?.[currentIndex];
      if (preloadState && openUrl) focusFrame(preloadState, openUrl, true);
    }
    // Never animated: `closeAllViewers` is the entry point for shuffle and randomize, whose callers replace the view's cards in the next statement — the animation would fly back to a card that no longer exists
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

    // 3. Release the history entry (may have been registered)
    viewerHistoryReleases.get(cloneEl)?.();
    viewerHistoryReleases.delete(cloneEl);

    // 4. Remove DOM element last
    cloneEl.remove();

    // 5. Roll back the two mutations made before the try block
    abandonViewerOpen(embedEl);
  }
}
