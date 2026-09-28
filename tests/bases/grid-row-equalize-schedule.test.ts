/**
 * Tests for Grid's scheduleRowEqualize: the frame an image load or failure schedules to re-equalize contain-fit rows, since a taller image landing in an already-equalized row resizes no card and the card observer never fires.
 *
 * The shipped method is driven off the prototype with a minimal stub as `this`, the pattern grid-scroll.test.ts uses for remeasureMountedCards, so dropping a guard fails a test. The cancellation cases drive the shipped teardownObservers and resetVirtualState the same way.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DynamicViewsGridView } from '../../src/bases/grid-view';
import { MOMENTUM_GUARD_MS } from '../../src/core/constants';
import { installFakeRaf, type FakeRaf } from '../helpers/frame-queue';

interface ScheduleStub {
  win: Window;
  rowEqualizeRafId: number | null;
  cardResizeRafId: number | null;
  mountRemeasureTimeout: number | null;
  isLayoutBusy: boolean;
  isMountRemeasuring: boolean;
  measureLane: HTMLElement | null;
  touchActive: boolean;
  lastTouchEndTime: number;
  cardResizeDirty: boolean;
  scheduleMountRemeasure: ReturnType<typeof vi.fn>;
  equalizeRowHeights: ReturnType<typeof vi.fn>;
}

type StubMethod = (this: ScheduleStub) => void;

const proto = DynamicViewsGridView.prototype as unknown as {
  scheduleRowEqualize: StubMethod;
  teardownObservers: StubMethod;
  resetVirtualState: StubMethod;
};

let raf: FakeRaf;

beforeEach(() => {
  raf = installFakeRaf();
});

afterEach(() => {
  raf.restore();
});

function makeStub(
  overrides: Partial<ScheduleStub> = {}
): ScheduleStub & Record<string, unknown> {
  return {
    win: window,
    rowEqualizeRafId: null,
    cardResizeRafId: null,
    mountRemeasureTimeout: null,
    isLayoutBusy: false,
    isMountRemeasuring: false,
    measureLane: null,
    touchActive: true,
    lastTouchEndTime: 0,
    cardResizeDirty: false,
    scheduleMountRemeasure: vi.fn(),
    equalizeRowHeights: vi.fn(),
    // Read only by teardownObservers and resetVirtualState
    virtualScrollRafId: null,
    resizeRafId: null,
    observeRafId: null,
    pendingObserveEls: [],
    resizeObserver: null,
    cardResizeObserver: null,
    observerWindow: null,
    virtualItemsByGroup: new Map(),
    groupContainers: new Map(),
    placeholderEls: new Map(),
    cachedGroupOffsets: new Map(),
    scrollMountLockedEls: new Set(),
    scrollIdleTimeout: null,
    scrollIdleSyncId: null,
    ...overrides,
  };
}

describe('scheduleRowEqualize', () => {
  it('runs one equalize pass for two image loads in the same frame', () => {
    const stub = makeStub();

    proto.scheduleRowEqualize.call(stub);
    proto.scheduleRowEqualize.call(stub);
    expect(raf.pending()).toBe(1);
    raf.flush();

    expect(stub.equalizeRowHeights).toHaveBeenCalledTimes(1);
    expect(stub.rowEqualizeRafId).toBeNull();
  });

  it('schedules nothing while a card observer frame is pending', () => {
    // That frame already runs remeasureMountedCards() then equalizeRowHeights()
    const stub = makeStub({ cardResizeRafId: 42 });

    proto.scheduleRowEqualize.call(stub);

    expect(raf.pending()).toBe(0);
    expect(stub.rowEqualizeRafId).toBeNull();
  });

  it('runs nothing when a mount remeasure is pending by its frame', () => {
    const stub = makeStub();

    proto.scheduleRowEqualize.call(stub);
    // The remeasure ends in an equalize pass of its own
    stub.mountRemeasureTimeout = 7;
    raf.flush();

    expect(stub.equalizeRowHeights).not.toHaveBeenCalled();
    expect(stub.scheduleMountRemeasure).not.toHaveBeenCalled();
    expect(stub.cardResizeDirty).toBe(false);
  });

  it('hands a busy layout a mount remeasure instead of equalizing', () => {
    const stub = makeStub({ isLayoutBusy: true });

    proto.scheduleRowEqualize.call(stub);
    raf.flush();

    expect(stub.scheduleMountRemeasure).toHaveBeenCalledTimes(1);
    expect(stub.equalizeRowHeights).not.toHaveBeenCalled();
    expect(stub.cardResizeDirty).toBe(false);
  });

  it('flags the pass dirty mid-remeasure instead of equalizing', () => {
    const stub = makeStub({ isMountRemeasuring: true });

    proto.scheduleRowEqualize.call(stub);
    raf.flush();

    expect(stub.cardResizeDirty).toBe(true);
    expect(stub.equalizeRowHeights).not.toHaveBeenCalled();
  });

  it('flags the pass dirty inside the WebKit momentum window instead of equalizing', () => {
    const stub = makeStub({
      measureLane: document.createElement('div'),
      touchActive: false,
      lastTouchEndTime: performance.now(),
    });

    proto.scheduleRowEqualize.call(stub);
    raf.flush();

    expect(stub.cardResizeDirty).toBe(true);
    expect(stub.equalizeRowHeights).not.toHaveBeenCalled();
  });

  it('equalizes once the momentum window has passed', () => {
    const stub = makeStub({
      measureLane: document.createElement('div'),
      touchActive: false,
      lastTouchEndTime: performance.now() - MOMENTUM_GUARD_MS - 1,
    });

    proto.scheduleRowEqualize.call(stub);
    raf.flush();

    expect(stub.equalizeRowHeights).toHaveBeenCalledTimes(1);
    expect(stub.cardResizeDirty).toBe(false);
  });

  it('runs nothing once teardownObservers cancels the frame', () => {
    const stub = makeStub();

    proto.scheduleRowEqualize.call(stub);
    proto.teardownObservers.call(stub);
    raf.flush();

    expect(stub.equalizeRowHeights).not.toHaveBeenCalled();
    expect(stub.rowEqualizeRafId).toBeNull();
  });

  it('runs nothing once resetVirtualState cancels the frame', () => {
    const stub = makeStub();

    proto.scheduleRowEqualize.call(stub);
    proto.resetVirtualState.call(stub);
    raf.flush();

    expect(stub.equalizeRowHeights).not.toHaveBeenCalled();
    expect(stub.rowEqualizeRafId).toBeNull();
  });
});
