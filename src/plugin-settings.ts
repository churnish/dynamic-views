import {
  App,
  ConfirmationModal,
  Platform,
  PluginSettingTab,
  type SettingDefinitionItem,
  type SettingSliderControl,
} from 'obsidian';
import type DynamicViews from '../main';
import type {
  PluginSettings,
  FileTypeIndicatorPreset,
  OmitFirstLineMode,
  HideEmptyMode,
  PropertyAlignmentPreset,
  TagStylePreset,
  CropAlignmentPreset,
  ViewScopePreset,
  CoverShadowPreset,
  CoverNavigationPreset,
} from './types';
import {
  PLUGIN_SETTINGS,
  DISPLAY_SLIDER_RANGES,
  type SliderKey,
} from './constants';
import { getOwnerWindow } from './utils/owner-window';
import { showNotice } from './utils/notice';

/** Keys the declarative controls bind to, checked against the settings shape */
type SettingKey = Extract<keyof PluginSettings, string>;

// Plugin names (proper nouns, not subject to sentence case)
const PLUGIN_DYNAMIC_VIEWS = 'Dynamic Views';
const PLUGIN_NOTEBOOK_NAVIGATOR = 'Notebook Navigator';
const PLUGIN_AUTO_CARD_LINK = 'Auto Card Link';
const PLUGIN_LINK_EMBED = 'Link Embed';

// Default property names (lowercase by Obsidian convention, not subject to sentence case).
// Read from PLUGIN_SETTINGS rather than spelled again — these are the values a fresh
// vault starts with, and the placeholder exists to name them.
const DEFAULT_CREATED_TIME_PROPERTY = PLUGIN_SETTINGS.createdTimeProperty;
const DEFAULT_MODIFIED_TIME_PROPERTY = PLUGIN_SETTINGS.modifiedTimeProperty;

// Description containing proper nouns (not subject to sentence case)
const OPEN_RANDOM_DESC = Platform.isPhone
  ? 'When opening a random file, open it in a new tab instead of the same tab.'
  : 'When opening a random file, open it in a new tab instead of the same tab. Hold Ctrl/Cmd to override.';
const CONTEXT_MENU_DESC =
  'Show commands to create new Grid or Masonry base in folder context menus.';

const FEEDBACK_URL = 'https://github.com/churnish/dynamic-views/issues';
const HELP_URL = 'https://github.com/churnish/dynamic-views/discussions';

/** Moment's own format-token reference, linked from every format field's desc. */
const MOMENT_FORMAT_URL = 'https://momentjs.com/docs/#/displaying/format/';

/** Marks the sentence in the smart timestamp description that is shown only while it is on */
const SMART_TIMESTAMP_CAVEAT_CLASS = 'dynamic-views-smart-timestamp-caveat';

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
  'datetimeFormat',
  'listSeparator',
  'emptyValueMarker',
  'createdTimeProperty',
  'modifiedTimeProperty',
] as const;

/** Debounce delay for the free-text fields — the declarative text control
 *  fires on every keystroke, and without this each one would write data.json
 *  and broadcast PLUGIN_SETTINGS_CHANGE (which every open Grid or Masonry
 *  view answers with a full onDataUpdated()) once per character typed. */
const TEXT_FIELD_DEBOUNCE_MS = 400;

// Dropdown label maps — one per DisplaySettings string-preset family. Typed as
// Record<Preset, string> rather than built from the preset arrays, so a preset
// value added without a matching label here fails to compile.
const FILE_TYPE_INDICATOR_LABELS: Record<FileTypeIndicatorPreset, string> = {
  none: 'None',
  flair: 'Flair',
  icon: 'Icon',
};
const OMIT_FIRST_LINE_LABELS: Record<OmitFirstLineMode, string> = {
  always: 'Always',
  ifMatchesTitle: 'If matches title',
  never: 'Never',
};
const HIDE_EMPTY_PROPERTIES_LABELS: Record<HideEmptyMode, string> = {
  all: 'Enable',
  'names-hidden': 'If property names hidden',
  show: 'Disable',
};
const PROPERTY_ALIGNMENT_LABELS: Record<PropertyAlignmentPreset, string> = {
  left: 'Left',
  right: 'Right',
};
const TAG_STYLE_LABELS: Record<TagStylePreset, string> = {
  outline: 'Outline',
  fill: 'Fill',
  plaintext: 'Plain text',
  theme: 'Theme default',
};
const CROP_ALIGNMENT_LABELS: Record<CropAlignmentPreset, string> = {
  top: 'Top',
  center: 'Center',
  bottom: 'Bottom',
};
const VIEW_SCOPE_LABELS: Record<ViewScopePreset, string> = {
  grid: 'In Grid',
  masonry: 'In Masonry',
  both: 'In Grid & Masonry',
  none: 'Disable',
};
const COVER_SHADOW_LABELS: Record<CoverShadowPreset, string> = {
  none: 'Disable',
  cover: 'Under cover',
  content: 'Under content',
};
const COVER_NAVIGATION_LABELS: Record<CoverNavigationPreset, string> = {
  scrub: 'Scrub',
  slide: 'Slide',
};

/**
 * Slider control for a DisplaySettings key ranged in DISPLAY_SLIDER_RANGES —
 * the same table the load-time range cleanup reads, so a slider can never
 * disagree with what gets clamped. displayFormat only appends a unit for the
 * ranges that carry one; a unitless range keeps the framework's own numeric
 * display.
 */
function sliderControl(key: SliderKey): SettingSliderControl<SettingKey> {
  const range = DISPLAY_SLIDER_RANGES[key];
  return {
    type: 'slider',
    key,
    min: range.min,
    max: range.max,
    step: range.step,
    defaultValue: PLUGIN_SETTINGS[key],
    displayFormat:
      range.unit === 'px' ? (value: number) => `${value}px` : undefined,
  };
}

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
    getOwnerWindow(this.containerEl).clearTimeout(pending.timeoutId);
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
    const win = getOwnerWindow(this.containerEl);
    const values: Record<string, unknown> = {};
    for (const [key, pending] of this.pendingTextWrites) {
      win.clearTimeout(pending.timeoutId);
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
        getOwnerWindow(this.containerEl).clearTimeout(existing.timeoutId);
      }
      const timeoutId = getOwnerWindow(this.containerEl).setTimeout(() => {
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

  /** Read live rather than at definition time — `visible` predicates re-run on refresh */
  private smartTimestampEnabled(): boolean {
    return this.plugin.persistenceManager.getPluginSettings().smartTimestamp;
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
        desc: 'Title, subtitle, text preview, properties.',
        items: [
          {
            name: 'Hide scroll gradients',
            desc: 'Do not show a gradient fade on scrollable card text elements.',
            control: { type: 'toggle', key: 'hideScrollGradients' },
          },
          {
            type: 'group',
            heading: 'Title',
            items: [
              {
                name: 'Press title to open',
                desc: 'Open files by pressing the card title. Allows selecting card text.',
                control: { type: 'toggle', key: 'openOnTitle' },
              },
              {
                name: 'File type indicator',
                desc: 'How to show the file type in the title of non-Markdown files.',
                control: {
                  type: 'dropdown',
                  key: 'fileTypeIndicator',
                  options: FILE_TYPE_INDICATOR_LABELS,
                },
              },
              {
                name: 'Disable extension dimming',
                desc: 'Make the file extension appear like the file name.',
                // Flair already hides the extension suffix entirely, so the toggle has nothing to act on there.
                visible: () =>
                  this.liveSetting('fileTypeIndicator') !== 'flair',
                control: { type: 'toggle', key: 'titleExtensionSolid' },
              },
              {
                name: 'Divider line',
                desc: 'Show a horizontal rule below the title.',
                control: { type: 'toggle', key: 'titleDivider' },
              },
              {
                name: 'Scroll one-line titles',
                desc: 'Scroll long titles horizontally instead of truncating them. Applies when title lines is set to 1 in the view settings.',
                control: { type: 'toggle', key: 'titleOverflowScroll' },
              },
              {
                name: 'Hyphenate',
                desc: 'Break title words at syllable boundaries when wrapping. Not supported on Windows or Linux.',
                control: { type: 'toggle', key: 'titleHyphenate' },
              },
            ],
          },
          {
            type: 'group',
            heading: 'Subtitle',
            items: [
              {
                name: 'Scroll one-line subtitles',
                desc: 'Scroll long subtitles horizontally instead of truncating them. Applies when subtitle lines is set to 1 in the view settings.',
                control: { type: 'toggle', key: 'subtitleOverflowScroll' },
              },
              {
                name: 'Hyphenate',
                desc: 'Break subtitle words at syllable boundaries when wrapping. Not supported on Windows or Linux.',
                control: { type: 'toggle', key: 'subtitleHyphenate' },
              },
            ],
          },
          {
            type: 'group',
            heading: 'Text preview',
            items: [
              {
                name: 'Omit first line',
                desc: 'When the first line should not be shown in the text preview.',
                control: {
                  type: 'dropdown',
                  key: 'omitFirstLine',
                  options: OMIT_FIRST_LINE_LABELS,
                },
              },
              {
                name: 'Preserve headings',
                desc: 'Show heading text in the text preview rather than omit it.',
                control: {
                  type: 'toggle',
                  key: 'textPreviewPreserveHeadings',
                },
              },
              {
                name: 'Preserve line breaks',
                desc: 'Do not collapse newlines in the text preview when showing note content.',
                control: {
                  type: 'toggle',
                  key: 'textPreviewPreserveLineBreaks',
                },
              },
              {
                name: 'Hyphenate',
                desc: 'Break text preview words at syllable boundaries when wrapping. Not supported on Windows or Linux.',
                control: { type: 'toggle', key: 'textPreviewHyphenate' },
              },
            ],
          },
          {
            type: 'group',
            heading: 'Properties',
            items: [
              {
                name: 'List item separator',
                desc: 'What to show between items in list-type properties. Whitespace is preserved.',
                control: { type: 'text', key: 'listSeparator' },
              },
              {
                name: 'Empty value marker',
                desc: 'What to show for empty property values. Whitespace is preserved.',
                control: {
                  type: 'text',
                  key: 'emptyValueMarker',
                  placeholder: '—',
                },
              },
              {
                name: 'Hide missing properties',
                desc: 'Hide properties that the note does not have.',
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
                name: 'Inline alignment',
                desc: 'How to align values with inline property names when not shown side-by-side.',
                control: {
                  type: 'dropdown',
                  key: 'fullRowPropertyAlignment',
                  options: PROPERTY_ALIGNMENT_LABELS,
                },
              },
              {
                name: 'Compact breakpoint',
                desc: 'Card width in pixels at which side-by-side properties stack vertically. Set to 0 to disable.',
                control: sliderControl('compactBreakpoint'),
              },
              {
                name: 'Tag style',
                desc: 'How tags look in card properties.',
                control: {
                  type: 'dropdown',
                  key: 'tagStyle',
                  options: TAG_STYLE_LABELS,
                },
              },
              {
                name: 'Show tag hash',
                desc: 'Prefix tags with #.',
                control: { type: 'toggle', key: 'showTagHash' },
              },
            ],
          },
        ],
      },

      {
        type: 'page',
        name: 'Images',
        desc: 'Thumbnail, cover, poster, backdrop.',
        items: [
          {
            name: 'Disable image viewer',
            desc: 'Do not expand thumbnails and covers to fill the window.',
            control: { type: 'toggle', key: 'imageViewerDisabled' },
          },
          {
            name: 'Disable HDR',
            desc: 'Show card images in standard dynamic range instead of at full brightness.',
            control: { type: 'toggle', key: 'disableImageHdr' },
          },
          {
            name: 'Dim images in dark mode',
            desc: 'Fade card images and brighten on interaction.',
            control: { type: 'toggle', key: 'dimImagesInDarkMode' },
          },
          {
            type: 'group',
            heading: 'Thumbnail',
            items: [
              {
                name: 'Crop alignment',
                desc: 'How to crop thumbnail images to fit.',
                control: {
                  type: 'dropdown',
                  key: 'thumbnailCrop',
                  options: CROP_ALIGNMENT_LABELS,
                },
              },
              {
                name: 'Corner roundness',
                desc: 'How round thumbnails should be.',
                control: sliderControl('thumbnailBorderRadius'),
              },
              {
                name: 'Show placeholders',
                desc: 'Show blank thumbnails on cards without images.',
                control: { type: 'toggle', key: 'showThumbnailPlaceholder' },
              },
              {
                name: 'Disable navigation',
                desc: 'Do not cycle through thumbnail images.',
                control: {
                  type: 'toggle',
                  key: 'thumbnailDisableNavigation',
                },
              },
              {
                name: 'Hide icon',
                desc: 'Do not show the icon on thumbnails with multiple images.',
                visible: () => !this.liveSetting('thumbnailDisableNavigation'),
                control: { type: 'toggle', key: 'hideThumbnailIcon' },
              },
            ],
          },
          {
            type: 'group',
            heading: 'Cover',
            items: [
              {
                name: 'Crop alignment',
                desc: 'How to crop cover images to fit.',
                control: {
                  type: 'dropdown',
                  key: 'coverCrop',
                  options: CROP_ALIGNMENT_LABELS,
                },
              },
              {
                name: 'Trim letterbox bars',
                desc: 'Shrink empty space above and below contained cover images.',
                control: {
                  type: 'dropdown',
                  key: 'trimCoverBars',
                  options: VIEW_SCOPE_LABELS,
                },
              },
              {
                name: 'Show placeholders',
                desc: 'Show blank covers on cards without images.',
                control: {
                  type: 'dropdown',
                  key: 'showCoverPlaceholder',
                  options: VIEW_SCOPE_LABELS,
                },
              },
              {
                name: 'Left/right cover height',
                desc: 'Minimum height for cards with a left or right cover position. Set to 0 to let cards shrink to fit their content.',
                control: sliderControl('leftRightCoverHeight'),
              },
              {
                name: 'Round covers',
                desc: 'Make cover corners perfectly rounded.',
                control: { type: 'toggle', key: 'roundCovers' },
              },
              {
                name: 'Corner roundness',
                desc: 'How round covers should be.',
                visible: () => !this.liveSetting('roundCovers'),
                control: sliderControl('coverBorderRadius'),
              },
              {
                name: 'Inset',
                desc: 'Distance from the card edge to the cover.',
                control: sliderControl('coverInset'),
              },
              {
                name: 'Disable image zoom',
                desc: 'Do not zoom cover images on hover.',
                visible: () => !Platform.isMobile,
                control: { type: 'toggle', key: 'coverDisableHoverZoom' },
              },
              {
                name: 'Divider line',
                desc: 'Show a border between the cover and the card content.',
                control: { type: 'toggle', key: 'showCoverDivider' },
              },
              {
                name: 'Shadow',
                desc: 'Cast a shadow along the edge between the cover and the card content.',
                control: {
                  type: 'dropdown',
                  key: 'coverShadow',
                  options: COVER_SHADOW_LABELS,
                },
              },
              {
                name: 'Disable navigation',
                desc: 'Do not cycle through cover images.',
                control: { type: 'toggle', key: 'coverDisableNavigation' },
              },
              {
                name: 'Navigation mode',
                desc: 'How multi-image covers move between images. Desktop only.',
                visible: () =>
                  !this.liveSetting('coverDisableNavigation') &&
                  !Platform.isMobile,
                control: {
                  type: 'dropdown',
                  key: 'coverNavigation',
                  options: COVER_NAVIGATION_LABELS,
                },
              },
              {
                name: 'Hide icon',
                desc: 'Do not show the icon on covers with multiple images.',
                visible: () => !this.liveSetting('coverDisableNavigation'),
                control: { type: 'toggle', key: 'hideCoverIcon' },
              },
            ],
          },
          {
            type: 'group',
            heading: 'Poster',
            items: [
              {
                name: 'Crop alignment',
                desc: 'How to crop poster images to fit.',
                control: {
                  type: 'dropdown',
                  key: 'posterCrop',
                  options: CROP_ALIGNMENT_LABELS,
                },
              },
              {
                name: 'Disable image zoom',
                desc: 'Do not zoom poster images on hover.',
                visible: () => !Platform.isMobile,
                control: { type: 'toggle', key: 'posterDisableRevealZoom' },
              },
              {
                name: 'Disable scroll',
                desc: "Do not vertically scroll poster card content when it does not fit. Applies when 'Interact to show details' is enabled.",
                control: { type: 'toggle', key: 'posterDisableScroll' },
              },
              {
                name: 'Light overlay strength',
                desc: 'Opacity of the light poster overlay.',
                control: sliderControl('posterOverlayLight'),
              },
              {
                name: 'Dark overlay strength',
                desc: 'Opacity of the dark poster overlay.',
                control: sliderControl('posterOverlayDark'),
              },
              {
                name: 'Overlay blur',
                desc: 'Blur poster images when the overlay tint is applied.',
                control: sliderControl('posterOverlayBlur'),
              },
              {
                name: 'Trim letterbox bars',
                desc: 'Shrink empty space above and below contained poster images.',
                control: {
                  type: 'dropdown',
                  key: 'trimPosterBars',
                  options: VIEW_SCOPE_LABELS,
                },
              },
            ],
          },
          {
            type: 'group',
            heading: 'Backdrop',
            items: [
              {
                name: 'Crop alignment',
                desc: 'How to crop backdrop images to fit.',
                control: {
                  type: 'dropdown',
                  key: 'backdropCrop',
                  options: CROP_ALIGNMENT_LABELS,
                },
              },
              {
                name: 'Light overlay strength',
                desc: 'Opacity of the light backdrop overlay.',
                control: sliderControl('backdropOverlayLight'),
              },
              {
                name: 'Dark overlay strength',
                desc: 'Opacity of the dark backdrop overlay.',
                control: sliderControl('backdropOverlayDark'),
              },
              {
                name: 'Overlay blur',
                desc: 'Blur backdrop images when the overlay tint is applied.',
                control: sliderControl('backdropOverlayBlur'),
              },
              {
                name: 'Image zoom',
                desc: 'Zoom backdrop images on hover.',
                visible: () => !Platform.isMobile,
                control: { type: 'toggle', key: 'backdropHoverZoom' },
              },
            ],
          },
        ],
      },

      {
        type: 'page',
        name: 'Cards and view',
        desc: 'Card shape, interaction effects, view details.',
        items: [
          {
            type: 'group',
            heading: 'Cards',
            items: [
              {
                name: 'Padding',
                desc: 'Gap from the card edge to its content.',
                control: sliderControl('cardPadding'),
              },
              {
                name: 'Corner roundness',
                desc: 'How round card corners should be.',
                control: sliderControl('cardBorderRadius'),
              },
              {
                name: 'Enlarge',
                desc: 'Make cards slightly bigger on hover. Does not apply in embedded views.',
                visible: () => !Platform.isMobile,
                control: { type: 'toggle', key: 'cardHoverEnlarge' },
              },
              {
                name: 'Lift',
                desc: 'Raise cards slightly on hover. Does not apply in embedded views.',
                visible: () => !Platform.isMobile,
                control: { type: 'toggle', key: 'cardHoverLift' },
              },
              {
                name: 'Disable background shift',
                desc: 'Do not change the card background on interaction.',
                control: {
                  type: 'toggle',
                  key: 'cardHoverNoBackgroundShift',
                },
              },
            ],
          },
          {
            type: 'group',
            heading: 'View',
            items: [
              {
                name: 'Show group result count',
                desc: 'Show the number of files in each group.',
                control: { type: 'toggle', key: 'showGroupResultCount' },
              },
              {
                name: 'Hide group divider line',
                desc: 'Do not show a horizontal rule between groups.',
                control: { type: 'toggle', key: 'hideGroupDividerLine' },
              },
              {
                name: 'Hide end of view line',
                desc: 'Do not show a horizontal rule at the bottom of the view.',
                control: { type: 'toggle', key: 'hideEndIndicator' },
              },
              {
                name: 'Hide embed scroll fade',
                desc: 'Do not fade the top and bottom edges of embedded views when there is more to scroll.',
                control: { type: 'toggle', key: 'hideEmbedScrollFade' },
              },
            ],
          },
        ],
      },

      {
        type: 'page',
        name: 'Date and time',
        desc: 'Formats, separators, timestamps.',
        items: [
          {
            name: 'Date format',
            desc: momentFormatDesc(
              " format for date-only properties. Leave empty to use your locale's format."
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
              " format for time-only display. Leave empty to use your locale's format."
            ),
            control: { type: 'text', key: 'timeFormat', placeholder: 'HH:mm' },
          },
          {
            name: 'Datetime format',
            desc: momentFormatDesc(
              " format for date & time properties. Leave empty to use your locale's format."
            ),
            control: {
              type: 'text',
              key: 'datetimeFormat',
              placeholder: 'YYYY-MM-DD HH:mm',
            },
          },
          {
            name: 'Disable separator dimming',
            desc: 'Make separators in dates and times solid.',
            control: { type: 'toggle', key: 'dateSeparatorsSolid' },
          },
          {
            name: 'Disable separator padding',
            desc: 'Remove space around separators in dates and times.',
            control: { type: 'toggle', key: 'dateSeparatorsUnpadded' },
          },
          {
            type: 'group',
            heading: 'Timestamps',
            items: [
              {
                name: 'Created time property',
                desc: 'Property with creation timestamps.',
                control: {
                  type: 'text',
                  key: 'createdTimeProperty',
                  placeholder: DEFAULT_CREATED_TIME_PROPERTY,
                },
              },
              {
                name: 'Modified time property',
                desc: 'Property with modification timestamps.',
                control: {
                  type: 'text',
                  key: 'modifiedTimeProperty',
                  placeholder: DEFAULT_MODIFIED_TIME_PROPERTY,
                },
              },
              {
                name: 'Shorten recent timestamps',
                desc: 'Show only the time for created and modified timestamps from today.',
                control: { type: 'toggle', key: 'timestampRecentShort' },
              },
              {
                name: 'Shorten past timestamps',
                desc: 'Show only the date for created and modified timestamps older than today.',
                control: { type: 'toggle', key: 'timestampPastShort' },
              },
              {
                // `render` rather than `control`: the caveat is only true while
                // the properties above are on screen, and update() skips a
                // focused row when that row carries a `control` — which this
                // row would, were the toggle one, and it holds focus right
                // after the user clicks it. Toggling the sentence directly
                // sidesteps that.
                name: 'Smart timestamp',
                render: (setting) => {
                  setting.setDesc(
                    createFragment((frag) => {
                      frag.appendText(
                        'Automatically switch between created time and modified time to match sort order.'
                      );
                      frag
                        .createSpan({
                          cls: SMART_TIMESTAMP_CAVEAT_CLASS,
                          text: ' One of the properties above must be displayed.',
                        })
                        .toggleClass(
                          'dynamic-views-hidden',
                          !this.smartTimestampEnabled()
                        );
                    })
                  );

                  setting.addToggle((toggle) =>
                    toggle
                      .setValue(this.smartTimestampEnabled())
                      .onChange(async (value) => {
                        await this.setControlValue('smartTimestamp', value);
                        setting.descEl
                          .querySelector(`.${SMART_TIMESTAMP_CAVEAT_CLASS}`)
                          ?.toggleClass('dynamic-views-hidden', !value);
                      })
                  );
                },
              },
            ],
          },
        ],
      },

      {
        type: 'page',
        name: 'Other',
        desc: 'Commands, mobile, integrations, configuration.',
        items: [
          {
            type: 'group',
            heading: 'Commands',
            items: [
              {
                name: 'Folder commands',
                desc: CONTEXT_MENU_DESC,
                control: { type: 'toggle', key: 'folderCommands' },
              },
              {
                name: 'Open random file in new tab',
                desc: OPEN_RANDOM_DESC,
                control: { type: 'toggle', key: 'openRandomInNewTab' },
              },
            ],
          },

          {
            type: 'group',
            heading: 'Mobile',
            items: [
              {
                name: 'Full screen',
                desc: 'Automatically hide interface elements when scrolling down on phone.',
                control: { type: 'toggle', key: 'fullScreen' },
              },
              {
                name: 'Disable sidebar swipe',
                desc: 'Prevent sidebars from opening unintentionally when scrolling horizontally.',
                control: { type: 'toggle', key: 'preventSidebarSwipe' },
              },
            ],
          },

          {
            type: 'group',
            heading: 'Integrations',
            items: [
              {
                name: `Reveal in ${PLUGIN_NOTEBOOK_NAVIGATOR}`,
                desc: createFragment((frag) => {
                  frag.appendText(
                    'When pressing tags or file path segments, reveal in '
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
                  defaultValue: 'disable',
                  options: {
                    'files-folders': 'Files & folders',
                    tags: 'Tags',
                    all: 'Files, folders & tags',
                    disable: 'Disable',
                  },
                },
              },
              {
                name: 'Show YouTube thumbnails',
                desc: 'Fetch preview images from YouTube embeds in notes.',
                control: { type: 'toggle', key: 'showYoutubeThumbnails' },
              },
              {
                // `render` rather than `control`: this row also has to host
                // the delegated plugin-link listener below, which only a
                // render callback can mount.
                name: 'Show card link images',
                desc: createFragment((frag) => {
                  frag.appendText('Fetch cover images from ');
                  this.createPluginLink(
                    frag,
                    'auto-card-link',
                    PLUGIN_AUTO_CARD_LINK
                  );
                  frag.appendText(' or ');
                  this.createPluginLink(
                    frag,
                    'obsidian-link-embed',
                    PLUGIN_LINK_EMBED
                  );
                  frag.appendText(' blocks in notes.');
                }),
                render: (setting) => {
                  setting.addToggle((toggle) =>
                    toggle
                      .setValue(
                        this.getControlValue('showCardLinkCovers') as boolean
                      )
                      .onChange(async (value) => {
                        await this.setControlValue('showCardLinkCovers', value);
                      })
                  );

                  // Mounted here because a `render` callback is the only hook
                  // that hands back a live element in the settings window:
                  // `desc` fragments offer none, and `display()` is skipped
                  // entirely once getSettingDefinitions() returns rows. A
                  // sub-page is its own DOM root, so only a row inside THIS
                  // page can host the delegated listener the Notebook
                  // Navigator link above and the two links below both need —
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
            ],
          },

          {
            type: 'group',
            heading: 'Configuration',
            items: [
              {
                // `render` rather than `action` so the buttons keep their
                // labels instead of turning the whole row into a click
                // target. Import and Export are placeholders until settings
                // transfer lands.
                name: 'Back up and restore',
                desc: 'Export plugin settings to a file, or import from a backup.',
                render: (setting) => {
                  setting.addButton((button) => button.setButtonText('Import'));
                  setting.addButton((button) => button.setButtonText('Export'));
                },
              },
              {
                // `render` rather than `action` so the button keeps its label
                // instead of turning the whole row into a click target.
                name: 'Reset default view settings',
                desc: 'Clear saved defaults for new plugin views.',
                render: (setting) => {
                  setting.addButton((button) =>
                    button.setButtonText('Reset').onClick(async () => {
                      // Single save — clearSettingsTemplates() deletes both keys at
                      // once, so a failure partway through cannot leave one view type
                      // reset and the other holding its stale template.
                      await this.plugin.persistenceManager.clearSettingsTemplates();
                      // The action leaves nothing on screen to confirm it, and it is
                      // user-initiated, so a notice is the only feedback available.
                      showNotice(
                        'Cleared saved defaults for new plugin views.'
                      );
                    })
                  );
                },
              },
              {
                // `render` rather than `action` so the button keeps its label
                // instead of turning the whole row into a click target.
                name: 'Clear settings',
                desc: 'Reset all plugin settings to default.',
                render: (setting) => {
                  setting.addButton((button) =>
                    button
                      .setButtonText('Clear')
                      .setDestructive()
                      .onClick(() => this.confirmClearSettings())
                  );
                },
              },
            ],
          },
        ],
      },

      {
        // Both rows address the plugin itself rather than any setting, so they
        // close out the tab in their own box. Help leads because it is the
        // self-serve option — a user who finds an existing answer never needs
        // the row below it.
        type: 'group',
        heading: 'Support',
        items: [
          {
            // `render` rather than `action` so the button keeps its label
            // instead of turning the whole row into a click target.
            name: 'Help',
            desc: 'View discussions or ask a question.',
            render: (setting) => {
              setting.addButton((button) =>
                button.setButtonText('Open').onClick(() => {
                  getOwnerWindow(setting.settingEl).open(HELP_URL, '_blank');
                })
              );
            },
          },
          {
            name: 'Send feedback',
            desc: 'Request improvements or report bugs.',
            render: (setting) => {
              setting.addButton((button) =>
                button.setButtonText('Open').onClick(() => {
                  getOwnerWindow(setting.settingEl).open(
                    FEEDBACK_URL,
                    '_blank'
                  );
                })
              );
            },
          },
        ],
      },
    ];
  }

  /**
   * Opens the confirmation modal for the Clear settings button. A
   * ConfirmationButton closes its modal automatically once the onClick
   * handler resolves, so no explicit close call is needed here.
   */
  private confirmClearSettings(): void {
    new ConfirmationModal(this.app)
      .setTitle('Clear settings')
      .setContent(
        createFragment((frag) => {
          frag.createEl('p', {
            cls: 'mod-warning',
            text: `This will reset all ${PLUGIN_DYNAMIC_VIEWS} settings to default. This cannot be undone.`,
          });
        })
      )
      .addButton((button) =>
        button
          .setButtonText('Clear')
          .setDestructive()
          .setCta()
          .onClick(async () => {
            try {
              await this.plugin.persistenceManager.clearPluginSettings();
              showNotice('Settings have been cleared.');
              this.update();
            } catch (error) {
              console.error(
                'Dynamic Views: failed to clear plugin settings',
                error
              );
              showNotice('Failed to save settings.').containerEl.addClass(
                'mod-warning'
              );
            }
          })
      )
      .addCancelButton()
      .open();
  }

  hide(): void {
    // Trim whitespace from text fields on close
    void this.trimTextFieldSettings().catch((error) =>
      console.error('Dynamic Views: failed to trim text field settings', error)
    );
    super.hide();
  }
}
