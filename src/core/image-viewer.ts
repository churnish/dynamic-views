/**
 * Image viewer: the enlarged view opened from a card's cover or thumbnail.
 *
 * Owns the trigger, the open's wiring — building the clone, which always mounts full screen, on `body`, binding its input, and registering its session — the three-stage close, and the public entry points. The session record and its teardown live in `image-viewer-session.ts`, the shared timing, classes and FLIP geometry in `image-viewer-pose.ts`, the open animation in `image-viewer-open.ts`, navigation in `image-viewer-navigator.ts`, the keymap `Scope` in `image-viewer-keys.ts`, the gesture backend in `image-viewer-gestures.ts`, and the history entry that lets back close the image viewer in `history-back.ts`.
 *
 * See docs/arch/image-viewer.md.
 */

import { Platform, setIcon, type App } from 'obsidian';

import { VIEWER_DISMISS_SUPPRESS_MS } from './constants';
import { IMAGE_VIEWER_DISABLED_CLASS } from './display-styles';
import {
  awaitsFrame,
  frameRaw,
  roleElements,
  watchFrameStepDown,
} from './multi-image/frame-state';
import { registerHistoryBack } from './history-back';
import { getImageDisplayName } from './image';
import type { PreloadState } from './multi-image/preload';
import {
  canHoverInput,
  endCardHover,
  isHoverPointer,
  SCRUB_SURFACE_SELECTOR,
  setInteractSource,
} from './hover-and-touch';
import { armViewerDismissal, VIEWER_ACTIVE_CLASS } from './viewer-dismissal';
import { armRungTimeout, endRungPendingIfReal } from './youtube-step-down';
import {
  IDLE_CLOSE_STATE,
  setupImageViewerGestures,
} from './image-viewer-gestures';
import { createViewerKeyScope } from './image-viewer-keys';
import {
  createViewerNavigator,
  type ViewerNavigator,
} from './image-viewer-navigator';
import { createOpenAnimation } from './image-viewer-open';
import {
  computeViewerFlipPose,
  currentEmbedImage,
  fadeOutViewerChrome,
  VIEWER_ANIM_FALLBACK_MS,
  VIEWER_ANIM_TIMING,
  VIEWER_BACKDROP_CLASS,
  VIEWER_CLOSE_CLASS,
  VIEWER_FLIP_IDENTITY,
  VIEWER_HIDDEN_CLASS,
  VIEWER_LOADING_CLASS,
  VIEWER_MEASURING_CLASS,
  VIEWER_MEDIA_CLASS,
  VIEWER_TITLEBAR_CLASS,
  VIEWER_TITLEBAR_TEXT_CLASS,
} from './image-viewer-pose';
import {
  createSession,
  disposeSession,
  openSessions,
  registerSession,
  runSessionCleanups,
  type ViewerContext,
  type ViewerElements,
  type ViewerHost,
  type ViewerSession,
} from './image-viewer-session';
import { getOwnerWindow } from '../utils/owner-window';
import { pointInRect } from '../utils/point-in-rect';

/** The native image viewer's own classes, which Obsidian's Native interface on phones reads: while a `body`-level `.lightbox` without `is-closing` is open, the native buttons it covers hide and the rest stop taking presses; once it gains `is-closing` they fade back. */
const NATIVE_OVERLAY_CLASS = 'lightbox';
const NATIVE_CLOSING_CLASS = 'is-closing';

// Last hover pointer position over an open image viewer, keyed by the card's embed element. A WeakMap rather than `dataset`, so the pointermove handler updates one object in place instead of stringifying two numbers into attributes on every move.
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

/** Whether a press lands on an open image viewer: its image, backdrop, titlebar or close button. */
export function isImageViewerPress(e: MouseEvent): boolean {
  return !!(e.target as Element | null)?.closest?.(
    '.dynamic-views-image-embed.is-zoomed'
  );
}

/** Whether a primary press lands on a card image whose click opens an image viewer: the image viewer is enabled and the card has an image left to show. Mirrors the opening branch of `handleImageViewerTrigger`, read at press time from the DOM. */
export function isImageViewerOpenPress(e: MouseEvent): boolean {
  if (e.button !== 0) return false;
  const embedEl = (e.target as Element | null)?.closest?.(
    '.card .dynamic-views-image-embed'
  );
  if (!embedEl) return false;
  if (
    embedEl.ownerDocument.body.classList.contains(IMAGE_VIEWER_DISABLED_CLASS)
  )
    return false;
  return !embedEl.closest('.card')?.classList.contains('no-valid-images');
}

// DOM-keyed, so entries are collected when cards unmount — no explicit cleanup
const viewerPreloadStates = new WeakMap<HTMLElement, PreloadState>();

/** What the close drives on a scrub surface's hover scrub: resume it at a hover cursor resting over the surface, or end it as a hover leaving the surface would, back on the first frame. */
export interface ViewerScrubHandle {
  resumeAt: (x: number, y: number) => void;
  reset: () => void;
}

// DOM-keyed like the image sets, so entries go with the card
const viewerScrubHandles = new WeakMap<HTMLElement, ViewerScrubHandle>();

/** Registers a scrub surface's handle for its card embed, backed by the same functions the surface's own hover listeners call, so the close drives the scrub through calls the type checker sees rather than events shaped to reach those listeners. */
export function setViewerScrubHandle(
  embedEl: HTMLElement,
  handle: ViewerScrubHandle
): void {
  viewerScrubHandles.set(embedEl, handle);
}

/**
 * Registers a card's preload state for a card embed — its live `imageUrls` is the navigable image set.
 *
 * Stores the renderer's live state, not a copy. The snapshot that keeps indices stable is taken in `openImageViewer` instead, which is both cheaper — cards whose image viewer is never opened pay for no copy — and better ordered: URLs at indices 1+ are validated only on hover or first touch, and the broken ones are spliced out of this very array, so a copy taken here is always pre-validation.
 */
export function setViewerImageSet(
  embedEl: HTMLElement,
  preloadState: PreloadState
): void {
  viewerPreloadStates.set(embedEl, preloadState);
}

/**
 * Tears down one view's image viewers at once, on view destruction: removes their clones and runs their cleanups, with no close animation. Only this view's sessions go, since another view's image viewer may still be open; each disposal latches its session, so a close animation already running cannot tear down later.
 */
export function cleanupAllViewers(host: ViewerHost): void {
  // Copied: each disposal deletes its own entry as it runs
  for (const session of Array.from(host.sessions.values())) {
    disposeSession(session);
  }
}

/**
 * Closes every open image viewer, wherever its owning view lives.
 *
 * Each session carries its own clone and host, so popouts need no document enumeration here.
 */
export function closeAllViewers(): void {
  // Never animated: `closeAllViewers` is the entry point for shuffle and randomize, whose callers replace the view's cards in the next statement — the animation would fly back to a card that no longer exists
  // Copied: each close deletes its own entry as it runs
  for (const session of Array.from(openSessions.values())) {
    closeImageViewer(session, { animate: false });
  }
}

/**
 * True when any image viewer is open, in any window.
 *
 * Lets keyboard handlers skip a document-wide `.is-zoomed` query on the common path. Sound across documents: the registry is keyed by the clone, which is the only element that ever carries `.is-zoomed`, so an empty map means the query would have found nothing wherever it ran.
 */
export function hasOpenViewer(): boolean {
  return openSessions.size > 0;
}

/**
 * Rolls back the one mutation made before an image viewer is known to be open.
 *
 * The trigger sets `viewer-active` on the source card before the open begins, so any exit before setup finishes would strand it, leaving the card's hover deactivation suppressed. Shared by the early returns and the setup `catch`, which are the only paths that can leave without an image viewer.
 */
function abandonViewerOpen(embedEl: HTMLElement): void {
  embedEl.closest('.card')?.classList.remove(VIEWER_ACTIVE_CLASS);
}

/**
 * Restores the source card's hover state and thumbnail scrub position after an image viewer closes. Electron re-hit-tests only on a delayed timer — a trusted `pointerenter` reached the resting embed ~266ms after close (measured) — so `:hover` and `pointerenter` lag the close, and state is reapplied from the last tracked cursor position instead of waiting for one. Without one, the close counts as the pointer having left: hover is released and a scrubbed multi-image surface returns to its first image. A frame a swipe slid in stays wherever the pointer is.
 *
 * `cursor` is only ever a hovering pointer's position — the overlay tracker in `bindViewerInput` records hover pointers alone, and the click seed in `handleImageViewerTrigger` is taken only when the press that began the click was a hover pointer — so a finger never supplies one.
 */
function restoreViewerSource(
  original: HTMLElement,
  cursor: { x: number; y: number } | undefined
): void {
  const cardEl = original.closest<HTMLElement>('.card');
  // Gated on canHoverInput, the same test shared-renderer.ts uses to decide whether the card's hover intent is wired at all, and not on Platform: a tablet with a trackpad or a Pencil is Platform.isMobile yet hover-capable, and gating on the platform left exactly those devices with the hover state the image viewer suppressed and no path back out of it.
  if (cardEl && canHoverInput(original)) {
    if (
      cursor &&
      pointInRect(cursor.x, cursor.y, cardEl.getBoundingClientRect())
    ) {
      // Cursor is over the card — restore without re-triggering transitions
      cardEl.classList.add('interact-restore');
      // Hover source only. This is standing in for the pointerenter the overlay ate, so it may restore exactly what a real hover would — re-adding interact wholesale would resurrect a press or a poster reveal that ended while the image viewer was open.
      setInteractSource(cardEl, 'hover', true);
      void cardEl.offsetHeight;
      cardEl.classList.remove('interact-restore');
      // Removing the overlay makes Chromium fire a genuine mouseenter on the card under the stationary cursor, which the hover zoom would read as a fresh hover and animate in again. Covers only — nothing else arms that zoom. Consumed by the enter handler in core/multi-image/hover-zoom.ts rather than timed out, because the enter waits on the user's next physical mouse move and may arrive long after any timeout would have lapsed.
      if (original.closest('.card-cover')) cardEl.dataset.zoomResume = '1';
    } else {
      // Cursor outside card — release the hover source that was preserved during image viewer open (pointerleave was suppressed by viewer-active). This close is the hover source's missing exit: the real pointerleave already fired under the overlay and will not fire again, so without it the image zoom stays on for good. It ends the card's whole hover as a leave would, keyboard navigation's hovered card and a Slide cover's wheel listener included.
      endCardHover(cardEl);
      cardEl.classList.remove('poster-hover-active');
    }
  }

  // Scrub resets, slide keeps, on every device: a frame a swipe slid in (`slidFrame`, set by the touch swipe in shared-renderer.ts) stays, and the swipe index with it. A scrubbed frame resumes at the tracked cursor, or resets if there is none or it is outside the cover/thumbnail (dismissed via keyboard, moved away, lifted out of hover range); the reset also rewinds the swipe index, so the next swipe steps on from the first image.
  const scrubEl = original.closest<HTMLElement>(SCRUB_SURFACE_SELECTOR);
  const scrub = viewerScrubHandles.get(original);
  if (scrubEl && scrub && !scrubEl.dataset.slidFrame) {
    if (
      cursor &&
      pointInRect(cursor.x, cursor.y, scrubEl.getBoundingClientRect())
    ) {
      scrub.resumeAt(cursor.x, cursor.y);
    } else {
      scrub.reset();
    }
  }
}

/** How a close runs. */
interface CloseOptions {
  /** A new image viewer is taking this one's place: the pointer is on that card now, and that viewer takes focus, so this close hands back neither the source card's hover and scrub nor its focus. */
  preempted?: boolean;
  /** false destroys instantly. Passed by callers that mutate the view in their next statement, where an animation would play against cards already being replaced, and by a committed exit that already carried the clone off screen. */
  animate?: boolean;
}

/**
 * Closes an image viewer, animating its clone back to its source card first.
 *
 * Three stages: everything that must not survive the current frame runs immediately, the shrink-to-card animation runs next (or is skipped), and the teardown that destroys the clone runs last. Splitting them is what lets the clone stay mounted and visible for the length of the animation without also staying live — its input bindings, gestures and keymap scope are all gone from the first stage onwards. The hover tracker alone keeps recording through the animation, so stage 3 restores the hover where the cursor finally rests.
 */
function closeImageViewer(
  session: ViewerSession,
  { preempted = false, animate = true }: CloseOptions = {}
): void {
  const { clone: cloneEl, original, imgEl } = session;
  const closeState = session.gestures?.getCloseState() ?? IDLE_CLOSE_STATE;
  // A drag-down or pinch-to-close exit is already carrying the clone off, and destroys it when it lands. Native ignores a close during its own exits too. `animate: false` callers are teardown, and proceed.
  if (animate && closeState.exiting) return;

  // Read before the flag is written, so a second close on an already-closing clone skips straight to teardown instead of animating a second time
  const wasClosing = !!cloneEl.dataset.closing;

  // Read before stage 1, whose slide cleanup rewrites the transform: a close mid-gesture starts from the pose the finger left, not from center
  const startTransform = imgEl.style.transform;

  // Stage 1 — the clone stays mounted for the animation, so everything that must not outlive this frame goes now: the keymap scope, the input bindings, the gesture backend (which also drops the `is-grabbing` cursor), and any in-flight open animation. The hover tracker stays, recording the cursor through the animation for stage 3's restore. The session stays registered; every member is idempotent and stage 3 runs them again.
  cloneEl.dataset.closing = '1';
  // At stage 1 rather than teardown, so Native interface's buttons fade back while the clone shrinks into the card, as they do while the native image viewer closes
  cloneEl.classList.add(NATIVE_CLOSING_CLASS);
  runSessionCleanups(session);

  // Stage 3, deferred behind the animation below when there is one
  const runTeardown = (): void => {
    if (session.torndown) return;

    // Read before the removal, which drops focus to the body
    const hadFocus = cloneEl.contains(cloneEl.ownerDocument.activeElement);

    disposeSession(session);

    const sourceCard = original.closest<HTMLElement>('.card');
    if (sourceCard) {
      sourceCard.classList.remove(VIEWER_ACTIVE_CLASS);
      // Armed here rather than at stage 1 so the window covers the moment the card becomes reachable again, not the moment the overlay began animating away
      armViewerDismissal(sourceCard, VIEWER_DISMISS_SUPPRESS_MS);
    }

    // Native hands focus back to what opened the native image viewer on physical-keyboard devices. `Platform.hasPhysicalKeyboard` is not public, so this is desktop-only. A pre-empting image viewer takes focus itself.
    if (hadFocus && !preempted && !Platform.isMobile) {
      sourceCard?.focus({ preventScroll: true });
    }

    // The close restores the card's hover and scrub itself rather than waiting for the browser to re-hit-test — see `restoreViewerSource` for why. Skipped when a new image viewer pre-empts this one, since the pointer is on that card now.
    if (!preempted) {
      restoreViewerSource(original, viewerCursorPositions.get(original));
      // Scoped to one image viewer session: the open path always writes a fresh position, so a leftover entry would only ever be stale.
      viewerCursorPositions.delete(original);
    }
  };

  // Stage 2 — animate back into the card, or skip. Native animates only when it can land on the element it grew from: the source must still be there, the image viewer must still show the image it opened with, and zoom must be exactly 1. Anything else destroys instantly, save a close over a picture still downloading, whose chrome fades out alone.
  // A picture still downloading has never shown, so it has no pose on screen to shrink back from
  const downloading = imgEl.classList.contains(VIEWER_LOADING_CLASS);
  // Accepted divergence: through the 250ms pinch spring-back the zoom is still under 1, so a close there is instant, where native, which already counts as back at 1x by then, animates
  const canAnimate =
    animate &&
    !wasClosing &&
    original.isConnected &&
    !cloneEl.dataset.navigated &&
    closeState.zoom === 1 &&
    !session.openAnimation &&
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
    // Registered where both cancel paths reach it: `cleanupAllViewers` disposes the session, running its cleanups, and a second `closeImageViewer` runs them at stage 1. Without it, destroying the view mid-close leaves the animation and its fallback to fire afterwards — running `restoreViewerSource` against detached cards and arming a dismiss timer post-mortem.
    session.cleanups.push(() => {
      anim.cancel();
      window.clearTimeout(fallbackTimer);
    });
  };

  // A close while the image viewer is still on the image it opened with and that picture is still downloading — the open's own wait included — leaves the chrome up over nothing, so the chrome fades out alone rather than vanishing. After a step it stays instant, as native's close is whenever it cannot land on the card.
  if (animate && !wasClosing && downloading && !cloneEl.dataset.navigated) {
    teardownAfter(fadeOutViewerChrome(session, closeWin));
    return;
  }

  if (!canAnimate) {
    runTeardown();
    return;
  }

  // Solved against the untransformed box, or a mid-drag close would measure the dragged rect. Removed rather than written: the lint rule rejects writing `'none'` or `''`, and the stylesheet declares no transform on the image.
  imgEl.style.removeProperty('transform');
  // The zero-size source test lives inside the helper: it measures the card image rather than the embed, so the embed's own rect would answer for a different box than the one being animated to.
  const cardPose = computeViewerFlipPose(original, imgEl, closeWin);
  if (!cardPose) {
    runTeardown();
    return;
  }

  // Every close starts from where the chrome and the image actually are: the chrome as `fadeOutViewerChrome` reads it, and the image from its dragged pose, which native pops to identity before animating
  fadeOutViewerChrome(session, closeWin);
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
 * A card image's click: opens the image viewer on the embed clicked, or closes the one already open on it.
 * @param host - The view's open image viewers, by card embed
 * @param disableImageViewer - The Disable image viewer setting — the click is then handed, unstopped, to the card's own click handler, which opens the file in the pane its modifiers ask for, or opens nothing under open-on-title
 */
export function handleImageViewerTrigger(
  e: MouseEvent,
  app: App,
  host: ViewerHost,
  disableImageViewer: boolean
): void {
  const embedEl = e.currentTarget as HTMLElement;
  // Taken before any early return: one press per click, so a click that opens nothing leaves no entry for the next one to misread
  const pressFromHoverPointer =
    triggerPressFromHoverPointer.get(embedEl) === true;
  triggerPressFromHoverPointer.delete(embedEl);

  // Returned before the stop below, so the click reaches the card's own click handler: an open from here skipped that handler's guards (context menu, long touch, poster reveal, drag-select) and its split and window pane types. That handler stops the click itself.
  if (disableImageViewer) return;

  // Stop every click the image viewer takes, to keep third-party plugins (e.g., Image Toolkit) off image clicks
  e.stopPropagation();

  // Skip image viewer when all card images are broken (discovered via preload)
  const cardEl = embedEl.closest('.card');
  if (cardEl?.classList.contains('no-valid-images')) return;

  // Check if this element already has an image viewer open
  const existing = host.sessions.get(embedEl);
  if (existing) {
    closeImageViewer(existing);
  } else {
    // Seed the cursor for resuming scrub and hover on close, but only when the press that began this click came from a mouse or trackpad — a finger's tap point would be taken for a cursor resting on the card. Neither the click's pointerType nor a media query can tell a tap from a trackpad click: WebKit reports every tap's click as pointerType 'mouse', and an iPad with a trackpad matches any-hover. A hovering Pencil needs no seed: WebKit reports it on the overlay with a pointerover the moment the overlay opens.
    if (pressFromHoverPointer) {
      viewerCursorPositions.set(embedEl, { x: e.clientX, y: e.clientY });
    }
    // Suppress hover deactivation while image viewer is open — the overlay's pointer-events: auto triggers pointerleave on the card
    cardEl?.classList.add(VIEWER_ACTIVE_CLASS);
    openImageViewer(embedEl, app, host);
  }
}

/**
 * Where the frame a card's image is on sits in the image set, and whether the image still waits on that frame rather than holding it. -1 when nothing names an entry of the set.
 *
 * The image's frame record names the entry whatever its `src` reads — a raw URL in serialized form, or, while a scrub or Slide step waits on a download, the previous frame's source or none at all. Read from the card's own element, never the clone: the record is keyed by element. Only an image whose record names no entry of the set — it has none, or the frame it names was spliced out as broken, which leaves an image still waiting on it holding the frame before — falls back to matching its `src`, as the getter serializes it or as the attribute reads back.
 */
function locateCardFrame(
  embedEl: HTMLElement,
  imageSet: readonly string[]
): { index: number; awaited: boolean } {
  const cardImg = currentEmbedImage(embedEl);
  if (!cardImg) return { index: -1, awaited: false };
  const raw = frameRaw(cardImg);
  const recordedIndex = raw === undefined ? -1 : imageSet.indexOf(raw);
  if (raw !== undefined && recordedIndex >= 0) {
    return { index: recordedIndex, awaited: awaitsFrame(cardImg, raw) };
  }
  const src = cardImg.src;
  const rawSrc = cardImg.getAttribute('src') ?? '';
  const index = imageSet.findIndex((u) => u === src || u === rawSrc);
  return { index, awaited: false };
}

/** Builds the clone the image viewer shows, every part of it hidden for the open to reveal and its titlebar left without a name. Null when the clone holds no image. */
function buildViewerClone(embedEl: HTMLElement): ViewerElements | null {
  // Clone the embed element for viewing (original stays on card)
  const cloneEl = embedEl.cloneNode(true) as HTMLElement;
  cloneEl.classList.add('is-zoomed');
  // Lets Native interface hide its buttons over the image viewer as it does over the native one. Every property Obsidian's `.lightbox` rule sets is outranked by the clone's own `.dynamic-views-image-embed.is-zoomed` rule, and no Obsidian rule targets `is-closing`.
  cloneEl.classList.add(NATIVE_OVERLAY_CLASS);
  // Obsidian stamps `mobile-tap` on the pressed card element and clears it from that element alone, so a clone taken mid-press would keep it for good
  cloneEl.classList.remove('mobile-tap');
  // The dim gets its own element so the open and close animations can fade it independently of the image they transform. Appended rather than prepended: its `z-index: -1` decides the paint order inside the clone's own stacking context, so DOM order is irrelevant.
  const backdropEl = cloneEl.createDiv(VIEWER_BACKDROP_CLASS);
  backdropEl.classList.add(VIEWER_HIDDEN_CLASS);

  const imgEl = currentEmbedImage(cloneEl);
  if (!imgEl) return null;

  // The attribute comes from a frame a swipe slid in; the image viewer swaps its one image in place on every step, which `async` would paint blank for the decode, while with no attribute Blink keeps the previous picture until the new one is decoded
  imgEl.removeAttribute('decoding');

  // The clone inherits the card element's src attribute and its pending class but none of its listeners: without a step-down of its own, a YouTube stand-in it loads would never move on, and a real rung it loads would stay hidden
  watchFrameStepDown(imgEl);
  // A real rung's width proves it even before the clone's own load, which the card element may not have heard yet either
  endRungPendingIfReal(imgEl);
  // The card element's time limit fires on the card element alone: the clone's own request of a rung still running gets its own, so an unreachable host ends the open's wait through its error bail
  armRungTimeout(imgEl);

  // Remove the multi-image frame the clone does not show (prevents duplicate display)
  const cloneRoles = roleElements(cloneEl);
  if (cloneRoles) {
    const unshown =
      cloneRoles.currImg === imgEl ? cloneRoles.nextImg : cloneRoles.currImg;
    unshown.remove();
  }

  // The inset media box, native's `.lightbox-media` and `.media-wrapper` in one: the clone's safe-area padding insets it, so the image centers where native's does, and the gestures listen on it and measure it
  const mediaEl = cloneEl.createDiv(VIEWER_MEDIA_CLASS);
  mediaEl.appendChild(imgEl);

  // Hidden from the moment the clone is built, not from the moment the image loads: applying it after load would leave the backdrop fully opaque for the whole load window and then jump
  imgEl.classList.add(VIEWER_MEASURING_CLASS);

  // Overlay chrome — mirrors the native image viewer's titlebar and close button
  const titlebarEl = cloneEl.createDiv(VIEWER_TITLEBAR_CLASS);
  titlebarEl.classList.add(VIEWER_HIDDEN_CLASS);
  const titlebarTextEl = titlebarEl.createDiv(VIEWER_TITLEBAR_TEXT_CLASS);
  // No aria-label — Obsidian derives tooltips from it, and the native close button has none. `tappable` is Obsidian's style-free opt-in to its mobile tap recognizer, which then sets `mobile-tap` on press, the class the press dim reads.
  const closeEl = cloneEl.createDiv({
    cls: [VIEWER_CLOSE_CLASS, 'tappable'],
  });
  setIcon(closeEl, 'x');

  return {
    cloneEl,
    imgEl,
    mediaEl,
    backdropEl,
    titlebarEl,
    titlebarTextEl,
    closeEl,
  };
}

/** How long (ms) a media-box click stays ignored after a multi-touch gesture's last finger lifts, so the click the release synthesizes does not dismiss. The plugin's own choice, measured neither on native nor on a device. */
const VIEWER_PINCH_CLICK_GUARD_MS = 50;

/** Binds the clone's touch, context menu and click input on one controller, which a single member of the session's cleanups aborts — save the focus and hover listeners, which outlive stage 1: the hover tracker records the cursor through the close animation for stage 3's restore. */
function bindViewerInput(
  ctx: ViewerContext,
  close: () => void,
  isMobile: boolean
): void {
  const { session, imgEl, mediaEl, closeEl } = ctx;
  const { clone: cloneEl, original: embedEl } = session;

  // Track multi-touch gesture state to prevent pinch from triggering close
  let gestureInProgress = false;
  let gestureTimeoutId: number | null = null;

  const clearGestureTimeout = () => {
    if (gestureTimeoutId !== null) {
      window.clearTimeout(gestureTimeoutId);
      gestureTimeoutId = null;
    }
  };

  // Registered before any binding, so a setup that throws part-way still removes the ones that went on
  const inputController = new AbortController();
  const { signal } = inputController;
  session.cleanups.push(() => {
    inputController.abort();
    clearGestureTimeout();
  });

  // No sidebar-swipe opt-out (`data-ignore-swipe`) and no touch intercept: Obsidian's swipe recognizer listens on workspace containers inside `.app-container` (Obsidian 1.14.2), so it never sees a touch on a clone attached to `body`.
  if (isMobile) {
    // Obsidian runs its own long-press recognizer on the document: it stamps `mobile-tap` on the pressed element, and roughly 800ms later synthesizes a `contextmenu` and fires a 200ms haptic. Traced on an iPhone; the native image viewer never buzzes, so this is ours to suppress. The image viewer's `contextmenu` handler cannot help — the haptic hangs off Obsidian's timer, not off whether the event is canceled — so the press has to be hidden from the recognizer instead. Stopping propagation at the clone keeps the gesture backend, whose listeners sit on the clone and below it and therefore still run, and blinds only what is above.
    cloneEl.addEventListener(
      'touchstart',
      (e: TouchEvent) => e.stopPropagation(),
      { passive: true, signal }
    );
  }

  // Keeps every context menu off the image — the platform's own through preventDefault, and a document-level image menu another plugin binds through stopPropagation, as the trigger does for clicks. A divergence from native, which binds no contextmenu handler to its own image (Obsidian 1.14.2).
  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  imgEl.addEventListener('contextmenu', onContextMenu, { signal });

  const onTouchStart = (e: TouchEvent) => {
    if (e.touches.length > 1) {
      gestureInProgress = true;
      clearGestureTimeout();
    }
  };
  const onTouchEnd = (e: TouchEvent) => {
    if (e.touches.length === 0 && gestureInProgress) {
      clearGestureTimeout();
      // Held a moment past the last lift, so a click the release synthesizes does not dismiss
      gestureTimeoutId = window.setTimeout(() => {
        gestureInProgress = false;
        gestureTimeoutId = null;
      }, VIEWER_PINCH_CLICK_GUARD_MS);
    }
  };

  // No platform gate: the gestures take touch wherever it arrives, a desktop touchscreen included, so a pinch's release must not dismiss there either
  cloneEl.addEventListener('touchstart', onTouchStart, {
    passive: true,
    signal,
  });
  cloneEl.addEventListener('touchend', onTouchEnd, { passive: true, signal });
  // A multi-touch gesture the system takes away (a palm, an edge back gesture) ends in touchcancel, and without it the guard would hold for good, leaving every later media-box click dead
  cloneEl.addEventListener('touchcancel', onTouchEnd, {
    passive: true,
    signal,
  });

  // A click on the media box that misses the image closes, as a click on native's media box does. A click in the safe-area padding lands on the clone and does nothing, also as in native; on the desktop the insets are 0 and the media box covers the whole clone. No guard against the opening click is needed: it was dispatched to the card's embed, whose trigger stops its propagation, and the clone is not on its path.
  const onOverlayClick = (e: MouseEvent) => {
    // Ignore clicks during or immediately after a multi-touch gesture
    if (gestureInProgress) return;
    if (e.target === mediaEl) {
      close();
    }
  };
  cloneEl.addEventListener('click', onOverlayClick, { signal });

  // stopPropagation keeps the click off the overlay-dismiss path
  const onCloseClick = (e: MouseEvent) => {
    e.stopPropagation();
    close();
  };
  closeEl.addEventListener('click', onCloseClick, { signal });

  // No drag-out listener. The overlay covers the whole window, so there is nowhere in the vault for a drag started on it to land; the image is held inert by `draggable = false` in the gesture backend instead.

  // Re-focuses the clone after a tab switch, capture phase. Nothing swallows the event: the pan handler calls no preventDefault, and no document-level listener acts on a body-level clone — text-selection.ts bails when the target has no ancestor card.
  cloneEl.addEventListener(
    'pointerdown',
    () => cloneEl.focus({ preventScroll: true }),
    true
  );

  // Track the hovering pointer over the overlay so closeImageViewer can resume where it rests — scrubbing a multi-image cover or thumbnail, and the card's hover. Hover pointers only: a mouse, a trackpad, or a Pencil in range. Not mousemove, whose events carry no pointerType, so WebKit's compatibility events from a Pencil and a finger look alike. pointerover too, so a Pencil already hovering where the overlay opens is recorded before it moves.
  // One position for the whole session, updated in place, so a move allocates nothing
  const hoverCursor = { x: 0, y: 0 };
  const trackHoverPointer = (e: PointerEvent): void => {
    if (!isHoverPointer(e)) return;
    hoverCursor.x = e.clientX;
    hoverCursor.y = e.clientY;
    // Set only when the entry is not this object: missing after a hover leave, or still the opening click's seed
    if (viewerCursorPositions.get(embedEl) !== hoverCursor) {
      viewerCursorPositions.set(embedEl, hoverCursor);
    }
  };
  cloneEl.addEventListener('pointerover', trackHoverPointer);
  cloneEl.addEventListener('pointermove', trackHoverPointer);
  // A hover pointer leaving the overlay has left the card as well: a mouse leaving the window, or a Pencil lifted out of hover range, which WebKit reports as a pen pointerleave. A Pencil tap fires one too, but the Pencil's hover moves resume straight after and record the position again.
  cloneEl.addEventListener('pointerleave', (e: PointerEvent) => {
    if (isHoverPointer(e)) viewerCursorPositions.delete(embedEl);
  });
}

function openImageViewer(
  embedEl: HTMLElement,
  app: App,
  host: ViewerHost
): void {
  // Validate embed has an image before proceeding
  const sourceImg = embedEl.querySelector('img');
  if (!sourceImg) {
    console.warn('Cannot open image viewer - no img element found');
    abandonViewerOpen(embedEl);
    return;
  }

  const viewerDoc = embedEl.ownerDocument;

  // Close other open image viewers (copied to avoid mutation during iteration)
  // Don't restore hover intent — mouse is on the new card, not the old one
  // Never animated: the image viewer being replaced would fly back to a card the pointer has already left, behind the one taking its place
  for (const other of Array.from(host.sessions.values())) {
    closeImageViewer(other, { preempted: true, animate: false });
  }

  // Locate the opened image within the card's navigable set, from the card image's frame record. Snapshot here rather than at registration: the renderer splices broken URLs out of its array as validation discovers them, so taking the copy at open both freezes indices for this image viewer's lifetime and reflects every removal made up to this point.
  const preloadState = viewerPreloadStates.get(embedEl);
  const imageSet = preloadState?.imageUrls.slice();
  const cardFrame = imageSet
    ? locateCardFrame(embedEl, imageSet)
    : { index: -1, awaited: false };
  const foundIndex = cardFrame.index;
  // A frame the card's image waits on is the frame the card is on, whatever its src still names
  const awaitedIndex = cardFrame.awaited ? foundIndex : -1;

  const elements = buildViewerClone(embedEl);
  if (!elements) {
    console.warn('Cannot open image viewer - cloned img element missing');
    abandonViewerOpen(embedEl);
    return;
  }
  const {
    cloneEl,
    imgEl,
    mediaEl,
    backdropEl,
    titlebarEl,
    titlebarTextEl,
    closeEl,
  } = elements;

  // The opened frame's set entry: the image's raw URL by construction, where `imgEl.src` reads back serialized and, on an image waiting on a frame, names the previous frame. The fallback only serves cards with no navigable set.
  const openingRawUrl =
    foundIndex >= 0 && imageSet ? imageSet[foundIndex] : imgEl.src;

  // Resolve the titlebar name from the set entry, since an image waiting on a frame still carries the previous frame's source
  const displayName =
    imgEl.title || imgEl.alt || getImageDisplayName(openingRawUrl);

  if (awaitedIndex >= 0) {
    // Emptied before the clone mounts: the frame the card left must never paint, and the image stays hidden until the awaited frame's own source, which the frame scheduler supplies once setup succeeds, has loaded. Removed rather than set empty, which fires an error of its own.
    imgEl.removeAttribute('src');
  }
  titlebarTextEl.setText(displayName);

  // Obsidian's mobile app, phone or tablet — not an input type, which the gestures route by pointer type instead. It gates only what the mobile app itself does differently: its long-press recognizer, and the visual-viewport settle before the open animation.
  const isMobile = Platform.isMobile;

  const session = createSession(host, elements, embedEl);

  // Wrap ALL setup in try-catch to prevent orphaned clone on error
  try {
    // Always `body`, always full screen — Obsidian's own native image viewer has no in-pane mode either, and a leaf-mounted overlay would need leaf geometry, a header inset and a ResizeObserver.
    viewerDoc.body.appendChild(cloneEl);

    // No modal handling: the native image viewer stays open behind a modal and neither affects the other, and none is needed. Obsidian's `.modal-container` carries `z-index: var(--layer-modal)` — the same variable the image viewer reads — and is appended to `body` after it, so a modal opened over an open image viewer already paints on top by DOM order.

    // Assigned below, once the open chain is wired; the swipe callback reads it at call time
    let viewerNavigator: ViewerNavigator | null = null;

    // Attachment is deferred to the open animation's completion, or to the `load` of a picture the open waits on: a gesture writes `imgEl.style.transform`, which the running animation outranks, so anything the user did mid-animation would be swallowed and then jump, and a picture not yet complete has nothing on screen to pan
    const gestures = setupImageViewerGestures({
      imgEl,
      container: cloneEl,
      mediaEl,
      chrome: { backdropEl, closeEl },
      // A committed drag-down dismiss or pinch-to-close has already animated the clone off screen by the time this runs, so the FLIP shrink-back must not play on top of it — hence `animate: false`
      onDismiss: () => closeImageViewer(session, { animate: false }),
      // An image viewer opened on a single image passes nothing, so its swipes spring back without building a slide.
      onSwipeNavigate:
        imageSet && imageSet.length > 1
          ? (direction) => viewerNavigator?.step?.(direction) ?? false
          : undefined,
    });
    session.gestures = gestures;
    session.cleanups.push(gestures.cleanup);

    const ctx: ViewerContext = {
      session,
      // Frames, listeners and style reads come from the clone's own window, but every timer here runs on the main window's: a popout's timers die with it
      cloneWin: getOwnerWindow(cloneEl),
      imgEl,
      mediaEl,
      backdropEl,
      titlebarEl,
      titlebarTextEl,
      closeEl,
      gestures,
    };

    bindViewerInput(ctx, () => closeImageViewer(session), isMobile);

    const open = createOpenAnimation(ctx, isMobile);
    open.begin(awaitedIndex >= 0);

    viewerNavigator = createViewerNavigator(ctx, open, preloadState, imageSet, {
      index: foundIndex < 0 ? 0 : foundIndex,
      awaitedIndex,
      rawUrl: openingRawUrl,
    });
    viewerNavigator.probeOpeningFrame();

    const keys = createViewerKeyScope(app, ctx.cloneWin, {
      step: viewerNavigator.step,
      resetZoom: gestures.resetZoom,
      zoomByStep: gestures.zoomByStep,
      close: () => closeImageViewer(session),
    });
    session.cleanups.push(() => {
      keys.release();
      viewerNavigator?.abort();
    });

    // Focused on every platform, as native focuses its own element on open. Keys then reach the clone rather than the card, whose keydown listener (shared-renderer.ts) never sees them and whose scope is popped on blur, and the card shows no `:focus-visible` ring while the image viewer is up. The capture-phase pointerdown `bindViewerInput` binds re-focuses after tab switches.
    cloneEl.setAttribute('tabindex', '-1');
    cloneEl.focus({ preventScroll: true });

    // Pushed after the focus above so the card's own blur-driven `popScope` (shared-renderer.ts) has already unwound its scope first
    keys.push();

    // Back closes the image viewer, as it closes the native image viewer. A back during the close animation still reaches this entry, which stays until stage 3; it is swallowed there rather than cutting the animation short.
    session.historyRelease = registerHistoryBack(app, () => {
      if (!cloneEl.dataset.closing) {
        closeImageViewer(session);
      }
    });

    // Opening takes the preload slot with the opened frame as focus, so the set warms outward from it. Claimed only here, once setup has succeeded, so no failed open claims — whether it fails at an early bail or in the setup `catch`. A frame the card waits on is fetched through that same claim, since the clone has no source for it. Any other claim's result is discarded, because the clone already carries the opened frame's source, taken from the card, and finishes downloading it itself when the file is not yet complete.
    viewerNavigator.claimOpening();

    // Registered only once everything above has succeeded, the claim included: a throw from it reaches the `catch`, which removes the clone, and an entry left pointing at that clone would take the next click on this embed for a close
    registerSession(session);
  } catch (error) {
    console.error('Failed to setup image viewer', error);
    // Unwinds whatever setup reached — any member may be partial or absent — and leaves the session unregistered
    disposeSession(session);
    abandonViewerOpen(embedEl);
  }
}
