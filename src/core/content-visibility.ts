// The stylesheet's `.card.content-hidden` rule reads this name, so a rename must change both.
export const CONTENT_HIDDEN_CLASS = 'content-hidden';

/** Content-hidden cards whose width the card size observer saw change while it could not decide their thumbnail stacking, having never read their thumbnail, so their `thumbnail-stack` class may not match the width. It writes every other hidden card's responsive classes (`compact-mode`, `thumbnail-stack`) from the delivery alone. A reveal need not resize a card, so the observer may never deliver for it again: Masonry's corrections sync these cards under measuring, and the reveal paths catch up any still recorded. In core rather than beside the writers in `shared-renderer.ts`, so `keyboard-nav.ts`, which reveals cards too, can read it without importing from `bases/`. Weak, so a culled card leaves nothing behind. */
const staleResponsiveClassCards = new WeakSet<HTMLElement>();

/** Records that the card size observer, delivering a changed width for content-hidden `card`, could not decide its thumbnail stacking: no visible delivery has read the thumbnail's width, and a size read there forces layout of a subtree the browser skipped and raises Chromium's content-visibility warning. The observer is the one caller: it watches every mounted card, hidden or not, so it sees every card width change, while `syncResponsiveClasses` also runs on passes that change no width, where a record would only cost the reveal a forced layout. */
export function markStaleResponsiveClasses(card: HTMLElement): void {
  staleResponsiveClassCards.add(card);
}

/** Records that a responsive class writer, the card size observer or `syncResponsiveClasses`, sized `card` and wrote its classes, so its reveal has nothing left to re-sync. */
export function unmarkStaleResponsiveClasses(card: HTMLElement): void {
  staleResponsiveClassCards.delete(card);
}

/** True when the card size observer recorded a width change on `card` that it could not fully write while the card was content-hidden, and no responsive class writer has sized it since. A set lookup, so a reveal can test every card it shows without reading layout. */
export function hasStaleResponsiveClasses(card: HTMLElement): boolean {
  return staleResponsiveClassCards.has(card);
}
