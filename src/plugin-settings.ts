import {
  App,
  Platform,
  PluginSettingTab,
  type ButtonComponent,
  type Setting,
  type SettingDefinitionItem,
  type SettingDefinitionRender,
  type SettingGroupItem,
} from 'obsidian';
import type DynamicViews from '../main';
import type {
  PluginSettings,
  OmitFirstLineMode,
  HideEmptyMode,
  ViewScopePreset,
  CoverNavigationPreset,
  RevealInNotebookNavigatorPreset,
} from './types';
import { sidebarSwipeGuardApplies } from './bases/utils';
import { hasBodyClass } from './utils/body-class';
import { HELP_URL } from './constants';
import { getOwnerWindow } from './utils/owner-window';
import { showNotice } from './utils/notice';

/** Keys the declarative controls bind to, checked against the settings shape */
type SettingKey = Extract<keyof PluginSettings, string>;

// Plugin names (proper nouns, not subject to sentence case)
const PLUGIN_NOTEBOOK_NAVIGATOR = 'Notebook Navigator';
const PLUGIN_AUTO_CARD_LINK = 'Auto Card Link';
const PLUGIN_LINK_EMBED = 'Link Embed';

const FEEDBACK_URL = 'https://github.com/churnish/dynamic-views/issues';
const DISCUSSIONS_URL = 'https://github.com/churnish/dynamic-views/discussions';

/** Moment's own format-token reference, linked from every format field's desc. */
const MOMENT_FORMAT_URL = 'https://momentjs.com/docs/#/displaying/format/';

/** Community plugin directory, appended with a plugin ID */
const PLUGIN_DIRECTORY_URL = 'https://community.obsidian.md/plugins/';

/** Carries the target plugin ID on links that point at another plugin */
const PLUGIN_LINK_ATTR = 'data-dynamic-views-plugin-link';

/**
 * Containers Obsidian renders settings rows into — a page's content area, or
 * the tab's own root for rows outside any page.
 */
const SETTINGS_CONTAINER_SELECTOR =
  '.setting-page-content, .vertical-tab-content';

/** Text settings whose stored value is trimmed when the tab closes */
const TRIMMED_KEYS = ['createdTimeProperty', 'modifiedTimeProperty'] as const;

/** Every free-text field whose declarative control fires on every keystroke —
 *  see TEXT_FIELD_DEBOUNCE_MS. Separators and formats keep their whitespace,
 *  so only the two property names above are also in TRIMMED_KEYS. */
const DEBOUNCED_TEXT_KEYS = [
  'dateFormat',
  'timeFormat',
  'dateTimeFormat',
  'listSeparator',
  'createdTimeProperty',
  'modifiedTimeProperty',
] as const satisfies readonly SettingKey[];

/** Debounce delay for the free-text fields — the declarative text control
 *  fires on every keystroke, and without this each one would write data.json
 *  and broadcast PLUGIN_SETTINGS_CHANGE (which every open Grid or Masonry
 *  view answers with a full onDataUpdated()) once per character typed. */
const TEXT_FIELD_DEBOUNCE_MS = 400;

// Dropdown label maps — one per string-preset family. Typed as
// Record<Preset, string> rather than built from the preset arrays, so a preset
// value added without a matching label here fails to compile.
const OMIT_FIRST_LINE_LABELS: Record<OmitFirstLineMode, string> = {
  always: 'Always',
  ifMatchesTitle: 'If matches title',
  never: 'Never',
};
const HIDE_EMPTY_PROPERTIES_LABELS: Record<HideEmptyMode, string> = {
  all: 'Always',
  'names-hidden': 'If property names hidden',
  show: 'Never',
};
const VIEW_SCOPE_LABELS: Record<ViewScopePreset, string> = {
  grid: 'In Grid',
  masonry: 'In Masonry',
  both: 'In Grid and Masonry',
  none: 'Never',
};
const COVER_NAVIGATION_LABELS: Record<CoverNavigationPreset, string> = {
  scrub: 'Scrub',
  slide: 'Slide',
};
const REVEAL_IN_NOTEBOOK_NAVIGATOR_LABELS: Record<
  RevealInNotebookNavigatorPreset,
  string
> = {
  'files-folders': 'Files and folders',
  tags: 'Tags',
  all: 'Files, folders, and tags',
  disable: 'None',
};

/**
 * desc fragment for a Moment-format text field: links "Moment" to the format
 * docs, then appends the field's own remainder verbatim. A plain https link
 * needs no click delegation — unlike the plugin-directory links below, it
 * opens from the settings window on its own — and the fragment's text still
 * feeds settings search.
 */
function momentFormatDesc(remainder: string): DocumentFragment {
  return createFragment((frag) => {
    frag.createEl('a', { text: 'Moment', href: MOMENT_FORMAT_URL });
    frag.appendText(remainder);
  });
}

/** A row that exists on desktop only, spread into a page's or group's items. Left out on mobile rather than hidden by a `visible` predicate: a hidden row stays in the DOM, so a hidden first row keeps the group's :first-child, and app.css (1.14.2) then draws the next row's top divider along the group's top edge. */
function desktopOnly(
  item: SettingGroupItem<SettingKey>
): SettingGroupItem<SettingKey>[] {
  return Platform.isMobile ? [] : [item];
}

/** A group that exists on phones and tablets only, the mirror of desktopOnly(): left out on desktop, where none of its settings does anything. */
function mobileOnly(
  group: SettingDefinitionItem<SettingKey>
): SettingDefinitionItem<SettingKey>[] {
  return Platform.isMobile ? [group] : [];
}

/** A row that exists on phones only, left out elsewhere for the same reason as desktopOnly(): Full screen does nothing on a tablet or on desktop. */
function phoneOnly(
  item: SettingGroupItem<SettingKey>
): SettingGroupItem<SettingKey>[] {
  return Platform.isPhone ? [item] : [];
}

/** Configures one button of a buttonRow. The row's Setting comes along for a button that needs the row's own element. */
type ButtonConfigurer = (button: ButtonComponent, setting: Setting) => unknown;

/** A row made only of buttons. `render` rather than `action`, so each button keeps its label instead of the whole row turning into one click target. */
function buttonRow(
  name: string,
  desc: string,
  buttons: readonly ButtonConfigurer[]
): SettingDefinitionRender {
  return {
    name,
    desc,
    render: (setting) => {
      for (const configure of buttons) {
        setting.addButton((button) => configure(button, setting));
      }
    },
  };
}

export class DynamicViewsSettingTab extends PluginSettingTab {
  plugin: DynamicViews;

  /** Pending debounced write for a DEBOUNCED_TEXT_KEYS field, keyed by setting key. */
  private pendingTextWrites = new Map<
    string,
    { timeoutId: number; value: unknown }
  >();

  constructor(app: App, plugin: DynamicViews) {
    super(app, plugin);
    this.plugin = plugin;
    this.icon = 'database-zap';
  }

  /** Immediately persists a debounced field's latest value and clears its pending state. */
  private async flushPendingTextWrite(key: string): Promise<void> {
    const pending = this.pendingTextWrites.get(key);
    if (!pending) return;
    window.clearTimeout(pending.timeoutId);
    this.pendingTextWrites.delete(key);
    await this.plugin.persistenceManager.setPluginSettings({
      [key]: pending.value,
    });
  }

  /** Immediately persists every field with a pending debounced write, plus any
   *  extra values the caller supplies, in a single setPluginSettings call —
   *  used on tab close so a trim adjustment and a still-pending keystroke
   *  write land together rather than as two separate saves. `extra` is
   *  applied last: trimTextFieldSettings computes it FROM a pending value, so
   *  it must win over that same raw pending value here, not be clobbered by it. */
  private async flushPendingTextWrites(
    extra: Partial<PluginSettings> = {}
  ): Promise<void> {
    const values: Record<string, unknown> = {};
    for (const [key, pending] of this.pendingTextWrites) {
      window.clearTimeout(pending.timeoutId);
      values[key] = pending.value;
    }
    this.pendingTextWrites.clear();
    Object.assign(values, extra);

    if (Object.keys(values).length === 0) return;
    await this.plugin.persistenceManager.setPluginSettings(values);
  }

  /**
   * Trim whitespace from text field settings, folding the trim into the same
   * setPluginSettings call flushPendingTextWrites makes for any still-pending
   * debounced write.
   */
  private async trimTextFieldSettings(): Promise<void> {
    const pluginSettings = this.plugin.persistenceManager.getPluginSettings();
    const trimmed: Partial<PluginSettings> = {};

    for (const key of TRIMMED_KEYS) {
      // A pending debounced write holds the last-typed value, which is what
      // must end up trimmed — not the last-saved one.
      const pending = this.pendingTextWrites.get(key);
      const value =
        pending && typeof pending.value === 'string'
          ? pending.value
          : pluginSettings[key];
      if (value.trim() !== value) {
        trimmed[key] = value.trim();
      }
    }

    await this.flushPendingTextWrites(trimmed);
    // Rendered controls never re-read stored values on their own — rebuild so
    // the fields show the trimmed text the next time the tab opens.
    if (Object.keys(trimmed).length > 0) this.update();
  }

  /** Settings live in the persistence manager, not on a `settings` field */
  getControlValue(key: string): unknown {
    return this.plugin.persistenceManager.getPluginSettings()[
      key as SettingKey
    ];
  }

  /** Replaces the default write path, including its automatic save */
  async setControlValue(key: string, value: unknown): Promise<void> {
    // setPluginSettings fires PLUGIN_SETTINGS_CHANGE, which every open Grid or Masonry
    // view answers with onDataUpdated() — so a setting that only feeds rendering needs
    // no side effect here.
    if ((DEBOUNCED_TEXT_KEYS as readonly string[]).includes(key)) {
      // Debounce the free-text fields — see TEXT_FIELD_DEBOUNCE_MS. Toggles
      // and dropdowns fire far less often and stay on the immediate path below.
      const existing = this.pendingTextWrites.get(key);
      if (existing) {
        window.clearTimeout(existing.timeoutId);
      }
      // `window`, NOT the settings window: that window is destroyed on close, taking any timer scheduled on it with it
      const timeoutId = window.setTimeout(() => {
        void this.flushPendingTextWrite(key);
      }, TEXT_FIELD_DEBOUNCE_MS);
      this.pendingTextWrites.set(key, { timeoutId, value });
    } else {
      await this.plugin.persistenceManager.setPluginSettings({
        [key]: value,
      });
    }

    // No definition's structure depends on another setting's value, so
    // re-evaluating predicates in place is enough — no rebuild needed
    this.refreshDomState();
  }

  /** Read a setting live rather than at definition time — `visible` predicates re-run on refresh */
  private liveSetting<K extends SettingKey>(key: K): PluginSettings[K] {
    return this.plugin.persistenceManager.getPluginSettings()[key];
  }

  /**
   * Link to a plugin's page in the community plugin directory.
   *
   * A plain web link on purpose: `obsidian://` URLs are inert inside the
   * settings window — its own popout since Obsidian 1.13, with no
   * custom-protocol handling — while ordinary `https` links work there.
   */
  private createPluginLink(
    parent: HTMLElement | DocumentFragment,
    pluginId: string,
    label: string
  ): void {
    parent.createEl('a', {
      text: label,
      href: `${PLUGIN_DIRECTORY_URL}${pluginId}`,
      attr: {
        [PLUGIN_LINK_ATTR]: pluginId,
      },
    });
  }

  /**
   * Route a plugin reference to its entry in the community plugin directory,
   * still inside Obsidian rather than opening the web.
   *
   * Returns false when that fails, leaving the caller its own fallback: the
   * community directory on the web. `app.setting` is undocumented and able
   * to disappear in any release, so a missing one is a miss, not a throw.
   */
  private routeToPlugin(pluginId: string, originEl: Element): boolean {
    const setting = this.app.setting;
    if (typeof setting?.close !== 'function') return false;

    // Dispatched from the main window because the settings window has no
    // custom-protocol handling of its own.
    const mainWindow = getOwnerWindow(this.app.workspace.containerEl);

    // The directory entry opens as a modal over the settings pane, which only
    // works while the pane shares the main window. Comparing the origin
    // element's window is exact where the `settingsPopoutWindow` preference is
    // not: that key defaults to true and stays true on mobile, where
    // `canPopoutWindow` is false and settings never pops out — reading it
    // would close the pane on every press there.
    if (getOwnerWindow(originEl) !== mainWindow) setting.close();

    mainWindow.open(`obsidian://show-plugin?id=${pluginId}`);
    return true;
  }

  /**
   * Routes plugin links in descriptions to their directory entry inside
   * Obsidian, falling back to the link's own href on the web.
   *
   * Delegated rather than bound per link because `desc` fragments are cloned
   * before mounting, which keeps attributes but drops listeners.
   */
  private handlePluginLinkClick = (event: MouseEvent): void => {
    // A modifier-click is the user deliberately asking for a new tab or
    // window, which only the plain href can give them.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }

    const target = event.target as HTMLElement | null;
    const link = target?.closest?.(`[${PLUGIN_LINK_ATTR}]`);
    const pluginId = link?.getAttribute(PLUGIN_LINK_ATTR);
    if (!link || !pluginId) return;

    if (this.routeToPlugin(pluginId, link)) event.preventDefault();
  };

  getSettingDefinitions(): SettingDefinitionItem<SettingKey>[] {
    return [
      {
        type: 'page',
        name: 'Text',
        desc: 'Text preview, title, properties.',
        items: [
          {
            name: 'Omit first line in text preview',
            desc: 'When to omit the first line from the text preview.',
            control: {
              type: 'dropdown',
              key: 'omitFirstLineInTextPreview',
              options: OMIT_FIRST_LINE_LABELS,
            },
          },
          {
            type: 'group',
            heading: 'Title',
            items: [
              {
                name: 'Open files from title',
                desc: "Open files only from the card title, so you can select the rest of the card's text.",
                control: { type: 'toggle', key: 'openFilesFromTitle' },
              },
              {
                name: 'Show file type badge',
                desc: 'Label the title of non-Markdown files with their extension, such as PDF.',
                control: { type: 'toggle', key: 'showFileTypeBadge' },
              },
            ],
          },
          {
            type: 'group',
            heading: 'Properties',
            items: [
              {
                name: 'List separator',
                desc: 'What to show between items of list properties. Whitespace is preserved.',
                control: {
                  type: 'text',
                  key: 'listSeparator',
                  placeholder: 'No separator',
                },
              },
              {
                name: 'Hide missing properties',
                desc: 'Hide properties that a file does not have.',
                control: { type: 'toggle', key: 'hideMissingProperties' },
              },
              {
                name: 'Hide empty properties',
                desc: 'When to hide properties with empty values.',
                control: {
                  type: 'dropdown',
                  key: 'hideEmptyProperties',
                  options: HIDE_EMPTY_PROPERTIES_LABELS,
                },
              },
              {
                name: 'Truncate long properties',
                desc: "Cut off properties that don't fit instead of scrolling them.",
                control: { type: 'toggle', key: 'truncateLongProperties' },
              },
            ],
          },
        ],
      },

      {
        type: 'page',
        name: 'Images',
        desc: 'Letterbox bars, dimming, image viewer, zoom, navigation.',
        items: [
          {
            name: 'Trim letterbox bars',
            desc: 'Shrink the empty space above and below contained cover and poster images.',
            control: {
              type: 'dropdown',
              key: 'trimLetterboxBars',
              options: VIEW_SCOPE_LABELS,
            },
          },
          {
            name: 'Dim images in dark mode',
            desc: 'Fade card images when the app color scheme is dark.',
            control: { type: 'toggle', key: 'dimImagesInDarkMode' },
          },
          {
            name: 'Disable image viewer',
            desc: 'Do not expand a selected thumbnail or cover to fill the window.',
            control: { type: 'toggle', key: 'disableImageViewer' },
          },
          ...desktopOnly({
            name: 'Disable hover zoom',
            desc: 'Do not zoom cover and poster images when hovering over them.',
            control: { type: 'toggle', key: 'disableHoverZoom' },
          }),
          {
            name: 'Disable image navigation',
            desc: 'Do not flip through thumbnail and cover images.',
            control: { type: 'toggle', key: 'disableImageNavigation' },
          },
          // Last on the page, so hiding it with the toggle above moves no other row
          ...desktopOnly({
            name: 'Cover navigation mode',
            desc: "How to flip through a cover's images.",
            visible: () => !this.liveSetting('disableImageNavigation'),
            control: {
              type: 'dropdown',
              key: 'coverNavigationMode',
              options: COVER_NAVIGATION_LABELS,
            },
          }),
        ],
      },

      {
        type: 'page',
        name: 'Date and time',
        desc: 'Timestamps, formats.',
        items: [
          // Each placeholder is an example property name, lowercase as property names are written — not what an empty field reads, which is the file's own timestamp
          {
            name: 'Created time property',
            desc: 'Property with note creation time. Leave empty to use the file creation time.',
            control: {
              type: 'text',
              key: 'createdTimeProperty',
              placeholder: 'created',
            },
          },
          {
            name: 'Modified time property',
            desc: 'Property with note modification time. Leave empty to use the file modification time.',
            control: {
              type: 'text',
              key: 'modifiedTimeProperty',
              placeholder: 'modified',
            },
          },
          {
            name: 'Match timestamp to sort order',
            desc: 'Automatically switch between created time and modified time properties to match the view sort order.',
            control: { type: 'toggle', key: 'matchTimestampToSortOrder' },
          },
          {
            name: 'Shorten recent timestamps',
            desc: 'Show only the time for created and modified timestamps from today.',
            control: { type: 'toggle', key: 'shortenRecentTimestamps' },
          },
          {
            name: 'Shorten past timestamps',
            desc: 'Show only the date for created and modified timestamps older than today.',
            control: { type: 'toggle', key: 'shortenPastTimestamps' },
          },
          {
            type: 'group',
            heading: 'Formats',
            items: [
              {
                name: 'Date & time format',
                desc: momentFormatDesc(
                  ' format for date & time properties. Leave empty to use the format for your language and region.'
                ),
                control: {
                  type: 'text',
                  key: 'dateTimeFormat',
                  placeholder: 'YYYY-MM-DD HH:mm',
                },
              },
              {
                name: 'Date format',
                desc: momentFormatDesc(
                  ' format for date-only properties. Leave empty to use the format for your language and region.'
                ),
                control: {
                  type: 'text',
                  key: 'dateFormat',
                  placeholder: 'YYYY-MM-DD',
                },
              },
              {
                name: 'Time format',
                desc: momentFormatDesc(
                  ' format for time-only display. Leave empty to use the format for your language and region.'
                ),
                // Only today's timestamps under Shorten recent timestamps print with it, so it would do nothing while that is off
                visible: () => this.liveSetting('shortenRecentTimestamps'),
                control: {
                  type: 'text',
                  key: 'timeFormat',
                  placeholder: 'HH:mm',
                },
              },
            ],
          },
        ],
      },

      {
        type: 'page',
        name: 'Other',
        desc: 'Default settings, mobile, commands, integrations.',
        items: [
          buttonRow(
            'Reset default settings',
            'Clear the saved defaults for new plugin views.',
            [
              (button) =>
                button.setButtonText('Reset').onClick(async () => {
                  try {
                    await this.plugin.persistenceManager.clearSettingsTemplates();
                  } catch (error) {
                    console.error(
                      'Dynamic Views: default settings reset failed',
                      error
                    );
                    showNotice(
                      'Failed to clear the saved defaults for new plugin views.'
                    );
                    return;
                  }
                  // The action leaves nothing on screen to confirm it, and it is
                  // user-initiated, so a notice is the only feedback available.
                  showNotice(
                    'Cleared the saved defaults for new plugin views.'
                  );
                }),
            ]
          ),

          ...mobileOnly({
            type: 'group',
            heading: 'Mobile',
            items: [
              ...phoneOnly({
                name: 'Full screen',
                desc: 'Automatically hide interface elements when scrolling down on a phone.',
                control: { type: 'toggle', key: 'fullScreen' },
                // Works only on top of Obsidian's own Full screen, whose fixed header and navigation bar the hide slides away (src/bases/full-screen/), so the row would do nothing while that is off
                visible: () => hasBodyClass('auto-full-screen'),
              }),
              {
                name: 'Disable sidebar swipe',
                desc: 'Prevent sidebars from opening when swiping across cards.',
                control: { type: 'toggle', key: 'disableSidebarSwipe' },
                visible: () =>
                  sidebarSwipeGuardApplies({
                    truncateLongProperties: this.liveSetting(
                      'truncateLongProperties'
                    ),
                    disableImageNavigation: this.liveSetting(
                      'disableImageNavigation'
                    ),
                  }),
              },
            ],
          }),

          {
            type: 'group',
            heading: 'Commands',
            items: [
              {
                name: 'Folder commands',
                desc: 'Show commands to create a new Grid or Masonry base in folder context menus.',
                control: { type: 'toggle', key: 'folderCommands' },
              },
              {
                name: 'Open random file in new tab',
                desc: Platform.isPhone
                  ? 'When opening a random file, open it in a new tab instead of the same tab.'
                  : Platform.isMacOS
                    ? 'When opening a random file, open it in a new tab instead of the same tab. Hold Command to override.'
                    : 'When opening a random file, open it in a new tab instead of the same tab. Hold Ctrl to override.',
                control: { type: 'toggle', key: 'openRandomFileInNewTab' },
              },
            ],
          },

          {
            type: 'group',
            heading: 'Integrations',
            items: [
              {
                name: 'Show YouTube thumbnails',
                desc: 'Fetch preview images from YouTube embeds in notes.',
                control: { type: 'toggle', key: 'showYouTubeThumbnails' },
              },
              {
                // `render` rather than `control`: this row also has to host
                // the delegated plugin-link listener below, which only a
                // render callback can mount.
                name: 'Show card link images',
                desc: createFragment((frag) => {
                  frag.appendText('Fetch preview images from ');
                  this.createPluginLink(
                    frag,
                    'obsidian-link-embed',
                    PLUGIN_LINK_EMBED
                  );
                  frag.appendText(' or ');
                  this.createPluginLink(
                    frag,
                    'auto-card-link',
                    PLUGIN_AUTO_CARD_LINK
                  );
                  frag.appendText(' blocks in notes.');
                }),
                render: (setting) => {
                  setting.addToggle((toggle) =>
                    toggle
                      .setValue(this.liveSetting('showCardLinkImages'))
                      .onChange(async (value) => {
                        await this.setControlValue('showCardLinkImages', value);
                      })
                  );

                  // Mounted here because a `render` callback is the only hook
                  // that hands back a live element in the settings window:
                  // `desc` fragments offer none, and `display()` is skipped
                  // entirely once getSettingDefinitions() returns rows. A
                  // sub-page is its own DOM root, so only a row inside THIS
                  // page can host the delegated listener that this row's two
                  // links and the Notebook Navigator link below all need —
                  // deleting or reordering this row silently drops all three
                  // to plain browser links. They still open, just in a browser.
                  //
                  // Bound to the enclosing container element, NEVER to a
                  // document: Obsidian builds settings rows in the main
                  // document and adopts the subtree into the settings window
                  // afterwards when that window is separate — the default.
                  // Adoption rebinds `ownerDocument` without migrating
                  // listeners bound to the old document, so binding to
                  // `settingEl.ownerDocument` here lands on the main document
                  // and never sees a click in the settings window. Element
                  // listeners survive adoption.
                  const host =
                    setting.settingEl.closest(SETTINGS_CONTAINER_SELECTOR) ??
                    setting.settingEl.ownerDocument;
                  host.addEventListener('click', this.handlePluginLinkClick);
                  return () =>
                    host.removeEventListener(
                      'click',
                      this.handlePluginLinkClick
                    );
                },
              },
              {
                name: `Reveal in ${PLUGIN_NOTEBOOK_NAVIGATOR}`,
                desc: createFragment((frag) => {
                  frag.appendText(
                    'When you select a tag or a file path segment, reveal it in '
                  );
                  this.createPluginLink(
                    frag,
                    'notebook-navigator',
                    PLUGIN_NOTEBOOK_NAVIGATOR
                  );
                  frag.appendText(' instead of the default file explorer.');
                }),
                control: {
                  type: 'dropdown',
                  key: 'revealInNotebookNavigator',
                  options: REVEAL_IN_NOTEBOOK_NAVIGATOR_LABELS,
                },
              },
            ],
          },
        ],
      },

      {
        // These rows address the plugin itself rather than any setting, so they
        // close out the tab in their own box. Ordered from most to least
        // self-serve: Help answers without asking anyone, Discuss finds or asks
        // in existing threads, and Send feedback is the escalation path.
        type: 'group',
        heading: 'Support',
        items: [
          buttonRow('Help', 'Read guides and tips on using Dynamic Views.', [
            (button, setting) =>
              button.setButtonText('Open').onClick(() => {
                getOwnerWindow(setting.settingEl).open(HELP_URL, '_blank');
              }),
          ]),
          buttonRow('Discuss', 'Browse discussions or ask a question.', [
            (button, setting) =>
              button.setButtonText('Open').onClick(() => {
                getOwnerWindow(setting.settingEl).open(
                  DISCUSSIONS_URL,
                  '_blank'
                );
              }),
          ]),
          buttonRow('Send feedback', 'Request improvements or report bugs.', [
            (button, setting) =>
              button.setButtonText('Open').onClick(() => {
                getOwnerWindow(setting.settingEl).open(FEEDBACK_URL, '_blank');
              }),
          ]),
        ],
      },
    ];
  }

  hide(): void {
    // Trim whitespace from text fields on close
    void this.trimTextFieldSettings().catch((error) =>
      console.error('Dynamic Views: failed to trim text field settings', error)
    );
    super.hide();
  }
}
