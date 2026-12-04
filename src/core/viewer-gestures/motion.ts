/**
 * Release speed, the coast, exit timing and the viewer's easing curve. Speeds are screen px/ms.
 *
 * Dynamic Views Help's image viewer (`plugins/image-viewer/dist/index.js` in the `quartz-help-kit` repository) carries a hand copy of this module: apply a fix there too.
 */

import { COAST, EXIT, VIEWER_CURVE } from './tuning';

const LAUNCH_SPEED_SQUARED = COAST.launchSpeed * COAST.launchSpeed;
const REST_SPEED_SQUARED = COAST.restSpeed * COAST.restSpeed;

const [CURVE_X1, CURVE_Y1, CURVE_X2, CURVE_Y2] = VIEWER_CURVE;
/** Bisection steps that resolve the curve to about 1/4000 of a run, under a frame. */
const CURVE_STEPS = 12;

/** One position and speed on one axis. */
export interface CoastAxis {
  position: number;
  velocity: number;
}

/** One sample into the moving average of a drag's speed. No elapsed time (two events in one tick, or a pan's arming move) leaves it as it was rather than dividing by zero. */
export function blendVelocity(
  previous: number,
  distance: number,
  elapsedMs: number
): number {
  return elapsedMs > 0
    ? COAST.smoothing * (distance / elapsedMs) +
        (1 - COAST.smoothing) * previous
    : previous;
}

/** One axis of a drag's speed, sampled move by move. */
export interface SpeedSampler {
  /** The moving average. The coast decays it in place and a stop zeroes it, so it is writable. */
  speed: number;
  /** Measures the next sample from `position` at `time`, at rest. */
  reset(position: number, time: number): void;
  /** Takes the move to `position` at `time` into the average, and returns its distance. */
  sample(position: number, time: number): number;
}

export function createSpeedSampler(): SpeedSampler {
  let lastPosition = 0;
  let sampledAt = 0;
  const sampler: SpeedSampler = {
    speed: 0,
    reset(position, time) {
      sampler.speed = 0;
      lastPosition = position;
      sampledAt = time;
    },
    sample(position, time) {
      const distance = position - lastPosition;
      sampler.speed = blendVelocity(sampler.speed, distance, time - sampledAt);
      lastPosition = position;
      sampledAt = time;
      return distance;
    },
  };
  return sampler;
}

/** One coast frame on one axis. measured: native moves by the speed first and decays it after; the reverse order rests about 5% short. */
export function coastFrame(axis: CoastAxis, elapsedMs: number): CoastAxis {
  return {
    position: axis.position + axis.velocity * elapsedMs,
    velocity: axis.velocity * Math.pow(0.5, elapsedMs / COAST.halfLifeMs),
  };
}

/** Whether a release is fast enough to coast. Compared squared, so no frame pays for a square root. */
export function canLaunchCoast(velocityX: number, velocityY: number): boolean {
  return velocityX * velocityX + velocityY * velocityY >= LAUNCH_SPEED_SQUARED;
}

/** Whether a coast has slowed enough to stop, squared for the same reason. */
export function hasCoastSettled(velocityX: number, velocityY: number): boolean {
  return velocityX * velocityX + velocityY * velocityY < REST_SPEED_SQUARED;
}

/** An exit's run: the more of `span` the finger already covered, the shorter the rest, floored so a nearly finished exit still reads as motion. */
export function exitDuration(covered: number, span: number): number {
  const remaining = Math.max(0, 1 - Math.abs(covered) / span);
  return Math.max(EXIT.shortestMs, Math.round(EXIT.longestMs * remaining));
}

/** One coordinate of the unit cubic Bézier with control values `first` and `second`. */
function bezierCoordinate(t: number, first: number, second: number): number {
  const rest = 1 - t;
  return 3 * rest * rest * t * first + 3 * rest * t * t * second + t * t * t;
}

/** The viewer curve at `progress` through a run. The curve is parametric, so its parameter for this x is found first, by a fixed number of bisection steps: the same cost every frame, and no way to fail to converge. */
export function viewerCurve(progress: number): number {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  let below = 0;
  let above = 1;
  let t = progress;
  for (let step = 0; step < CURVE_STEPS; step++) {
    if (bezierCoordinate(t, CURVE_X1, CURVE_X2) < progress) below = t;
    else above = t;
    t = (below + above) / 2;
  }
  return bezierCoordinate(t, CURVE_Y1, CURVE_Y2);
}
