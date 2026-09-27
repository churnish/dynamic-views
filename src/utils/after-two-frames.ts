/** Options for {@link afterTwoFrames}. */
interface AfterTwoFramesOptions {
  /** Checked before each frame's step, since what the work touches can go away between the two: true stands the work down. */
  isStale?: () => boolean;
  /** Runs once, when `isStale` stands the work down, for a caller that must release what the work would have released. */
  onStale?: () => void;
}

/**
 * Runs `fn` two animation frames out on `win`.
 *
 * One frame can land in the same rendering update as the change just made, so the second is what guarantees a paint in between: a fade needs its start state painted before the class that moves it, and a layout pass needs the frame the new DOM was laid out in.
 */
export function afterTwoFrames(
  win: Window,
  fn: () => void,
  { isStale, onStale }: AfterTwoFramesOptions = {}
): void {
  const standsDown = (): boolean => {
    if (!isStale?.()) return false;
    onStale?.();
    return true;
  };
  win.requestAnimationFrame(() => {
    if (standsDown()) return;
    win.requestAnimationFrame(() => {
      if (standsDown()) return;
      fn();
    });
  });
}
