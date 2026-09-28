/**
 * Grid's cold-start fill order in syncVirtualScroll: the order a first open, an
 * upward jump, an upward jump onto the top edge and a downward jump mount the
 * landing screen in.
 *
 * Drives the real method off the prototype with a stub as `this`, the pattern
 * mount-roundtrip.test.ts uses. The row selection and mountRowRange are the
 * shipped code; mountVirtualItem records the order and marks the item mounted,
 * and every pass that would touch the DOM beyond that is a spy.
 */

import { describe, it, expect, vi } from 'vitest';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import type { VirtualItem } from '../../src/core/virtual-scroll';
import type { ResolvedSettings } from '../../src/types';

const COLUMNS = 3;
const ROWS = 30;
const ROW_HEIGHT = 100;
const PANE_HEIGHT = 300;
/** Where the jumps below start: far enough from their landings that each one counts as a jump. */
const FAR_SCROLL_TOP = 2000;

interface FillStub {
  virtualItems: VirtualItem[];
  virtualItemsByGroup: Map<string | undefined, VirtualItem[]>;
  cachedGroupOffsets: Map<string | undefined, number>;
  lastRenderedSettings: ResolvedSettings;
  hasUserScrolled: boolean;
  isLayoutBusy: boolean;
  isMountRemeasuring: boolean;
  frameMountCount: number;
  lastColumnCount: number;
  scrollEl: { scrollTop: number; clientHeight: number; scrollHeight: number };
  lastSyncScrollTop: number;
  lastSyncTime: number;
  scrollingDown: boolean;
  scrollDirectionAccum: number;
  jumpPending: boolean;
  committedRow: unknown;
  hasCommittedAnyRow: boolean;
  cardVerticalPadding: number | null;
  measureLane: HTMLElement | null;
  isEdgeJump: (scrollTop: number) => boolean;
  mountVirtualItem: (item: VirtualItem) => void;
  unmountVirtualItem: (item: VirtualItem) => void;
  onMountRemeasure: () => void;
  scheduleVirtualScrollSync: () => void;
  syncVirtualScroll: () => void;
}

/** A 3-column grid of equal rows, nothing mounted. */
function makeItems(): VirtualItem[] {
  return Array.from({ length: COLUMNS * ROWS }, (_, index) => {
    const column = index % COLUMNS;
    return {
      index,
      x: column * 100,
      y: Math.floor(index / COLUMNS) * ROW_HEIGHT,
      width: 100,
      height: ROW_HEIGHT,
      measuredHeight: ROW_HEIGHT,
      measuredAtWidth: 100,
      scalableHeight: 0,
      fixedHeight: ROW_HEIGHT,
      col: column,
      cardData: {} as VirtualItem['cardData'],
      entry: {} as VirtualItem['entry'],
      groupKey: undefined,
      hasBeenMounted: false,
      el: null,
      handle: null,
    };
  });
}

/**
 * A view whose pane lands at `scrollTop`, arriving from `fromScrollTop` a frame ago — a jump when the two are more than a pane apart. `hasCommittedAnyRow` is what separates a first open from a view that has filled before.
 */
function makeFillStub(options: {
  scrollTop: number;
  fromScrollTop: number;
  hasCommittedAnyRow: boolean;
  edgeJump: boolean;
}): { stub: FillStub; mountOrder: number[] } {
  const items = makeItems();
  const mountOrder: number[] = [];
  const stub = Object.assign(
    Object.create(DynamicViewsGridView.prototype) as FillStub,
    {
      virtualItems: items,
      virtualItemsByGroup: new Map([[undefined, items]]),
      cachedGroupOffsets: new Map([[undefined, 0]]),
      lastRenderedSettings: {} as ResolvedSettings,
      hasUserScrolled: true,
      isLayoutBusy: false,
      isMountRemeasuring: false,
      scrollPinDepth: 1,
      frameMountCount: 0,
      lastColumnCount: COLUMNS,
      scrollEl: {
        scrollTop: options.scrollTop,
        clientHeight: PANE_HEIGHT,
        scrollHeight: ROWS * ROW_HEIGHT,
      },
      lastSyncScrollTop: options.fromScrollTop,
      // One frame ago, so a move of more than a pane reads as high velocity
      lastSyncTime: performance.now() - 16,
      scrollingDown: true,
      scrollDirectionAccum: 0,
      jumpPending: false,
      committedRow: null,
      hasCommittedAnyRow: options.hasCommittedAnyRow,
      cardVerticalPadding: 0,
      measureLane: null,
      isEdgeJump: vi.fn(() => options.edgeJump),
      mountVirtualItem: vi.fn((item: VirtualItem) => {
        mountOrder.push(item.index);
        item.el = document.createElement('div');
      }),
      unmountVirtualItem: vi.fn(),
      onMountRemeasure: vi.fn(),
      scheduleVirtualScrollSync: vi.fn(),
    }
  );
  return { stub, mountOrder };
}

/** Sync frame after frame, as the rescheduled syncs would, until a frame mounts nothing. */
function syncUntilFilled(stub: FillStub, mountOrder: number[]): void {
  for (let frame = 0; frame < 50; frame++) {
    const before = mountOrder.length;
    stub.syncVirtualScroll();
    if (mountOrder.length === before) return;
  }
  throw new Error('fill never settled');
}

/** The card indices of one row, left to right. */
function row(index: number): number[] {
  return [0, 1, 2].map((column) => index * COLUMNS + column);
}

/** The card indices of `rows`, in the order given, each row left to right or right to left. */
function rows(indices: number[], direction: 'ltr' | 'rtl'): number[] {
  return indices.flatMap((index) =>
    direction === 'ltr' ? row(index) : row(index).reverse()
  );
}

/** Every card in the mount zone around `scrollTop` — pane ± one pane height — mounted exactly once. */
function expectZoneMountedOnce(mountOrder: number[], scrollTop: number): void {
  const firstRow = Math.max(0, Math.floor((scrollTop - PANE_HEIGHT) / 100));
  const lastRow = Math.min(
    ROWS - 1,
    Math.ceil((scrollTop + 2 * PANE_HEIGHT) / 100) - 1
  );
  const zone = rows(
    Array.from({ length: lastRow - firstRow + 1 }, (_, i) => firstRow + i),
    'ltr'
  );
  expect([...mountOrder].sort((a, b) => a - b)).toEqual(zone);
}

describe('Grid syncVirtualScroll cold-start fill order', () => {
  it('fills a first open top to bottom, left to right', () => {
    const { stub, mountOrder } = makeFillStub({
      scrollTop: 0,
      fromScrollTop: 0,
      hasCommittedAnyRow: false,
      edgeJump: false,
    });

    syncUntilFilled(stub, mountOrder);

    expect(mountOrder.slice(0, 9)).toEqual(rows([0, 1, 2], 'ltr'));
    expectZoneMountedOnce(mountOrder, 0);
  });

  // A scrollbar click or fast drag step up fills the landing screen the way any upward scroll does
  it('fills the landing screen of an upward jump bottom to top, right to left', () => {
    const { stub, mountOrder } = makeFillStub({
      scrollTop: 1000,
      fromScrollTop: FAR_SCROLL_TOP,
      hasCommittedAnyRow: true,
      edgeJump: false,
    });

    syncUntilFilled(stub, mountOrder);

    expect(mountOrder.slice(0, 9)).toEqual(rows([12, 11, 10], 'rtl'));
    expectZoneMountedOnce(mountOrder, 1000);
  });

  // Home, ⌘↑, or an input-less landing on WebKit: an edge jump fills forward whichever way it travelled
  it('fills the landing screen of an upward jump onto the top edge top to bottom, left to right', () => {
    const { stub, mountOrder } = makeFillStub({
      scrollTop: 0,
      fromScrollTop: FAR_SCROLL_TOP,
      hasCommittedAnyRow: true,
      edgeJump: true,
    });

    syncUntilFilled(stub, mountOrder);

    expect(mountOrder.slice(0, 9)).toEqual(rows([0, 1, 2], 'ltr'));
    expectZoneMountedOnce(mountOrder, 0);
  });

  // Control for the case above: the same landing reached by a scrollbar drag, with no edge key, is an ordinary upward jump
  it('fills the same top landing bottom to top when it is not an edge jump', () => {
    const { stub, mountOrder } = makeFillStub({
      scrollTop: 0,
      fromScrollTop: FAR_SCROLL_TOP,
      hasCommittedAnyRow: true,
      edgeJump: false,
    });

    syncUntilFilled(stub, mountOrder);

    expect(mountOrder.slice(0, 9)).toEqual(rows([2, 1, 0], 'rtl'));
  });

  it('fills the landing screen of a downward jump top to bottom, left to right', () => {
    const { stub, mountOrder } = makeFillStub({
      scrollTop: 1000,
      fromScrollTop: 0,
      hasCommittedAnyRow: true,
      edgeJump: false,
    });

    syncUntilFilled(stub, mountOrder);

    expect(mountOrder.slice(0, 9)).toEqual(rows([10, 11, 12], 'ltr'));
    expectZoneMountedOnce(mountOrder, 1000);
  });
});
