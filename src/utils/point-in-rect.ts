/** Point-in-rect hit test for client coordinates. */

/** Whether the client point (`x`, `y`) lies inside `rect`, its edges included. */
export function pointInRect(
  x: number,
  y: number,
  rect: Pick<DOMRectReadOnly, 'left' | 'top' | 'right' | 'bottom'>
): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}
