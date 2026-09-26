import { vi } from 'vitest';
import type { App } from 'obsidian';

import {
  cleanupAllViewers,
  noteImageViewerTriggerPress,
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

/** A click on the embed, with `currentTarget` pinned as the real listener would leave it, after the press that began it. `pressPointerType` is the pointer type that press reports — WebKit reports a tap's click as `mouse` too, so only the press tells a finger from a hover pointer. */
export function triggerClick(
  embed: HTMLElement,
  x: number,
  y: number,
  pressPointerType: 'mouse' | 'pen' | 'touch' = 'mouse'
): MouseEvent {
  noteImageViewerTriggerPress(
    embed,
    new PointerEvent('pointerdown', {
      pointerType: pressPointerType,
      pressure: 0.5,
      clientX: x,
      clientY: y,
    })
  );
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
  const embed = document.createElement('div');
  const img = document.createElement('img');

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

/** The members of an `Animation` the image viewer touches, on the stand-in the harness's `Element.animate` returns. */
export interface StubAnimation {
  cancel: ReturnType<typeof vi.fn>;
  finish: ReturnType<typeof vi.fn>;
  onfinish: (() => void) | null;
  oncancel: (() => void) | null;
}

/** One `Element.animate` call, as the harness records it. */
export interface AnimateCall {
  target: Element;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions | undefined;
  animation: StubAnimation;
}

/** What `setupViewerHarness` hands a test: the harness, and every `Element.animate` call made since, in call order. */
export interface ViewerTestSetup extends ViewerTestHarness {
  animateCalls: AnimateCall[];
}

// `Element.animate` as it stood before the harness replaced it, for teardown to put back. jsdom has none, so this is normally undefined and teardown removes the stub outright.
let animateBeforeHarness: PropertyDescriptor | undefined;

/** Fresh app/cleanup maps, a hover-capable matchMedia and a recording `Element.animate` — the setup every image viewer describe block in image-viewer-hover.test.ts and image-viewer-preload.test.ts repeats. */
export function setupViewerHarness(): ViewerTestSetup {
  const app = makeApp();
  const cleanupFns = new Map<HTMLElement, () => void>();
  const clones = new Map<HTMLElement, HTMLElement>();
  window.matchMedia = vi.fn(() => ({ matches: true })) as never;
  const animateCalls: AnimateCall[] = [];
  animateBeforeHarness = Object.getOwnPropertyDescriptor(
    Element.prototype,
    'animate'
  );
  // jsdom ships no Web Animations API and loads no picture, so every image viewer it opens waits on a download, and that open fades its chrome in through `Element.animate` at once
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: function (
      this: Element,
      keyframes: Keyframe[],
      options?: KeyframeAnimationOptions
    ): StubAnimation {
      const animation: StubAnimation = {
        cancel: vi.fn(),
        finish: vi.fn(),
        onfinish: null,
        oncancel: null,
      };
      animateCalls.push({ target: this, keyframes, options, animation });
      return animation;
    },
  });
  return { app, cleanupFns, clones, animateCalls };
}

/** Runs every recorded animation's `onfinish` once, as the browser does when each has run its course — how a test lets an animated close reach its teardown. */
export function finishAnimations(animateCalls: AnimateCall[]): void {
  for (const { animation } of animateCalls) {
    const onfinish = animation.onfinish;
    animation.onfinish = null;
    onfinish?.();
  }
}

/** Tears down every image viewer opened during a test, and resets the DOM/mock state the next test relies on starting clean. */
export function teardownViewerHarness(harness: ViewerTestHarness): void {
  cleanupAllViewers(harness.cleanupFns, harness.clones);
  document.body.replaceChildren();
  document.body.className = '';
  vi.restoreAllMocks();
  if (animateBeforeHarness) {
    Object.defineProperty(Element.prototype, 'animate', animateBeforeHarness);
  } else {
    Reflect.deleteProperty(Element.prototype, 'animate');
  }
  animateBeforeHarness = undefined;
}
