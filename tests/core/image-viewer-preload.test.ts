/**
 * Image viewer preload claim: opening the viewer and stepping through it with
 * arrow keys take the card's preload slot exactly like a hover session or a
 * swipe. Recovery paths — the navigation error retry, a click that only closes
 * an already-open viewer — must never claim.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { App } from 'obsidian';

vi.mock('../../src/core/slideshow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/slideshow')>()),
  claimPreload: vi.fn(),
}));

import {
  handleImageViewerTrigger,
  cleanupAllViewers,
  setViewerImageSet,
} from '../../src/core/image-viewer';
import {
  createPreloadState,
  claimPreload,
  type PreloadState,
} from '../../src/core/slideshow';

function makeApp(): App {
  return {
    scope: {},
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
    workspace: { openLinkText: vi.fn() },
  } as unknown as App;
}

/** The shape the mocked `Scope` in tests/__mocks__/obsidian.ts exposes, so a test can invoke a registered key handler directly. */
type MockScope = { handlers: Array<(e: KeyboardEvent) => false | undefined> };

/**
 * `.card > .dynamic-views-image-embed > img`, registered with a real
 * `PreloadState` — the shape `renderSlideshow`/`renderImage` leave behind.
 * Tagged so each test's entries in the shared, module-scope `brokenImageUrls`
 * set never collide with another test's.
 */
function buildCard(tag: string): {
  card: HTMLElement;
  embed: HTMLElement;
  state: PreloadState;
} {
  const urls = [1, 2, 3].map((n) => `https://example.com/${tag}-${n}.png`);
  const card = document.createElement('div');
  card.className = 'card';
  const embed = document.createElement('div');
  embed.className = 'dynamic-views-image-embed';
  const img = document.createElement('img');
  img.setAttribute('src', urls[0]);
  embed.appendChild(img);
  card.appendChild(embed);
  document.body.appendChild(card);
  const state = createPreloadState(urls, new AbortController().signal);
  setViewerImageSet(embed, state);
  return { card, embed, state };
}

/** A click on the embed, with `currentTarget` pinned as the real listener would leave it. */
function triggerClick(embed: HTMLElement, x: number, y: number): MouseEvent {
  const e = new MouseEvent('click', { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(e, 'currentTarget', { value: embed });
  return e;
}

describe('Image viewer preload claim', () => {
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

  /** The registered key handler for the viewer opened by the last `open()` call. */
  const arrowKeyHandler = (): ((e: KeyboardEvent) => false | undefined) => {
    const scope = vi.mocked(app.keymap.pushScope).mock.calls.at(-1)?.[0] as
      MockScope | undefined;
    return scope!.handlers[0];
  };

  beforeEach(() => {
    app = makeApp();
    cleanupFns = new Map();
    clones = new Map();
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
    vi.mocked(claimPreload).mockClear();
  });

  afterEach(() => {
    cleanupAllViewers(cleanupFns, clones);
    document.body.replaceChildren();
    document.body.className = '';
    vi.restoreAllMocks();
  });

  it('claims the registered state once on open', () => {
    const { embed, state } = buildCard('open');

    open(embed);

    expect(claimPreload).toHaveBeenCalledTimes(1);
    expect(claimPreload).toHaveBeenCalledWith(state);
  });

  it('claims again on an arrow step', () => {
    const { embed } = buildCard('step');
    open(embed);
    vi.mocked(claimPreload).mockClear();

    arrowKeyHandler()(new KeyboardEvent('keydown', { key: 'ArrowRight' }));

    expect(claimPreload).toHaveBeenCalledTimes(1);
  });

  it('does not claim on a navigation error retry', () => {
    const { embed } = buildCard('error');
    open(embed);
    arrowKeyHandler()(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    vi.mocked(claimPreload).mockClear();

    const clone = clones.get(embed)!;
    clone.querySelector('img')!.dispatchEvent(new Event('error'));

    expect(claimPreload).not.toHaveBeenCalled();
  });

  it('does not claim when a click only closes an already open viewer', () => {
    const { embed } = buildCard('close');
    open(embed);
    vi.mocked(claimPreload).mockClear();

    open(embed);

    expect(claimPreload).not.toHaveBeenCalled();
  });

  it('does not claim for a card marked no-valid-images', () => {
    const { card, embed } = buildCard('noval');
    card.classList.add('no-valid-images');

    open(embed);

    expect(claimPreload).not.toHaveBeenCalled();
    expect(clones.size).toBe(0);
  });

  it('does not claim when the viewer is disabled', () => {
    document.body.classList.add('dynamic-views-image-viewer-disabled');
    const { embed } = buildCard('disabled');

    open(embed);

    expect(claimPreload).not.toHaveBeenCalled();
    expect(app.workspace.openLinkText).toHaveBeenCalled();
  });
});

describe('Image viewer navigation to an image still loading', () => {
  let app: App;
  let cleanupFns: Map<HTMLElement, () => void>;
  let clones: Map<HTMLElement, HTMLElement>;

  const stepRight = () => {
    const scope = vi.mocked(app.keymap.pushScope).mock.calls.at(-1)?.[0] as
      MockScope | undefined;
    scope!.handlers[0](new KeyboardEvent('keydown', { key: 'ArrowRight' }));
  };

  /** Opens the viewer and returns its image with `complete` pinned to the given value. */
  const openWithComplete = (complete: boolean): HTMLImageElement => {
    const { embed } = buildCard(complete ? 'cached' : 'pending');
    handleImageViewerTrigger(
      triggerClick(embed, 10, 10),
      'n.md',
      app,
      cleanupFns,
      clones,
      false
    );
    const img = clones.get(embed)!.querySelector('img')!;
    Object.defineProperty(img, 'complete', {
      configurable: true,
      get: () => complete,
    });
    return img;
  };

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

  it('keeps the image hidden until the new source loads', () => {
    const img = openWithComplete(false);

    stepRight();
    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(true);

    img.dispatchEvent(new Event('load'));
    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(false);
  });

  it('leaves an already available image visible', () => {
    const img = openWithComplete(true);

    stepRight();

    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(false);
  });
});
