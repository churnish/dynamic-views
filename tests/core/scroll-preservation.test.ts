/**
 * ScrollPreservation, the saved scroll position each card view restores after an unchanged render, a property reorder, an anchorless full render and a tab switch back.
 *
 * Driven through the real class with a stubbed workspace and scrollers whose scroll geometry is defined by hand, since jsdom lays nothing out.
 */

import { describe, it, expect, afterEach } from 'vitest';
import type { App, EventRef, WorkspaceLeaf } from 'obsidian';
import { ScrollPreservation } from '../../src/core/scroll-preservation';
import { installFakeRaf, type FakeRaf } from '../helpers/frame-queue';

interface Scroller extends HTMLElement {
  scrollTop: number;
}

/** A connected scroller with settable scrollTop and fixed scrollHeight and clientHeight. */
function makeScroller(scrollHeight: number, clientHeight: number): Scroller {
  const el = document.createElement('div') as Scroller;
  let top = 0;
  Object.defineProperty(el, 'scrollTop', {
    get: () => top,
    set: (value: number) => {
      top = value;
    },
  });
  Object.defineProperty(el, 'scrollHeight', { value: scrollHeight });
  Object.defineProperty(el, 'clientHeight', { value: clientHeight });
  document.body.appendChild(el);
  return el;
}

/** A leaf as active-leaf-change and getLeafById hand it over. */
function makeLeaf(id: string, parent: object): WorkspaceLeaf {
  return { id, parent } as unknown as WorkspaceLeaf;
}

interface Harness {
  app: App;
  /** Cleanups the instances registered, run by unregister. */
  cleanups: (() => void)[];
  /** Fires active-leaf-change for `leaf`, as the workspace does. */
  activate(leaf: WorkspaceLeaf): void;
  /** Runs every cleanup the instances registered, as a view's unload does. */
  unregister(): void;
}

function makeHarness(leaves: WorkspaceLeaf[]): Harness {
  const handlers: ((leaf: WorkspaceLeaf | null) => void)[] = [];
  const cleanups: (() => void)[] = [];
  const app = {
    workspace: {
      on: (_name: string, cb: (leaf: WorkspaceLeaf | null) => void) => {
        handlers.push(cb);
        return {} as EventRef;
      },
      getLeafById: (id: string) =>
        leaves.find((leaf) => (leaf as unknown as { id: string }).id === id) ??
        null,
    },
  } as unknown as App;
  return {
    app,
    cleanups,
    activate: (leaf) => handlers.forEach((cb) => cb(leaf)),
    unregister: () => cleanups.forEach((cleanup) => cleanup()),
  };
}

function preserve(
  harness: Harness,
  scrollEl: HTMLElement,
  leafId = 'leaf-a'
): ScrollPreservation {
  return new ScrollPreservation({
    leafId,
    scrollEl,
    registerEvent: () => {},
    register: (cleanup) => harness.cleanups.push(cleanup),
    app: harness.app,
  });
}

/** Scrolls `el` to `top` and lets the coalesced save frame run. */
function scrollTo(raf: FakeRaf, el: Scroller, top: number): void {
  el.scrollTop = top;
  el.dispatchEvent(new Event('scroll'));
  raf.flush();
}

describe('ScrollPreservation', () => {
  let raf: FakeRaf | undefined;
  const pane = {};
  const leafA = makeLeaf('leaf-a', pane);
  const leafB = makeLeaf('leaf-b', pane);

  afterEach(() => {
    raf?.restore();
    raf = undefined;
    document.body.replaceChildren();
  });

  it('refuses an empty leaf id', () => {
    const harness = makeHarness([]);
    expect(() => preserve(harness, makeScroller(1000, 300), '')).toThrow();
  });

  it('saves the position on scroll and restores it after a render', () => {
    raf = installFakeRaf();
    const harness = makeHarness([leafA]);
    const el = makeScroller(2000, 300);
    const preservation = preserve(harness, el);
    scrollTo(raf, el, 640);
    el.scrollTop = 0;
    preservation.restoreAfterRender();
    expect(el.scrollTop).toBe(640);
  });

  // A burst of scroll events reads layout once, in the frame
  it('coalesces a burst of scroll events into one save per frame', () => {
    raf = installFakeRaf();
    const harness = makeHarness([leafA]);
    const el = makeScroller(2000, 300);
    preserve(harness, el);
    el.scrollTop = 100;
    el.dispatchEvent(new Event('scroll'));
    el.scrollTop = 200;
    el.dispatchEvent(new Event('scroll'));
    expect(raf.pending()).toBe(1);
  });

  it('saves nothing while the pane is collapsed or has nothing to scroll', () => {
    raf = installFakeRaf();
    const harness = makeHarness([leafA]);
    const collapsed = makeScroller(0, 0);
    const short = makeScroller(300, 300);
    const collapsedPreservation = preserve(harness, collapsed);
    const shortPreservation = preserve(harness, short);
    scrollTo(raf, collapsed, 50);
    scrollTo(raf, short, 50);
    collapsed.scrollTop = 0;
    short.scrollTop = 0;
    collapsedPreservation.restoreAfterRender();
    shortPreservation.restoreAfterRender();
    expect(collapsed.scrollTop).toBe(0);
    expect(short.scrollTop).toBe(0);
  });

  it('saves on a switch to another tab in the same pane, and restores on the way back', () => {
    const harness = makeHarness([leafA, leafB]);
    const el = makeScroller(2000, 300);
    preserve(harness, el);
    el.scrollTop = 420;
    harness.activate(leafB);
    el.scrollTop = 0;
    harness.activate(leafA);
    expect(el.scrollTop).toBe(420);
  });

  it('saves nothing on a switch to a leaf in another pane', () => {
    const harness = makeHarness([leafA]);
    const el = makeScroller(2000, 300);
    preserve(harness, el);
    el.scrollTop = 420;
    harness.activate(makeLeaf('leaf-elsewhere', {}));
    el.scrollTop = 0;
    harness.activate(leafA);
    expect(el.scrollTop).toBe(0);
  });

  it('forgets the position on clearSavedPosition and on cleanup', () => {
    raf = installFakeRaf();
    const harness = makeHarness([leafA]);
    const el = makeScroller(2000, 300);
    const preservation = preserve(harness, el);
    scrollTo(raf, el, 640);
    preservation.clearSavedPosition();
    el.scrollTop = 0;
    preservation.restoreAfterRender();
    expect(el.scrollTop).toBe(0);

    scrollTo(raf, el, 640);
    preservation.cleanup();
    el.scrollTop = 0;
    preservation.restoreAfterRender();
    expect(el.scrollTop).toBe(0);
  });

  // A full render places the pane in the task an update replayed after it runs, before any scroll event's frame can save the new place
  it('makes the next restore write the position recordCurrentPosition saw, with no scroll frame between', () => {
    raf = installFakeRaf();
    const harness = makeHarness([leafA]);
    const el = makeScroller(2000, 300);
    const preservation = preserve(harness, el);
    scrollTo(raf, el, 640);

    el.scrollTop = 296;
    preservation.recordCurrentPosition();
    el.scrollTop = 0;
    preservation.restoreAfterRender();
    expect(el.scrollTop).toBe(296);
  });

  it('stops listening for scrolls once its view unregisters', () => {
    raf = installFakeRaf();
    const harness = makeHarness([leafA]);
    const el = makeScroller(2000, 300);
    const preservation = preserve(harness, el);
    harness.unregister();
    scrollTo(raf, el, 640);
    el.scrollTop = 0;
    preservation.restoreAfterRender();
    expect(el.scrollTop).toBe(0);
  });

  // Every embed in a note resolves the note's leaf, so two card views share one leaf id
  it('keeps two views on one leaf id from reading or clearing each other’s position', () => {
    raf = installFakeRaf();
    const harness = makeHarness([leafA]);
    const first = makeScroller(2000, 300);
    const second = makeScroller(2000, 300);
    const firstPreservation = preserve(harness, first);
    const secondPreservation = preserve(harness, second);
    scrollTo(raf, first, 800);
    scrollTo(raf, second, 120);

    first.scrollTop = 0;
    second.scrollTop = 0;
    firstPreservation.restoreAfterRender();
    secondPreservation.restoreAfterRender();
    expect(first.scrollTop).toBe(800);
    expect(second.scrollTop).toBe(120);

    secondPreservation.cleanup();
    first.scrollTop = 0;
    firstPreservation.restoreAfterRender();
    expect(first.scrollTop).toBe(800);
  });
});
