/**
 * Hover-state handover across an image viewer round trip.
 *
 * The image viewer is not a fourth source of `.interact` — `viewer-active` makes the hover-intent deactivation in shared-renderer.ts early-return, so the real pointerleave is swallowed and never fires again. Closing the image viewer is therefore standing in for that missing exit, and it must move the hover source and nothing else.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { App } from 'obsidian';
import { Platform } from 'obsidian';

import { handleImageViewerTrigger } from '../../src/core/image-viewer';
import { registerHistoryBack } from '../../src/core/history-back';
import { setInteractSource } from '../../src/core/hover-and-touch';
import {
  buildCard,
  CARD_RECT,
  finishAnimations,
  lastScopeHandler,
  setupViewerHarness,
  stubRect,
  teardownViewerHarness,
  triggerClick,
  type AnimateCall,
} from '../helpers/viewer-fixtures';

vi.mock('../../src/core/history-back', () => ({
  registerHistoryBack: vi.fn(() => vi.fn()),
}));

/** `.card > .card-thumbnail.multi-image > .dynamic-views-image-embed > img`, the shape the scrub handlers listen on. `surface` swaps the thumbnail for a cover, the one surface whose hover zoom a close can resume. */
function buildMultiImageCard(
  surface: 'card-thumbnail' | 'card-cover' = 'card-thumbnail'
): { card: HTMLElement; scrub: HTMLElement; embed: HTMLElement } {
  const card = document.createElement('div');
  card.className = 'card';
  const scrub = document.createElement('div');
  scrub.className = `${surface} multi-image`;
  const embed = document.createElement('div');
  embed.className = 'dynamic-views-image-embed';
  const img = document.createElement('img');
  img.setAttribute('src', 'app://local/pic.png');
  embed.appendChild(img);
  scrub.appendChild(embed);
  card.appendChild(scrub);
  document.body.appendChild(card);
  stubRect(card, CARD_RECT);
  stubRect(scrub, { left: 0, top: 0, right: 100, bottom: 100 });
  return { card, scrub, embed };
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
  // jsdom loads no picture, so every close here lands while the image viewer still waits on its download and fades the chrome out first: the handover runs at teardown, once that fade finishes
  let animateCalls: AnimateCall[];

  beforeEach(() => {
    ({ app, cleanupFns, clones, animateCalls } = setupViewerHarness());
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
      false,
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
      false,
      false
    );
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );
    finishAnimations(animateCalls);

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
      false,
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
      false,
      false
    );
    finishAnimations(animateCalls);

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
      false,
      false
    );
    stubRect(card, { left: 500, top: 500, right: 700, bottom: 700 });
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );
    finishAnimations(animateCalls);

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
        false,
        false
      );
      stubRect(card, { left: 500, top: 500, right: 700, bottom: 700 });
      handleImageViewerTrigger(
        triggerClick(embed, 10, 10),
        'n.md',
        app,
        cleanupFns,
        clones,
        false,
        false
      );
      finishAnimations(animateCalls);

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
      triggerClick(embed, 10, 10, 'touch'),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );
    stubRect(card, { left: 500, top: 500, right: 700, bottom: 700 });
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10, 'touch'),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );
    finishAnimations(animateCalls);

    expect(card.classList.contains('interact-hover')).toBe(true);
  });

  // The press that opened the image viewer is a Pencil tap, not a hover, so its point is not a cursor still on the card. Restoring from it would pin the hover on after the Pencil has gone.
  it('releases the hover source on a Pencil-only device even with the tap over the card', () => {
    mockPencilOnlyMedia();
    const { card, embed } = buildCard();
    setInteractSource(card, 'hover', true);
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10, 'pen'),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10, 'pen'),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );
    finishAnimations(animateCalls);

    expect(card.classList.contains('interact-hover')).toBe(false);
    expect(card.classList.contains('interact')).toBe(false);
  });

  it('restores the hover source under a Pencil still hovering over the card', () => {
    mockPencilOnlyMedia();
    const { card, embed } = buildCard();
    setInteractSource(card, 'hover', true);
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10, 'pen'),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );
    const overlay = clones.get(embed);
    expect(overlay).toBeDefined();
    sendToOverlay(overlay!, 'pointermove', 'pen', 10, 10);
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10, 'pen'),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );
    finishAnimations(animateCalls);

    expect(card.classList.contains('interact-hover')).toBe(true);
  });
});

describe('closeImageViewer scrub handover', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;
  // The scrub resumes at teardown, which a close over a picture still downloading — jsdom's every picture — reaches once its chrome fade finishes
  let animateCalls: AnimateCall[];

  beforeEach(() => {
    ({ app, cleanupFns, clones, animateCalls } = setupViewerHarness());
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
  });

  /** Opens the image viewer from a tap inside the scrub surface, runs `whileOpen` against its overlay, closes it, and returns what the surface received. `slid` marks the surface's frame as one a swipe slid in, as the touch swipe does. `press` is the pointer type the press beginning each click reports, and `parts` a card the caller built, for a test that inspects it afterwards. */
  function roundTrip(
    whileOpen?: (overlay: HTMLElement) => void,
    {
      slid = false,
      press = 'mouse',
      parts = buildMultiImageCard(),
    }: {
      slid?: boolean;
      press?: 'mouse' | 'pen' | 'touch';
      parts?: { scrub: HTMLElement; embed: HTMLElement };
    } = {}
  ): PointerEvent[] {
    const { scrub, embed } = parts;
    if (slid) scrub.dataset.slidFrame = '1';
    const received: PointerEvent[] = [];
    const record = (e: Event) => received.push(e as PointerEvent);
    scrub.addEventListener('pointermove', record);
    scrub.addEventListener('pointerleave', record);
    const click = () =>
      handleImageViewerTrigger(
        triggerClick(embed, 10, 10, press),
        'n.md',
        app,
        cleanupFns,
        clones,
        false,
        false
      );
    click();
    const overlay = clones.get(embed);
    expect(overlay).toBeDefined();
    whileOpen?.(overlay!);
    click();
    finishAnimations(animateCalls);
    return received;
  }

  it('resumes scrubbing at a mouse cursor still over the surface', () => {
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
    const received = roundTrip();

    expect(received.map((e) => e.type)).toEqual(['pointermove']);
    expect(received[0].clientX).toBe(10);
    expect(received[0].pointerType).toBe('mouse');
  });

  // A frame no swipe slid in counts as a scrub: with no hover pointer to resume at, the close resets it
  it('resets an unslid frame to the first image on a touch-only device', () => {
    window.matchMedia = vi.fn(() => ({ matches: false })) as never;
    const received = roundTrip(undefined, { press: 'touch' });

    expect(received.map((e) => e.type)).toEqual(['pointerleave']);
    // The scrub handlers drop anything isHoverPointer rejects
    expect(received[0].pointerType).toBe('mouse');
  });

  // Scrub resets, slide keeps: a frame a swipe slid in stays whatever the device and wherever the pointer rests
  it.each([
    ['a touch-only device', false],
    ['a mouse device with the cursor over the surface', true],
  ])('keeps a frame a swipe slid in on %s', (_label, hover) => {
    window.matchMedia = vi.fn(() => ({ matches: hover })) as never;
    const received = roundTrip(undefined, {
      slid: true,
      press: hover ? 'mouse' : 'touch',
    });

    expect(received).toEqual([]);
  });

  it('resets to the first image on a Pencil-only device despite the tap inside the surface', () => {
    mockPencilOnlyMedia();
    const received = roundTrip(undefined, { press: 'pen' });

    expect(received.map((e) => e.type)).toEqual(['pointerleave']);
  });

  it('resumes scrubbing under a Pencil still hovering over the surface', () => {
    mockPencilOnlyMedia();
    const received = roundTrip(
      (overlay) => sendToOverlay(overlay, 'pointermove', 'pen'),
      { press: 'pen' }
    );

    expect(received.map((e) => e.type)).toEqual(['pointermove']);
    expect(received[0].clientX).toBe(20);
  });

  // WebKit reports a Pencil already hovering where the overlay opens with a pointerover, before it moves
  it('resumes under a Pencil that hovered in place without moving', () => {
    mockPencilOnlyMedia();
    const received = roundTrip(
      (overlay) => sendToOverlay(overlay, 'pointerover', 'pen'),
      { press: 'pen' }
    );

    expect(received.map((e) => e.type)).toEqual(['pointermove']);
  });

  it('resets once the Pencil is lifted out of hover range', () => {
    mockPencilOnlyMedia();
    const received = roundTrip(
      (overlay) => {
        sendToOverlay(overlay, 'pointermove', 'pen');
        sendToOverlay(overlay, 'pointerleave', 'pen', -1, -1);
      },
      { press: 'pen' }
    );

    expect(received.map((e) => e.type)).toEqual(['pointerleave']);
  });

  it('never takes a finger over the overlay for a cursor', () => {
    window.matchMedia = vi.fn(() => ({ matches: false })) as never;
    const received = roundTrip(
      (overlay) => sendToOverlay(overlay, 'pointermove', 'touch'),
      { press: 'touch' }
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

  // The measured iPad bug: a trackpad iPad matches every hover query and WebKit reports the tap's click as a mouse, so only the finger's press stops its point being taken for a cursor resting on the card
  it('never takes the finger tap that opened the image viewer for a cursor on a trackpad iPad', () => {
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
    const parts = buildMultiImageCard('card-cover');
    const received = roundTrip(undefined, { press: 'touch', parts });

    expect(received.map((e) => e.type)).toEqual(['pointerleave']);
    expect(parts.card.classList.contains('interact-hover')).toBe(false);
    expect(parts.card.classList.contains('interact')).toBe(false);
    expect(parts.card.dataset.zoomResume).toBeUndefined();
  });

  it('resets when the mouse has left the window', () => {
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
    const received = roundTrip((overlay) =>
      sendToOverlay(overlay, 'pointerleave', 'mouse', -1, -1)
    );

    expect(received.map((e) => e.type)).toEqual(['pointerleave']);
  });

  /** A click on the embed that no recorded press began — the embed's capture listener never saw one. */
  function clickWithoutPress(embed: HTMLElement): MouseEvent {
    const e = new MouseEvent('click', {
      bubbles: true,
      clientX: 10,
      clientY: 10,
    });
    Object.defineProperty(e, 'currentTarget', { value: embed });
    return e;
  }

  /** Every scrub event the surface receives from here on. */
  function recordScrub(scrub: HTMLElement): PointerEvent[] {
    const received: PointerEvent[] = [];
    const record = (e: Event) => received.push(e as PointerEvent);
    scrub.addEventListener('pointermove', record);
    scrub.addEventListener('pointerleave', record);
    return received;
  }

  const trigger = (e: MouseEvent) =>
    handleImageViewerTrigger(e, 'n.md', app, cleanupFns, clones, false, false);

  // Nothing tells a finger from a hover pointer without the press, so a click with none seeds nothing
  it('seeds no cursor from a click with no recorded press', () => {
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
    const { scrub, embed } = buildMultiImageCard();
    const received = recordScrub(scrub);

    trigger(clickWithoutPress(embed));
    expect(clones.get(embed)).toBeDefined();
    trigger(clickWithoutPress(embed));
    finishAnimations(animateCalls);

    expect(received.map((e) => e.type)).toEqual(['pointerleave']);
  });

  // The click consumes the press it takes, so a later click the same press never began cannot answer for it
  it('lets one mouse press seed only the click it began', () => {
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
    const { scrub, embed } = buildMultiImageCard();
    const received = recordScrub(scrub);
    trigger(triggerClick(embed, 10, 10));
    trigger(clickWithoutPress(embed));
    finishAnimations(animateCalls);
    // The press seeded the round trip it began
    expect(received.map((e) => e.type)).toEqual(['pointermove']);

    trigger(clickWithoutPress(embed));
    expect(clones.get(embed)).toBeDefined();
    trigger(clickWithoutPress(embed));
    finishAnimations(animateCalls);

    expect(received.map((e) => e.type)).toEqual([
      'pointermove',
      'pointerleave',
    ]);
  });
});

describe('image viewer keyboard handling', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;
  let animateCalls: AnimateCall[];

  const open = (embed: HTMLElement) =>
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false,
      false
    );

  beforeEach(() => {
    ({ app, cleanupFns, clones, animateCalls } = setupViewerHarness());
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
    // The picture is still downloading, so the close fades the chrome out before teardown
    finishAnimations(animateCalls);

    expect(clones.size).toBe(0);
  });
});

describe('image viewer history back', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;
  let animateCalls: AnimateCall[];

  beforeEach(() => {
    ({ app, cleanupFns, clones, animateCalls } = setupViewerHarness());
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
      false,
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
      false,
      false
    );
    expect(clones.size).toBe(1);

    onBack?.();
    // Released at teardown, which a close over a picture still downloading reaches once its chrome fade finishes
    expect(release).not.toHaveBeenCalled();
    finishAnimations(animateCalls);

    expect(clones.size).toBe(0);
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe('image viewer trigger on an image with no pixels yet', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;

  beforeEach(() => {
    ({ app, cleanupFns, clones } = setupViewerHarness());
  });

  afterEach(() => {
    teardownViewerHarness({ app, cleanupFns, clones });
  });

  // A picture still downloading behaves like any other card image: the press belongs to the image viewer, and a real bubbling click is what shows stopPropagation keeping it off the card
  it('opens the image viewer, and the click never reaches the card', () => {
    const { card, embed } = buildCard();
    const img = embed.querySelector('img') as HTMLImageElement;
    Object.defineProperty(img, 'naturalWidth', {
      configurable: true,
      value: 0,
    });
    Object.defineProperty(img, 'complete', {
      configurable: true,
      value: false,
    });
    const cardClick = vi.fn();
    card.addEventListener('click', cardClick);
    embed.addEventListener('click', (e) =>
      handleImageViewerTrigger(e, 'n.md', app, cleanupFns, clones, false, false)
    );

    embed.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(clones.get(embed)?.isConnected).toBe(true);
    expect(cardClick).not.toHaveBeenCalled();
  });
});
