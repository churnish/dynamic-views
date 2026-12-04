// The marks an image viewer leaves on its source card. Their own module so hover-and-touch.ts and the multi-image modules can read them without importing image-viewer.ts, which imports both.

/** On the source card while its image viewer is open: the overlay fires `pointerleave` on a card the pointer never left, and every hover exit on the card skips its work while this is set. */
export const VIEWER_ACTIVE_CLASS = 'viewer-active';

// Each card's pending flag timer, so a re-arm restarts the window instead of leaving the earlier timer to end it early
const dismissalTimers = new WeakMap<HTMLElement, number>();

/** Marks `card` as just left by a closing image viewer for `durationMs` from this call, so input that reaches it in that window is read as the dismissal's own. Two readers: setupTouchPress (hover-and-touch.ts), so the dismiss tap is not a press on the card, and the container focusin handler (keyboard-nav/focus-state.ts), so the focus an Escape dismissal hands back does not switch card navigation on. */
export function armViewerDismissal(
  card: HTMLElement,
  durationMs: number
): void {
  card.dataset.viewerDismissing = '1';
  const earlierTimer = dismissalTimers.get(card);
  if (earlierTimer !== undefined) window.clearTimeout(earlierTimer);
  dismissalTimers.set(
    card,
    window.setTimeout(() => {
      dismissalTimers.delete(card);
      delete card.dataset.viewerDismissing;
    }, durationMs)
  );
}

/** Whether `card`'s image viewer closed less than the armed window ago, so input that reaches the card now is the dismissal's own, not aimed at the card. */
export function isViewerDismissing(card: HTMLElement): boolean {
  return card.dataset.viewerDismissing !== undefined;
}
