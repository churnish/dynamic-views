import { vi, describe, it, expect, afterEach, beforeAll } from 'vitest';
import { DynamicViewsSettingTab } from '../src/plugin-settings';
import { PLUGIN_SETTINGS } from '../src/constants';
import { Platform, noticeLog, resetNoticeLog } from './__mocks__/obsidian';

// Obsidian injects `createFragment` at runtime and jsdom has no equivalent, so
// definitions whose `desc` is a fragment cannot be read at all without it.
// `createEl` already comes from the Node.prototype polyfill in setup.ts —
// `appendText` is the one helper a real DocumentFragment lacks.
beforeAll(() => {
  globalThis.createFragment = (callback?: (frag: DocumentFragment) => void) => {
    const fragment = document.createDocumentFragment();
    fragment.appendText = (text: string) => {
      fragment.appendChild(document.createTextNode(text));
    };
    callback?.(fragment);
    return fragment;
  };
});

const PLUGIN_LINK_ATTR = 'data-dynamic-views-plugin-link';

const OPEN_ON_CARD = 'dynamic-views-open-on-card';
const OPEN_ON_TITLE = 'dynamic-views-open-on-title';

interface HarnessOptions {
  openFilesFromTitle?: boolean;
  /** `null` drops `close` from `app.setting`, which must leave the click alone. */
  close?: (() => void) | null;
}

function createHarness(options: HarnessOptions = {}) {
  const stored: Record<string, unknown> = {
    openFilesFromTitle: options.openFilesFromTitle ?? false,
    // trimTextFieldSettings() reads both unconditionally on close — a harness
    // missing either throws reading .trim() off undefined the first time a
    // test actually exercises that path. The real defaults, so the fields
    // read what a fresh install shows.
    createdTimeProperty: PLUGIN_SETTINGS.createdTimeProperty,
    modifiedTimeProperty: PLUGIN_SETTINGS.modifiedTimeProperty,
  };
  const setPluginSettings = vi.fn(async (patch: Record<string, unknown>) => {
    Object.assign(stored, patch);
  });

  const close = vi.fn(options.close ?? (() => {}));

  const app = {
    workspace: { containerEl: document.createElement('div') },
    setting: options.close === null ? {} : { close },
  };

  const plugin = {
    persistenceManager: {
      getPluginSettings: () => ({ ...stored }),
      setPluginSettings,
    },
  };

  const tab = new DynamicViewsSettingTab(app as any, plugin as any);
  return {
    tab,
    setPluginSettings,
    close,
  };
}

/** Loose shape of a declarative definition, for tests that walk the tree
 *  without pulling in Obsidian's own settings types. */
interface DefinitionLike {
  type?: string;
  name?: string;
  desc?: string | DocumentFragment;
  heading?: string;
  items?: DefinitionLike[];
  render?: unknown;
  visible?: boolean | (() => boolean);
  control?: { key?: string; type?: string; placeholder?: string };
}

/** Takes the tab rather than building its own harness: getSettingDefinitions()
 *  builds a fresh tree from live state on every call, so re-reading through
 *  the SAME tab is what lets a test observe a predicate flip that a
 *  setControlValue call just made — a new harness here would read an
 *  unrelated, unmutated store. */
function getDefinitions(tab: DynamicViewsSettingTab): DefinitionLike[] {
  return tab.getSettingDefinitions();
}

/** Depth-first search by control key, which is unique across the whole tree
 *  and, unlike `name`, survives a row's rename. */
function findRowByKey(
  definitions: DefinitionLike[],
  key: string
): DefinitionLike | undefined {
  for (const def of definitions) {
    if (def.control?.key === key) return def;
    if (def.items) {
      const found = findRowByKey(def.items, key);
      if (found) return found;
    }
  }
  return undefined;
}

function isVisible(row: DefinitionLike | undefined): boolean {
  const { visible } = row ?? {};
  return typeof visible === 'function' ? visible() : (visible ?? true);
}

/** Items as type, label (row name or group heading) and control key — pins both their order and which of them are groups. */
function summarizeItems(items: DefinitionLike[] | undefined) {
  return items?.map((item) => ({
    type: item.type,
    label: item.name ?? item.heading,
    key: item.control?.key,
  }));
}

/** A page's group by heading — a group carries no control key for findRowByKey to reach it by. */
function findGroup(page: DefinitionLike | undefined, heading: string) {
  return page?.items?.find((item) => item.heading === heading);
}

function makePluginLink(
  pluginId: string,
  hostDoc: Document = document
): HTMLAnchorElement {
  const link = hostDoc.createElement('a');
  link.href = `https://community.obsidian.md/plugins/${pluginId}`;
  link.setAttribute(PLUGIN_LINK_ATTR, pluginId);
  hostDoc.body.appendChild(link);
  return link;
}

/**
 * A document standing in for the settings window.
 *
 * `createHTMLDocument` leaves `defaultView` null, which `getOwnerWindow` maps
 * back to the main `window` — so the window comparison would see no
 * difference. Giving it a distinct `defaultView` is what makes it read as a
 * separate window.
 */
function makeSettingsWindowDocument(): Document {
  const doc = document.implementation.createHTMLDocument('settings');
  Object.defineProperty(doc, 'defaultView', { value: { open: vi.fn() } });
  return doc;
}

/** Dispatches through the delegated handler directly — `desc` fragments drop listeners. */
function clickPluginLink(
  tab: DynamicViewsSettingTab,
  link: HTMLAnchorElement,
  init: MouseEventInit = {}
): MouseEvent {
  const event = new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  Object.defineProperty(event, 'target', { value: link });
  (tab as any).handlePluginLinkClick(event);
  return event;
}

interface RenderRow {
  name?: string;
  render: (setting: never) => void | (() => void);
}

/** The Support group closes out the page, so the last definition is it. */
function getSupportGroup(): {
  type?: string;
  heading?: string;
  items: RenderRow[];
} {
  const { tab } = createHarness();
  const definitions = tab.getSettingDefinitions();
  return definitions[definitions.length - 1] as unknown as {
    type?: string;
    heading?: string;
    items: RenderRow[];
  };
}

/** One button as a `render` callback configured it. */
interface CapturedButton {
  text: string;
  disabled: boolean;
  clickHandler: undefined | (() => void | Promise<void>);
}

/** Drives a `render` callback without pulling in a real Setting, capturing every button it adds, in order. */
function captureButtons(render: RenderRow['render']): CapturedButton[] {
  const buttons: CapturedButton[] = [];
  const setting = {
    // Owned by the main document, so a button's `getOwnerWindow` call lands
    // on `window` and the spy below sees the opened URL.
    settingEl: document.createElement('div'),
    addButton(cb: (b: unknown) => unknown) {
      const button = {
        text: '',
        disabled: false,
        clickHandler: undefined as undefined | (() => void | Promise<void>),
        setButtonText(value: string) {
          button.text = value;
          return button;
        },
        setDisabled(value: boolean) {
          button.disabled = value;
          return button;
        },
        onClick(handler: () => void | Promise<void>) {
          button.clickHandler = handler;
          return button;
        },
      };
      cb(button);
      buttons.push(button);
      return setting;
    },
  };
  render(setting as never);
  return buttons;
}

afterEach(() => {
  document.body.classList.remove(OPEN_ON_CARD, OPEN_ON_TITLE);
  while (document.body.firstChild) {
    document.body.removeChild(document.body.firstChild);
  }
  vi.restoreAllMocks();
});

describe('DynamicViewsSettingTab.setControlValue', () => {
  it('persists only the key that changed', async () => {
    const { tab, setPluginSettings } = createHarness();

    await tab.setControlValue('folderCommands', true);

    expect(setPluginSettings).toHaveBeenCalledTimes(1);
    expect(setPluginSettings).toHaveBeenCalledWith({ folderCommands: true });
  });

  it('re-evaluates predicates in place instead of rebuilding definitions', async () => {
    const { tab } = createHarness();
    const refreshDomState = vi.spyOn(tab, 'refreshDomState');
    const update = vi.spyOn(tab, 'update');

    await tab.setControlValue('folderCommands', true);

    expect(refreshDomState).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
  });

  it('leaves the open file action class to the render path', async () => {
    const { tab } = createHarness({ openFilesFromTitle: false });

    await tab.setControlValue('openFilesFromTitle', true);

    // The regime is per view, so the class lands on each view container during
    // applyViewContainerStyles — the tab writes no document class of its own.
    expect(document.body.classList.contains(OPEN_ON_TITLE)).toBe(false);
    expect(document.body.classList.contains(OPEN_ON_CARD)).toBe(false);
  });
});

describe('DynamicViewsSettingTab.setControlValue — text field debounce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not write immediately for a debounced text key', () => {
    const { tab, setPluginSettings } = createHarness();

    void tab.setControlValue('createdTimeProperty', 'made on');

    expect(setPluginSettings).not.toHaveBeenCalled();
  });

  it('writes after the debounce delay elapses', async () => {
    const { tab, setPluginSettings } = createHarness();

    void tab.setControlValue('createdTimeProperty', 'made on');
    await vi.advanceTimersByTimeAsync(400);

    expect(setPluginSettings).toHaveBeenCalledTimes(1);
    expect(setPluginSettings).toHaveBeenCalledWith({
      createdTimeProperty: 'made on',
    });
  });

  it('collapses rapid keystrokes into a single trailing write', async () => {
    const { tab, setPluginSettings } = createHarness();

    void tab.setControlValue('createdTimeProperty', 'm');
    await vi.advanceTimersByTimeAsync(100);
    void tab.setControlValue('createdTimeProperty', 'ma');
    await vi.advanceTimersByTimeAsync(100);
    void tab.setControlValue('createdTimeProperty', 'made');
    await vi.advanceTimersByTimeAsync(400);

    expect(setPluginSettings).toHaveBeenCalledTimes(1);
    expect(setPluginSettings).toHaveBeenCalledWith({
      createdTimeProperty: 'made',
    });
  });

  it('debounces the two text keys independently', async () => {
    const { tab, setPluginSettings } = createHarness();

    void tab.setControlValue('createdTimeProperty', 'made on');
    void tab.setControlValue('modifiedTimeProperty', 'touched on');
    await vi.advanceTimersByTimeAsync(400);

    expect(setPluginSettings).toHaveBeenCalledTimes(2);
    expect(setPluginSettings).toHaveBeenCalledWith({
      createdTimeProperty: 'made on',
    });
    expect(setPluginSettings).toHaveBeenCalledWith({
      modifiedTimeProperty: 'touched on',
    });
  });

  it('leaves toggles and dropdowns on the immediate path', async () => {
    const { tab, setPluginSettings } = createHarness();

    await tab.setControlValue('folderCommands', false);

    expect(setPluginSettings).toHaveBeenCalledTimes(1);
  });

  it('trims whitespace from an already-stored value on close', async () => {
    const { tab, setPluginSettings } = createHarness();

    // Land an untrimmed value in the harness's backing store via the normal
    // debounced write path, then let it settle before testing the trim itself.
    void tab.setControlValue('createdTimeProperty', '  created  ');
    await vi.advanceTimersByTimeAsync(400);
    setPluginSettings.mockClear();

    tab.hide();
    await vi.advanceTimersByTimeAsync(0);

    expect(setPluginSettings).toHaveBeenCalledWith({
      createdTimeProperty: 'created',
    });
  });

  it('flushes a pending write immediately when the tab closes', async () => {
    const { tab, setPluginSettings } = createHarness();

    void tab.setControlValue('createdTimeProperty', 'made on ');
    expect(setPluginSettings).not.toHaveBeenCalled();

    tab.hide();
    // hide() awaits trimTextFieldSettings() internally without exposing the
    // promise — flush the microtask queue the fire-and-forget call scheduled.
    await vi.advanceTimersByTimeAsync(0);

    expect(setPluginSettings).toHaveBeenCalledWith({
      createdTimeProperty: 'made on',
    });
  });

  // Formats keep their whitespace, so the close flushes the value exactly as typed
  it('flushes a pending write for a key it does not trim when the tab closes', async () => {
    const { tab, setPluginSettings } = createHarness();

    void tab.setControlValue('dateFormat', 'YYYY ');
    tab.hide();
    await vi.advanceTimersByTimeAsync(0);

    expect(setPluginSettings).toHaveBeenCalledTimes(1);
    expect(setPluginSettings).toHaveBeenCalledWith({ dateFormat: 'YYYY ' });
  });

  it('lands a pending format and a property name trim in one write when the tab closes', async () => {
    const { tab, setPluginSettings } = createHarness();
    void tab.setControlValue('createdTimeProperty', '  created  ');
    await vi.advanceTimersByTimeAsync(400);
    setPluginSettings.mockClear();

    void tab.setControlValue('dateFormat', 'YYYY');
    tab.hide();
    await vi.advanceTimersByTimeAsync(0);

    expect(setPluginSettings).toHaveBeenCalledTimes(1);
    expect(setPluginSettings).toHaveBeenCalledWith({
      dateFormat: 'YYYY',
      createdTimeProperty: 'created',
    });
  });
});

describe('plugin link clicks', () => {
  const URI = 'obsidian://show-plugin?id=notebook-navigator';

  // The pane shares the main window, so closing it would lose the user's place
  // for nothing. This is the case the `settingsPopoutWindow` preference gets
  // wrong on mobile, where the key stays true but settings never pops out.
  it('leaves the settings pane open when it shares the main window', () => {
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);
    const { tab, close } = createHarness();

    const event = clickPluginLink(tab, makePluginLink('notebook-navigator'));

    expect(close).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
    expect(openWindow).toHaveBeenCalledWith(URI);
  });

  it('closes a popped-out settings pane before dispatching the URI', () => {
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);
    const { tab, close } = createHarness();

    clickPluginLink(
      tab,
      makePluginLink('notebook-navigator', makeSettingsWindowDocument())
    );

    expect(close).toHaveBeenCalledTimes(1);
    expect(openWindow).toHaveBeenCalledWith(URI);
  });

  it('leaves the click alone when the settings pane cannot be closed', () => {
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);
    const { tab } = createHarness({ close: null });

    const event = clickPluginLink(tab, makePluginLink('notebook-navigator'));

    expect(event.defaultPrevented).toBe(false);
    expect(openWindow).not.toHaveBeenCalled();
  });

  // A modifier-click asks for a new tab or window, which only the plain href
  // can deliver — so the router must not intercept it.
  it.each(['metaKey', 'ctrlKey', 'shiftKey', 'altKey'] as const)(
    'leaves a %s click to the browser',
    (modifier) => {
      const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);
      const { tab, close } = createHarness();

      const event = clickPluginLink(tab, makePluginLink('notebook-navigator'), {
        [modifier]: true,
      });

      expect(event.defaultPrevented).toBe(false);
      expect(close).not.toHaveBeenCalled();
      expect(openWindow).not.toHaveBeenCalled();
    }
  );
});

describe('Support group', () => {
  it('closes the page with a Support group holding all three rows', () => {
    const group = getSupportGroup();

    expect(group.type).toBe('group');
    expect(group.heading).toBe('Support');
    expect(group.items).toHaveLength(3);
  });

  // Order is load-bearing: self-serve help before the escalation path.
  it('names every row, which is what keeps them in the settings search index', () => {
    expect(getSupportGroup().items.map((row) => row.name)).toEqual([
      'Help',
      'Discuss',
      'Send feedback',
    ]);
  });

  it('opens Dynamic Views Help when the Help button is clicked', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const [row] = getSupportGroup().items;

    const [button] = captureButtons(row.render);
    expect(button.text).toBe('Open');
    expect(button.disabled).toBeFalsy();

    void button.clickHandler?.();
    expect(open).toHaveBeenCalledWith(
      'https://churnish.github.io/dynamic-views/',
      '_blank'
    );
  });

  it('opens the discussions board when the Discuss button is clicked', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const [, row] = getSupportGroup().items;

    const [button] = captureButtons(row.render);
    expect(button.text).toBe('Open');

    void button.clickHandler?.();
    expect(open).toHaveBeenCalledWith(
      'https://github.com/churnish/dynamic-views/discussions',
      '_blank'
    );
  });

  it('opens the plugin issue tracker when the feedback button is clicked', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const [, , row] = getSupportGroup().items;

    const [button] = captureButtons(row.render);
    expect(button.text).toBe('Open');

    void button.clickHandler?.();
    expect(open).toHaveBeenCalledWith(
      'https://github.com/churnish/dynamic-views/issues',
      '_blank'
    );
  });
});

describe('tab root structure', () => {
  it('lists the four pages then Support, in order', () => {
    const { tab } = createHarness();
    expect(getDefinitions(tab).map((def) => def.name ?? def.heading)).toEqual([
      'Text',
      'Images',
      'Date and time',
      'Other',
      'Support',
    ]);
  });

  it('holds Text as the Omit first line row, then Title and Properties groups', () => {
    const { tab } = createHarness();
    const page = getDefinitions(tab).find((def) => def.name === 'Text');

    expect(summarizeItems(page?.items)).toEqual([
      {
        label: 'Omit first line in text preview',
        key: 'omitFirstLineInTextPreview',
      },
      { type: 'group', label: 'Title' },
      { type: 'group', label: 'Properties' },
    ]);
  });

  it('holds the Text page Title rows in order, Show file type badge as a toggle after Open files from title', () => {
    const { tab } = createHarness();
    const page = getDefinitions(tab).find((def) => def.name === 'Text');
    const group = page?.items?.find((item) => item.heading === 'Title');

    expect(
      group?.items?.map((row) => ({
        name: row.name,
        type: row.control?.type,
        key: row.control?.key,
      }))
    ).toEqual([
      {
        name: 'Open files from title',
        type: 'toggle',
        key: 'openFilesFromTitle',
      },
      {
        name: 'Show file type badge',
        type: 'toggle',
        key: 'showFileTypeBadge',
      },
    ]);
  });

  it('holds the Text page Properties rows in order, Truncate long properties right after Hide empty properties', () => {
    const { tab } = createHarness();
    const page = getDefinitions(tab).find((def) => def.name === 'Text');
    const group = page?.items?.find((item) => item.heading === 'Properties');

    expect(
      group?.items?.map((row) => ({
        name: row.name,
        key: row.control?.key,
      }))
    ).toEqual([
      { name: 'List separator', key: 'listSeparator' },
      { name: 'Hide missing properties', key: 'hideMissingProperties' },
      { name: 'Hide empty properties', key: 'hideEmptyProperties' },
      { name: 'Truncate long properties', key: 'truncateLongProperties' },
    ]);
  });

  it('holds Images as plain rows with every Disable row last, on desktop', () => {
    const { tab } = createHarness();
    const page = getDefinitions(tab).find((def) => def.name === 'Images');

    expect(summarizeItems(page?.items)).toEqual([
      { label: 'Trim letterbox bars', key: 'trimLetterboxBars' },
      { label: 'Dim images in dark mode', key: 'dimImagesInDarkMode' },
      { label: 'Disable image viewer', key: 'disableImageViewer' },
      { label: 'Disable hover zoom', key: 'disableHoverZoom' },
      { label: 'Disable image navigation', key: 'disableImageNavigation' },
      { label: 'Cover navigation mode', key: 'coverNavigationMode' },
    ]);
  });

  it('holds Other as the Reset row, then Commands and Integrations groups, on desktop', () => {
    const { tab } = createHarness();
    const page = getDefinitions(tab).find((def) => def.name === 'Other');

    expect(summarizeItems(page?.items)).toEqual([
      { label: 'Reset default settings' },
      { type: 'group', label: 'Commands' },
      { type: 'group', label: 'Integrations' },
    ]);
  });

  it('adds the Mobile group on phones, with Full screen then Disable sidebar swipe', () => {
    Platform.isMobile = true;
    Platform.isPhone = true;
    try {
      const { tab } = createHarness();
      const page = getDefinitions(tab).find((def) => def.name === 'Other');
      expect(summarizeItems(page?.items)).toEqual([
        { label: 'Reset default settings' },
        { type: 'group', label: 'Mobile' },
        { type: 'group', label: 'Commands' },
        { type: 'group', label: 'Integrations' },
      ]);
      expect(summarizeItems(findGroup(page, 'Mobile')?.items)).toEqual([
        { label: 'Full screen', key: 'fullScreen' },
        { label: 'Disable sidebar swipe', key: 'disableSidebarSwipe' },
      ]);
    } finally {
      Platform.isMobile = false;
      Platform.isPhone = false;
    }
  });

  it('leaves Full screen out of the Mobile group on tablets, where it does nothing', () => {
    Platform.isMobile = true;
    try {
      const { tab } = createHarness();
      const page = getDefinitions(tab).find((def) => def.name === 'Other');
      expect(summarizeItems(findGroup(page, 'Mobile')?.items)).toEqual([
        { label: 'Disable sidebar swipe', key: 'disableSidebarSwipe' },
      ]);
    } finally {
      Platform.isMobile = false;
    }
  });

  it("shows Full screen only while Obsidian's own Full screen is on", () => {
    Platform.isMobile = true;
    Platform.isPhone = true;
    try {
      const { tab } = createHarness();
      const row = findRowByKey(getDefinitions(tab), 'fullScreen');
      expect(isVisible(row)).toBe(false);
      document.body.classList.add('auto-full-screen');
      expect(isVisible(row)).toBe(true);
    } finally {
      document.body.classList.remove('auto-full-screen');
      Platform.isMobile = false;
      Platform.isPhone = false;
    }
  });

  it('hides Disable sidebar swipe once long properties are truncated and image navigation is off', async () => {
    Platform.isMobile = true;
    try {
      const { tab, setPluginSettings } = createHarness();
      const row = findRowByKey(getDefinitions(tab), 'disableSidebarSwipe');
      expect(isVisible(row)).toBe(true);
      await setPluginSettings({ truncateLongProperties: true });
      expect(isVisible(row)).toBe(true);
      await setPluginSettings({ disableImageNavigation: true });
      expect(isVisible(row)).toBe(false);
    } finally {
      Platform.isMobile = false;
    }
  });

  it('holds Date and time as plain timestamp rows, then a Formats group', () => {
    const { tab } = createHarness();
    const page = getDefinitions(tab).find(
      (def) => def.name === 'Date and time'
    );

    expect(page?.items?.map((item) => item.heading ?? item.name)).toEqual([
      'Created time property',
      'Modified time property',
      'Match timestamp to sort order',
      'Shorten recent timestamps',
      'Shorten past timestamps',
      'Formats',
    ]);
    expect(page?.items?.[5]?.items?.map((row) => row.name)).toEqual([
      'Date & time format',
      'Date format',
      'Time format',
    ]);
  });

  // Empty reads the file system timestamp, so each placeholder is an example property, not a default
  it.each([
    {
      key: 'createdTimeProperty',
      desc: 'Property with note creation time. Leave empty to use the file creation time.',
      placeholder: 'created',
    },
    {
      key: 'modifiedTimeProperty',
      desc: 'Property with note modification time. Leave empty to use the file modification time.',
      placeholder: 'modified',
    },
  ])(
    'offers $key as a text field, empty by default, whose description names the file system fallback',
    ({ key, desc, placeholder }) => {
      const { tab } = createHarness();
      const row = findRowByKey(getDefinitions(tab), key);

      expect(row?.desc).toBe(desc);
      expect(row?.control?.type).toBe('text');
      expect(row?.control?.placeholder).toBe(placeholder);
      expect(tab.getControlValue(key)).toBe('');
    }
  );

  it('offers Match timestamp to sort order as a plain toggle with a one-sentence description', () => {
    const { tab } = createHarness();
    const row = findRowByKey(getDefinitions(tab), 'matchTimestampToSortOrder');

    expect(row?.control?.type).toBe('toggle');
    expect(row?.render).toBeUndefined();
    expect(row?.desc).toBe(
      'Automatically switch between created time and modified time properties to match the view sort order.'
    );
  });
});

describe('visibility predicates', () => {
  it('hides cover navigation mode once image navigation is disabled', async () => {
    const { tab } = createHarness();

    expect(
      isVisible(findRowByKey(getDefinitions(tab), 'coverNavigationMode'))
    ).toBe(true);

    await tab.setControlValue('disableImageNavigation', true);

    expect(
      isVisible(findRowByKey(getDefinitions(tab), 'coverNavigationMode'))
    ).toBe(false);
  });

  it('shows time format only while shorten recent timestamps is on', async () => {
    const { tab } = createHarness();

    await tab.setControlValue('shortenRecentTimestamps', true);

    expect(isVisible(findRowByKey(getDefinitions(tab), 'timeFormat'))).toBe(
      true
    );

    await tab.setControlValue('shortenRecentTimestamps', false);

    expect(isVisible(findRowByKey(getDefinitions(tab), 'timeFormat'))).toBe(
      false
    );
  });

  it('leaves desktop-only rows out of the tree on mobile, so no hidden row leads a group', () => {
    Platform.isMobile = true;
    try {
      const { tab } = createHarness();
      const definitions = getDefinitions(tab);
      for (const key of ['coverNavigationMode', 'disableHoverZoom']) {
        expect(findRowByKey(definitions, key)).toBeUndefined();
      }
      const images = definitions.find((def) => def.name === 'Images');
      expect(summarizeItems(images?.items)).toEqual([
        { label: 'Trim letterbox bars', key: 'trimLetterboxBars' },
        { label: 'Dim images in dark mode', key: 'dimImagesInDarkMode' },
        { label: 'Disable image viewer', key: 'disableImageViewer' },
        { label: 'Disable image navigation', key: 'disableImageNavigation' },
      ]);
    } finally {
      Platform.isMobile = false;
    }
  });
});

describe('Reset default settings', () => {
  /** The Reset row's button, over a harness whose template clear does what `clear` does. */
  function resetButton(clear: () => Promise<void>): CapturedButton {
    const { tab } = createHarness();
    (
      tab.plugin.persistenceManager as unknown as {
        clearSettingsTemplates: () => Promise<void>;
      }
    ).clearSettingsTemplates = clear;
    const page = getDefinitions(tab).find((def) => def.name === 'Other');
    const row = page?.items?.find(
      (item) => item.name === 'Reset default settings'
    ) as unknown as RenderRow;
    return captureButtons(row.render)[0];
  }

  it('confirms once the clear is saved', async () => {
    resetNoticeLog();

    await resetButton(() => Promise.resolve()).clickHandler?.();

    expect(noticeLog).toEqual([
      'Cleared the saved defaults for new plugin views.',
    ]);
  });

  // User-initiated, so a failed write gets a notice rather than only a console line
  it('reports a failed save instead of confirming', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    resetNoticeLog();

    await resetButton(() =>
      Promise.reject(new Error('locked'))
    ).clickHandler?.();

    expect(noticeLog).toEqual([
      'Failed to clear the saved defaults for new plugin views.',
    ]);
    expect(consoleError).toHaveBeenCalledTimes(1);
  });
});
