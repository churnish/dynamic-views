/** jsdom fixtures for the scroll port keyboard navigation walks up to, for the cards inside it, and for the key presses that drive it. jsdom lays nothing out, so every on-screen position is a stubbed rect. */

import { vi } from 'vitest';
import { GRID_CONTAINER_CLASS } from '../../src/constants';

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
  /** Where the port goes, such as an outer port; `document.body` when omitted. */
  parent?: HTMLElement;
}

/** A port `findScrollPort` accepts — `overflow-y: auto`, `scrollHeight` past `clientHeight` — appended to `parent`, with `scrollTo` stubbed since jsdom has none. A `scrollHeight` no taller than the port gives a box that does not overflow, which `findScrollPort` walks past. */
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
  (options.parent ?? document.body).appendChild(port);
  return port;
}

/** A Grid card container, the element keyboard navigation keeps its state for, appended to `parent`, or to `document.body` when omitted. */
export function makeGridContainer(parent?: HTMLElement): HTMLElement {
  const container = document.createElement('div');
  container.className = GRID_CONTAINER_CLASS;
  (parent ?? document.body).appendChild(container);
  return container;
}

/** Dispatch a bubbling, cancelable keydown of `key` at `target`, returning it so a test can read `defaultPrevented`. */
export function pressKey(
  target: EventTarget,
  key: string,
  init: KeyboardEventInit = {}
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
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

/** Makes `el` answer `:focus-visible` as a keyboard focus (`visible`) or a click or script focus does, since jsdom's own answer cannot tell them apart: it matches every focused element. */
export function stubFocusVisible(el: HTMLElement, visible: boolean): void {
  const matches = el.matches.bind(el);
  vi.spyOn(el, 'matches').mockImplementation((selector: string) =>
    selector === ':focus-visible' ? visible : matches(selector)
  );
}
