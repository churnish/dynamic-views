/** Detects the first sign of a genuine user scroll input on an element, so a caller mid-way through its own corrective scrollTop writes can abort rather than fight the user. */

/** Keys that move the scroll position by default when nothing else consumes them. */
export const SCROLL_KEYS = new Set([
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
  'ArrowUp',
  'ArrowDown',
]);

/** Input events only a person produces, the pointer half of what counts as user scroll intent beside SCROLL_KEYS. touchmove catches the drag of a finger already down when a watch starts, which raises no touchstart; pointerdown covers scrollbar drag and middle-click autoscroll, neither of which raises wheel, touchstart or keydown. */
export const USER_SCROLL_INPUT_EVENTS = [
  'wheel',
  'touchstart',
  'touchmove',
  'pointerdown',
] as const;

/** Capture phase, so scrollbar drag, wheel and touch are seen before anything downstream can stop the event, and passive, since none of those listeners calls preventDefault. Not the keydown listener's: it listens in the bubble phase, for the reason its own comment gives. */
const CAPTURE_PASSIVE: AddEventListenerOptions = {
  capture: true,
  passive: true,
};
const CAPTURE: AddEventListenerOptions = { capture: true };

/**
 * Watch `scrollEl` for the first genuine user scroll input and call `onIntent` once, then stop watching.
 *
 * The `scroll` event itself cannot tell a user scroll from a script-driven one — a corrective `scrollTop` write, the compensation applied when a card mounts, and the browser's own `overflow-anchor` adjustment all fire it with nobody at the wheel. Input events are the only signal that is user-only: a wheel turn, a touch, a pointer down, or an unconsumed scroll key always means a person, and a script never dispatches one.
 */
export function watchUserScrollIntent(
  scrollEl: HTMLElement,
  onIntent: () => void
): () => void {
  // The scroller's own document, so a popout's keys are heard: with nothing focused a key targets body, which the scroller never sees
  const doc = scrollEl.ownerDocument;
  const onKeydown = (e: KeyboardEvent) => {
    // Card handlers sit on a descendant and run in the target phase, ahead of this bubble-phase listener, calling preventDefault() on the keys they act on — arrow navigation, Enter/Space to open. Those presses must not read as scroll intent; only a key that reaches here unconsumed is actually about to scroll the page.
    if (e.defaultPrevented || !SCROLL_KEYS.has(e.key)) return;
    // A key aimed at another pane scrolls nothing here; contains rather than an instanceof Node test, which before Obsidian 1.16 is false for a popout's elements (minAppVersion predates 1.16)
    if (e.target !== doc.body && !scrollEl.contains(e.target as Node | null)) {
      return;
    }
    fire();
  };

  function fire(): void {
    dispose();
    onIntent();
  }

  function dispose(): void {
    for (const type of USER_SCROLL_INPUT_EVENTS) {
      scrollEl.removeEventListener(type, fire, CAPTURE);
    }
    doc.removeEventListener('keydown', onKeydown);
  }

  for (const type of USER_SCROLL_INPUT_EVENTS) {
    scrollEl.addEventListener(type, fire, CAPTURE_PASSIVE);
  }
  doc.addEventListener('keydown', onKeydown);

  return dispose;
}
