import {
  releaseCardImages,
  releaseDiscardedCardImages,
} from '../utils/image-release';

/** On `.card` while its picture is parked. A marker for probes, tests and docs: no rule or code reads it, and `isPictureParked` reads the record map. */
export const IMAGE_PENDING_CLASS = 'image-pending';

/** The body-level holder, one per document, that parked pictures wait in. */
const PENDING_HOLDER_CLASS = 'dynamic-views-pending-pictures';

/** What the imageless swap took out of a card, and the way back. */
export interface ImagelessSwap {
  /** The format's picture box: `.card-thumbnail`, `.card-cover`, `.card-poster` or `.card-backdrop`. */
  pictureEl: HTMLElement;
  /** The box's real parent at the swap: a stacked thumbnail's is the previews' host, not the previews box. */
  parentEl: HTMLElement;
  nextSibling: Node | null;
  /** Puts the box back, removes the placeholder the swap added, and reverts exactly the class changes the swap made. */
  restore(): void;
}

/** One class change the swap made on one element. */
interface ClassChange {
  el: Element;
  cls: string;
  added: boolean;
}

/** Applies class changes while recording only the ones that changed something, so a restore reverts the swap's own changes through `classList` and leaves every class other passes wrote meanwhile: never a `className` snapshot, since the proof path writes `image-ratio-known` just before the restore, and other passes toggle `content-hidden`, hover and responsive classes while a picture is parked. */
class ClassChangeLog {
  readonly changes: ClassChange[] = [];

  add(el: Element, cls: string): void {
    if (el.classList.contains(cls)) return;
    el.classList.add(cls);
    this.changes.push({ el, cls, added: true });
  }

  remove(el: Element, cls: string): void {
    if (!el.classList.contains(cls)) return;
    el.classList.remove(cls);
    this.changes.push({ el, cls, added: false });
  }

  revert(): void {
    for (const { el, cls, added } of this.changes) {
      el.classList.toggle(cls, !added);
    }
  }
}

/** Takes `pictureEl` out of the card and builds the swap that puts it back. `addPlaceholder` draws the rest of the imageless look once the box is out, returning the placeholder it added, or null when one was already there; `onRestore` runs last in the restore. */
function detachPicture(
  pictureEl: HTMLElement,
  parentEl: HTMLElement,
  log: ClassChangeLog,
  addPlaceholder: () => HTMLElement | null,
  onRestore?: () => void
): ImagelessSwap {
  const nextSibling = pictureEl.nextSibling;
  pictureEl.remove();
  const placeholderEl = addPlaceholder();
  return {
    pictureEl,
    parentEl,
    nextSibling,
    restore: () => {
      // Removed first: the placeholder was appended, so a box that was its parent's last child goes back last
      placeholderEl?.remove();
      // A sibling moved elsewhere while the box was out can no longer mark its place
      parentEl.insertBefore(
        pictureEl,
        nextSibling?.parentNode === parentEl ? nextSibling : null
      );
      log.revert();
      onRestore?.();
    },
  };
}

/**
 * Gives a card the look of a card whose every picture failed, minus `no-valid-images`: the one structure both the failure path and parking draw, so the two looks cannot drift apart. Returns the swap, or null when the card holds no picture box to take out.
 *
 * Callers that have the card in hand still owe it a `syncStructuralClasses()` pass: `has-body-content` and `has-card-content` key off these classes too, through `VISIBLE_BODY_SELECTOR`.
 */
export function applyImagelessStructure(
  cardEl: HTMLElement
): ImagelessSwap | null {
  const log = new ClassChangeLog();

  // Thumbnail: remove .card-thumbnail, inject .card-thumbnail-placeholder
  // Removal (not hiding) ensures :only-child CSS collapse rule in _previews.scss works
  // A null check, NOT `instanceof HTMLElement`: in a popout the module's binding is the MAIN window's constructor, and before Obsidian 1.16 (minAppVersion predates it) the test was false for a card built from the popout's own document, so the placeholder never went in.
  const thumbEl = cardEl.querySelector<HTMLElement>('.card-thumbnail');
  if (thumbEl) {
    const parent = thumbEl.parentElement;
    if (!parent) return null;
    return detachPicture(
      thumbEl,
      parent,
      log,
      () => {
        const placeholderEl = parent.querySelector(
          '.card-thumbnail-placeholder'
        )
          ? null
          : parent.createDiv({ cls: 'card-thumbnail-placeholder' });
        // Mirrors the render path's mark for CSS targeting (see shared-renderer.ts) — without it, a placeholder-only previews box stays in flow when there's no text preview beside it, leaving an empty strip where the never-shown placeholder sits.
        parent.classList.toggle(
          'thumbnail-placeholder-only',
          !parent.querySelector('.card-text-preview-wrapper')
        );
        return placeholderEl;
      },
      // Taken off rather than logged: a text preview change while parked re-derives the box's classes from the placeholder, and a box holding a real thumbnail never carries the class. Never recomputed with the toggle above, which would hide a box holding a real thumbnail with no text preview.
      () => parent.classList.remove('thumbnail-placeholder-only')
    );
  }

  // Cover: remove .card-cover, inject .card-cover-placeholder in wrapper
  const wrapper = cardEl.querySelector<HTMLElement>('.card-cover-wrapper');
  if (wrapper) {
    log.add(wrapper, 'card-cover-wrapper-placeholder');
    // The card-level pair the render path gives an imageless cover. Every cover-present rule keys on has-cover, so leaving it drew the URL button in its over-image style on top of the title once the cover was gone.
    log.remove(cardEl, 'has-cover');
    log.add(cardEl, 'has-cover-placeholder');
    log.add(cardEl, 'has-cover-wrapper-placeholder');
    const addPlaceholder = () =>
      wrapper.querySelector('.card-cover-placeholder')
        ? null
        : wrapper.createDiv({ cls: 'card-cover-placeholder' });
    const coverEl = wrapper.querySelector<HTMLElement>('.card-cover');
    const coverParent = coverEl?.parentElement;
    if (!coverEl || !coverParent) {
      addPlaceholder();
      return null;
    }
    return detachPicture(coverEl, coverParent, log, addPlaceholder);
  }

  // Poster/backdrop: drop the element as well as the reveal-gating class.
  // The fade gradient, the poster background and the overlay filter are all
  // scoped to .card-poster / .card-backdrop rather than to .has-poster, so
  // leaving the element behind paints a fade over an empty box.
  for (const [boxClass, cardClass] of [
    ['card-poster', 'has-poster'],
    ['card-backdrop', 'has-backdrop'],
  ] as const) {
    const boxEl = cardEl.querySelector<HTMLElement>(`.${boxClass}`);
    const boxParent = boxEl?.parentElement;
    if (!boxEl || !boxParent) continue;
    log.remove(cardEl, cardClass);
    return detachPicture(boxEl, boxParent, log, () => null);
  }
  return null;
}

/** A parked picture: the swap that took it out of its card, and the card's unpark follow-up. */
export interface ParkedPicture {
  swap: ImagelessSwap;
  onUnparked: (cardEl: HTMLElement) => void;
}

const parkedPictures = new WeakMap<HTMLElement, ParkedPicture>();

/** Set once `removePendingHolders` has run, so a stale view running this module after unload parks nothing. */
let unloaded = false;

/**
 * The document's holder, created when absent. `hidden` keeps it `display: none` with no stylesheet, as when Obsidian detaches the plugin stylesheet before unload code runs (measured on desktop and Android: it computes `display: none`, and its pictures load, one request each).
 *
 * In the card's own document and connected: a detached element trips the `!imgEl.isConnected` stand-downs in `image-loader.ts` — the failure schedule, the first-rows watch and the sequential fallback — so proof would never fire, and the card would stay text-only.
 */
function pendingHolderFor(doc: Document): HTMLElement {
  return (
    doc.body.querySelector<HTMLElement>(`:scope > .${PENDING_HOLDER_CLASS}`) ??
    doc.body.createDiv({ cls: PENDING_HOLDER_CLASS }, (holderEl) => {
      holderEl.hidden = true;
    })
  );
}

/** Parks the card's picture: draws the imageless structure and moves the picture box into its document's hidden holder, where it keeps loading. A discard (the signal's abort) releases it after the grace delay. Returns whether it parked. */
export function parkPicture(
  cardEl: HTMLElement,
  signal: AbortSignal,
  onUnparked: (cardEl: HTMLElement) => void
): boolean {
  if (unloaded) return false;
  const swap = applyImagelessStructure(cardEl);
  if (!swap) return false;
  pendingHolderFor(cardEl.ownerDocument).appendChild(swap.pictureEl);
  cardEl.classList.add(IMAGE_PENDING_CLASS);
  parkedPictures.set(cardEl, { swap, onUnparked });
  signal.addEventListener('abort', () => discardParkedPicture(cardEl), {
    once: true,
  });
  return true;
}

/** Removes and returns the card's parked picture record, or null when nothing is parked. */
export function takeParkedPicture(cardEl: HTMLElement): ParkedPicture | null {
  const record = parkedPictures.get(cardEl) ?? null;
  if (record) parkedPictures.delete(cardEl);
  return record;
}

/** Releases a parked picture at once: the unmount path, and the failure path, whose structure is already imageless. */
export function dropParkedPicture(cardEl: HTMLElement): void {
  const record = takeParkedPicture(cardEl);
  if (!record) return;
  cardEl.classList.remove(IMAGE_PENDING_CLASS);
  releaseCardImages(record.swap.pictureEl);
  record.swap.pictureEl.remove();
}

/**
 * Releases a discarded card's parked picture after the discard grace delay: `releaseDiscardedCardImages` snapshots its imgs and strips them on its own timer, and a detached img keeps its download meanwhile, as every discarded card's does.
 *
 * Not at once: a redraw aborts every card signal, and stripping then would restart the successor card's download from zero, the cost the grace delay exists to avoid.
 */
export function discardParkedPicture(cardEl: HTMLElement): void {
  const record = takeParkedPicture(cardEl);
  if (!record) return;
  cardEl.classList.remove(IMAGE_PENDING_CLASS);
  releaseDiscardedCardImages(record.swap.pictureEl);
  record.swap.pictureEl.remove();
}

/** Whether the card's picture waits in a holder. */
export function isPictureParked(cardEl: HTMLElement): boolean {
  return parkedPictures.has(cardEl);
}

/** Releases and removes every document's holder at plugin unload, and stops later parking: open views outlive `onunload` (`stale-views.ts`). */
export function removePendingHolders(docs: Document[]): void {
  unloaded = true;
  for (const doc of docs) {
    const holderEl = doc.body.querySelector<HTMLElement>(
      `:scope > .${PENDING_HOLDER_CLASS}`
    );
    if (!holderEl) continue;
    releaseCardImages(holderEl);
    holderEl.remove();
  }
}

/** Lets parking run again after a test called `removePendingHolders`. Tests only. */
export function resetPendingPicturesForTests(): void {
  unloaded = false;
}
