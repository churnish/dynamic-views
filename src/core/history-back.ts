/**
 * Lets a back press close the image viewer, as it closes the native image viewer.
 *
 * Obsidian's history stack is module-private, so the only way onto it is an object Obsidian pushes itself: `PopoverSuggest.open` and `close` push and pop on `activeWindow`'s stack, and `onHistoryBack` is the public `HistoryHandler` hook a back press calls on the top entry.
 *
 * The entry is pinned to the MAIN window's stack. Every back feeder reachable while the image viewer is open reads that stack — Android's back gesture, the main window's mouse buttons, Electron's `swipe` and `app-command`, and a leaf popout's `history.back` and `mousedown`, which the popout forwards to the main window (measured). Native pushes on `activeWindow` instead, so its image viewer ignores back in a focused popout; this is a deliberate improvement.
 */

import { PopoverSuggest, type App, type HistoryHandler } from 'obsidian';

/** A popover that never draws: only its place on the history stack is used. */
class HistoryBackEntry extends PopoverSuggest<never> implements HistoryHandler {
  private readonly onBack: () => void;

  constructor(app: App, onBack: () => void) {
    super(app);
    this.onBack = onBack;
  }

  renderSuggestion(): void {
    // Required by the abstract API; nothing is ever suggested
  }

  selectSuggestion(): void {
    // Required by the abstract API; nothing is ever suggested
  }

  // No `onHistoryForward`, so a forward press is swallowed while the image viewer is open, as the native image viewer swallows it
  onHistoryBack(): void {
    this.onBack();
  }

  // PopoverSuggest's internal DOM hooks (undocumented API): `open()` calls `attachDom()` and `close()` calls `detachDom()`. Overridden so `open` does not append an empty `.suggestion-container` to the body.
  attachDom(): void {
    // Nothing to draw
  }

  detachDom(): void {
    // Nothing was drawn
  }
}

/**
 * Pushes a history entry whose back press runs `onBack`, and returns its release. The entry stays until the release runs, so every back press in between is consumed by it.
 */
export function registerHistoryBack(app: App, onBack: () => void): () => void {
  const entry = new HistoryBackEntry(app, onBack);
  // The property form: a bare `activeWindow = …` fails `no-global-assign` and throws under jsdom, where the global is undefined. Plugin code runs in the main window's realm, so `window` is the main window, and at runtime `window.activeWindow` is the very global `open` reads.
  const previous = window.activeWindow;
  window.activeWindow = window;
  try {
    entry.open();
  } finally {
    window.activeWindow = previous;
  }
  // `open` also pushes the entry's own keymap scope, whose Escape, arrow, Home/End, PageUp/PageDown, Ctrl+P/N and Enter bindings would shadow the image viewer's keys. `popScope` resolves the stack through the scope's own window, so it removes it from the main window's stack even after the restore above.
  app.keymap.popScope(entry.scope);
  return () => entry.close();
}
