/**
 * Body class reads for app-wide state.
 */

/** Whether the main window's body carries `className`. The main body rather than an element's own document: every class read through here is app-wide state, and the main window's body is its canonical source. */
export function hasBodyClass(className: string): boolean {
  return document.body.classList.contains(className);
}
