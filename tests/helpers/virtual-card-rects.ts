/** Card fixtures for keyboard navigation: mounted `.card` elements with the `VirtualCardRect`s a view's `getVirtualRects` would hand over for them, and a press helper that runs one arrow key through `handleArrowNavigation`. */

import { handleArrowNavigation } from '../../src/core/keyboard-nav';
import type { SmoothScrollReport } from '../../src/core/keyboard-nav/card-reveal';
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
  /** What the view says of its layout: rows for Grid, independent columns for Masonry. */
  rowLayout: boolean;
  /** The view's own scroller, which alone may take the top row's scroll to zero: the port the container was placed in, or null. */
  viewScroller: HTMLElement | null;
  /** Told of each smooth scroll the press's reveal issues; none listens when omitted. */
  onSmoothScroll?: SmoothScrollReport;
}

const DEFAULT_SIZE: CardSize = { w: 80, h: 60 };

/** One `.card` per position in `container`, on screen where its position says, with its navigation rect. Grid's row layout and no view scroller; spread the fixture to say otherwise. */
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
  return { container, cards, rects, rowLayout: true, viewScroller: null };
}

/** Masonry's column-only layout. The container goes into `parent` when one is given, such as a scroll port, which then counts as the view's scroller. */
export function makeMasonryRects(
  positions: CardPosition[],
  size: CardSize = DEFAULT_SIZE,
  parent?: HTMLElement
): NavFixture {
  const fixture = buildViewRects(
    document.createElement('div'),
    positions,
    size,
    parent
  );
  return { ...fixture, rowLayout: false };
}

/** Grid's row layout. The container goes into `parent` when one is given, such as a scroll port, which then counts as the view's scroller. */
export function makeGridRects(
  positions: CardPosition[],
  size: CardSize = DEFAULT_SIZE,
  parent?: HTMLElement
): NavFixture {
  const container = document.createElement('div');
  container.className = 'dynamic-views-grid';
  return buildViewRects(container, positions, size, parent);
}

/** `container`'s cards and rects, with the container placed in `parent` as the view's scroller when one is given. */
function buildViewRects(
  container: HTMLElement,
  positions: CardPosition[],
  size: CardSize,
  parent: HTMLElement | undefined
): NavFixture {
  parent?.appendChild(container);
  return {
    ...buildCardsAndRects(container, positions, size),
    viewScroller: parent ?? null,
  };
}

/** Press `key` on the card at `from`, returning the index the press landed on, or null when it moved nowhere. Every card is mounted and shown, so the mount hook is never asked for one and the un-hide has nothing to do. */
export function pressArrow(
  key: string,
  fixture: NavFixture,
  from: number,
  init: KeyboardEventInit = {}
): number | null {
  let landedOn: number | null = null;
  handleArrowNavigation(
    new KeyboardEvent('keydown', { key, ...init }),
    (_target, index) => {
      landedOn = index;
    },
    {
      virtualRects: fixture.rects,
      currentIndex: from,
      rowLayout: fixture.rowLayout,
      viewScroller: fixture.viewScroller,
      onMountItem: () => null,
      unhide: () => {},
      onSmoothScroll: fixture.onSmoothScroll ?? (() => {}),
    }
  );
  return landedOn;
}
