/**
 * Hover-state handover across an image viewer round trip.
 *
 * The image viewer is not a fourth source of `.interact` — `viewer-active` makes the hover-intent deactivation in shared-renderer.ts early-return, so the real pointerleave is swallowed and never fires again. Closing the image viewer is therefore standing in for that missing exit, and it must move the hover source and nothing else.
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  vi,
  type Mock,
} from 'vitest';
import type { App } from 'obsidian';
import { Platform } from 'obsidian';

import {
  handleImageViewerTrigger,
  isImageViewerTriggerLive,
  setupUnpaintedImageCursor,
} from '../../src/core/image-viewer';
import { registerHistoryBack } from '../../src/core/history-back';
import { setInteractSource } from '../../src/core/hover-and-touch';
import {
  buildCard,
  CARD_RECT,
  lastScopeHandler,
  setupViewerHarness,
  stubRect,
  teardownViewerHarness,
  triggerClick,
} from '../helpers/viewer-fixtures';

vi.mock('../../src/core/history-back', () => ({
  registerHistoryBack: vi.fn(() => vi.fn()),
}));

/** `.card > .card-thumbnail.multi-image > .dynamic-views-image-embed > img`, the shape the scrub handlers listen on. */
function buildMultiImageCard(): { scrub: HTMLElement; embed: HTMLElement } {
  const card = document.createElement('div');
  card.className = 'card';
  // Lifts the card's own image fade so handleImageViewerTrigger's click gate treats the image as a valid trigger.
  card.classList.add('image-ready');
  const scrub = document.createElement('div');
  scrub.className = 'card-thumbnail multi-image';
  const embed = document.createElement('div');
  embed.className = 'dynamic-views-image-embed';
  const img = document.createElement('img');
  img.setAttribute('src', 'app://local/pic.png');
  // jsdom reports naturalWidth 0 forever; the click gate reads it directly, so the fixture must claim decoded pixels to keep opening as it did before the gate existed.
  Object.defineProperty(img, 'naturalWidth', {
    configurable: true,
    value: 100,
  });
  embed.appendChild(img);
  scrub.appendChild(embed);
  card.appendChild(scrub);
  document.body.appendChild(card);
  stubRect(card, CARD_RECT);
  stubRect(scrub, { left: 0, top: 0, right: 100, bottom: 100 });
  return { scrub, embed };
}

/** Only `(any-pointer: fine)` matches — an iPad whose one hover input is an Apple Pencil. */
function mockPencilOnlyMedia(): void {
  window.matchMedia = vi.fn((query: string) => ({
    matches: query.includes('any-pointer: fine'),
  })) as never;
}

/** A pointer event sent to the open image viewer's overlay, as the tracker there would receive it. */
function sendToOverlay(
  overlay: HTMLElement,
  type: 'pointerover' | 'pointermove' | 'pointerleave',
  pointerType: 'mouse' | 'pen' | 'touch',
  x = 20,
  y = 20
): void {
  overlay.dispatchEvent(
    new PointerEvent(type, {
      pointerType,
      clientX: x,
      clientY: y,
      pressure: pointerType === 'touch' ? 0.5 : 0,
    })
  );
}

describe('closeImageViewer hover handover', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;

  beforeEach(() => {
    ({ app, cleanupFns, clones } = setupViewerHarness());
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
  });

  it('opening marks the card viewer-active so the overlay pointerleave is ignored', () => {
    const { card, embed } = buildCard();
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );
    expect(card.classList.contains('viewer-active')).toBe(true);
    expect(clones.size).toBe(1);
  });

  it('closing with the cursor over the card restores the hover source only', () => {
    const { card, embed } = buildCard();
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

    expect(card.classList.contains('interact-hover')).toBe(true);
    expect(card.classList.contains('interact')).toBe(true);
    expect(card.classList.contains('interact-press')).toBe(false);
    expect(card.classList.contains('interact-reveal')).toBe(false);
    expect(card.classList.contains('viewer-active')).toBe(false);
  });

  it('closing with the cursor outside the card releases the hover source', () => {
    const { card, embed } = buildCard();
    setInteractSource(card, 'hover', true);
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );
    // Cursor has moved off the card while the overlay was up
    stubRect(card, { left: 500, top: 500, right: 700, bottom: 700 });
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

    expect(card.classList.contains('interact-hover')).toBe(false);
    expect(card.classList.contains('interact')).toBe(false);
  });

  it('a press held through the round trip survives the cursor-outside release', () => {
    const { card, embed } = buildCard();
    setInteractSource(card, 'hover', true);
    setInteractSource(card, 'press', true);
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );
    stubRect(card, { left: 500, top: 500, right: 700, bottom: 700 });
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

    expect(card.classList.contains('interact-hover')).toBe(false);
    expect(card.classList.contains('interact-press')).toBe(true);
    expect(card.classList.contains('interact')).toBe(true);
  });

  // The restore is gated on hover capability, not on Platform: a tablet with a trackpad is Platform.isMobile and fully hover-capable, and gating on the platform left exactly those devices holding the state the image viewer suppressed with no path back out of it.
  it('restores on a hover-capable device that reports as mobile', () => {
    const wasMobile = Platform.isMobile;
    Platform.isMobile = true;
    try {
      const { card, embed } = buildCard();
      setInteractSource(card, 'hover', true);
      handleImageViewerTrigger(
        triggerClick(embed, 10, 10),
        'n.md',
        app,
        cleanupFns,
        clones,
        false
      );
      stubRect(card, { left: 500, top: 500, right: 700, bottom: 700 });
      handleImageViewerTrigger(
        triggerClick(embed, 10, 10),
        'n.md',
        app,
        cleanupFns,
        clones,
        false
      );

      expect(card.classList.contains('interact-hover')).toBe(false);
      expect(card.classList.contains('interact')).toBe(false);
    } finally {
      Platform.isMobile = wasMobile;
    }
  });

  it('leaves hover state alone on a touch-only device', () => {
    window.matchMedia = vi.fn(() => ({ matches: false })) as never;
    const { card, embed } = buildCard();
    setInteractSource(card, 'hover', true);
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );
    stubRect(card, { left: 500, top: 500, right: 700, bottom: 700 });
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

    expect(card.classList.contains('interact-hover')).toBe(true);
  });

  // A Pencil hovers with `any-hover` false, so the recorded point is the tap that opened the image viewer, not a cursor still on the card. Restoring from it would pin the hover on after the Pencil has gone.
  it('releases the hover source on a Pencil-only device even with the tap over the card', () => {
    mockPencilOnlyMedia();
    const { card, embed } = buildCard();
    setInteractSource(card, 'hover', true);
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

    expect(card.classList.contains('interact-hover')).toBe(false);
    expect(card.classList.contains('interact')).toBe(false);
  });

  it('restores the hover source under a Pencil still hovering over the card', () => {
    mockPencilOnlyMedia();
    const { card, embed } = buildCard();
    setInteractSource(card, 'hover', true);
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );
    const overlay = clones.get(embed);
    expect(overlay).toBeDefined();
    sendToOverlay(overlay!, 'pointermove', 'pen', 10, 10);
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

    expect(card.classList.contains('interact-hover')).toBe(true);
  });
});

describe('closeImageViewer scrub handover', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;

  beforeEach(() => {
    ({ app, cleanupFns, clones } = setupViewerHarness());
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
  });

  /** Opens the image viewer from a tap inside the scrub surface, runs `whileOpen` against its overlay, closes it, and returns what the surface received. */
  function roundTrip(
    whileOpen?: (overlay: HTMLElement) => void
  ): PointerEvent[] {
    const { scrub, embed } = buildMultiImageCard();
    const received: PointerEvent[] = [];
    const record = (e: Event) => received.push(e as PointerEvent);
    scrub.addEventListener('pointermove', record);
    scrub.addEventListener('pointerleave', record);
    const click = () =>
      handleImageViewerTrigger(
        triggerClick(embed, 10, 10),
        'n.md',
        app,
        cleanupFns,
        clones,
        false
      );
    click();
    const overlay = clones.get(embed);
    expect(overlay).toBeDefined();
    whileOpen?.(overlay!);
    click();
    return received;
  }

  it('resumes scrubbing at a mouse cursor still over the surface', () => {
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
    const received = roundTrip();

    expect(received.map((e) => e.type)).toEqual(['pointermove']);
    expect(received[0].clientX).toBe(10);
    expect(received[0].pointerType).toBe('mouse');
  });

  // The regression: a touch-only iPad skipped the close restore outright, so a card swiped to a later image kept it after the image viewer closed.
  it('resets to the first image on a touch-only device', () => {
    window.matchMedia = vi.fn(() => ({ matches: false })) as never;
    const received = roundTrip();

    expect(received.map((e) => e.type)).toEqual(['pointerleave']);
    // The scrub handlers drop anything isHoverPointer rejects
    expect(received[0].pointerType).toBe('mouse');
  });

  it('resets to the first image on a Pencil-only device despite the tap inside the surface', () => {
    mockPencilOnlyMedia();
    const received = roundTrip();

    expect(received.map((e) => e.type)).toEqual(['pointerleave']);
  });

  it('resumes scrubbing under a Pencil still hovering over the surface', () => {
    mockPencilOnlyMedia();
    const received = roundTrip((overlay) =>
      sendToOverlay(overlay, 'pointermove', 'pen')
    );

    expect(received.map((e) => e.type)).toEqual(['pointermove']);
    expect(received[0].clientX).toBe(20);
  });

  // WebKit reports a Pencil already hovering where the overlay opens with a pointerover, before it moves
  it('resumes under a Pencil that hovered in place without moving', () => {
    mockPencilOnlyMedia();
    const received = roundTrip((overlay) =>
      sendToOverlay(overlay, 'pointerover', 'pen')
    );

    expect(received.map((e) => e.type)).toEqual(['pointermove']);
  });

  it('resets once the Pencil is lifted out of hover range', () => {
    mockPencilOnlyMedia();
    const received = roundTrip((overlay) => {
      sendToOverlay(overlay, 'pointermove', 'pen');
      sendToOverlay(overlay, 'pointerleave', 'pen', -1, -1);
    });

    expect(received.map((e) => e.type)).toEqual(['pointerleave']);
  });

  it('never takes a finger over the overlay for a cursor', () => {
    window.matchMedia = vi.fn(() => ({ matches: false })) as never;
    const received = roundTrip((overlay) =>
      sendToOverlay(overlay, 'pointermove', 'touch')
    );

    expect(received.map((e) => e.type)).toEqual(['pointerleave']);
  });

  // A trackpad iPad reports `any-hover: hover`, and a finger tap to close must not move the cursor to the tap
  it('keeps the trackpad position when a finger taps the overlay', () => {
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
    const received = roundTrip((overlay) => {
      sendToOverlay(overlay, 'pointermove', 'mouse', 30, 30);
      sendToOverlay(overlay, 'pointermove', 'touch', 500, 500);
    });

    expect(received.map((e) => e.type)).toEqual(['pointermove']);
    expect(received[0].clientX).toBe(30);
  });

  it('resets when the mouse has left the window', () => {
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
    const received = roundTrip((overlay) =>
      sendToOverlay(overlay, 'pointerleave', 'mouse', -1, -1)
    );

    expect(received.map((e) => e.type)).toEqual(['pointerleave']);
  });
});

describe('image viewer keyboard handling', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;

  const open = (embed: HTMLElement) =>
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

  beforeEach(() => {
    ({ app, cleanupFns, clones } = setupViewerHarness());
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
  });

  it("'=' returns false", () => {
    const { embed } = buildCard();
    open(embed);

    const result = lastScopeHandler(app)(
      new KeyboardEvent('keydown', { key: '=' })
    );

    expect(result).toBe(false);
  });

  it('arrow keys on a one-image card return false', () => {
    const { embed } = buildCard();
    open(embed);

    const result = lastScopeHandler(app)(
      new KeyboardEvent('keydown', { key: 'ArrowRight' })
    );

    expect(result).toBe(false);
  });

  it('Space keydown leaves the image viewer open, and the keyup closes it', () => {
    const { embed } = buildCard();
    open(embed);
    expect(clones.size).toBe(1);

    const keydownResult = lastScopeHandler(app)(
      new KeyboardEvent('keydown', { key: ' ' })
    );
    expect(keydownResult).toBe(false);
    // Armed, not yet closed — only the release closes it
    expect(clones.size).toBe(1);

    window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ' }));

    expect(clones.size).toBe(0);
  });
});

describe('image viewer history back', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;

  beforeEach(() => {
    ({ app, cleanupFns, clones } = setupViewerHarness());
    vi.mocked(registerHistoryBack).mockClear();
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
  });

  it('opening registers one history entry, after the image viewer scope is pushed', () => {
    const { embed } = buildCard();
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

    expect(registerHistoryBack).toHaveBeenCalledTimes(1);
    const pushOrder = vi.mocked(app.keymap.pushScope).mock
      .invocationCallOrder[0];
    const registerOrder =
      vi.mocked(registerHistoryBack).mock.invocationCallOrder[0];
    expect(registerOrder).toBeGreaterThan(pushOrder);
  });

  it('onHistoryBack closes the image viewer, and teardown releases the entry', () => {
    const release = vi.fn();
    let onBack: (() => void) | undefined;
    vi.mocked(registerHistoryBack).mockImplementationOnce((_app, cb) => {
      onBack = cb;
      return release;
    });

    const { embed } = buildCard();
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );
    expect(clones.size).toBe(1);

    onBack?.();

    expect(clones.size).toBe(0);
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe('image viewer click gate', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;

  beforeEach(() => {
    ({ app, cleanupFns, clones } = setupViewerHarness());
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
  });

  /** `.card > .dynamic-views-image-embed > img.slideshow-img-current + img.slideshow-img-next` — the shape a slideshow leaves the trigger predicate to pick between. */
  function buildSlideshowTriggerCard(): {
    embed: HTMLElement;
    currentImg: HTMLImageElement;
    nextImg: HTMLImageElement;
  } {
    const card = document.createElement('div');
    card.className = 'card';
    card.classList.add('image-ready');
    const embed = document.createElement('div');
    embed.className = 'dynamic-views-image-embed';
    const currentImg = document.createElement('img');
    currentImg.className = 'slideshow-img slideshow-img-current';
    currentImg.setAttribute('src', 'app://local/current.png');
    const nextImg = document.createElement('img');
    nextImg.className = 'slideshow-img slideshow-img-next';
    nextImg.setAttribute('src', 'app://local/next.png');
    embed.appendChild(currentImg);
    embed.appendChild(nextImg);
    card.appendChild(embed);
    document.body.appendChild(card);
    stubRect(card, CARD_RECT);
    return { embed, currentImg, nextImg };
  }

  /** Wires the trigger on `embed` as shared-renderer.ts does and returns a spy on the card's own click listener, so stopPropagation's effect on a real bubbling click is what is under test, not a direct function call. */
  function wireTrigger(card: HTMLElement, embed: HTMLElement): Mock {
    const cardClick = vi.fn();
    card.addEventListener('click', cardClick);
    embed.addEventListener('click', (e) =>
      handleImageViewerTrigger(e, 'n.md', app, cleanupFns, clones, false)
    );
    return cardClick;
  }

  // A placeholder press belongs to the card, whose click handler opens the note exactly as on a card without an image
  it('an unpainted image opens nothing, and the click reaches the card', () => {
    const { card, embed } = buildCard();
    const img = embed.querySelector('img') as HTMLImageElement;
    Object.defineProperty(img, 'naturalWidth', {
      configurable: true,
      value: 0,
    });
    const cardClick = wireTrigger(card, embed);

    embed.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(clones.size).toBe(0);
    expect(app.workspace.openLinkText).not.toHaveBeenCalled();
    expect(cardClick).toHaveBeenCalledTimes(1);
  });

  // The control for the case above: a live image's press stops at the embed, so reaching the card there is the early return's doing, not the wiring's
  it('a painted image opens the image viewer, and the click never reaches the card', () => {
    const { card, embed } = buildCard();
    const cardClick = wireTrigger(card, embed);

    embed.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(clones.size).toBe(1);
    expect(cardClick).not.toHaveBeenCalled();
  });

  /** One row of the isImageViewerTriggerLive truth table: a label, the expected answer, and what to do to a painted, fade-lifted buildCard() first. */
  type TriggerLiveCase = [
    label: string,
    expected: boolean,
    arrange: (card: HTMLElement, img: HTMLImageElement) => void,
  ];

  const TRIGGER_LIVE_CASES: TriggerLiveCase[] = [
    ['painted, with the fade lifted', true, () => {}],
    [
      'naturalWidth 0',
      false,
      (_card, img) =>
        Object.defineProperty(img, 'naturalWidth', {
          configurable: true,
          value: 0,
        }),
    ],
    [
      'scrub-loading',
      false,
      (_card, img) => img.classList.add('scrub-loading'),
    ],
    [
      'dynamic-views-hidden',
      false,
      (_card, img) => img.classList.add('dynamic-views-hidden'),
    ],
    ['fade not lifted', false, (card) => card.classList.remove('image-ready')],
    // Live, so openImageViewer's own console.warn path still handles it
    ['no img', true, (_card, img) => img.remove()],
  ];

  it.each(TRIGGER_LIVE_CASES)(
    'isImageViewerTriggerLive: %s → %s',
    (_label, expected, arrange) => {
      const { card, embed } = buildCard();
      arrange(card, embed.querySelector('img') as HTMLImageElement);

      expect(isImageViewerTriggerLive(embed)).toBe(expected);
    }
  );

  it('a painted image carrying scrub-loading opens nothing', () => {
    const { embed } = buildCard();
    embed.querySelector('img')!.classList.add('scrub-loading');

    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

    expect(clones.size).toBe(0);
  });

  it('a painted image carrying dynamic-views-hidden opens nothing', () => {
    const { embed } = buildCard();
    embed.querySelector('img')!.classList.add('dynamic-views-hidden');

    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

    expect(clones.size).toBe(0);
  });

  it('a painted image on a card with neither image-ready nor interact opens nothing, and the same card opens once interact is set', () => {
    const { card, embed } = buildCard();
    card.classList.remove('image-ready');

    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );
    expect(clones.size).toBe(0);

    card.classList.add('interact');
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );
    expect(clones.size).toBe(1);
  });

  // image-has-pixels is the first-rows watcher's own fade-lift marker (image-loader.ts), set well before image-ready — the click gate must honor it too, or a tap during that window would be swallowed.
  it('a painted image on a card carrying image-has-pixels but neither image-ready nor interact opens', () => {
    const { embed, card } = buildCard();
    card.classList.remove('image-ready');
    card.classList.add('image-has-pixels');

    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

    expect(clones.size).toBe(1);
  });

  it('an unpainted slideshow-img-current opens nothing, even with the next image painted', () => {
    const { embed, currentImg, nextImg } = buildSlideshowTriggerCard();
    Object.defineProperty(currentImg, 'naturalWidth', {
      configurable: true,
      value: 0,
    });
    Object.defineProperty(nextImg, 'naturalWidth', {
      configurable: true,
      value: 100,
    });

    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

    expect(clones.size).toBe(0);
  });

  it('a painted slideshow-img-current opens, even with the next image unpainted', () => {
    const { embed, currentImg, nextImg } = buildSlideshowTriggerCard();
    Object.defineProperty(currentImg, 'naturalWidth', {
      configurable: true,
      value: 100,
    });
    Object.defineProperty(nextImg, 'naturalWidth', {
      configurable: true,
      value: 0,
    });

    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );

    expect(clones.size).toBe(1);
  });
});

describe('setupUnpaintedImageCursor', () => {
  // A manually-flushed queue, mirroring image-viewer-gestures.test.ts's own rAF stub — the one frame check under test here is exactly the kind of mid-frame state a real rAF cannot pause on. The re-check timer that follows it runs on fake timers, faked alone so the stub keeps the frames.
  interface FakeRaf {
    flush: (now?: number) => void;
    pending: () => number;
  }

  function installFakeRaf(): FakeRaf {
    let nextId = 1;
    const callbacks = new Map<number, FrameRequestCallback>();
    window.requestAnimationFrame = (cb: FrameRequestCallback): number => {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    };
    window.cancelAnimationFrame = (handle: number): void => {
      callbacks.delete(handle);
    };
    return {
      flush(now = 0) {
        const pending = Array.from(callbacks.values());
        callbacks.clear();
        for (const cb of pending) cb(now);
      },
      pending: () => callbacks.size,
    };
  }

  let raf: FakeRaf;

  // Matches UNPAINTED_CURSOR_RECHECK_MS in image-viewer.ts.
  const RECHECK_MS = 100;

  beforeEach(() => {
    raf = installFakeRaf();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  /** A `buildCard()` embed with its image's paint state pinned for the test. */
  function buildTrigger(
    naturalWidth: number,
    complete: boolean
  ): { embed: HTMLElement; card: HTMLElement; img: HTMLImageElement } {
    const { card, embed } = buildCard();
    const img = embed.querySelector('img') as HTMLImageElement;
    Object.defineProperty(img, 'naturalWidth', {
      configurable: true,
      value: naturalWidth,
    });
    Object.defineProperty(img, 'complete', {
      configurable: true,
      value: complete,
    });
    return { embed, card, img };
  }

  const move = (
    embed: HTMLElement,
    pointerType: 'mouse' | 'pen' | 'touch' = 'mouse',
    pressure = 0
  ): void => {
    embed.dispatchEvent(
      new PointerEvent('pointermove', { pointerType, pressure })
    );
  };

  const leave = (
    embed: HTMLElement,
    pointerType: 'mouse' | 'pen' | 'touch' = 'mouse',
    pressure = 0
  ): void => {
    embed.dispatchEvent(
      new PointerEvent('pointerleave', { pointerType, pressure })
    );
  };

  it('a mouse pointermove over an unpainted, incomplete image adds image-unpainted, clearing once the image paints', () => {
    const { embed, card, img } = buildTrigger(0, false);
    setupUnpaintedImageCursor(embed, card, new AbortController().signal);

    move(embed);
    expect(card.classList.contains('image-unpainted')).toBe(true);

    Object.defineProperty(img, 'naturalWidth', {
      configurable: true,
      value: 100,
    });
    raf.flush();

    expect(card.classList.contains('image-unpainted')).toBe(false);
    expect(raf.pending()).toBe(0);
  });

  it('a broken image — complete, still unpainted — keeps the class and stops polling after one flush', () => {
    const { embed, card } = buildTrigger(0, true);
    setupUnpaintedImageCursor(embed, card, new AbortController().signal);

    move(embed);
    expect(raf.pending()).toBe(1);
    raf.flush();

    expect(card.classList.contains('image-unpainted')).toBe(true);
    expect(raf.pending()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a pointer resting on an unpainted, loading image re-checks on a 100ms timer after its one frame, clearing the class once the image paints', () => {
    const { embed, card, img } = buildTrigger(0, false);
    setupUnpaintedImageCursor(embed, card, new AbortController().signal);

    move(embed);
    raf.flush();
    expect(raf.pending()).toBe(0);
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(RECHECK_MS);
    expect(card.classList.contains('image-unpainted')).toBe(true);
    expect(vi.getTimerCount()).toBe(1);

    Object.defineProperty(img, 'naturalWidth', {
      configurable: true,
      value: 100,
    });
    vi.advanceTimersByTime(RECHECK_MS);

    expect(card.classList.contains('image-unpainted')).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(raf.pending()).toBe(0);
  });

  it('stops re-checking once the image completes still unpainted', () => {
    const { embed, card, img } = buildTrigger(0, false);
    setupUnpaintedImageCursor(embed, card, new AbortController().signal);
    move(embed);
    raf.flush();

    Object.defineProperty(img, 'complete', {
      configurable: true,
      value: true,
    });
    vi.advanceTimersByTime(RECHECK_MS);

    expect(card.classList.contains('image-unpainted')).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  // A main-window timer outlives a closed popout, where the frame chain it replaced died with the window
  it('stops re-checking once the embed is detached', () => {
    const { embed, card } = buildTrigger(0, false);
    setupUnpaintedImageCursor(embed, card, new AbortController().signal);
    move(embed);
    raf.flush();

    card.remove();
    vi.advanceTimersByTime(RECHECK_MS);

    expect(vi.getTimerCount()).toBe(0);
  });

  // The move's own frame check is what catches a hover scrub's src swap before paint, so it still runs, and takes the pending timer over
  it('a move while a re-check is pending replaces it rather than starting a second chain', () => {
    const { embed, card } = buildTrigger(0, false);
    setupUnpaintedImageCursor(embed, card, new AbortController().signal);
    move(embed);
    raf.flush();
    expect(vi.getTimerCount()).toBe(1);

    move(embed);
    expect(raf.pending()).toBe(1);
    raf.flush();

    expect(vi.getTimerCount()).toBe(1);
  });

  it('pointerleave clears a pending re-check', () => {
    const { embed, card } = buildTrigger(0, false);
    setupUnpaintedImageCursor(embed, card, new AbortController().signal);
    move(embed);
    raf.flush();
    expect(vi.getTimerCount()).toBe(1);

    leave(embed);

    expect(card.classList.contains('image-unpainted')).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('aborting the signal clears a pending re-check', () => {
    const { embed, card } = buildTrigger(0, false);
    const controller = new AbortController();
    setupUnpaintedImageCursor(embed, card, controller.signal);
    move(embed);
    raf.flush();
    expect(vi.getTimerCount()).toBe(1);

    controller.abort();

    expect(vi.getTimerCount()).toBe(0);
  });

  it('pointerleave removes the class and cancels the pending frame', () => {
    const { embed, card } = buildTrigger(0, false);
    setupUnpaintedImageCursor(embed, card, new AbortController().signal);
    move(embed);
    expect(raf.pending()).toBe(1);

    leave(embed);

    expect(card.classList.contains('image-unpainted')).toBe(false);
    expect(raf.pending()).toBe(0);
  });

  // isHoverPointer would reject a pressured pen, which is exactly why the leave listener must not filter through it: a pen that hovered on and then touched down leaves with pressure > 0, and filtering it out here would strand the class.
  it('a pen leave with pressure still removes the class', () => {
    const { embed, card } = buildTrigger(0, false);
    setupUnpaintedImageCursor(embed, card, new AbortController().signal);
    move(embed, 'pen', 0);

    leave(embed, 'pen', 0.5);

    expect(card.classList.contains('image-unpainted')).toBe(false);
    expect(raf.pending()).toBe(0);
  });

  it('a touch pointermove does nothing', () => {
    const { embed, card } = buildTrigger(0, false);
    setupUnpaintedImageCursor(embed, card, new AbortController().signal);

    move(embed, 'touch');

    expect(card.classList.contains('image-unpainted')).toBe(false);
    expect(raf.pending()).toBe(0);
  });

  it('aborting the signal leaves no frame pending', () => {
    const { embed, card } = buildTrigger(0, false);
    const controller = new AbortController();
    setupUnpaintedImageCursor(embed, card, controller.signal);
    move(embed);
    expect(raf.pending()).toBe(1);

    controller.abort();

    expect(raf.pending()).toBe(0);
  });
});
