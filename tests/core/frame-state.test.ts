/**
 * The frame record behind every multi-image <img>: which entry of the image set an element holds or waits on, as the three writers keep it and the accessors read it back.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  assignFrame,
  awaitingFrame,
  clearFrame,
  frameRaw,
  heldFrame,
  roleElements,
} from '../../src/core/frame-state';

describe('heldFrame', () => {
  // The src getter reports the serialized URL, so only the attribute reads back what was assigned
  it.each([
    ['a space', 'https://example.com/my photo.png'],
    ['non-ASCII', 'https://example.com/фото.png'],
  ])(
    'finds a frame whose raw URL held %s, which the src getter reports serialized',
    (_, raw) => {
      const img = document.createElement('img');
      assignFrame(img, raw, raw);

      expect(img.src).not.toBe(raw);
      expect(heldFrame(img)).toEqual({ raw, src: raw });
    }
  );

  it('finds a frame shown from a blob URL by its raw entry', () => {
    const img = document.createElement('img');
    assignFrame(img, 'https://example.com/a.png', 'blob:dynamic-views/1');

    expect(heldFrame(img)).toEqual({
      raw: 'https://example.com/a.png',
      src: 'blob:dynamic-views/1',
    });
  });

  // The record still names the entry, but the element no longer carries the source recorded for it
  it('holds nothing once the src has moved on from the recorded one', () => {
    const img = document.createElement('img');
    assignFrame(img, 'a.png', 'a.png');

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
    assignFrame(img, 'a.png', 'a.png', { keepLoading: true });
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
      img.className = `slideshow-img ${role}`;
      surface.appendChild(img);
    }
    return surface;
  }

  it('finds the element on screen and the incoming one by role', () => {
    const surface = surfaceWith('slideshow-img-next', 'slideshow-img-current');
    const [next, current] = surface.children;

    expect(roleElements(surface)).toEqual({ currImg: current, nextImg: next });
  });

  it.each([
    ['the element on screen', 'slideshow-img-next'],
    ['the incoming element', 'slideshow-img-current'],
  ])('is null with %s missing', (_, present) => {
    expect(roleElements(surfaceWith(present))).toBeNull();
  });

  it('is null for a surface holding neither', () => {
    expect(roleElements(surfaceWith())).toBeNull();
  });
});
