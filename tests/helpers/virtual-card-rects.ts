/** Card fixtures for keyboard navigation: mounted `.card` elements with the `VirtualCardRect`s a view's `getVirtualRects` would hand over for them, and a press helper that runs one arrow key through `handleArrowNavigation`. */

import { handleArrowNavigation } from '../../src/core/keyboard-nav';
import {
  toVirtualCardRect,
  type VirtualCardRect,
} from '../../src/core/keyboard-nav/nav-target';
import { makeCard, rect } from './scroll-port';

/** Where a card sits, in the coordinates both its navigation rect and its on-screen rect use. `h` overrides the shared height — rows or columns of differing height need it, since equal heights give equal centerY, which the candidate filter drops before anything can overlap. */
export interface CardPosition {
  x: number;
  y: number;
  h?: number;
  group?: number;
}

export interface CardSize {
  w: number;
  h: number;
}

export interface NavFixture {
  container: HTMLElement;
  cards: HTMLElement[];
  rects: VirtualCardRect[];
}

const DEFAULT_SIZE: CardSize = { w: 80, h: 60 };

/** One `.card` per position in `container`, on screen where its position says, with its navigation rect. */
export function buildCardsAndRects(
  container: HTMLElement,
  positions: CardPosition[],
  size: CardSize = DEFAULT_SIZE
): NavFixture {
  const cards = positions.map((pos) =>
    makeCard(container, rect(pos.x, pos.y, size.w, pos.h ?? size.h))
  );
  const rects = positions.map((pos, index) =>
    toVirtualCardRect(
      {
        x: pos.x,
        y: pos.y,
        width: size.w,
        height: pos.h ?? size.h,
        el: cards[index],
      },
      index,
      0,
      pos.group
    )
  );
  return { container, cards, rects };
}

/** Masonry's column-only layout: `hasRowLayout` keys off a `.dynamic-views-masonry` ancestor. The container goes into `parent` when one is given, such as a scroll port. */
export function makeMasonryRects(
  positions: CardPosition[],
  size: CardSize = DEFAULT_SIZE,
  parent?: HTMLElement
): NavFixture {
  const container = document.createElement('div');
  container.className = 'dynamic-views-masonry';
  parent?.appendChild(container);
  return buildCardsAndRects(container, positions, size);
}

/** No masonry ancestor — the row-layout path Grid takes. The container goes into `parent` when one is given, such as a scroll port. */
export function makeGridRects(
  positions: CardPosition[],
  size: CardSize = DEFAULT_SIZE,
  parent?: HTMLElement
): NavFixture {
  const container = document.createElement('div');
  container.className = 'dynamic-views-grid';
  parent?.appendChild(container);
  return buildCardsAndRects(container, positions, size);
}

/** Press `key` on `card`, returning the index the press landed on, or null when it moved nowhere. Every card is mounted, so the mount hook is never asked for one. */
export function pressArrow(
  key: string,
  card: HTMLElement,
  rects: readonly VirtualCardRect[],
  init: KeyboardEventInit = {}
): number | null {
  let landedOn: number | null = null;
  handleArrowNavigation(
    new KeyboardEvent('keydown', { key, ...init }),
    card,
    (_target, index) => {
      landedOn = index;
    },
    rects,
    () => null
  );
  return landedOn;
}
