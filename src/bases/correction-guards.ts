/**
 * Correction scheduling guards for Masonry height corrections.
 */

/** Guard state snapshot for correction scheduling decisions. */
export interface CorrectionGuardState {
  connected: boolean;
  batchLayoutPending: boolean;
  resizeCorrectionActive: boolean;
  inMountRemeasure: boolean;
  postResizeScrollActive: boolean;
  /** lastLayoutCardWidth > 0 && lastRenderedSettings !== null */
  hasLayout: boolean;
}

/** Single authority for "may a height correction run now?".
 *  postResize semantics per caller:
 *  - 'block' (default): at-rest corrections defer during the post-resize
 *    scroll window (Layer 1 — corrections ride scroll motion instead)
 *  - 'require': scroll-concurrent path — runs ONLY during that window
 *  - 'ignore': paths that must correct at rest regardless of the window —
 *    resize-correction itself (it sets the flag), content-update relayout,
 *    batch-settle drift catch, css-change relayout, unpark remeasure.
 *    Deferring those would strand drift: the 2s
 *    idle timeout clears the flag WITHOUT correcting, and cardResizeObserver
 *    swallowed the height notification while the flag was up. */
export function isCorrectionBlocked(
  state: CorrectionGuardState,
  postResize: 'block' | 'require' | 'ignore' = 'block'
): boolean {
  if (!state.connected) return true;
  if (state.batchLayoutPending) return true;
  if (state.resizeCorrectionActive) return true;
  if (state.inMountRemeasure) return true;
  if (!state.hasLayout) return true;
  if (postResize === 'block' && state.postResizeScrollActive) return true;
  if (postResize === 'require' && !state.postResizeScrollActive) return true;
  return false;
}
