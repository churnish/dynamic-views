import { vi } from 'vitest';
import type { App } from 'obsidian';

import {
  cleanupAllViewers,
  setViewerImageSet,
} from '../../src/core/image-viewer';
import {
  createPreloadState,
  type PreloadState,
} from '../../src/core/slideshow';

/** Fixed card rect every image viewer hover/preload test positions a cursor against. */
export const CARD_RECT = {
  left: 0,
  top: 0,
  right: 200,
  bottom: 200,
} as DOMRect;

export function stubRect(el: HTMLElement, rect: Partial<DOMRect>): void {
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

export function makeApp(): App {
  return {
    scope: { handleKey: vi.fn(() => undefined) },
    keymap: { pushScope: vi.fn(), popScope: vi.fn() },
    workspace: { openLinkText: vi.fn() },
  } as unknown as App;
}

/** A click on the embed, with `currentTarget` pinned as the real listener would leave it. */
export function triggerClick(
  embed: HTMLElement,
  x: number,
  y: number
): MouseEvent {
  const e = new MouseEvent('click', { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(e, 'currentTarget', { value: embed });
  return e;
}

/** `.card > .card-cover > img` — the cover is the embed the trigger fires on. */
export function buildCard(): { card: HTMLElement; embed: HTMLElement };
/**
 * `.card > .dynamic-views-image-embed > img`, registered with a real `PreloadState` — the shape `renderSlideshow`/`renderImage` leave behind. `tag` keeps each test's entries in the shared, module-scope `brokenImageUrls` set from colliding with another test's.
 */
export function buildCard(tag: string): {
  card: HTMLElement;
  embed: HTMLElement;
  state: PreloadState;
};
export function buildCard(tag?: string): {
  card: HTMLElement;
  embed: HTMLElement;
  state?: PreloadState;
} {
  const card = document.createElement('div');
  card.className = 'card';
  // Lifts the card's own image fade so handleImageViewerTrigger's click gate treats the image as a valid trigger.
  card.classList.add('image-ready');
  const embed = document.createElement('div');
  const img = document.createElement('img');
  // jsdom reports naturalWidth 0 forever; the click gate reads it directly, so every fixture must claim decoded pixels to keep opening as it did before the gate existed.
  Object.defineProperty(img, 'naturalWidth', {
    configurable: true,
    value: 100,
  });

  if (tag === undefined) {
    embed.className = 'card-cover';
    img.setAttribute('src', 'app://local/pic.png');
    embed.appendChild(img);
    card.appendChild(embed);
    document.body.appendChild(card);
    stubRect(card, CARD_RECT);
    return { card, embed };
  }

  const urls = [1, 2, 3].map((n) => `https://example.com/${tag}-${n}.png`);
  embed.className = 'dynamic-views-image-embed';
  img.setAttribute('src', urls[0]);
  embed.appendChild(img);
  card.appendChild(embed);
  document.body.appendChild(card);
  stubRect(card, CARD_RECT);
  const state = createPreloadState(urls, new AbortController().signal);
  setViewerImageSet(embed, state);
  return { card, embed, state };
}

/** The shape the mocked `Scope` in tests/__mocks__/obsidian.ts exposes, so a test can invoke a registered key handler directly. */
export type MockScope = {
  handlers: Array<(e: KeyboardEvent) => false | undefined>;
};

/**
 * The registered catch-all key handler for the image viewer opened by the most recent `pushScope` call. Arrows, Escape, Space and `=`/`-` all route through this one handler, so the name is generic rather than arrow-specific.
 */
export function lastScopeHandler(
  app: App
): (e: KeyboardEvent) => false | undefined {
  const scope = vi.mocked(app.keymap.pushScope).mock.calls.at(-1)?.[0] as
    MockScope | undefined;
  return scope!.handlers[0];
}

export interface ViewerTestHarness {
  app: App;
  cleanupFns: Map<HTMLElement, () => void>;
  clones: Map<HTMLElement, HTMLElement>;
}

/** Fresh app/cleanup maps and a hover-capable matchMedia — the setup every image viewer describe block in image-viewer-hover.test.ts and image-viewer-preload.test.ts repeats. */
export function setupViewerHarness(): ViewerTestHarness {
  const app = makeApp();
  const cleanupFns = new Map<HTMLElement, () => void>();
  const clones = new Map<HTMLElement, HTMLElement>();
  window.matchMedia = vi.fn(() => ({ matches: true })) as never;
  return { app, cleanupFns, clones };
}

/** Tears down every image viewer opened during a test, and resets the DOM/mock state the next test relies on starting clean. */
export function teardownViewerHarness(harness: ViewerTestHarness): void {
  cleanupAllViewers(harness.cleanupFns, harness.clones);
  document.body.replaceChildren();
  document.body.className = '';
  vi.restoreAllMocks();
}
