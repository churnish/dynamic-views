/**
 * A tap in the band over the status bar and the hidden header: the Android header once it is the tap shield, the iOS shield. It reveals the bars unless it stopped a fling.
 */

import { BAND_TAP } from './tuning';

export interface BandTap {
  /** Non-passive `touchend` handler for the band's element, passed unbound. */
  onTouchEnd: (e: TouchEvent) => void;
  noteScrollStep(delta: number, now: number): void;
  cancel(): void;
}

export function createBandTap({
  isHidden,
  reveal,
}: {
  isHidden: () => boolean;
  reveal: () => void;
}): BandTap {
  let flingStepAt = 0;
  let revealTimer: number | null = null;

  const cancel = (): void => {
    if (revealTimer === null) return;
    window.clearTimeout(revealTimer);
    revealTimer = null;
  };

  return {
    onTouchEnd: (e) => {
      if (!isHidden()) return;
      // Captured now: currentTarget is null once dispatch ends, and the eater belongs on the element tapped, not on the header after a shield tap
      const tapped = e.currentTarget;
      // Anything under the band is passing through, so the tap only reveals; this stops the click on the hidden header's title or menu button before either eater below is armed
      e.preventDefault();
      if (Date.now() - flingStepAt < BAND_TAP.flingRecentMs) {
        eatNextClick(tapped);
        return;
      }
      cancel();
      revealTimer = window.setTimeout(() => {
        revealTimer = null;
        if (!isHidden()) return;
        eatNextClick(tapped);
        reveal();
      }, BAND_TAP.revealDelayMs);
    },
    noteScrollStep(delta, now) {
      if (delta <= BAND_TAP.flingStepPx) return;
      flingStepAt = now;
      cancel();
    },
    cancel,
  };
}

/** A prevented `touchend` does not reliably stop the synthesized click on Android WebView. */
function eatNextClick(target: EventTarget | null): void {
  target?.addEventListener(
    'click',
    (e) => {
      e.stopPropagation();
      e.preventDefault();
    },
    { capture: true, once: true }
  );
}
