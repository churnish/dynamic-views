/**
 * Cover hover zoom for multi-image covers in both modes: only the frame on screen when a hover starts zooms, and a frame change drops the zoom without easing out of it.
 */

import { isHoverPointer } from '../hover-and-touch';
import { VIEWER_ACTIVE_CLASS } from '../viewer-dismissal';
import { FRAME_NEXT_CLASS, roleElements } from './frame-state';

/** The frame the hover started on, which the cover zoom rule reads together with the card's `interact-hover`. */
const ELIGIBLE_CLASS = 'hover-zoom-eligible';
/** Suppresses the scale transition, so a dropped zoom lands back at 1 at once (`styles/card/_multi-image.scss`). */
const CANCEL_CLASS = 'zoom-cancel';

/** Strip hover-zoom eligibility from every frame in an embed. */
function clearHoverZoomEligibility(imageEmbed: HTMLElement): void {
  imageEmbed
    .querySelectorAll('.multi-image-frame')
    .forEach((img) => img.classList.remove(ELIGIBLE_CLASS));
}

/**
 * Drop hover zoom without easing out of it.
 *
 * The <img> is reused across scrub frame swaps, so letting the scale transition run would play the `--anim-duration-fast` zoom-out over the frame the pointer just moved to. `zoom-cancel` suppresses the scale transition for the recalc that lands the scale back at 1; the next hover entry clears it so a fresh hover animates normally. Added before eligibility is removed, so an interleaved recalc cannot catch the element mid-state.
 */
function cancelHoverZoom(imageEmbed: HTMLElement): void {
  imageEmbed.querySelectorAll('.multi-image-frame').forEach((img) => {
    img.classList.add(CANCEL_CLASS);
    img.classList.remove(ELIGIBLE_CLASS);
  });
}

/** What a cover's renderer calls into its hover zoom with. */
export interface HoverZoomHandle {
  /** After a slide lands: the element that just took the incoming role still carries the outgoing frame's eligibility. */
  clearOnSlideEnd: () => void;
  /** Drop the zoom for a frame change, once per hover session: the next hover pointer entering the card starts a new one. */
  cancelForFrameChange: () => void;
}

/**
 * Track which frame of a multi-image cover may zoom: only the one on screen when a hover session starts. The card, not the image, is the session boundary — moving between the image and the card's content is an ordinary excursion that must not restart it.
 */
export function setupHoverZoomEligibility(
  hoverTarget: HTMLElement,
  imageEmbed: HTMLElement,
  signal: AbortSignal
): HoverZoomHandle {
  // Whether this hover session already dropped its zoom: a frame change cancels once, and the session's later changes find nothing left to cancel
  let zoomCanceled = false;

  // Pointer events, not mouse events: WebKit synthesizes a mouseleave/mouseenter pair from a finger tap, so on a tablet with a trackpad a tap under a resting pointer revoked eligibility and re-granted it, replaying the zoom on every tap. pointerType is the only thing that distinguishes the two, and every other hover path in the plugin already filters on it.
  hoverTarget.addEventListener(
    'pointerenter',
    (e) => {
      if (!isHoverPointer(e)) return;
      // Removing the image viewer overlay fires a genuine pointerenter on the card even though the pointer never left it, so re-arming here would clear zoom-cancel and animate the zoom back in on every image viewer close. The state the card had before the image viewer opened is the one to keep — the pointerleave guard below preserves it, and the session goes on, so its cancel is not re-armed either.
      // Consumed rather than timed out: the re-entry fires on the user's next physical mouse move, which is unbounded (close with Escape, pause, then move). A time-based flag such as viewerDismissing expires first and the zoom replays anyway.
      const enteredCard = hoverTarget.closest<HTMLElement>('.card');
      if (enteredCard?.dataset.zoomResume) {
        delete enteredCard.dataset.zoomResume;
        return;
      }
      zoomCanceled = false;
      imageEmbed
        .querySelectorAll('.multi-image-frame')
        .forEach((img) => img.classList.remove(CANCEL_CLASS));
      roleElements(imageEmbed)?.currImg.classList.add(ELIGIBLE_CLASS);
    },
    { signal }
  );
  hoverTarget.addEventListener(
    'pointerleave',
    (e) => {
      if (!isHoverPointer(e)) return;
      // The image viewer overlay's pointer-events fire pointerleave on the card while it is open. Dropping eligibility here would replay the zoom-in when the image viewer closes and the pointer lands back on the card — the card never stopped being hovered. Mirrors the same guard on the card hover intent's leave (setupCardHoverIntent in hover-and-touch.ts).
      const leftCard = hoverTarget.closest<HTMLElement>('.card');
      if (leftCard?.classList.contains(VIEWER_ACTIVE_CLASS)) return;
      // A genuine leave ends the hover session, so any unconsumed resume marker is stale — drop it or the next real hover would skip its zoom
      delete leftCard?.dataset.zoomResume;
      clearHoverZoomEligibility(imageEmbed);
    },
    { signal }
  );

  return {
    clearOnSlideEnd: () => {
      imageEmbed
        .querySelector(`.${FRAME_NEXT_CLASS}`)
        ?.classList.remove(ELIGIBLE_CLASS);
    },
    cancelForFrameChange: () => {
      if (zoomCanceled) return;
      zoomCanceled = true;
      cancelHoverZoom(imageEmbed);
    },
  };
}
