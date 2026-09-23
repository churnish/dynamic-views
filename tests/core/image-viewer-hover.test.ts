/**
 * Hover-state handover across a viewer round trip.
 *
 * The viewer is not a fourth source of `.interact` — `viewer-active` makes the
 * hover-intent deactivation in shared-renderer.ts early-return, so the real
 * pointerleave is swallowed and never fires again. Closing the viewer is
 * therefore standing in for that missing exit, and it must move the hover source
 * and nothing else.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { App } from 'obsidian';
import { Platform } from 'obsidian';

import {
  handleImageViewerTrigger,
  cleanupAllViewers,
} from '../../src/core/image-viewer';
import { setInteractSource } from '../../src/core/hover-and-touch';

function makeApp(): App {
  return {
    scope: {},
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
    workspace: { openLinkText: vi.fn() },
  } as unknown as App;
}

const CARD_RECT = { left: 0, top: 0, right: 200, bottom: 200 } as DOMRect;

function stubRect(el: HTMLElement, rect: Partial<DOMRect>): void {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    width: 0,
    height: 0,
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    toJSON: () => ({}),
    ...rect,
  });
}

/** `.card > .card-cover > img` — the cover is the embed the trigger fires on. */
function buildCard(): { card: HTMLElement; embed: HTMLElement } {
  const card = document.createElement('div');
  card.className = 'card';
  const embed = document.createElement('div');
  embed.className = 'card-cover';
  const img = document.createElement('img');
  img.setAttribute('src', 'app://local/pic.png');
  embed.appendChild(img);
  card.appendChild(embed);
  document.body.appendChild(card);
  stubRect(card, CARD_RECT);
  return { card, embed };
}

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

/** A pointer event sent to the open viewer's overlay, as the tracker there would receive it. */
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

/** A click on the embed, with `currentTarget` pinned as the real listener would leave it. */
function triggerClick(embed: HTMLElement, x: number, y: number): MouseEvent {
  const e = new MouseEvent('click', { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(e, 'currentTarget', { value: embed });
  return e;
}

describe('closeImageViewer hover handover', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;

  beforeEach(() => {
    app = makeApp();
    cleanupFns = new Map();
    clones = new Map();
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
  });

  afterEach(() => {
    cleanupAllViewers(cleanupFns, clones);
    document.body.replaceChildren();
    document.body.className = '';
    vi.restoreAllMocks();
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

  // The restore is gated on hover capability, not on Platform: a tablet with a
  // trackpad is Platform.isMobile and fully hover-capable, and gating on the
  // platform left exactly those devices holding the state the viewer suppressed
  // with no path back out of it.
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

  // A Pencil hovers with `any-hover` false, so the recorded point is the tap
  // that opened the viewer, not a cursor still on the card. Restoring from it
  // would pin the hover on after the Pencil has gone.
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
    app = makeApp();
    cleanupFns = new Map();
    clones = new Map();
  });

  afterEach(() => {
    cleanupAllViewers(cleanupFns, clones);
    document.body.replaceChildren();
    document.body.className = '';
    vi.restoreAllMocks();
  });

  /** Opens the viewer from a tap inside the scrub surface, runs `whileOpen` against its overlay, closes it, and returns what the surface received. */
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

  // The regression: a touch-only iPad skipped the close restore outright, so a
  // card swiped to a later image kept it after the viewer closed.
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

  // WebKit reports a Pencil already hovering where the overlay opens with a
  // pointerover, before it moves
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

  // A trackpad iPad reports `any-hover: hover`, and a finger tap to close must
  // not move the cursor to the tap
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
