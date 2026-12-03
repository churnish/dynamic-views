/**
 * Image viewer lifecycle across the module-scope registries every view shares: two views' image viewers side by side, the bulk entry points `closeAllViewers` and `hasOpenViewer`, a second close on a closing clone, a view torn down mid-close, a held Space, a setup that fails after the frame claim or after its keys are pushed, and the YouTube upgrade's guards against a probe that answers late.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PopoverSuggest, type App } from 'obsidian';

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
  setViewerScrubHandle,
} from '../../src/core/image-viewer';
import { VIEWER_ANIM_FALLBACK_MS } from '../../src/core/image-viewer-pose';
import {
  createViewerHost,
  type ViewerHost,
} from '../../src/core/image-viewer-session';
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
  completeRecordedAnimations,
  lastScopeHandler,
  setupViewerHarness,
  stubRect,
  teardownViewerHarness,
  triggerClick,
  type AnimateCall,
} from '../helpers/viewer-fixtures';

let app: App;
let firstView: ViewerHost;
let animateCalls: AnimateCall[];

beforeEach(() => {
  const harness = setupViewerHarness();
  ({ app, animateCalls } = harness);
  firstView = harness.host;
  vi.mocked(focusFrame).mockClear();
  vi.mocked(resolveYouTubeThumbnail).mockClear();
});

afterEach(() => {
  teardownViewerHarness({ app, host: firstView });
});

/** A click on `embed`, handled by the view that owns `view`. */
function open(embed: HTMLElement, view: ViewerHost = firstView): void {
  handleImageViewerTrigger(triggerClick(embed, 10, 10), app, view, false);
}

const pressEscape = (): void => {
  lastScopeHandler(app)(new KeyboardEvent('keydown', { key: 'Escape' }));
};

describe('image viewers open in two views', () => {
  let secondView: ViewerHost;

  beforeEach(() => {
    secondView = createViewerHost();
  });

  afterEach(() => {
    cleanupAllViewers(secondView);
  });

  // The module-scope registries are pruned per clone, never cleared: clearing them from one view's teardown would strand the other view's image viewer with every close path dead
  it("tearing one view down leaves the other view's image viewer every close path", () => {
    const first = buildCard('two-views-first');
    const second = buildCard('two-views-second');
    open(first.embed);
    open(second.embed, secondView);
    const secondScope = vi.mocked(app.keymap.pushScope).mock.calls.at(-1)?.[0];
    const secondClone = secondView.sessions.get(second.embed)!.clone;

    cleanupAllViewers(firstView);

    expect(firstView.sessions.size).toBe(0);
    expect(hasOpenViewer()).toBe(true);
    expect(app.keymap.popScope).not.toHaveBeenCalledWith(secondScope);

    secondClone
      .querySelector<HTMLElement>('.dynamic-views-viewer-close')!
      .click();
    completeRecordedAnimations(animateCalls);

    expect(secondClone.isConnected).toBe(false);
    expect(secondView.sessions.size).toBe(0);
    expect(hasOpenViewer()).toBe(false);
  });

  it('closeAllViewers closes every view’s image viewer at once, with no close animation', () => {
    const first = buildCard('close-all-first');
    const second = buildCard('close-all-second');
    open(first.embed);
    open(second.embed, secondView);
    const clones = [
      firstView.sessions.get(first.embed)!.clone,
      secondView.sessions.get(second.embed)!.clone,
    ];
    const animationsBeforeClose = animateCalls.length;

    closeAllViewers();

    expect(clones.map((clone) => clone.isConnected)).toEqual([false, false]);
    expect(firstView.sessions.size).toBe(0);
    expect(secondView.sessions.size).toBe(0);
    expect(animateCalls).toHaveLength(animationsBeforeClose);
    expect(hasOpenViewer()).toBe(false);
  });

  it('closeAllViewers still reaches the other view after one view is torn down', () => {
    const first = buildCard('close-all-after-first');
    const second = buildCard('close-all-after-second');
    open(first.embed);
    open(second.embed, secondView);
    const secondClone = secondView.sessions.get(second.embed)!.clone;

    cleanupAllViewers(firstView);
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
    completeRecordedAnimations(animateCalls);

    expect(hasOpenViewer()).toBe(false);
  });

  it('reads false once the owning view is torn down', () => {
    const { embed } = buildCard('has-open-cleanup');
    open(embed);

    cleanupAllViewers(firstView);

    expect(hasOpenViewer()).toBe(false);
  });
});

describe('a second close on a closing clone', () => {
  /** `.card > .card-thumbnail.multi-image > .dynamic-views-image-embed > img` — a close restores its scrub surface with one call into the scrub handle registered for it, so counting them counts the restores. */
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

  describe("Native interface's overlay classes", () => {
    // Native interface hides its buttons only over a `.lightbox` without `is-closing`, and fades them back once it gains it
    it('marks the clone a lightbox while open and closing from the first frame of its close', () => {
      const { embed } = buildScrubCard();
      open(embed);
      const clone = firstView.sessions.get(embed)!.clone;
      expect(clone.classList.contains('lightbox')).toBe(true);
      expect(clone.classList.contains('is-closing')).toBe(false);

      pressEscape();
      expect(clone.isConnected).toBe(true);
      expect(clone.classList.contains('is-closing')).toBe(true);
    });
  });

  it('cancels the running close and tears down at once, restoring the source only once', () => {
    const { embed } = buildScrubCard();
    const restores: string[] = [];
    setViewerScrubHandle(embed, {
      resumeAt: () => restores.push('resumeAt'),
      reset: () => restores.push('reset'),
    });
    open(embed);
    const clone = firstView.sessions.get(embed)!.clone;
    const animationsBeforeClose = animateCalls.length;

    // jsdom loads no picture, so this close fades the chrome out over the picture it waits on
    pressEscape();
    const closingFade = animateCalls[animationsBeforeClose];
    expect(clone.dataset.closing).toBe('1');
    expect(clone.isConnected).toBe(true);

    closeAllViewers();

    expect(closingFade.animation.cancel).toHaveBeenCalled();
    expect(clone.isConnected).toBe(false);
    expect(firstView.sessions.size).toBe(0);
    expect(restores).toHaveLength(1);

    // The canceled fade reporting its finish anyway finds the teardown already run
    completeRecordedAnimations(animateCalls);
    expect(restores).toHaveLength(1);
  });
});

describe('a view torn down while a close animates', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // The teardown latches the session, so the close animation reporting its finish anyway, as the second-close test lets one, and its fallback timer find nothing left to run: no second removal, no dismissal armed and no hover restored on a view already gone
  it('removes the clone and releases the history entry once, and touches the card no more after', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { card, embed } = buildCard('torn-down-mid-close');
    // The click's mouse press seeds a cursor resting over the card, so a restore that ran would claim hover
    open(embed);
    const clone = firstView.sessions.get(embed)!.clone;
    const removeClone = vi.spyOn(clone, 'remove');
    const releaseHistory = vi.spyOn(PopoverSuggest.prototype, 'close');

    // jsdom loads no picture, so this close fades the chrome out over the picture it waits on
    pressEscape();
    expect(clone.dataset.closing).toBe('1');

    cleanupAllViewers(firstView);
    completeRecordedAnimations(animateCalls);
    vi.advanceTimersByTime(VIEWER_ANIM_FALLBACK_MS);

    expect(clone.isConnected).toBe(false);
    expect(removeClone).toHaveBeenCalledTimes(1);
    expect(releaseHistory).toHaveBeenCalledTimes(1);
    expect(card.dataset.viewerDismissing).toBeUndefined();
    expect(card.classList.contains('interact-hover')).toBe(false);
    expect(hasOpenViewer()).toBe(false);
  });
});

describe('the Space close', () => {
  it('a repeated keydown never arms the release, so a Space held from before the open does not close it', () => {
    const { embed } = buildCard('space-repeat');
    open(embed);
    const clone = firstView.sessions.get(embed)!.clone;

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
  // A clone registered before the claim would leave the view's map pointing at a removed clone when the claim throws, and the next click would only "close" that
  it('leaves the embed unregistered, so the next click opens an image viewer', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { embed } = buildCard('claim-throws');
    vi.mocked(focusFrame).mockImplementationOnce(() => {
      throw new Error('claim boom');
    });

    open(embed);

    expect(firstView.sessions.size).toBe(0);
    expect(hasOpenViewer()).toBe(false);

    open(embed);

    expect(firstView.sessions.get(embed)?.clone.isConnected).toBe(true);
    expect(hasOpenViewer()).toBe(true);
  });
});

describe('a setup that fails after its keys are pushed', () => {
  // The real registerHistoryBack rethrows what the entry's open throws, and by then the image viewer's keymap scope is pushed: an unwind that missed it would leave every key swallowed by an image viewer that never opened
  it('leaves no image viewer, clone, active card or keymap scope behind', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(PopoverSuggest.prototype, 'open').mockImplementation(() => {
      throw new Error('history boom');
    });
    const { card, embed } = buildCard('history-throws');

    open(embed);

    const viewerScope = vi.mocked(app.keymap.pushScope).mock.calls.at(-1)?.[0];
    expect(viewerScope).toBeDefined();
    expect(app.keymap.popScope).toHaveBeenCalledWith(viewerScope);
    expect(hasOpenViewer()).toBe(false);
    expect(firstView.sessions.size).toBe(0);
    expect(card.classList.contains('viewer-active')).toBe(false);
    expect(document.querySelector('.is-zoomed')).toBeNull();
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
    firstView.sessions.get(embed)!.clone.querySelector('img')!;

  const stepBy = (direction: 'ArrowRight' | 'ArrowLeft'): void => {
    lastScopeHandler(app)(new KeyboardEvent('keydown', { key: direction }));
  };

  // The stand-in reads complete at 120 wide before its load, and the clone copies it: growing it out of the card would measure YouTube's missing picture
  it('waits on a clone holding a complete stand-in, and shows the rung its own step-down reaches', () => {
    const { embed } = buildYouTubeCard('ytstand');
    embed
      .querySelector('img')!
      .setAttribute(
        'src',
        'https://i.ytimg.com/vi_webp/ytstand1/hqdefault.webp'
      );
    let width = 120;
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(
      true
    );
    vi.spyOn(
      HTMLImageElement.prototype,
      'naturalWidth',
      'get'
    ).mockImplementation(() => width);
    vi.spyOn(
      HTMLImageElement.prototype,
      'naturalHeight',
      'get'
    ).mockImplementation(() => (width * 9) / 16);

    open(embed);
    const img = imageOf(embed);
    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(true);

    // The clone's own step-down takes the stand-in's load, unseen by the wait
    img.dispatchEvent(new Event('load'));
    expect(img.getAttribute('src')).toBe(
      'https://i.ytimg.com/vi_webp/ytstand1/mqdefault.webp'
    );
    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(true);

    width = 320;
    img.dispatchEvent(new Event('load'));
    expect(img.classList.contains('dynamic-views-viewer-loading')).toBe(false);
  });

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
    cleanupAllViewers(firstView);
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
