/**
 * The YouTube step-down: a stand-in `load` is taken before any other handler, recorded, and the element moved to the next rung not known missing — or, past the last, turned into an ordinary `error`.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { YOUTUBE_RUNG_TIMEOUT_MS } from '../../src/core/constants';
import {
  clearYouTubeThumbnailCache,
  recordMissingRung,
  startThumbnailUrl,
} from '../../src/core/youtube-preview';
import {
  RUNG_PENDING_CLASS,
  armRungTimeout,
  endRungPending,
  endRungPendingIfReal,
  syncRungPending,
  watchThumbnailStepDown,
} from '../../src/core/youtube-step-down';
import { youtubeThumbnailUrl } from '../helpers/thumbnail-urls';

const VIDEO = 'dQw4w9WgXcQ';

/** An img whose decoded width and `complete` flag the case sets, since jsdom decodes nothing. */
function decodingImage(): {
  img: HTMLImageElement;
  decode: (width: number, complete?: boolean) => void;
} {
  const img = document.createElement('img');
  let width = 0;
  let complete = false;
  Object.defineProperty(img, 'naturalWidth', { get: () => width });
  Object.defineProperty(img, 'complete', { get: () => complete });
  return {
    img,
    decode: (next, nextComplete = true) => {
      width = next;
      complete = nextComplete;
    },
  };
}

/** An img whose every `src` write starts a request the case answers by hand: undecoded and incomplete, as a browser reads an uncached URL right after the write. */
function requestingImage(): {
  img: HTMLImageElement;
  decode: (width: number, complete?: boolean) => void;
} {
  const { img, decode } = decodingImage();
  const srcDescriptor = Object.getOwnPropertyDescriptor(
    HTMLImageElement.prototype,
    'src'
  )!;
  Object.defineProperty(img, 'src', {
    get: () => srcDescriptor.get!.call(img) as string,
    set: (value: string) => {
      srcDescriptor.set!.call(img, value);
      decode(0, false);
    },
  });
  return { img, decode };
}

/** The listeners a handler past the step-down would be: the handler property, a plain one and a once one. */
function laterListeners(img: HTMLImageElement, type: 'load' | 'error') {
  const property = vi.fn();
  const plain = vi.fn();
  const once = vi.fn();
  if (type === 'load') img.onload = property;
  else img.onerror = property;
  img.addEventListener(type, plain);
  img.addEventListener(type, once, { once: true });
  return { property, plain, once };
}

describe('watchThumbnailStepDown', () => {
  beforeEach(() => {
    clearYouTubeThumbnailCache();
  });

  it('records a stand-in on maxresdefault, empties the element, steps to sddefault and reports it, unseen by any later listener', () => {
    const { img, decode } = decodingImage();
    const onStep = vi.fn();
    img.setAttribute('src', youtubeThumbnailUrl(VIDEO, 'maxresdefault'));
    img.classList.add(RUNG_PENDING_CLASS);
    watchThumbnailStepDown(img, onStep);
    const later = laterListeners(img, 'load');
    const removeAttribute = vi.spyOn(img, 'removeAttribute');

    decode(120);
    img.dispatchEvent(new Event('load'));

    expect(removeAttribute).toHaveBeenCalledWith('src');
    expect(img.getAttribute('src')).toBe(
      youtubeThumbnailUrl(VIDEO, 'sddefault')
    );
    expect(onStep).toHaveBeenCalledExactlyOnceWith(
      youtubeThumbnailUrl(VIDEO, 'sddefault')
    );
    expect(later.property).not.toHaveBeenCalled();
    expect(later.plain).not.toHaveBeenCalled();
    expect(later.once).not.toHaveBeenCalled();
    // Recorded: the next draw starts below the missing rung
    expect(startThumbnailUrl(youtubeThumbnailUrl(VIDEO))).toBe(
      youtubeThumbnailUrl(VIDEO, 'sddefault')
    );
    // Still hidden: the next rung is not proven yet
    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(true);
  });

  it('steps past a rung already recorded missing', () => {
    recordMissingRung(youtubeThumbnailUrl(VIDEO, 'sddefault'));
    const { img, decode } = decodingImage();
    img.setAttribute('src', youtubeThumbnailUrl(VIDEO, 'maxresdefault'));
    watchThumbnailStepDown(img, () => {});

    decode(120);
    img.dispatchEvent(new Event('load'));

    expect(img.getAttribute('src')).toBe(
      youtubeThumbnailUrl(VIDEO, 'hqdefault')
    );
  });

  it('lets a network error through untouched', () => {
    const { img } = decodingImage();
    const onStep = vi.fn();
    img.setAttribute('src', youtubeThumbnailUrl(VIDEO));
    watchThumbnailStepDown(img, onStep);
    const later = laterListeners(img, 'error');

    img.dispatchEvent(new Event('error'));

    expect(later.property).toHaveBeenCalledTimes(1);
    expect(later.plain).toHaveBeenCalledTimes(1);
    expect(img.getAttribute('src')).toBe(youtubeThumbnailUrl(VIDEO));
    expect(onStep).not.toHaveBeenCalled();
    // An error says nothing about the rung
    expect(startThumbnailUrl(youtubeThumbnailUrl(VIDEO))).toBe(
      youtubeThumbnailUrl(VIDEO)
    );
  });

  it('turns a stand-in on mqdefault into an error for every later listener, keeping the element hidden and holding the stand-in', () => {
    const { img, decode } = decodingImage();
    const url = youtubeThumbnailUrl(VIDEO, 'mqdefault');
    img.setAttribute('src', url);
    img.classList.add(RUNG_PENDING_CLASS);
    watchThumbnailStepDown(img, () => {});
    const loads = laterListeners(img, 'load');
    const errors = laterListeners(img, 'error');

    decode(120);
    img.dispatchEvent(new Event('load'));

    expect(loads.plain).not.toHaveBeenCalled();
    expect(errors.property).toHaveBeenCalledTimes(1);
    expect(errors.plain).toHaveBeenCalledTimes(1);
    expect(errors.once).toHaveBeenCalledTimes(1);
    expect(img.getAttribute('src')).toBe(url);
    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(true);
  });

  it('ends the ladder at once, with no request, when every smaller rung is already recorded', () => {
    for (const rung of ['sddefault', 'hqdefault', 'mqdefault']) {
      recordMissingRung(youtubeThumbnailUrl(VIDEO, rung));
    }
    const { img, decode } = decodingImage();
    const url = youtubeThumbnailUrl(VIDEO, 'maxresdefault');
    img.setAttribute('src', url);
    watchThumbnailStepDown(img, () => {});
    const errors = laterListeners(img, 'error');
    const setSrc = vi.spyOn(HTMLImageElement.prototype, 'src', 'set');

    try {
      decode(120);
      img.dispatchEvent(new Event('load'));

      expect(setSrc).not.toHaveBeenCalled();
      expect(errors.plain).toHaveBeenCalledTimes(1);
      expect(img.getAttribute('src')).toBe(url);
    } finally {
      setSrc.mockRestore();
    }
  });

  it('lets a real load through and ends the hidden state', () => {
    const { img, decode } = decodingImage();
    img.setAttribute('src', youtubeThumbnailUrl(VIDEO));
    img.classList.add(RUNG_PENDING_CLASS);
    watchThumbnailStepDown(img, () => {});
    const later = laterListeners(img, 'load');

    decode(1280);
    img.dispatchEvent(new Event('load'));

    expect(later.property).toHaveBeenCalledTimes(1);
    expect(later.plain).toHaveBeenCalledTimes(1);
    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(false);
  });

  it('leaves a load on a src off the ladder alone, however narrow', () => {
    const { img, decode } = decodingImage();
    img.setAttribute('src', 'https://img.youtube.com/vi/x/default.jpg');
    const onStep = vi.fn();
    watchThumbnailStepDown(img, onStep);
    const later = laterListeners(img, 'load');

    decode(120);
    img.dispatchEvent(new Event('load'));

    expect(later.plain).toHaveBeenCalledTimes(1);
    expect(onStep).not.toHaveBeenCalled();
    expect(img.getAttribute('src')).toBe(
      'https://img.youtube.com/vi/x/default.jpg'
    );
  });

  it('adds one pair of listeners however often it is installed, keeping the first callback', () => {
    const { img, decode } = decodingImage();
    const addEventListener = vi.spyOn(img, 'addEventListener');
    const first = vi.fn();
    const second = vi.fn();

    watchThumbnailStepDown(img, first);
    watchThumbnailStepDown(img, second);
    img.setAttribute('src', youtubeThumbnailUrl(VIDEO));
    decode(120);
    img.dispatchEvent(new Event('load'));

    expect(addEventListener.mock.calls.map(([type]) => type)).toEqual([
      'load',
      'error',
    ]);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });
});

describe('syncRungPending', () => {
  it('hides an element its write left incomplete', () => {
    const { img } = decodingImage();

    syncRungPending(img);

    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(true);
  });

  // A write over a complete real picture reads the old picture's width until the next microtask on Chromium, so the width alone would leave a reused element unhidden
  it('hides an element still reporting the previous picture’s width once incomplete', () => {
    const { img, decode } = decodingImage();
    decode(1280, false);

    syncRungPending(img);

    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(true);
  });

  it('leaves a memory-cached real rung, complete at once, shown', () => {
    const { img, decode } = decodingImage();
    img.classList.add(RUNG_PENDING_CLASS);
    decode(480);

    syncRungPending(img);

    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(false);
  });

  it('keeps a memory-cached stand-in, complete at 120, hidden', () => {
    const { img, decode } = decodingImage();
    decode(120);

    syncRungPending(img);

    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(true);
  });
});

describe('endRungPendingIfReal', () => {
  it('ends the hidden state at a real rung’s width only', () => {
    const { img, decode } = decodingImage();
    img.classList.add(RUNG_PENDING_CLASS);

    decode(120, false);
    endRungPendingIfReal(img);
    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(true);

    decode(320, false);
    endRungPendingIfReal(img);
    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(false);
  });
});

// An unreachable host takes 42–141s to fire error: past the limit, a rung still unanswered fails for this draw through the same synthetic error the last rung's stand-in uses
describe('rung time limit', () => {
  const url = youtubeThumbnailUrl(VIDEO, 'hqdefault');

  /** A watched element given `url`, waiting on it, with the error listeners a handler past the step-down would be. */
  function waitingImage() {
    const { img, decode } = requestingImage();
    watchThumbnailStepDown(img, () => {});
    img.src = url;
    syncRungPending(img);
    return { img, decode, errors: laterListeners(img, 'error') };
  }

  beforeEach(() => {
    clearYouTubeThumbnailCache();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fires the synthetic error at the limit, not before, recording no missing rung and keeping the element hidden', () => {
    const { img, errors } = waitingImage();

    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS - 1);
    expect(errors.plain).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(errors.property).toHaveBeenCalledTimes(1);
    expect(errors.plain).toHaveBeenCalledTimes(1);
    expect(errors.once).toHaveBeenCalledTimes(1);
    // A network failure says nothing about the rung: the next draw asks for it again
    expect(startThumbnailUrl(url)).toBe(url);
    expect(img.getAttribute('src')).toBe(url);
    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(true);
  });

  it('is cleared by a real load', () => {
    const { img, decode, errors } = waitingImage();

    decode(480);
    img.dispatchEvent(new Event('load'));

    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS);
    expect(errors.plain).not.toHaveBeenCalled();
  });

  it('is re-armed for the next rung by a step', () => {
    const { img, decode, errors } = waitingImage();
    const next = youtubeThumbnailUrl(VIDEO, 'mqdefault');

    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS - 1000);
    decode(120);
    img.dispatchEvent(new Event('load'));
    expect(img.getAttribute('src')).toBe(next);

    // Where the first rung's limit fell
    vi.advanceTimersByTime(1000);
    expect(errors.plain).not.toHaveBeenCalled();

    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS - 1000);
    expect(errors.plain).toHaveBeenCalledTimes(1);
    expect(img.getAttribute('src')).toBe(next);
    // Only the stand-in recorded its rung
    expect(startThumbnailUrl(url)).toBe(next);
    expect(startThumbnailUrl(next)).toBe(next);
  });

  it('is cleared by a later write off the ladder', () => {
    const { img, errors } = waitingImage();

    img.src = 'https://example.com/a.png';
    endRungPending(img);

    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS);
    expect(errors.plain).not.toHaveBeenCalled();
    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(false);
  });

  it('is replaced by a later write of another rung, which gets a full limit of its own', () => {
    const { img, errors } = waitingImage();

    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS - 1000);
    img.src = youtubeThumbnailUrl('otherVideoX', 'hqdefault');
    syncRungPending(img);

    vi.advanceTimersByTime(1000);
    expect(errors.plain).not.toHaveBeenCalled();
    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS - 1000);
    expect(errors.plain).toHaveBeenCalledTimes(1);
  });

  it('stands down for an element moved off the URL by a write outside the writers', () => {
    const { img, errors } = waitingImage();

    img.removeAttribute('src');

    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS);
    expect(errors.plain).not.toHaveBeenCalled();
  });

  it('ends with a network error in time, which passes through once', () => {
    const { img, decode, errors } = waitingImage();

    decode(0);
    img.dispatchEvent(new Event('error'));

    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS);
    expect(errors.plain).toHaveBeenCalledTimes(1);
  });

  // A rung that answered is no network failure: a real one streams on, and the stand-in's load steps on and arms the next rung
  it('leaves a rung whose width has decoded by the limit to its own load', () => {
    const { decode, errors } = waitingImage();

    decode(480, false);

    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS);
    expect(errors.plain).not.toHaveBeenCalled();
  });

  it('arms nothing for an element its write left complete', () => {
    const { img, decode } = decodingImage();
    img.setAttribute('src', url);
    decode(120);

    armRungTimeout(img);

    expect(vi.getTimerCount()).toBe(0);
  });

  it('arms nothing for a URL off the ladder', () => {
    const { img } = decodingImage();
    img.setAttribute('src', 'https://img.youtube.com/vi/x/hqdefault.jpg');

    armRungTimeout(img);

    expect(vi.getTimerCount()).toBe(0);
  });

  // The abandoned request runs on: its own late answer must neither re-show a card already settled as failed nor run the failure handlers twice
  it('keeps the abandoned request’s late load and late error from every later listener, the element hidden', () => {
    const { img, decode, errors } = waitingImage();
    const loads = laterListeners(img, 'load');
    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS);

    decode(480);
    endRungPendingIfReal(img);
    img.dispatchEvent(new Event('load'));
    img.dispatchEvent(new Event('error'));

    expect(loads.property).not.toHaveBeenCalled();
    expect(loads.plain).not.toHaveBeenCalled();
    expect(loads.once).not.toHaveBeenCalled();
    expect(errors.plain).toHaveBeenCalledTimes(1);
    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(true);
  });

  it('hears a load again once the element is written afresh', () => {
    const { img, decode } = waitingImage();
    const loads = laterListeners(img, 'load');
    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS);

    img.removeAttribute('src');
    img.src = url;
    syncRungPending(img);
    decode(480);
    img.dispatchEvent(new Event('load'));

    expect(loads.plain).toHaveBeenCalledTimes(1);
    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(false);
  });

  it('leaves a request written afresh by a handler during the dispatch unabandoned', () => {
    const { img, decode } = waitingImage();
    const next = youtubeThumbnailUrl('fallbackVid', 'hqdefault');
    img.addEventListener(
      'error',
      () => {
        img.src = next;
        syncRungPending(img);
      },
      { once: true }
    );
    const loads = laterListeners(img, 'load');

    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS);
    decode(480);
    img.dispatchEvent(new Event('load'));

    expect(loads.plain).toHaveBeenCalledTimes(1);
  });
});
