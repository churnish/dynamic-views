/**
 * The image viewer's keys: one catch-all keymap `Scope` carrying arrows, Escape, Space and `=`/`-`, and the window listener for the Space release that closes.
 *
 * See docs/arch/image-viewer.md.
 */

import { Scope, type App, type KeymapContext } from 'obsidian';

/** What the image viewer's keys drive. */
export interface ViewerKeyActions {
  /** Steps the image set; null on a single-image set, where the arrows reset zoom instead. */
  step: ((direction: 1 | -1) => boolean) | null;
  resetZoom: () => void;
  zoomByStep: (direction: 1 | -1) => void;
  close: () => void;
}

/** One image viewer's keymap scope and Space release listener, pushed and released as one. */
export interface ViewerKeyScope {
  /** Pushes the scope and adds the Space release listener. */
  push: () => void;
  /** Pops the scope and removes the Space release listener. */
  release: () => void;
}

/**
 * Keyboard runs through Obsidian's keymap stack rather than a document listener, because a document listener cannot win against a modal. Obsidian's own keydown listener is capture-phase on `window` (`getEventListeners(window)` lists it), and the capture path reaches Window before Document whatever the registration order, so every document listener is downstream by construction. Escape closes a modal synchronously, and on desktop `.modal-container` is detached in the same tick, so by the time a document handler runs there is no modal left to detect. Checking keymap state instead is no better: the modal's scope is already popped by then.
 *
 * A Scope removes the question. An open modal's `scope` sits on top of the keymap stack with no parent, and a key reaches only the top scope and its parents, so while a modal is up the image viewer's scope is never consulted at all — the first Escape closes the modal, the second reaches the image viewer. Registered as a catch-all, the shape the hotkey catch-all on `app.scope` has too: an entry bound to a specific key swallows that key even when the callback declines. Returning `false` makes Obsidian's window listener preventDefault + stopPropagation, which also keeps the event off the card's own handler.
 *
 * The catch-all hands every key to `app.scope` first. Native listens on its own element, downstream of Obsidian's window keymap, so a matching hotkey always runs before it — Cmd+Alt+→ runs `app:go-forward` rather than stepping the image. `app.scope` is the keymap root and holds the hotkey catch-all, and this scope is parentless, so a key neither claims is not offered to the root twice.
 *
 * Observed in Obsidian 1.14.2.
 */
export function createViewerKeyScope(
  app: App,
  cloneWin: Window,
  actions: ViewerKeyActions
): ViewerKeyScope {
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
        // Native steps to that same image on a one-image set, which resets its zoom and pan
        if (actions.step) actions.step(e.key === 'ArrowRight' ? 1 : -1);
        else actions.resetZoom();
        return false;
      }

      if (e.key === 'Escape') {
        actions.close();
        return false;
      }

      // Consumed either way, or Space would scroll the pane or re-activate the card underneath. Only a fresh press arms: the repeats of a Space held since before the image viewer opened would otherwise close it on their release.
      if (e.key === ' ') {
        if (!e.repeat) spaceArmed = true;
        return false;
      }

      if (e.key === '=' || e.key === '-') {
        actions.zoomByStep(e.key === '=' ? 1 : -1);
        return false;
      }

      return undefined;
    }
  );

  // The Space release that closes, armed by the keydown above. On the window, capture phase, so the release is seen wherever focus sits by then.
  const onSpaceKeyUp = (e: KeyboardEvent): void => {
    if (e.key !== ' ' || !spaceArmed) return;
    spaceArmed = false;
    actions.close();
  };

  return {
    push: () => {
      app.keymap.pushScope(viewerScope);
      cloneWin.addEventListener('keyup', onSpaceKeyUp, true);
    },
    release: () => {
      // A second `Keymap.popScope` of the same scope does nothing (Obsidian 1.14.2), so the release running at both a close's stage 1 and its stage 3 is safe
      app.keymap.popScope(viewerScope);
      cloneWin.removeEventListener('keyup', onSpaceKeyUp, true);
    },
  };
}
