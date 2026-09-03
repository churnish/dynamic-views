/** A `Window` carrying the full set of global constructors and timer APIs. */
// Spelled `typeof window`, not the canonical `typeof globalThis`: obsidianmd's
// no-global-this bans the globalThis token in type positions too, so the
// canonical spelling reintroduces the warning this alias exists to avoid.
export type OwnerWindow = Window & typeof window;

/** Popout-safe window reference from a DOM element. */
export function getOwnerWindow(el: Element | null | undefined): OwnerWindow {
  return el?.ownerDocument?.defaultView ?? window;
}
