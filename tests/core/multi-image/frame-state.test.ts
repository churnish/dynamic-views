/**
 * The frame record behind every multi-image <img>: which entry of the image set an element holds or waits on, as the three writers keep it and the accessors read it back.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { YOUTUBE_RUNG_TIMEOUT_MS } from '../../../src/core/constants';
import {
  assignFrame,
  awaitingFrame,
  clearFrame,
  frameRaw,
  heldFrame,
  roleElements,
} from '../../../src/core/multi-image/frame-state';
import {
  clearYouTubeThumbnailCache,
  recordMissingRung,
} from '../../../src/core/youtube-preview';
import { RUNG_PENDING_CLASS } from '../../../src/core/youtube-step-down';
import { youtubeThumbnailUrl } from '../../helpers/thumbnail-urls';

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

/** Deliver YouTube's 120-wide stand-in to `img`, which its step-down takes. */
function answerStandIn(
  img: HTMLImageElement,
  decode: (width: number, complete?: boolean) => void
): void {
  decode(120);
  img.dispatchEvent(new Event('load'));
  // The step's write leaves the next rung undecoded
  decode(0, false);
}

// A YouTube entry is shown from its first rung not known missing, and stepped down from there; the record keeps the entry and the source apart
describe('YouTube entries', () => {
  const VIDEO = 'dQw4w9WgXcQ';
  const entry = youtubeThumbnailUrl(VIDEO);

  beforeEach(() => {
    clearYouTubeThumbnailCache();
  });

  it('writes the first rung not known missing, and holds the entry', () => {
    recordMissingRung(entry);
    const { img } = decodingImage();

    assignFrame(img, entry);

    expect(img.getAttribute('src')).toBe(
      youtubeThumbnailUrl(VIDEO, 'sddefault')
    );
    expect(frameRaw(img)).toBe(entry);
    expect(heldFrame(img)).toBe(entry);
  });

  it('holds the entry after a step, on the element’s first frame', () => {
    const { img, decode } = decodingImage();
    assignFrame(img, entry);

    answerStandIn(img, decode);

    expect(img.getAttribute('src')).toBe(
      youtubeThumbnailUrl(VIDEO, 'sddefault')
    );
    expect(heldFrame(img)).toBe(entry);
  });

  // The step-down keeps the callback of the element's first frame, so the record it writes into must be read at step time
  it('holds the entry after a step on a later frame, once assignFrame and awaitingFrame replaced the record', () => {
    const { img, decode } = decodingImage();
    assignFrame(img, youtubeThumbnailUrl('AAAAAAAAAAA'));
    awaitingFrame(img, entry);
    assignFrame(img, entry);

    answerStandIn(img, decode);

    expect(heldFrame(img)).toBe(entry);
  });

  it('hides an element its write left incomplete', () => {
    const { img } = decodingImage();

    assignFrame(img, entry);

    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(true);
  });

  // A memory-cached real rung reads complete at once, and hiding it would blank a hover-scrub step onto a loaded frame
  it('leaves an element its write left complete at a real width shown', () => {
    const { img, decode } = decodingImage();
    decode(1280);

    assignFrame(img, entry);

    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(false);
  });

  // Chromium reads the old picture's width until the next microtask after a write of an uncached URL, so the width alone would leave a reused element shown
  it('hides a reused element given an uncached rung over a complete real picture', () => {
    const { img, decode } = decodingImage();
    assignFrame(img, 'https://example.com/a.png');
    decode(1280);
    const setSrc = vi
      .spyOn(img, 'src', 'set')
      .mockImplementation(() => decode(1280, false));

    try {
      assignFrame(img, entry);
    } finally {
      setSrc.mockRestore();
    }

    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(true);
  });

  it('keeps an element hidden through the final error', () => {
    const { img, decode } = decodingImage();
    assignFrame(img, youtubeThumbnailUrl(VIDEO, 'mqdefault'));
    const onError = vi.fn();
    img.addEventListener('error', onError);

    answerStandIn(img, decode);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(true);
  });

  // The stand-in would otherwise paint until the new picture arrives
  it('empties an element still hidden before writing, and drops the class for a URL off the ladder', () => {
    const { img } = decodingImage();
    assignFrame(img, entry);
    const removeAttribute = vi.spyOn(img, 'removeAttribute');

    assignFrame(img, 'https://example.com/a.png');

    expect(removeAttribute).toHaveBeenCalledWith('src');
    expect(img.getAttribute('src')).toBe('https://example.com/a.png');
    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(false);
  });

  it('is emptied, forgotten and unhidden by clearFrame', () => {
    const { img } = decodingImage();
    assignFrame(img, entry);

    clearFrame(img);

    expect(img.getAttribute('src')).toBe('');
    expect(frameRaw(img)).toBeUndefined();
    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(false);
  });
});

// A rung unanswered past its limit fails for this draw; every later write of the element starts its wait afresh or ends it
describe('YouTube rung time limit', () => {
  const entry = youtubeThumbnailUrl('dQw4w9WgXcQ');

  /** An element given `entry` through assignFrame, waiting on its rung, with an error listener a handler past the step-down would be. */
  function waitingFrame() {
    const { img } = decodingImage();
    const onError = vi.fn();
    img.addEventListener('error', onError);
    assignFrame(img, entry);
    return { img, onError };
  }

  beforeEach(() => {
    clearYouTubeThumbnailCache();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fails an unanswered rung at the limit while the element still holds its entry', () => {
    const { img, onError } = waitingFrame();

    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS - 1);
    expect(onError).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(onError).toHaveBeenCalledTimes(1);
    // Slide and scrub match a failure by the entry the element holds
    expect(heldFrame(img)).toBe(entry);
    expect(img.classList.contains(RUNG_PENDING_CLASS)).toBe(true);
  });

  it('is cleared by a later write off the ladder', () => {
    const { img, onError } = waitingFrame();

    assignFrame(img, 'https://example.com/a.png');

    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS);
    expect(onError).not.toHaveBeenCalled();
  });

  it('starts afresh on a later write of another ladder entry', () => {
    const { img, onError } = waitingFrame();

    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS - 1000);
    assignFrame(img, youtubeThumbnailUrl('AAAAAAAAAAA'));
    vi.advanceTimersByTime(1000);
    expect(onError).not.toHaveBeenCalled();

    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS - 1000);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('is cleared by clearFrame', () => {
    const { img, onError } = waitingFrame();

    clearFrame(img);

    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(YOUTUBE_RUNG_TIMEOUT_MS);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('heldFrame', () => {
  // The src getter reports the serialized URL, so only the attribute reads back what was assigned
  it.each([
    ['a space', 'https://example.com/my photo.png'],
    ['non-ASCII', 'https://example.com/фото.png'],
  ])(
    'finds a frame whose raw URL held %s, which the src getter reports serialized',
    (_, raw) => {
      const img = document.createElement('img');
      assignFrame(img, raw);

      expect(img.src).not.toBe(raw);
      expect(heldFrame(img)).toBe(raw);
    }
  );

  // The record still names the entry, but the element no longer carries the source recorded for it
  it('holds nothing once the src has moved on from the recorded one', () => {
    const img = document.createElement('img');
    assignFrame(img, 'a.png');

    img.setAttribute('src', 'b.png');

    expect(heldFrame(img)).toBeUndefined();
    expect(frameRaw(img)).toBe('a.png');
  });

  it('holds nothing while the element waits on its download', () => {
    const img = document.createElement('img');
    awaitingFrame(img, 'a.png');

    expect(heldFrame(img)).toBeUndefined();
    expect(frameRaw(img)).toBe('a.png');
  });

  it('holds nothing for an element never given a frame', () => {
    expect(heldFrame(document.createElement('img'))).toBeUndefined();
  });
});

describe('clearFrame', () => {
  it('empties an element holding a frame, forgetting it and ending its loading state', () => {
    const img = document.createElement('img');
    assignFrame(img, 'a.png');
    img.classList.add('scrub-loading');

    clearFrame(img);

    expect(img.getAttribute('src')).toBe('');
    expect(frameRaw(img)).toBeUndefined();
    expect(img.classList.contains('scrub-loading')).toBe(false);
  });

  it('empties an element waiting on a download, which has a record but no src', () => {
    const img = document.createElement('img');
    awaitingFrame(img, 'a.png');

    clearFrame(img);

    expect(img.getAttribute('src')).toBe('');
    expect(frameRaw(img)).toBeUndefined();
    expect(img.classList.contains('scrub-loading')).toBe(false);
  });

  it('empties an element carrying a src it has no record for', () => {
    const img = document.createElement('img');
    img.setAttribute('src', 'a.png');

    clearFrame(img);

    expect(img.getAttribute('src')).toBe('');
  });

  // Rewriting an empty src fires another error for nothing
  it.each([
    ['no src attribute', null],
    ['an empty src attribute', ''],
  ])('writes nothing to an element already empty, with %s', (_, attr) => {
    const img = document.createElement('img');
    if (attr !== null) img.setAttribute('src', attr);
    const setSrc = vi.spyOn(HTMLImageElement.prototype, 'src', 'set');

    try {
      clearFrame(img);

      expect(setSrc).not.toHaveBeenCalled();
    } finally {
      setSrc.mockRestore();
    }
  });
});

describe('roleElements', () => {
  /** A surface holding one img per role named, in order. */
  function surfaceWith(...roles: string[]): HTMLElement {
    const surface = document.createElement('div');
    for (const role of roles) {
      const img = document.createElement('img');
      img.className = `multi-image-frame ${role}`;
      surface.appendChild(img);
    }
    return surface;
  }

  it('finds the element on screen and the incoming one by role', () => {
    const surface = surfaceWith(
      'multi-image-frame-next',
      'multi-image-frame-current'
    );
    const [next, current] = surface.children;

    expect(roleElements(surface)).toEqual({ currImg: current, nextImg: next });
  });

  it.each([
    ['the element on screen', 'multi-image-frame-next'],
    ['the incoming element', 'multi-image-frame-current'],
  ])('is null with %s missing', (_, present) => {
    expect(roleElements(surfaceWith(present))).toBeNull();
  });

  it('is null for a surface holding neither', () => {
    expect(roleElements(surfaceWith())).toBeNull();
  });
});
