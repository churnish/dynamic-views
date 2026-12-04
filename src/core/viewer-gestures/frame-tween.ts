/**
 * A single-slot tween over the clone's own animation frames. It writes the gesture state on every frame, so whatever interrupts a run reads the pose on screen, and can land the run at its end in one call.
 *
 * Dynamic Views Help's image viewer (`plugins/image-viewer/dist/index.js` in the `quartz-help-kit` repository) carries a hand copy of this module: apply a fix there too.
 */

import type { OwnerWindow } from '../../utils/owner-window';
import { viewerCurve } from './motion';

export interface FrameTween {
  /** Starts a run on the viewer curve, landing any run still going first. */
  play(
    durationMs: number,
    onFrame: (eased: number) => void,
    onDone?: () => void
  ): void;
  /** Lands the running tween at its end and completes it. */
  finishNow(): void;
  /** Stops the running tween where it stands, completing nothing. Teardown only: completing an exit would run the close it ends in on a viewer already closing. */
  drop(): void;
}

/** Scheduled through `win`, the clone's window: a bare global would run a popout's frames on the main window and cancel none of them. */
export function createFrameTween(win: OwnerWindow): FrameTween {
  let frameId = 0;
  let frameStep: ((eased: number) => void) | null = null;
  let completion: (() => void) | null = null;

  const drop = (): void => {
    if (frameId) {
      win.cancelAnimationFrame(frameId);
      frameId = 0;
    }
    frameStep = null;
    completion = null;
  };

  const finishNow = (): void => {
    const step = frameStep;
    const done = completion;
    drop();
    step?.(1);
    done?.();
  };

  return {
    play(durationMs, onFrame, onDone) {
      // Landed, never dropped: a spring-back that replaces another mid-run would otherwise freeze the first one's offset where it stood. Every caller runs in an event handler, so the new run's first frame overwrites the landed state before anything paints, and no input can reach here once an exit runs, so this never completes an exit.
      finishNow();
      frameStep = onFrame;
      completion = onDone ?? null;
      // Timed from the first frame's own timestamp, so a run is measured against the frame it first paints in
      let startedAt: number | null = null;
      const advance = (now: number): void => {
        frameId = 0;
        if (startedAt === null) startedAt = now;
        const progress =
          durationMs > 0 ? Math.min(1, (now - startedAt) / durationMs) : 1;
        frameStep?.(viewerCurve(progress));
        if (progress < 1) {
          frameId = win.requestAnimationFrame(advance);
          return;
        }
        // Cleared before the completion runs, since an exit's completion tears the viewer down and reaches `drop` again
        const done = completion;
        frameStep = null;
        completion = null;
        done?.();
      };
      frameId = win.requestAnimationFrame(advance);
    },
    finishNow,
    drop,
  };
}
