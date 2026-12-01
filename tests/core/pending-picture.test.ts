import {
  IMAGE_PENDING_CLASS,
  dropParkedPicture,
  isPictureParked,
  parkPicture,
  removePendingHolders,
  resetPendingPicturesForTests,
  takeParkedPicture,
} from '../../src/core/pending-picture';
import { handleAllImagesFailed } from '../../src/core/image-loader';

/** Match DISCARDED_IMAGE_RELEASE_DELAY_MS in image-release.ts. */
const DISCARD_DELAY_MS = 2000;

const HOLDER_SELECTOR = ':scope > .dynamic-views-pending-pictures';

/** One format's card: its classes and a builder for its children, so a case can build identical twins. */
interface FormatCase {
  name: string;
  cardClass: string;
  /** Builds the card's children. */
  build: (cardEl: HTMLElement) => void;
  /** The picture box the swap takes out. */
  boxSelector: string;
  /** The element whose classes the swap may change besides the card's own. */
  parentSelector: string;
}

/** A picture box holding one img with a src. */
function pictureBox(parent: HTMLElement, cls: string): HTMLElement {
  const boxEl = parent.createDiv(cls);
  boxEl
    .createDiv('dynamic-views-image-embed')
    .createEl('img', { attr: { src: 'https://example.com/picture.png' } });
  return boxEl;
}

const CASES: FormatCase[] = [
  {
    name: 'cover, top',
    cardClass: 'card image-format-cover card-cover-top has-cover',
    build: (cardEl) => {
      pictureBox(cardEl.createDiv('card-cover-wrapper'), 'card-cover');
      cardEl.createDiv('card-content').createDiv('card-body');
    },
    boxSelector: '.card-cover',
    parentSelector: '.card-cover-wrapper',
  },
  {
    name: 'cover, side',
    cardClass: 'card image-format-cover card-cover-right has-cover',
    build: (cardEl) => {
      cardEl.createDiv('card-content').createDiv('card-body');
      const wrapper = cardEl.createDiv('card-cover-wrapper');
      pictureBox(wrapper, 'card-cover').createDiv('multi-image-icon');
    },
    boxSelector: '.card-cover',
    parentSelector: '.card-cover-wrapper',
  },
  {
    name: 'thumbnail, inline',
    cardClass: 'card image-format-thumbnail card-thumbnail-left',
    build: (cardEl) => {
      const previewsEl = cardEl
        .createDiv('card-content')
        .createDiv('card-body')
        .createDiv('card-previews');
      pictureBox(previewsEl, 'card-thumbnail');
    },
    boxSelector: '.card-thumbnail',
    parentSelector: '.card-previews',
  },
  {
    name: 'thumbnail, stacked',
    cardClass:
      'card image-format-thumbnail card-thumbnail-left thumbnail-stack',
    build: (cardEl) => {
      const bodyEl = cardEl.createDiv('card-content').createDiv('card-body');
      // Stacking moves the thumbnail out of the box, ahead of it in the host
      pictureBox(bodyEl, 'card-thumbnail');
      bodyEl
        .createDiv('card-previews has-text-preview')
        .createDiv('card-text-preview-wrapper')
        .createDiv('card-text-preview');
      bodyEl.createDiv('card-properties-bottom');
    },
    boxSelector: '.card-thumbnail',
    parentSelector: '.card-body',
  },
  {
    name: 'poster',
    cardClass: 'card image-format-poster has-poster',
    build: (cardEl) => {
      pictureBox(cardEl, 'card-poster').createDiv('poster-gradient');
      cardEl.createDiv('card-content').createDiv('card-body');
    },
    boxSelector: '.card-poster',
    parentSelector: '.card',
  },
  {
    name: 'backdrop',
    cardClass: 'card image-format-backdrop has-backdrop',
    build: (cardEl) => {
      pictureBox(cardEl, 'card-backdrop');
      cardEl.createDiv('card-content').createDiv('card-body');
    },
    boxSelector: '.card-backdrop',
    parentSelector: '.card',
  },
];

/** A connected card for `formatCase` in `doc`. */
function mountCard(formatCase: FormatCase, doc: Document = document) {
  const cardEl = doc.body.createDiv(formatCase.cardClass);
  formatCase.build(cardEl);
  return cardEl;
}

const classSet = (el: Element) => [...el.classList].sort();

/** The child tree under `el` by tag and sorted classes, so two cards built the same way compare equal whatever order their classes were added in. */
function shapeOf(el: Element): string {
  return [...el.children]
    .map(
      (child) =>
        `${child.tagName.toLowerCase()}.${classSet(child).join('.')}(${shapeOf(child)})`
    )
    .join(',');
}

const holderOf = (doc: Document = document) =>
  doc.body.querySelector<HTMLElement>(HOLDER_SELECTOR);

const noop = () => {};

beforeEach(() => {
  resetPendingPicturesForTests();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe.each(CASES)('parkPicture, $name', (formatCase) => {
  it('draws exactly the failure structure, minus no-valid-images, plus image-pending, with the box connected in a hidden holder', () => {
    const failed = mountCard(formatCase);
    handleAllImagesFailed(failed);
    const parked = mountCard(formatCase);
    const boxEl = parked.querySelector<HTMLElement>(formatCase.boxSelector)!;

    expect(parkPicture(parked, new AbortController().signal, noop)).toBe(true);

    expect(classSet(parked).filter((c) => c !== IMAGE_PENDING_CLASS)).toEqual(
      classSet(failed).filter((c) => c !== 'no-valid-images')
    );
    expect(parked.classList.contains(IMAGE_PENDING_CLASS)).toBe(true);
    expect(shapeOf(parked)).toBe(shapeOf(failed));
    expect(boxEl.parentElement).toBe(holderOf());
    expect(holderOf()!.hidden).toBe(true);
    expect(boxEl.isConnected).toBe(true);
    expect(isPictureParked(parked)).toBe(true);
  });

  it('restores the card and its box parent to their classes and structure, keeping a class added while parked', () => {
    const cardEl = mountCard(formatCase);
    const parentEl = cardEl.matches(formatCase.parentSelector)
      ? cardEl
      : cardEl.querySelector(formatCase.parentSelector)!;
    const cardClasses = classSet(cardEl);
    const parentClasses = classSet(parentEl);
    const shape = shapeOf(cardEl);
    parkPicture(cardEl, new AbortController().signal, noop);
    cardEl.classList.add('image-ratio-known');

    const record = takeParkedPicture(cardEl)!;
    cardEl.classList.remove(IMAGE_PENDING_CLASS);
    record.swap.restore();

    expect(classSet(cardEl)).toEqual(
      [...cardClasses, 'image-ratio-known'].sort()
    );
    if (parentEl !== cardEl) {
      expect(classSet(parentEl)).toEqual(parentClasses);
    }
    expect(parentEl.classList.contains('thumbnail-placeholder-only')).toBe(
      false
    );
    expect(shapeOf(cardEl)).toBe(shape);
    expect(isPictureParked(cardEl)).toBe(false);
    expect(takeParkedPicture(cardEl)).toBeNull();
  });

  it('strips and removes the box at once on a drop', () => {
    const cardEl = mountCard(formatCase);
    const boxEl = cardEl.querySelector<HTMLElement>(formatCase.boxSelector)!;
    const img = boxEl.querySelector('img')!;
    parkPicture(cardEl, new AbortController().signal, noop);

    dropParkedPicture(cardEl);

    expect(boxEl.isConnected).toBe(false);
    expect(img.hasAttribute('src')).toBe(false);
    expect(cardEl.classList.contains(IMAGE_PENDING_CLASS)).toBe(false);
    expect(isPictureParked(cardEl)).toBe(false);
  });

  // A redraw aborts every card signal, and a strip at once would restart the successor card's download from zero
  it('removes the box at a signal abort, and strips it only after the discard delay', () => {
    vi.useFakeTimers();
    const cardEl = mountCard(formatCase);
    const boxEl = cardEl.querySelector<HTMLElement>(formatCase.boxSelector)!;
    const img = boxEl.querySelector('img')!;
    const controller = new AbortController();
    parkPicture(cardEl, controller.signal, noop);

    controller.abort();

    expect(boxEl.isConnected).toBe(false);
    expect(isPictureParked(cardEl)).toBe(false);
    expect(img.hasAttribute('src')).toBe(true);
    vi.advanceTimersByTime(DISCARD_DELAY_MS - 1);
    expect(img.hasAttribute('src')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(img.hasAttribute('src')).toBe(false);
  });
});

describe('pending picture holders', () => {
  // A picture moved into another document's holder would download for, and be shared by, the wrong window
  it('parks a card from another document into that document’s own holder', () => {
    const otherDoc = document.implementation.createHTMLDocument();
    const cardEl = mountCard(CASES[0], otherDoc);
    const boxEl = cardEl.querySelector<HTMLElement>('.card-cover')!;

    parkPicture(cardEl, new AbortController().signal, noop);

    expect(boxEl.parentElement).toBe(holderOf(otherDoc));
    expect(holderOf()).toBeNull();
  });

  it('reuses one holder per document', () => {
    const first = mountCard(CASES[0]);
    const second = mountCard(CASES[4]);

    parkPicture(first, new AbortController().signal, noop);
    parkPicture(second, new AbortController().signal, noop);

    expect(document.body.querySelectorAll(HOLDER_SELECTOR)).toHaveLength(1);
    expect(holderOf()!.children).toHaveLength(2);
  });

  // Open views outlive onunload, so a stale view must park nothing after it
  it('strips and removes every holder at unload, and parks nothing after', () => {
    const otherDoc = document.implementation.createHTMLDocument();
    const mainCard = mountCard(CASES[0]);
    const otherCard = mountCard(CASES[2], otherDoc);
    const imgs = [mainCard, otherCard].map((el) => el.querySelector('img')!);
    parkPicture(mainCard, new AbortController().signal, noop);
    parkPicture(otherCard, new AbortController().signal, noop);

    removePendingHolders([document, otherDoc]);

    expect(holderOf()).toBeNull();
    expect(holderOf(otherDoc)).toBeNull();
    for (const img of imgs) expect(img.hasAttribute('src')).toBe(false);

    const lateCard = mountCard(CASES[0]);
    const shape = shapeOf(lateCard);
    expect(parkPicture(lateCard, new AbortController().signal, noop)).toBe(
      false
    );
    expect(shapeOf(lateCard)).toBe(shape);
    expect(lateCard.classList.contains(IMAGE_PENDING_CLASS)).toBe(false);
  });

  it('parks nothing on a card with no picture box', () => {
    const cardEl = document.body.createDiv('card image-format-poster');
    cardEl.createDiv('card-content');

    expect(parkPicture(cardEl, new AbortController().signal, noop)).toBe(false);
    expect(holderOf()).toBeNull();
  });
});
