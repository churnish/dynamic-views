/**
 * Image viewer lifecycle across the module-scope registries every view shares: two views' image viewers side by side, the bulk entry points `closeAllViewers` and `hasOpenViewer`, a second close on a closing clone, a held Space, a setup that fails after the point a clone used to be registered, and the YouTube upgrade's guards against a probe that answers late.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { App } from 'obsidian';

vi.mock('../../src/core/multi-image/preload', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../src/core/multi-image/preload')
  >()),
  focusFrame: vi.fn(() => ({ ready: true })),
}));

// Never answers unless a test hands it a probe of its own
vi.mock('../../src/core/youtube-preview', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/core/youtube-preview')>()),
  resolveYouTubeThumbnail: vi.fn(() => new Promise<never>(() => {})),
}));

import {
  cleanupAllViewers,
  closeAllViewers,
  handleImageViewerTrigger,
  hasOpenViewer,
  setViewerImageSet,
} from '../../src/core/image-viewer';
import { focusFrame } from '../../src/core/multi-image/preload';
import {
  resolveYouTubeThumbnail,
  type YouTubeThumbnailResult,
} from '../../src/core/youtube-preview';
import { deferred } from '../helpers/preload-fixtures';
import {
  flushMicrotasks,
  mainWindowPreloadState,
} from '../helpers/multi-image-fixtures';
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

/** One view's own pair of image viewer maps, as each renderer holds them. */
interface ViewMaps {
  cleanupFns: Map<HTMLElement, () => void>;
  clones: Map<HTMLElement, HTMLElement>;
}

let app: App;
let firstView: ViewMaps;
let animateCalls: AnimateCall[];

beforeEach(() => {
  const harness = setupViewerHarness();
  ({ app, animateCalls } = harness);
  firstView = { cleanupFns: harness.cleanupFns, clones: harness.clones };
  vi.mocked(focusFrame).mockClear();
  vi.mocked(resolveYouTubeThumbnail).mockClear();
});

afterEach(() => {
  teardownViewerHarness({ app, ...firstView });
});

/** A click on `embed`, handled by the view that owns `view`'s maps. */
function open(embed: HTMLElement, view: ViewMaps = firstView): void {
  handleImageViewerTrigger(
    triggerClick(embed, 10, 10),
    'n.md',
    app,
    view.cleanupFns,
    view.clones,
    false,
    false
  );
}

const pressEscape = (): void => {
  lastScopeHandler(app)(new KeyboardEvent('keydown', { key: 'Escape' }));
};

describe('image viewers open in two views', () => {
  let secondView: ViewMaps;

  beforeEach(() => {
    secondView = { cleanupFns: new Map(), clones: new Map() };
  });

  afterEach(() => {
    cleanupAllViewers(secondView.cleanupFns, secondView.clones);
  });

  // The module-scope registries are pruned per clone, never cleared: clearing them from one view's teardown stranded the other view's image viewer with every close path dead
  it("tearing one view down leaves the other view's image viewer every close path", () => {
    const first = buildCard('two-views-first');
    const second = buildCard('two-views-second');
    open(first.embed);
    open(second.embed, secondView);
    const secondScope = vi.mocked(app.keymap.pushScope).mock.calls.at(-1)?.[0];
    const secondClone = secondView.clones.get(second.embed)!;

    cleanupAllViewers(firstView.cleanupFns, firstView.clones);

    expect(firstView.clones.size).toBe(0);
    expect(hasOpenViewer()).toBe(true);
    expect(app.keymap.popScope).not.toHaveBeenCalledWith(secondScope);

    secondClone
      .querySelector<HTMLElement>('.dynamic-views-viewer-close')!
      .click();
    finishAnimations(animateCalls);

    expect(secondClone.isConnected).toBe(false);
    expect(secondView.clones.size).toBe(0);
    expect(hasOpenViewer()).toBe(false);
  });

  it('closeAllViewers closes every view’s image viewer at once, with no close animation', () => {
    const first = buildCard('close-all-first');
    const second = buildCard('close-all-second');
    open(first.embed);
    open(second.embed, secondView);
    const clones = [
      firstView.clones.get(first.embed)!,
      secondView.clones.get(second.embed)!,
    ];
    const animationsBeforeClose = animateCalls.length;

    closeAllViewers();

    expect(clones.map((clone) => clone.isConnected)).toEqual([false, false]);
    expect(firstView.clones.size).toBe(0);
    expect(secondView.clones.size).toBe(0);
    expect(animateCalls).toHaveLength(animationsBeforeClose);
    expect(hasOpenViewer()).toBe(false);
  });

  it('closeAllViewers still reaches the other view after one view is torn down', () => {
    const first = buildCard('close-all-after-first');
    const second = buildCard('close-all-after-second');
    open(first.embed);
    open(second.embed, secondView);
    const secondClone = secondView.clones.get(second.embed)!;

    cleanupAllViewers(firstView.cleanupFns, firstView.clones);
    closeAllViewers();

    expect(secondClone.isConnected).toBe(false);
    expect(hasOpenViewer()).toBe(false);
  });
});

describe('hasOpenViewer', () => {
  it('reads true from open until the close tears the clone down, animation included', () => {
    const { embed } = buildCard('has-open-close');
    expect(hasOpenViewer()).toBe(false);

    open(embed);
    expect(hasOpenViewer()).toBe(true);

    pressEscape();
    // The clone animates out before teardown, and stays registered until then
    expect(hasOpenViewer()).toBe(true);
    finishAnimations(animateCalls);

    expect(hasOpenViewer()).toBe(false);
  });

  it('reads false once the owning view is torn down', () => {
    const { embed } = buildCard('has-open-cleanup');
    open(embed);

    cleanupAllViewers(firstView.cleanupFns, firstView.clones);

    expect(hasOpenViewer()).toBe(false);
  });
});

describe('a second close on a closing clone', () => {
  /** `.card > .card-thumbnail.multi-image > .dynamic-views-image-embed > img` — a close restores its scrub surface with one pointer event, so counting them counts the restores. */
  function buildScrubCard(): { scrub: HTMLElement; embed: HTMLElement } {
    const card = document.createElement('div');
    card.className = 'card';
    const scrub = document.createElement('div');
    scrub.className = 'card-thumbnail multi-image';
    const embed = document.createElement('div');
    embed.className = 'dynamic-views-image-embed';
    const img = document.createElement('img');
    img.setAttribute('src', 'app://local/scrub.png');
    embed.appendChild(img);
    scrub.appendChild(embed);
    card.appendChild(scrub);
    document.body.appendChild(card);
    stubRect(card, CARD_RECT);
    stubRect(scrub, { left: 0, top: 0, right: 100, bottom: 100 });
    return { scrub, embed };
  }

  it('cancels the running close and tears down at once, restoring the source only once', () => {
    const { scrub, embed } = buildScrubCard();
    const restores: string[] = [];
    scrub.addEventListener('pointermove', (e) => restores.push(e.type));
    scrub.addEventListener('pointerleave', (e) => restores.push(e.type));
    open(embed);
    const clone = firstView.clones.get(embed)!;
    const animationsBeforeClose = animateCalls.length;

    // jsdom loads no picture, so this close fades the chrome out over the picture it waits on
    pressEscape();
    const closingFade = animateCalls[animationsBeforeClose];
    expect(clone.dataset.closing).toBe('1');
    expect(clone.isConnected).toBe(true);

    closeAllViewers();

    expect(closingFade.animation.cancel).toHaveBeenCalled();
    expect(clone.isConnected).toBe(false);
    expect(firstView.clones.size).toBe(0);
    expect(restores).toHaveLength(1);

    // The canceled fade reporting its finish anyway finds the teardown already run
    finishAnimations(animateCalls);
    expect(restores).toHaveLength(1);
  });
});

describe('the Space close', () => {
  it('a repeated keydown never arms the release, so a Space held from before the open does not close it', () => {
    const { embed } = buildCard('space-repeat');
    open(embed);
    const clone = firstView.clones.get(embed)!;

    const result = lastScopeHandler(app)(
      new KeyboardEvent('keydown', { key: ' ', repeat: true })
    );
    window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ' }));

    // Consumed all the same, or Space would scroll the pane underneath
    expect(result).toBe(false);
    expect(clone.dataset.closing).toBeUndefined();

    // A fresh press does arm it
    lastScopeHandler(app)(new KeyboardEvent('keydown', { key: ' ' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ' }));
    expect(clone.dataset.closing).toBe('1');
  });
});

describe('a setup that fails after the frame claim', () => {
  // The clone used to be registered before the claim, so a throw from it left the view's map pointing at a removed clone, and the next click only "closed" that
  it('leaves the embed unregistered, so the next click opens an image viewer', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { embed } = buildCard('claim-throws');
    vi.mocked(focusFrame).mockImplementationOnce(() => {
      throw new Error('claim boom');
    });

    open(embed);

    expect(firstView.clones.size).toBe(0);
    expect(hasOpenViewer()).toBe(false);

    open(embed);

    expect(firstView.clones.get(embed)?.isConnected).toBe(true);
    expect(hasOpenViewer()).toBe(true);
  });
});

describe('the YouTube full-resolution upgrade', () => {
  /** A card on YouTube thumbnails, the shape a multi-image cover over video links leaves — each rung-sized, as a card fetches them. `videos` names the video behind each frame, `${tag}1` to `${tag}3` by default. */
  function buildYouTubeCard(
    tag: string,
    videos = [1, 2, 3].map((n) => `${tag}${n}`)
  ): {
    embed: HTMLElement;
    urls: string[];
  } {
    const card = document.createElement('div');
    card.className = 'card';
    const embed = document.createElement('div');
    embed.className = 'dynamic-views-image-embed';
    const img = document.createElement('img');
    const urls = videos.map(
      (video) => `https://i.ytimg.com/vi_webp/${video}/mqdefault.webp`
    );
    img.setAttribute('src', urls[0]);
    embed.appendChild(img);
    card.appendChild(embed);
    document.body.appendChild(card);
    stubRect(card, CARD_RECT);
    setViewerImageSet(
      embed,
      mainWindowPreloadState(urls, new AbortController().signal)
    );
    return { embed, urls };
  }

  /** Hands the next YouTube probe the image viewer makes an answer the test resolves itself. */
  function nextProbe(): (url: string) => Promise<void> {
    const { promise, resolve } = deferred<YouTubeThumbnailResult>();
    vi.mocked(resolveYouTubeThumbnail).mockReturnValueOnce(promise);
    return async (url: string) => {
      resolve({ kind: 'found', url });
      await flushMicrotasks();
    };
  }

  const imageOf = (embed: HTMLElement): HTMLImageElement =>
    firstView.clones.get(embed)!.querySelector('img')!;

  const stepBy = (direction: 'ArrowRight' | 'ArrowLeft'): void => {
    lastScopeHandler(app)(new KeyboardEvent('keydown', { key: direction }));
  };

  // The control the guards below are measured against: an answer landing on an image viewer still showing its frame is applied
  it('swaps in the full-resolution rung when the probe answers', async () => {
    const answerOpen = nextProbe();
    const { embed } = buildYouTubeCard('ytswap');
    open(embed);

    await answerOpen('https://i.ytimg.com/vi_webp/ytswap1/maxresdefault.webp');

    expect(imageOf(embed).src).toBe(
      'https://i.ytimg.com/vi_webp/ytswap1/maxresdefault.webp'
    );
  });

  it('leaves a closing image viewer alone, so the picture never changes mid-close', async () => {
    const answerOpen = nextProbe();
    const { embed, urls } = buildYouTubeCard('ytclosing');
    open(embed);
    const img = imageOf(embed);
    pressEscape();
    expect(img.isConnected).toBe(true);

    await answerOpen(
      'https://i.ytimg.com/vi_webp/ytclosing1/maxresdefault.webp'
    );

    expect(img.src).toBe(urls[0]);
  });

  // Torn down with its view rather than closed, so the clone is gone without ever being marked closing
  it('leaves an image viewer torn down with its view alone', async () => {
    const answerOpen = nextProbe();
    const { embed, urls } = buildYouTubeCard('ytremoved');
    open(embed);
    const img = imageOf(embed);
    cleanupAllViewers(firstView.cleanupFns, firstView.clones);
    expect(img.isConnected).toBe(false);

    await answerOpen(
      'https://i.ytimg.com/vi_webp/ytremoved1/maxresdefault.webp'
    );

    expect(img.src).toBe(urls[0]);
  });

  // The same video at two indices, so only the index — not the address — tells the image viewer has moved
  it('leaves an image viewer that has stepped to another frame alone', async () => {
    const answerOpen = nextProbe();
    const { embed, urls } = buildYouTubeCard('ytstepped', [
      'ytstepped1',
      'ytstepped1',
      'ytstepped2',
    ]);
    open(embed);
    stepBy('ArrowRight');

    await answerOpen(
      'https://i.ytimg.com/vi_webp/ytstepped1/maxresdefault.webp'
    );

    expect(imageOf(embed).src).toBe(urls[1]);
  });

  // Away and back re-probes the same frame, so two answers can arrive for it; only the one that finds the frame as it left it may apply
  it('ignores an answer superseded by a later swap of the same frame', async () => {
    const answerOpen = nextProbe();
    nextProbe();
    const answerReturn = nextProbe();
    const { embed } = buildYouTubeCard('ytsuperseded');
    open(embed);
    stepBy('ArrowRight');
    stepBy('ArrowLeft');

    await answerReturn(
      'https://i.ytimg.com/vi_webp/ytsuperseded1/maxresdefault.webp'
    );
    await answerOpen(
      'https://i.ytimg.com/vi_webp/ytsuperseded1/sddefault.webp'
    );

    expect(imageOf(embed).src).toBe(
      'https://i.ytimg.com/vi_webp/ytsuperseded1/maxresdefault.webp'
    );
  });
});
