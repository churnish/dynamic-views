/** jsdom fixtures for the scroll port keyboard navigation walks up to, and for the cards inside it. jsdom lays nothing out, so every on-screen position is a stubbed rect. */

import { vi } from 'vitest';

/** A DOMRect at `left`/`top`, `width` wide and `height` tall. */
export function rect(
  left: number,
  top: number,
  width: number,
  height: number
): DOMRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}

export interface ScrollPortOptions {
  /** On screen; 800 × 400 at the origin when omitted. */
  rect?: DOMRect;
  /** Content height; past the port's height when omitted, so the port scrolls. */
  scrollHeight?: number;
  /** Starting scroll offset, writable afterwards; 0 when omitted. */
  scrollTop?: number;
}

/** A port `findScrollPort` accepts — `overflow-y: auto`, `scrollHeight` past `clientHeight` — appended to `document.body`, with `scrollTo` stubbed since jsdom has none. */
export function makeScrollPort(options: ScrollPortOptions = {}): HTMLElement {
  const portRect = options.rect ?? rect(0, 0, 800, 400);
  const port = document.createElement('div');
  port.style.overflowY = 'auto';
  // Getter-only in jsdom, and strict mode makes a plain assignment throw
  Object.defineProperty(port, 'scrollHeight', {
    value: options.scrollHeight ?? portRect.height + 4000,
    configurable: true,
  });
  Object.defineProperty(port, 'clientHeight', {
    value: portRect.height,
    configurable: true,
  });
  Object.defineProperty(port, 'scrollTop', {
    value: options.scrollTop ?? 0,
    writable: true,
    configurable: true,
  });
  port.getBoundingClientRect = () => portRect;
  port.scrollTo = vi.fn() as typeof port.scrollTo;
  document.body.appendChild(port);
  return port;
}

/** A focusable `.card` in `parent`, on screen at `screenRect`, or wherever a function of it says at each read, with `scrollIntoView` stubbed since jsdom has none. */
export function makeCard(
  parent: HTMLElement,
  screenRect: DOMRect | (() => DOMRect)
): HTMLElement {
  const card = document.createElement('div');
  card.className = 'card';
  card.tabIndex = -1;
  card.getBoundingClientRect =
    typeof screenRect === 'function' ? screenRect : () => screenRect;
  card.scrollIntoView = vi.fn();
  parent.appendChild(card);
  return card;
}
