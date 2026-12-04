/**
 * The image viewer's navigation: arrow and swipe steps through the card's navigable image set, the open's own fetch of the frame it opens on, and the YouTube full-resolution upgrade every index change runs.
 *
 * See docs/arch/image-viewer.md.
 */

import { getImageDisplayName } from './image';
import { brokenImageUrls, markImageBroken } from './image-loader';
import { assignFrame } from './multi-image/frame-state';
import {
  focusFrame,
  showFrameUnclaimed,
  type PreloadState,
} from './multi-image/preload';
import { getNextImageIndex } from './multi-image/steps';
import {
  getVideoIdFromThumbnailUrl,
  resolveYouTubeThumbnail,
} from './youtube-preview';
import type { OpenAnimation } from './image-viewer-open';
import {
  VIEWER_LOADING_CLASS,
  VIEWER_MEASURING_CLASS,
} from './image-viewer-pose';
import type { ViewerContext } from './image-viewer-session';

/** One image viewer's navigation through its image set. */
export interface ViewerNavigator {
  /** null on a single-image set, or with no preload state. */
  step: ((direction: 1 | -1) => boolean) | null;
  /** The open's own fetch: the awaited frame through the claim, else the claim on the opened frame. */
  claimOpening: () => void;
  /** The YouTube full-resolution probe of the frame the image viewer opened on, unless that frame is awaited, whose probe runs once its source is applied. */
  probeOpeningFrame: () => void;
  /** Drops the navigation step in flight, its listeners included, and the full-resolution swap's load hook. */
  abort: () => void;
}

/** Where the image viewer opens in its image set. */
interface OpeningFrame {
  /** The index the image viewer starts on: the located frame, or 0 when nothing names an entry. */
  index: number;
  /** The located index when the card's image waits on that frame, else -1. */
  awaitedIndex: number;
  /** The opened frame's raw URL: its set entry, or the clone's `src` for a card with no set. */
  rawUrl: string;
}

export function createViewerNavigator(
  ctx: ViewerContext,
  open: OpenAnimation,
  preloadState: PreloadState | undefined,
  imageSet: string[] | undefined,
  located: OpeningFrame
): ViewerNavigator {
  const { session, imgEl, titlebarTextEl, gestures } = ctx;
  const cloneEl = session.clone;
  const { awaitedIndex } = located;
  let currentIndex = located.index;

  // The frame's set entry, kept across navigation. The titlebar and the YouTube upgrade need the entry itself, and `imgEl.src` is not it: the getter reads a raw URL back serialized, and an image waiting on a frame still carries the previous frame's source. The located entry is that image's raw URL by construction; the fallback only serves cards with no navigable set.
  let currentRawUrl = located.rawUrl;
  // The full-resolution swap's load hook, on a controller of its own so a later swap and the close drop it
  let upgradeLoad: AbortController | null = null;

  /**
   * Swap a card's YouTube thumbnail for its full-resolution rung.
   *
   * Cards deliberately fetch the smallest rung that covers their own display size, so opening one would otherwise fill the screen with an image as narrow as 320px. The image viewer has no video ID to work from — the card only ever holds the thumbnail URL — hence the reverse parse. Omitting a target width asks for the maxres-first ladder.
   *
   * Necessarily late: the open path is synchronous and the probe is a network round trip, so by the time it answers the image viewer may be closing, closed, torn down in bulk, or navigated away from this image. Each of those is a separate guard, and none of them subsumes the others.
   */
  const upgradeYouTubeResolution = (rawUrl: string): void => {
    const videoId = getVideoIdFromThumbnailUrl(rawUrl);
    if (!videoId) return;
    const indexAtStart = currentIndex;
    void resolveYouTubeThumbnail(videoId).then((result) => {
      if (result.kind !== 'found' || result.url === rawUrl) return;
      const fullUrl = result.url;
      // A closing clone stays connected through its close animation, where a swap would change the picture mid-shrink and start a download for a clone about to go
      if (!imgEl.isConnected || cloneEl.dataset.closing) return; // Closing, closed, or removed by cleanupAllViewers
      if (currentIndex !== indexAtStart) return; // Navigated away
      if (currentRawUrl !== rawUrl) return; // Superseded by a later swap
      imgEl.src = fullUrl;
      // Recorded so a later probe for this frame can tell it has been superseded. The titlebar deliberately keeps the name it opened with: it is a label, not an address, and rewriting it mid-view to a different rung is visible noise.
      currentRawUrl = fullUrl;
      // The swap can leave the picture incomplete across the open's one attach call, which then refuses, and on the opened frame nothing else asks again: a reopen whose memoized answer lands before the open's first frame, with the full resolution in the HTTP cache but not in memory (measured on desktop)
      upgradeLoad?.abort();
      const swapLoad = new AbortController();
      upgradeLoad = swapLoad;
      imgEl.addEventListener(
        'load',
        () => {
          // An open still running attaches the gestures from its own finish, and an attach before then would write transforms the animation swallows
          if (
            imgEl.classList.contains(VIEWER_MEASURING_CLASS) ||
            session.openAnimation
          ) {
            return;
          }
          gestures.ensureGestures();
        },
        { once: true, signal: swapLoad.signal }
      );
    });
  };

  // Arrow keys and swipes step through the card's navigable image set, and the image viewer index is independent — the card underneath never advances. No platform gate, as in native: a device without a keyboard cannot send an arrow key in the first place. Deliberately NOT gated on Platform.hasPhysicalKeyboard, which would leave arrow navigation and the Escape close dead on tablets: Obsidian 1.14.2 sets it on mobile only once, at startup, so a keyboard attached later never counts.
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
     * Shows the frame at `index` through the frame scheduler: `focusFrame` with the claim, then the frame's raw URL at once when it is ready, or once its download settles — a retry past it when broken, its raw URL when a worker is fetching it or after a transient failure. Either way, the picture shows only once its file is complete.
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
        open.showLoadedPicture();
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
        // Kept here, after the source is applied, so the order holds: the frame's source first, then the full-resolution probe.
        upgradeYouTubeResolution(url);
      };

      gestures.resetZoom();
      currentRawUrl = url;
      // title/alt belong to the initially embedded image — never reapply them. The open's own frame keeps the name the open resolved for it.
      if (!opening) titlebarTextEl.setText(getImageDisplayName(url));

      if (attempts === 0) {
        // The one focusFrame call this step makes, and for the open's own frame the open's claim — wraps is true because image viewer navigation always wraps
        const request = focusFrame(preloadState, url, true);
        if ('ready' in request) {
          // Through the frame record, so a YouTube entry starts at its first rung not known missing and steps down as on the card
          assignSource(() => assignFrame(imgEl, url));
        } else {
          // A toggle would read the previous picture's complete, not this pending frame's
          imgEl.classList.add(VIEWER_LOADING_CLASS);
          void request.pending.then((result) => {
            // Applies only while this step is still live — a later step, the close's navStep?.abort(), and teardown all abort it
            if (step.signal.aborted || !imgEl.isConnected) return;
            if (result.kind === 'broken') {
              onNavError();
            } else {
              assignSource(() => showFrameUnclaimed(preloadState, imgEl, url));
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
      open.cancelPending();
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

  return {
    step: stepImage,
    claimOpening: () => {
      if (showAwaitedFrame) {
        showAwaitedFrame();
      } else {
        const openUrl = imageSet?.[currentIndex];
        if (preloadState && openUrl) focusFrame(preloadState, openUrl, true);
      }
    },
    probeOpeningFrame: () => {
      // An awaited frame is probed once its source is applied, as a step's is: probed now, a quick answer would swap in the full resolution only for the frame's own source to overwrite it
      if (awaitedIndex < 0) upgradeYouTubeResolution(currentRawUrl);
    },
    abort: () => {
      navStep?.abort();
      upgradeLoad?.abort();
    },
  };
}
