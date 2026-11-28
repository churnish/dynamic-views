/**
 * Cover hover zoom for multi-image covers in both modes: only the frame on screen when a hover starts zooms, and a frame change drops the zoom without easing out of it.
 */

import { isHoverPointer } from '../hover-and-touch';

/** Strip hover-zoom eligibility from every frame in an embed. */
export function clearHoverZoomEligibility(imageEmbed: HTMLElement): void {
  imageEmbed
    .querySelectorAll('.multi-image-frame')
    .forEach((img) => img.classList.remove('hover-zoom-eligible'));
}

/**
 * Drop hover zoom without easing out of it.
 *
 * The <img> is reused across scrub frame swaps, so letting the scale transition
 * run would play a 140ms zoom-out over the frame the pointer just moved to.
 * `zoom-cancel` suppresses the scale transition for the recalc that lands the
 * scale back at 1; the next mouseenter clears it so a fresh hover animates
 * normally. Add before removing eligibility so an interleaved recalc cannot
 * catch the element mid-state.
 */
export function cancelHoverZoom(imageEmbed: HTMLElement): void {
  imageEmbed.querySelectorAll('.multi-image-frame').forEach((img) => {
    img.classList.add('zoom-cancel');
    img.classList.remove('hover-zoom-eligible');
  });
}

/**
 * Setup hover zoom eligibility tracking for multi-image covers
 * Only the image visible when hover starts gets zoom effect
 * Returns a function to call after slide animation completes to clear old image's class
 */
export function setupHoverZoomEligibility(
  hoverTarget: HTMLElement,
  imageEmbed: HTMLElement,
  signal: AbortSignal
): () => void {
  // Pointer events, not mouse events: WebKit synthesises a mouseleave/mouseenter
  // pair from a finger tap, so on a tablet with a trackpad a tap under a resting
  // pointer revoked eligibility and re-granted it, replaying the zoom on every
  // tap. pointerType is the only thing that distinguishes the two, and every
  // other hover path in the plugin already filters on it.
  hoverTarget.addEventListener(
    'pointerenter',
    (e) => {
      if (!isHoverPointer(e)) return;
      // Removing the image viewer overlay fires a genuine pointerenter on the card even
      // though the pointer never left it, so re-arming here would clear
      // zoom-cancel and animate the zoom back in on every image viewer close. The
      // state the card had before the image viewer opened is the one to keep — the
      // mouseleave guard below preserves it.
      //
      // Consumed rather than timed out: the re-entry fires on the user's next
      // physical mouse move, which is unbounded (close with Escape, pause, then
      // move). A time-based flag such as viewerDismissing expires first and the
      // zoom replays anyway.
      const enteredCard = hoverTarget.closest<HTMLElement>('.card');
      if (enteredCard?.dataset.zoomResume) {
        delete enteredCard.dataset.zoomResume;
        return;
      }
      const currImg = imageEmbed.querySelector('.multi-image-frame-current');
      imageEmbed
        .querySelectorAll('.multi-image-frame')
        .forEach((img) => img.classList.remove('zoom-cancel'));
      currImg?.classList.add('hover-zoom-eligible');
    },
    { signal }
  );
  hoverTarget.addEventListener(
    'pointerleave',
    (e) => {
      if (!isHoverPointer(e)) return;
      // The image viewer overlay's pointer-events fire pointerleave on the card while it
      // is open. Dropping eligibility here would replay the zoom-in when the
      // image viewer closes and the pointer lands back on the card — the card never
      // stopped being hovered. Mirrors the same guard on the card's hover-intent
      // leave callback in shared-renderer.ts.
      const leftCard = hoverTarget.closest<HTMLElement>('.card');
      if (leftCard?.classList.contains('viewer-active')) return;
      // A genuine leave ends the hover session, so any unconsumed resume marker
      // is stale — drop it or the next real hover would skip its zoom.
      delete leftCard?.dataset.zoomResume;
      clearHoverZoomEligibility(imageEmbed);
    },
    { signal }
  );

  // Return function to clear class from old image after animation (the element that just became .multi-image-frame-next still has the class)
  return () => {
    const nextImg = imageEmbed.querySelector('.multi-image-frame-next');
    nextImg?.classList.remove('hover-zoom-eligible');
  };
}
