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

/** `.card > .card-thumbnail.multi-image > .dynamic-views-image-embed > img`, the shape the scrub handlers listen on. */
function buildMultiImageCard(): { scrub: HTMLElement; embed: HTMLElement } {
  const card = document.createElement('div');
  card.className = 'card';
  const scrub = document.createElement('div');
  scrub.className = 'card-thumbnail multi-image';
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
    finishAnimations(animateCalls);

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
    finishAnimations(animateCalls);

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
  let animateCalls: AnimateCall[];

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
      handleImageViewerTrigger(e, 'n.md', app, cleanupFns, clones, false)
    );

    embed.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(clones.get(embed)?.isConnected).toBe(true);
    expect(cardClick).not.toHaveBeenCalled();
  });
});
