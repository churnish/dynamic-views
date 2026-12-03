/**
 * When a scroll step hides or shows the bars. Pure: the controller feeds it each step's position and time and acts on the answer.
 */

import { SCROLL_RULES } from './tuning';

export type BarsAction = 'hide' | 'show' | null;

export interface ScrollStepInput {
  top: number;
  now: number;
  hidden: boolean;
  isAndroid: boolean;
  /** The lowest scrollTop a hide may leave the list at. */
  hideFloor: number;
  /** Asked only when a hide would fire, since it reads a computed style. */
  keyboardUp: () => boolean;
}

export interface ScrollStepResult {
  action: BarsAction;
  /** The step's movement, reported on every step, cooldown included. */
  delta: number;
}

export interface ScrollRules {
  step(input: ScrollStepInput): ScrollStepResult;
  /** Takes `top` as the previous position without judging a step: for moves the user did not make. */
  syncTop(top: number): void;
  /** Makes the next step only record its position: after a return to the leaf the previous one is stale, and the view's own scroll restore may move the list after the return. */
  resyncOnNextStep(): void;
  resetRun(): void;
  noteToggle(now: number): void;
}

export function createScrollRules(): ScrollRules {
  let previousTop = 0;
  // Signed: positive while the list runs down, negative while it runs up
  let run = 0;
  let directionChangedAt = 0;
  let toggledAt = 0;
  let resyncPending = false;

  return {
    step({ top, now, hidden, isAndroid, hideFloor, keyboardUp }) {
      if (resyncPending) {
        resyncPending = false;
        previousTop = top;
        return { action: null, delta: 0 };
      }
      const delta = top - previousTop;
      previousTop = top;

      // Ahead of the top zone: an Android hide can leave the list at scrollTop 0, which would show the bars again on the next step
      if (now - toggledAt < SCROLL_RULES.cooldownMs) {
        run = 0;
        return { action: null, delta };
      }

      // iOS widens the zone while hidden and moving up: its hidden band shows the list above scrollTop, which empties near the top
      const topZone =
        !isAndroid && hidden && run < 0 ? hideFloor : SCROLL_RULES.topZonePx;
      if (top <= topZone) {
        // Never on a step down, which would show the bars a hide near the top just hid
        if (!hidden || delta > 0) return { action: null, delta };
        run = 0;
        return { action: 'show', delta };
      }

      if ((run > 0 && delta < 0) || (run < 0 && delta > 0)) {
        run = 0;
        directionChangedAt = now;
      }
      run += delta;

      // iOS only: a fling's end there reverses for a moment, while an Android fling slows in one direction
      const held = isAndroid || now - directionChangedAt >= SCROLL_RULES.holdMs;
      if (!held) return { action: null, delta };

      if (!hidden && run > SCROLL_RULES.hideAfterPx) {
        // A refused hide drops the run too, so the next one needs a full run of its own
        run = 0;
        // The hide's blur would close the soft keyboard of a search the user is typing in; measured: Obsidian's own bars do not hide while it is up
        const refused = top < hideFloor || keyboardUp();
        return { action: refused ? null : 'hide', delta };
      }
      if (hidden && run < -SCROLL_RULES.showAfterPx) {
        run = 0;
        return { action: 'show', delta };
      }
      return { action: null, delta };
    },
    syncTop(top) {
      previousTop = top;
    },
    resyncOnNextStep() {
      resyncPending = true;
    },
    resetRun() {
      run = 0;
    },
    noteToggle(now) {
      toggledAt = now;
    },
  };
}
