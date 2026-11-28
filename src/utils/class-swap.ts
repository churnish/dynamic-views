/**
 * Swap one class out of a mutually exclusive group.
 *
 * Every caller runs on each onDataUpdated(), most of them on the view container
 * — an unconditional remove-then-add there dirties the whole card subtree, and
 * any layout read later in the same pass turns that deferred recalc into a
 * synchronous style + layout flush. Comparing first keeps the tree clean on the
 * updates that change nothing, which is nearly all of them.
 *
 * `group` is the full class list, not a prefix: `dynamic-views-card-shadow-` is
 * a prefix of both `dynamic-views-card-shadow-color-*` and
 * `dynamic-views-card-shadow-hover-only`, so a prefix strip on one setting would
 * wipe two siblings and force them to be re-added on the same pass.
 */
export function swapExclusiveClass(
  el: HTMLElement,
  group: readonly string[],
  next: string
): void {
  if (el.classList.contains(next)) return;
  for (const cls of group) {
    if (cls !== next) el.classList.remove(cls);
  }
  el.classList.add(next);
}
