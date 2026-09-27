import { vi, describe, it, expect, afterEach, beforeAll } from 'vitest';
import { DynamicViewsSettingTab } from '../src/plugin-settings';
import {
  Notice,
  noticeLog,
  resetNoticeLog,
  confirmationModalLog,
  resetConfirmationModalLog,
} from './__mocks__/obsidian';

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
  openOnTitle?: boolean;
  /** `null` drops `close` from `app.setting`, which must leave the click alone. */
  close?: (() => void) | null;
}

function createHarness(options: HarnessOptions = {}) {
  const stored: Record<string, unknown> = {
    openOnTitle: options.openOnTitle ?? false,
    // trimTextFieldSettings() reads both unconditionally on close — a harness
    // missing either throws reading .trim() off undefined the first time a
    // test actually exercises that path.
    createdTimeProperty: 'created time',
    modifiedTimeProperty: 'modified time',
  };
  const setPluginSettings = vi.fn(async (patch: Record<string, unknown>) => {
    Object.assign(stored, patch);
  });
  const clearPluginSettings = vi.fn().mockResolvedValue(undefined);

  const close = vi.fn(options.close ?? (() => {}));

  const app = {
    workspace: { containerEl: document.createElement('div') },
    setting: options.close === null ? {} : { close },
  };

  const plugin = {
    persistenceManager: {
      getPluginSettings: () => ({ ...stored }),
      setPluginSettings,
      clearPluginSettings,
    },
  };

  const tab = new DynamicViewsSettingTab(app as any, plugin as any);
  return {
    tab,
    setPluginSettings,
    clearPluginSettings,
    close,
  };
}

/** Loose shape of a declarative definition, for tests that walk the tree
 *  without pulling in Obsidian's own settings types. */
interface DefinitionLike {
  type?: string;
  name?: string;
  heading?: string;
  items?: DefinitionLike[];
  visible?: boolean | (() => boolean);
  control?: { key?: string };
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
 *  — unlike `name`, which several rows (e.g. "Hide icon") repeat per group. */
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
  destructive: boolean;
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
        destructive: false,
        clickHandler: undefined as undefined | (() => void | Promise<void>),
        setButtonText(value: string) {
          button.text = value;
          return button;
        },
        setDestructive() {
          button.destructive = true;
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
    const { tab } = createHarness({ openOnTitle: false });

    await tab.setControlValue('openOnTitle', true);

    // The regime is per view, so the class lands on each view container during
    // applyViewContainerStyles — the tab writes no document class of its own.
    expect(document.body.classList.contains(OPEN_ON_TITLE)).toBe(false);
    expect(document.body.classList.contains(OPEN_ON_CARD)).toBe(false);
  });
});

/** DefinitionLike plus desc, for rows this suite reads text from. */
interface RowWithDesc extends DefinitionLike {
  desc?: string;
}

/** Other's Configuration group, holding the backup/reset/clear rows. */
function getConfigurationGroupItems(
  tab: DynamicViewsSettingTab
): RowWithDesc[] {
  const definitions = getDefinitions(tab);
  const otherPage = definitions.find((def) => def.name === 'Other');
  const configGroup = otherPage?.items?.find(
    (item) => item.heading === 'Configuration'
  );
  return configGroup?.items ?? [];
}

describe('Other › Configuration', () => {
  beforeEach(() => {
    resetConfirmationModalLog();
    resetNoticeLog();
  });

  it('lists the three rows in order with the verbatim names and descs', () => {
    const { tab } = createHarness();
    const items = getConfigurationGroupItems(tab);

    expect(items.map((item) => [item.name, item.desc])).toEqual([
      [
        'Back up and restore',
        'Export plugin settings, or import from a backup.',
      ],
      [
        'Reset default view settings',
        'Clear the saved defaults for new plugin views.',
      ],
      ['Clear settings', 'Reset all plugin settings to default.'],
    ]);
  });

  it('renders Import then Export with no click handler for Back up and restore', () => {
    const { tab } = createHarness();
    const row = getConfigurationGroupItems(tab).find(
      (item) => item.name === 'Back up and restore'
    ) as unknown as RenderRow;

    const buttons = captureButtons(row.render);

    expect(
      buttons.map(({ text, clickHandler }) => ({
        text,
        hasClickHandler: clickHandler !== undefined,
      }))
    ).toEqual([
      { text: 'Import', hasClickHandler: false },
      { text: 'Export', hasClickHandler: false },
    ]);
  });

  it('renders a destructive Clear button for Clear settings', () => {
    const { tab } = createHarness();
    const row = getConfigurationGroupItems(tab).find(
      (item) => item.name === 'Clear settings'
    ) as unknown as RenderRow;

    const [button] = captureButtons(row.render);

    expect(button.text).toBe('Clear');
    expect(button.destructive).toBe(true);
  });

  it('opens a modal titled "Clear settings" when Clear is clicked', () => {
    const { tab } = createHarness();
    const row = getConfigurationGroupItems(tab).find(
      (item) => item.name === 'Clear settings'
    ) as unknown as RenderRow;
    const [button] = captureButtons(row.render);

    void button.clickHandler?.();

    expect(confirmationModalLog).toHaveLength(1);
    expect(confirmationModalLog[0].titleText).toBe('Clear settings');
  });

  it('calls clearPluginSettings and shows the success notice on confirm', async () => {
    const { tab, clearPluginSettings } = createHarness();
    const row = getConfigurationGroupItems(tab).find(
      (item) => item.name === 'Clear settings'
    ) as unknown as RenderRow;
    const [button] = captureButtons(row.render);

    void button.clickHandler?.();
    const [confirmButton] = confirmationModalLog[0].buttons;
    await confirmButton.clickHandler?.(new MouseEvent('click'));

    expect(clearPluginSettings).toHaveBeenCalledTimes(1);
    expect(noticeLog).toEqual(['Settings have been cleared.']);
  });

  it('shows a failure notice and no success notice when the clear rejects', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // The mock Notice has no containerEl, and the failure path tints it; patched on the prototype, as card-view-shared.test.ts does, so an own property cannot shadow that file's patch
    Object.defineProperty(Notice.prototype, 'containerEl', {
      value: document.createElement('div'),
      writable: true,
      configurable: true,
    });
    // finally, not a trailing statement — the prototype is shared by every later test in this file
    try {
      const { tab, clearPluginSettings } = createHarness();
      clearPluginSettings.mockRejectedValueOnce(new Error('disk full'));
      const row = getConfigurationGroupItems(tab).find(
        (item) => item.name === 'Clear settings'
      ) as unknown as RenderRow;
      const [button] = captureButtons(row.render);

      void button.clickHandler?.();
      const [confirmButton] = confirmationModalLog[0].buttons;
      await confirmButton.clickHandler?.(new MouseEvent('click'));

      expect(noticeLog).toEqual(['Failed to save settings.']);
    } finally {
      delete (Notice.prototype as { containerEl?: HTMLElement }).containerEl;
    }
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
  // for nothing. This is the case the `settingsPopoutWindow` preference got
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
  it('closes the page with a Support group holding both outbound rows', () => {
    const group = getSupportGroup();

    expect(group.type).toBe('group');
    expect(group.heading).toBe('Support');
    expect(group.items).toHaveLength(2);
  });

  // Order is load-bearing: self-serve help before the escalation path.
  it('names both rows, which is what keeps them in the settings search index', () => {
    expect(getSupportGroup().items.map((row) => row.name)).toEqual([
      'Help',
      'Send feedback',
    ]);
  });

  it('opens the discussions board when the help button is clicked', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const [row] = getSupportGroup().items;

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
    const [, row] = getSupportGroup().items;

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
  it('lists the five pages then Support, in order', () => {
    const { tab } = createHarness();
    expect(getDefinitions(tab).map((def) => def.name ?? def.heading)).toEqual([
      'Text',
      'Images',
      'Cards and view',
      'Date and time',
      'Other',
      'Support',
    ]);
  });

  it('holds Cards and view in Interaction effects, View details and Mobile groups, in order', () => {
    const { tab } = createHarness();
    const page = getDefinitions(tab).find(
      (def) => def.name === 'Cards and view'
    );

    expect(
      page?.items?.map((group) => ({
        type: group.type,
        heading: group.heading,
        rows: group.items?.map((row) => row.name),
      }))
    ).toEqual([
      {
        type: 'group',
        heading: 'Interaction effects',
        rows: ['Enlarge', 'Lift', 'Disable background shift'],
      },
      {
        type: 'group',
        heading: 'View details',
        rows: [
          'Show group result count',
          'Hide end of view line',
          'Disable embed scroll fade',
        ],
      },
      {
        type: 'group',
        heading: 'Mobile',
        rows: ['Full screen', 'Disable sidebar swipe'],
      },
    ]);
  });

  it('holds Date and time in Formats, Separators and Timestamps groups, in order', () => {
    const { tab } = createHarness();
    const page = getDefinitions(tab).find(
      (def) => def.name === 'Date and time'
    );

    expect(page?.items?.map((group) => group.heading)).toEqual([
      'Formats',
      'Separators',
      'Timestamps',
    ]);
    expect(page?.items?.[0]?.items?.map((row) => row.name)).toEqual([
      'Date format',
      'Time format',
      'Datetime format',
    ]);
    expect(page?.items?.[1]?.items?.map((row) => row.name)).toEqual([
      'Disable separator dimming',
      'Disable separator padding',
    ]);
  });

  it('leaves Other without a Mobile group', () => {
    const { tab } = createHarness();
    const page = getDefinitions(tab).find((def) => def.name === 'Other');

    expect(page?.items?.map((group) => group.heading)).not.toContain('Mobile');
  });
});

describe('visibility predicates', () => {
  it('hides extension dimming once the file type indicator is Flair', async () => {
    const { tab } = createHarness();

    expect(
      isVisible(findRowByKey(getDefinitions(tab), 'titleExtensionSolid'))
    ).toBe(true);

    await tab.setControlValue('fileTypeIndicator', 'flair');

    expect(
      isVisible(findRowByKey(getDefinitions(tab), 'titleExtensionSolid'))
    ).toBe(false);
  });

  it('hides corner roundness under Cover once covers are round', async () => {
    const { tab } = createHarness();

    expect(
      isVisible(findRowByKey(getDefinitions(tab), 'coverBorderRadius'))
    ).toBe(true);

    await tab.setControlValue('roundCovers', true);

    // getDefinitions() calls getSettingDefinitions() fresh, so this re-reads
    // the harness's now-updated store rather than the frozen tree above.
    expect(
      isVisible(findRowByKey(getDefinitions(tab), 'coverBorderRadius'))
    ).toBe(false);
  });

  it('hides navigation mode and hide icon together once cover navigation is disabled', async () => {
    const { tab } = createHarness();

    expect(
      isVisible(findRowByKey(getDefinitions(tab), 'coverNavigation'))
    ).toBe(true);
    expect(isVisible(findRowByKey(getDefinitions(tab), 'hideCoverIcon'))).toBe(
      true
    );

    await tab.setControlValue('coverDisableNavigation', true);

    expect(
      isVisible(findRowByKey(getDefinitions(tab), 'coverNavigation'))
    ).toBe(false);
    expect(isVisible(findRowByKey(getDefinitions(tab), 'hideCoverIcon'))).toBe(
      false
    );
  });

  it('hides hide-icon under Thumbnail once thumbnail navigation is disabled', async () => {
    const { tab } = createHarness();

    expect(
      isVisible(findRowByKey(getDefinitions(tab), 'hideThumbnailIcon'))
    ).toBe(true);

    await tab.setControlValue('thumbnailDisableNavigation', true);

    expect(
      isVisible(findRowByKey(getDefinitions(tab), 'hideThumbnailIcon'))
    ).toBe(false);
  });
});
