/** DOM stand-ins for the phone full screen tests. A test file imports this module ahead of the controller, whose Capacitor StatusBar capture runs when its module loads and must find the stub installed below. */

import { vi, type Mock } from 'vitest';
import type { EventRef, Workspace, WorkspaceLeaf } from 'obsidian';
import type { MobileNavigation } from '../../src/bases/full-screen/system-chrome';
import { StubResizeObserver } from './resize-observer';

/** The Capacitor StatusBar plugin's two calls, as spies. */
export interface StatusBarStub {
  show: Mock<
    (options?: { animation?: 'FADE' | 'NONE' | 'SLIDE' }) => Promise<void>
  >;
  hide: Mock<() => Promise<void>>;
}

/** Puts a StatusBar stub where the controller looks for Capacitor's plugin, and returns it. */
export function installStatusBarStub(): StatusBarStub {
  const stub: StatusBarStub = {
    show: vi.fn(() => Promise.resolve()),
    hide: vi.fn(() => Promise.resolve()),
  };
  (window as unknown as { Capacitor: unknown }).Capacitor = {
    Plugins: { StatusBar: stub },
  };
  return stub;
}

// Installed at this module's load, not in a hook: the controller reads the plugin once, when its module loads, which is before any test body runs.
export const statusBar = installStatusBarStub();

/** Obsidian's phone navigation (`app.mobileNavbar`), as spies. */
export interface MobileNavigationStub {
  hideNavigation: Mock<() => void>;
  restoreNavigation: Mock<(animate: boolean) => void>;
}

/** As measured: the hide adds `is-hidden-nav` to the body and the restore removes it. A suite clears the spies in its beforeEach. */
export const mobileNavigation: MobileNavigationStub = {
  hideNavigation: vi.fn(() => {
    document.body.classList.add('is-hidden-nav');
  }),
  restoreNavigation: vi.fn(() => {
    document.body.classList.remove('is-hidden-nav');
  }),
};

/** Obsidian's Native interface setting, which it reflects as `has-native-chrome` on the body. A suite's body reset turns it off. */
export function setNativeChrome(on: boolean): void {
  document.body.classList.toggle('has-native-chrome', on);
}

/** A phone leaf (header, toolbar, scroller, container) and the navbar, enough DOM for the controller to resolve its elements in jsdom. */
export function makeDOM(
  opts: { hasNavbar?: boolean; hasViewContent?: boolean } = {}
) {
  const { hasNavbar = true, hasViewContent = true } = opts;

  const viewContent = document.createElement('div');
  viewContent.classList.add('view-content');

  // The header and toolbar exist so the controller resolves them, as it does in a real leaf.
  const viewHeader = document.createElement('div');
  viewHeader.classList.add('view-header');
  const toolbar = document.createElement('div');
  toolbar.classList.add('bases-header');
  viewContent.appendChild(toolbar);

  const leafContent = document.createElement('div');
  leafContent.setAttribute('data-type', 'bases');
  leafContent.append(viewHeader, viewContent);

  const containerEl = document.createElement('div');

  // Without .view-content the scroller stands alone, which is the factory's missing-element case.
  let scrollEl: HTMLElement;
  if (hasViewContent) {
    scrollEl = document.createElement('div');
    viewContent.appendChild(scrollEl);
    scrollEl.appendChild(containerEl);
    document.body.appendChild(leafContent);
  } else {
    scrollEl = document.createElement('div');
    scrollEl.appendChild(containerEl);
    document.body.appendChild(scrollEl);
  }

  if (hasNavbar) {
    const navbar = document.createElement('div');
    navbar.classList.add('mobile-navbar');
    document.body.appendChild(navbar);
  }

  return { scrollEl, containerEl, leafContent, viewContent, toolbar };
}

export type FullScreenDOM = ReturnType<typeof makeDOM>;

type LeafChangeListener = (leaf: WorkspaceLeaf | null) => void;

// One workspace for every view, as in the app
const leafChangeListeners = new Map<EventRef, LeafChangeListener>();

// A phone's two sidebar drawers, collapsed until a test opens one
const leftSplit = { collapsed: true };
const rightSplit = { collapsed: true };

/** The workspace surface the controller reads: active-leaf-change, and whether a sidebar drawer is open. */
const workspace = {
  leftSplit,
  rightSplit,
  on(name: string, callback: LeafChangeListener): EventRef {
    const ref: EventRef = {};
    if (name === 'active-leaf-change') leafChangeListeners.set(ref, callback);
    return ref;
  },
  offref(ref: EventRef): void {
    leafChangeListeners.delete(ref);
  },
} as unknown as Pick<Workspace, 'on' | 'offref' | 'leftSplit' | 'rightSplit'>;

/** Fires active-leaf-change for a leaf whose view is `leafContent`, or with no leaf, as Obsidian does on a tab change or a touch in a sidebar drawer. */
export function activateLeaf(leafContent: HTMLElement | null): void {
  const leaf = leafContent
    ? ({ view: { containerEl: leafContent } } as unknown as WorkspaceLeaf)
    : null;
  for (const listener of [...leafChangeListeners.values()]) listener(leaf);
}

/** Drops listeners a test left behind with a controller it never unmounted. */
export function resetWorkspace(): void {
  leafChangeListeners.clear();
  leftSplit.collapsed = true;
  rightSplit.collapsed = true;
}

/** A phone's two sidebar drawers on the body, hidden as Obsidian leaves a collapsed one. */
export function addDrawers(): void {
  for (const side of ['mod-left', 'mod-right']) {
    const drawer = document.createElement('div');
    drawer.classList.add('workspace-drawer', side);
    drawer.style.display = 'none';
    document.body.append(drawer);
  }
}

/** Opens or closes a sidebar drawer as Obsidian does: the drawer's state, then its inline display. */
export function setDrawerOpen(side: 'left' | 'right', open: boolean): void {
  (side === 'left' ? leftSplit : rightSplit).collapsed = !open;
  const drawer = document.querySelector<HTMLElement>(
    `.workspace-drawer.mod-${side}`
  )!;
  if (open) drawer.style.removeProperty('display');
  else drawer.style.display = 'none';
}

export function leafChangeListenerCount(): number {
  return leafChangeListeners.size;
}

/** The plugin surface the factory reads: the workspace, the phone navigation and the Full screen setting. */
export function makePlugin(
  fullScreen: boolean,
  navigation: MobileNavigation | null = mobileNavigation
) {
  return {
    app: { workspace, mobileNavbar: navigation },
    persistenceManager: {
      getPluginSettings: () => ({ fullScreen }),
    },
  };
}

/** jsdom has no layout: give the toolbar the offsets a phone leaf measures (SHIFT = 99 + 52 = 151) and the leaf a height the test can change. */
export function stubLiftLayout(
  dom: FullScreenDOM,
  paneHeight: number
): (height: number) => void {
  let pane = paneHeight;
  Object.defineProperty(dom.toolbar, 'offsetTop', {
    configurable: true,
    value: 99,
  });
  Object.defineProperty(dom.toolbar, 'offsetHeight', {
    configurable: true,
    value: 52,
  });
  Object.defineProperty(dom.toolbar, 'offsetParent', {
    configurable: true,
    value: dom.leafContent,
  });
  Object.defineProperty(dom.leafContent, 'clientHeight', {
    configurable: true,
    get: () => pane,
  });
  return (height: number) => {
    pane = height;
  };
}

/** A closed search row under the toolbar, as a phone leaf has, with the offsets it measures once open: SHIFT = 151 + 52 = 203. Must precede the mount, which looks the row up in its constructor. */
export function addSearchRow(dom: FullScreenDOM) {
  const searchRow = document.createElement('div');
  searchRow.classList.add('bases-search-row');
  dom.toolbar.after(searchRow);
  let height = 0;
  Object.defineProperty(searchRow, 'offsetTop', {
    configurable: true,
    value: 151,
  });
  Object.defineProperty(searchRow, 'offsetHeight', {
    configurable: true,
    get: () => height,
  });
  Object.defineProperty(searchRow, 'offsetParent', {
    configurable: true,
    value: dom.leafContent,
  });
  return {
    searchRow,
    setSearchRowHeight: (next: number): void => {
      height = next;
    },
  };
}

/** A root split masked by a stylesheet rule, so the controller caches a gradient for the show to restore inline. Unprefixed only: jsdom drops -webkit-mask-image. Must precede the mount, which looks the split up when the controller is built. */
export function addMaskedRootSplit(): HTMLElement {
  const maskRule = document.createElement('style');
  maskRule.textContent =
    '.workspace-split.mod-root { mask-image: linear-gradient(rgb(0,0,0) 80%, transparent); }';
  const split = document.createElement('div');
  split.classList.add('workspace-split', 'mod-root');
  document.body.append(maskRule, split);
  return split;
}

/** Obsidian sets the soft keyboard's height on the document element as the keyboard opens and clears it as it closes. The document element outlives a body reset, so a test that sets it clears it afterward. */
export function setKeyboardHeight(height: number): void {
  document.documentElement.style.setProperty(
    '--keyboard-height',
    `${height}px`
  );
}

/** Deliver the recorded ResizeObserver callback for `target`, as the browser does after it resizes. Needs StubResizeObserver installed as the window's ResizeObserver. */
export function deliverResize(target: Element): void {
  const observer = StubResizeObserver.instances.find((o) =>
    o.observed.includes(target)
  )!;
  observer.callback([], observer);
}

/** Moves the list to `top` and delivers the scroll event the controller reads each step from. */
export function scrollListTo(scrollEl: HTMLElement, top: number): void {
  scrollEl.scrollTop = top;
  scrollEl.dispatchEvent(new Event('scroll'));
}

/** The mouse-compatible press a tap fires after its touchend, unless that touchend was prevented. */
export function mousedown(target: EventTarget): MouseEvent {
  const event = new MouseEvent('mousedown', {
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

/** jsdom's TouchEvent takes plain objects for its touch lists. */
export function touch(
  target: EventTarget,
  type: 'touchstart' | 'touchend'
): TouchEvent {
  const point = { clientY: 0 } as Touch;
  const event = new TouchEvent(type, {
    bubbles: true,
    cancelable: true,
    touches: type === 'touchstart' ? [point] : [],
    changedTouches: [point],
  });
  target.dispatchEvent(event);
  return event;
}
