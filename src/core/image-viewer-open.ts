/**
 * The image viewer's open: the image grows out of the card's rect while the backdrop and titlebar fade in, mirroring the native image viewer — or, over a picture still downloading, the chrome opens at once and the picture appears on its `load`.
 *
 * See docs/arch/image-viewer.md.
 */

import { isThumbnailStandIn } from './youtube-preview';
import {
  computeViewerFlipPose,
  VIEWER_ANIM_FALLBACK_MS,
  VIEWER_ANIM_TIMING,
  VIEWER_FLIP_IDENTITY,
  VIEWER_HIDDEN_CLASS,
  VIEWER_LOADING_CLASS,
  VIEWER_MEASURING_CLASS,
  VIEWER_SETTLE_BACKSTOP_MS,
  VIEWER_SETTLE_MS,
} from './image-viewer-pose';
import type { ViewerContext } from './image-viewer-session';

/** One image viewer's open, from the picture's state at open to its reveal. */
export interface OpenAnimation {
  /** Starts the open for how the picture stands: awaited frame (chrome now, source later), still downloading (chrome now, wait for load/error), loaded (animate), or already failed (reveal). */
  begin: (awaitsFrame: boolean) => void;
  /** Abandons an open that has not shown its picture yet, for a step taken while it waits. */
  cancelPending: () => void;
  /** Shows a picture whose file is complete, in place and unanimated, and attaches its gestures. */
  showLoadedPicture: () => void;
  /** Drops every deferred trigger the open can leave behind. */
  clear: () => void;
}

/** Clears a pending main-window timer, returning the null its handle resets to. */
function clearTimer(id: number | null): null {
  if (id !== null) window.clearTimeout(id);
  return null;
}

/** Builds the open for one image viewer, its cleanup already on the session's cleanups. Every timer here runs on the main window's, never the clone's: a popout's timers die with it. */
export function createOpenAnimation(
  ctx: ViewerContext,
  isMobile: boolean
): OpenAnimation {
  const { session, cloneWin, imgEl, backdropEl, titlebarEl, gestures } = ctx;
  const { clone: cloneEl, original: embedEl } = session;

  const openController = new AbortController();
  let settleTimer: number | null = null;
  let backstopTimer: number | null = null;
  let openFallbackTimer: number | null = null;
  let openFrame = 0;
  let openStarted = false;
  // The open's wait for a picture still downloading, on a controller of its own so its `load` and `error` exits disarm each other. Null whenever no wait is armed, which is how a step tells there is none left to cancel.
  let downloadWait: AbortController | null = null;

  /** Reveals what the open starts hidden: the chrome, and the image's measuring class or the loading class it waits for its download under. Every path that runs the animation, and every path that skips it, must call this — the clone still hit-tests and its keymap scope still swallows keys while invisible, so a missed call leaves the user clicking a layer they cannot see. */
  const clearOpenHiddenState = (): void => {
    backdropEl.classList.remove(VIEWER_HIDDEN_CLASS);
    titlebarEl.classList.remove(VIEWER_HIDDEN_CLASS);
    imgEl.classList.remove(VIEWER_MEASURING_CLASS, VIEWER_LOADING_CLASS);
  };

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
    settleTimer = clearTimer(settleTimer);
    backstopTimer = clearTimer(backstopTimer);
    openFallbackTimer = clearTimer(openFallbackTimer);
    if (openFrame) {
      cloneWin.cancelAnimationFrame(openFrame);
      openFrame = 0;
    }
    session.openAnimation?.cancel();
  };

  session.cleanups.push(clearOpenSchedulers);

  /** Reveal without animating, for every path that cannot measure a source. */
  const revealWithoutAnimation = (): void => {
    clearOpenHiddenState();
    gestures.ensureGestures();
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
    const cardPose = computeViewerFlipPose(embedEl, imgEl, cloneWin);
    if (!cardPose) {
      revealWithoutAnimation();
      return;
    }

    // Open deliberately skips the clip the close animates, so this is not the open/close drift the helper warns about — the scale is still shared, only the crop is dropped. Opening the crop over the full duration reads as a wipe whenever the card's frame and the image's own ratio diverge, and a 149x37 thumbnail over a 1000x1500 portrait is a 6x divergence. Without it the hidden strips appear in the first frame, the pixels the card was already showing never move, and the rest is a uniform grow. The close keeps its clip: trimming into the frame on the way out reads as the image being placed back, not as a wipe.
    imgEl.style.transform = cardPose.transform;

    openFrame = cloneWin.requestAnimationFrame(() => {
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
      session.openAnimation = openAnim;
      // Cleared while the animation masks it, so the `fill: 'none'` revert lands on the end state rather than snapping back to the card's pose
      imgEl.style.removeProperty('transform');
      imgEl.style.removeProperty('clip-path');

      const finishOpen = (): void => {
        if (session.openAnimation === openAnim) {
          session.openAnimation = null;
        }
        openFallbackTimer = clearTimer(openFallbackTimer);
        imgEl.style.removeProperty('transform');
        imgEl.style.removeProperty('clip-path');
        if (!imgEl.isConnected || cloneEl.dataset.closing) return;
        gestures.ensureGestures();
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
  const runOpenWhenSettled = (): void => {
    const runFrame = (): void => {
      openFrame = cloneWin.requestAnimationFrame(() => {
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
      settleTimer = clearTimer(settleTimer);
      backstopTimer = clearTimer(backstopTimer);
      runFrame();
    };

    const armSettle = (): void => {
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(settle, VIEWER_SETTLE_MS);
    };

    armSettle();
    backstopTimer = window.setTimeout(settle, VIEWER_SETTLE_BACKSTOP_MS);
    cloneWin.addEventListener('resize', armSettle, {
      signal: openController.signal,
    });
    cloneWin.visualViewport?.addEventListener('resize', armSettle, {
      signal: openController.signal,
    });
  };

  /** Shows a picture whose file is complete, in place and unanimated, and attaches its gestures — how a stepped-to frame appears when its download lands, and so how the open shows a picture it waited on too. */
  const showLoadedPicture = (): void => {
    imgEl.classList.remove(VIEWER_LOADING_CLASS);
    gestures.ensureGestures();
  };

  /** Opens the chrome at once over a picture not yet complete, faded in exactly as the normal open fades it, and hides the picture under the loading class a stepped-to frame downloads under, so the two look identical. The one divergence from native, which shows nothing until its picture has loaded. */
  const openChromeWhileDownloading = (): void => {
    clearOpenHiddenState();
    imgEl.classList.add(VIEWER_LOADING_CLASS);
    fadeInChrome();
  };

  const begin = (awaitsFrame: boolean): void => {
    // Native holds its picture until `load` (Obsidian 1.14.2) and never paints a partial one on a step; the image viewer matches that, except that it opens the chrome at once
    if (awaitsFrame) {
      // The frame has no source yet: the frame scheduler supplies it once setup succeeds, and the step path shows it once it has loaded
      openChromeWhileDownloading();
    } else if (!imgEl.complete || isThumbnailStandIn(imgEl)) {
      // A YouTube stand-in reads complete at 120 wide before its load, and is no picture to grow out of the card: the step-down takes that load and moves the clone on, so only a real rung's load, or the error of the last rung or of a rung past its time limit, ends the wait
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
      runOpenWhenSettled();
    } else {
      // Complete with no pixels: the image had already failed, so neither `load` nor `error` will fire again and a listener would never reveal it
      runOpenBail();
    }
  };

  return {
    begin,
    cancelPending: cancelPendingOpen,
    showLoadedPicture,
    clear: clearOpenSchedulers,
  };
}
