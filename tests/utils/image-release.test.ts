import {
  releaseCardImages,
  releaseDiscardedCardImages,
} from '../../src/utils/image-release';

/** A card holding a cover img and a nested thumbnail img, both with a source and a srcset. */
function cardWithImages(): HTMLElement {
  const card = document.createElement('div');
  const cover = card.appendChild(document.createElement('img'));
  cover.setAttribute('src', 'app://local/cover.png');
  cover.setAttribute('srcset', 'app://local/cover.png 2x');
  const embed = card.appendChild(document.createElement('div'));
  const thumb = embed.appendChild(document.createElement('img'));
  thumb.setAttribute('src', 'https://example.com/thumb.jpg');
  thumb.setAttribute('srcset', 'https://example.com/thumb.jpg 2x');
  return card;
}

describe('releaseCardImages', () => {
  // Absent, not emptied: an empty src fires error, which the loaders would have to tell apart from a real failure
  it('removes src and srcset from every img under the root, nested ones included', () => {
    const card = cardWithImages();

    releaseCardImages(card);

    const imgs = card.querySelectorAll('img');
    expect(imgs).toHaveLength(2);
    for (const img of imgs) {
      expect(img.hasAttribute('src')).toBe(false);
      expect(img.hasAttribute('srcset')).toBe(false);
    }
  });

  it('leaves the img elements and their other attributes in place', () => {
    const card = cardWithImages();
    const imgs = Array.from(card.querySelectorAll('img'));
    imgs[0].setAttribute('alt', '');
    imgs[0].setAttribute('draggable', 'false');

    releaseCardImages(card);

    expect(Array.from(card.querySelectorAll('img'))).toEqual(imgs);
    expect(imgs[0].getAttribute('alt')).toBe('');
    expect(imgs[0].getAttribute('draggable')).toBe('false');
  });

  it('leaves an img outside the root alone', () => {
    const container = document.createElement('div');
    const released = container.appendChild(cardWithImages());
    const kept = container.appendChild(cardWithImages());

    releaseCardImages(released);

    for (const img of kept.querySelectorAll('img')) {
      expect(img.hasAttribute('src')).toBe(true);
      expect(img.hasAttribute('srcset')).toBe(true);
    }
  });
});

describe('releaseDiscardedCardImages', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // A redraw or a view switch asks for the same pictures after the discard; stripped at once, Chromium would restart those downloads from zero
  it('keeps every source until the delay has passed, then strips them all', () => {
    const card = cardWithImages();

    releaseDiscardedCardImages(card);
    vi.advanceTimersByTime(1999);

    for (const img of card.querySelectorAll('img')) {
      expect(img.hasAttribute('src')).toBe(true);
      expect(img.hasAttribute('srcset')).toBe(true);
    }

    vi.advanceTimersByTime(1);

    for (const img of card.querySelectorAll('img')) {
      expect(img.hasAttribute('src')).toBe(false);
      expect(img.hasAttribute('srcset')).toBe(false);
    }
  });

  it('strips the discarded cards even once they have been detached', () => {
    const container = document.createElement('div');
    const card = container.appendChild(cardWithImages());
    const imgs = Array.from(card.querySelectorAll('img'));

    releaseDiscardedCardImages(container);
    container.replaceChildren();
    vi.advanceTimersByTime(2000);

    for (const img of imgs) expect(img.hasAttribute('src')).toBe(false);
  });

  it('schedules nothing when the root holds no img', () => {
    releaseDiscardedCardImages(document.createElement('div'));

    expect(vi.getTimerCount()).toBe(0);
  });
});
