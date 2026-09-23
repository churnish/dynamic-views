/**
 * Shared utilities for Bases views (Grid and Masonry)
 * Eliminates code duplication between view implementations
 */

import type { EventRef } from 'obsidian';
import {
  BasesEntry,
  TFile,
  TFolder,
  Menu,
  App,
  Platform,
  setIcon,
  parseYaml,
  stringifyYaml,
} from 'obsidian';
import {
  resolveCardTitle,
  resolveTimestampProperty,
} from '../core/data-transform';
import { restoreActiveIndicator } from '../core/multi-image-icon';
import {
  getFirstBasesPropertyValue,
  getAllPropertyValueStrings,
} from '../core/property-extraction';
import {
  loadTextPreviewsForEntries,
  loadImagesForEntries,
} from '../core/content-loader';
import {
  extractTimestamp,
  formatTimestamp,
  isTimestampProperty,
} from '../core/render-utils';
import { getYouTubeTargetWidth } from '../core/youtube-preview';
import {
  shouldUseNotebookNavigator,
  navigateToTagInNotebookNavigator,
  navigateToFolderInNotebookNavigator,
} from '../core/notebook-navigator';
import type {
  ImageOutcome,
  PluginSettings,
  ResolvedSettings,
  ViewDefaults,
} from '../types';
import {
  BASES_DEFAULTS,
  SEEDED_TITLE_PROPERTY,
  VIEW_DEFAULTS,
  GRID_VIEW_TYPE,
} from '../constants';
import {
  hasExpectedValueType,
  parseEmbeddedHeight,
  repairEnumValue,
} from '../core/view-validation';
import { isUninitializedViewRecord } from './base-file';
import { getOwnerWindow } from '../utils/owner-window';
import type DynamicViews from '../../main';

/**
 * Keys allowed in Dynamic Views .base view entries.
 * Intentional allowlist — strips stale keys from older plugin versions.
 * Forward-compatibility risk accepted: if Obsidian adds new Bases-native view
 * keys, they must be added here or they'll be silently removed on first render.
 */
const ALLOWED_VIEW_KEYS = new Set<string>([
  // Bases-native keys
  'type',
  'name',
  'filters',
  'groupBy',
  'order',
  'sort',
  'columnSize',
  'limit',
  'summaries',
  // Dynamic Views settings (ViewDefaults)
  ...(Object.keys(VIEW_DEFAULTS) as (keyof ViewDefaults)[]),
  // Internal markers
  'isTemplate',
  'newView',
]);

/**
 * Clean ALL Dynamic Views view entries in a .base file at once.
 * Removes stale keys, resets invalid enum values, and initializes views that have
 * never been through this pass — filling their gaps from the saved template and
 * seeding the title.
 * Called when any view in the file renders — handles all views, and returns
 * viewName → isNew for every Dynamic Views view it processed.
 */
export async function cleanUpBaseFile(
  app: App,
  file: TFile | null,
  plugin: DynamicViews,
  callerViewName?: string
): Promise<Map<string, boolean> | null> {
  if (!file || !file.path.endsWith('.base')) return null;

  let changeCount = 0;
  const newViewByName = new Map<string, boolean>();

  await app.vault.process(file, (content) => {
    let parsed: Record<string, unknown>;
    try {
      parsed = parseYaml(content) as Record<string, unknown>;
    } catch {
      return content;
    }

    const views = parsed?.views;
    if (!Array.isArray(views)) return content;

    // Guard: abort if the calling view isn't in the file yet.
    // vault.process() reads from disk — Obsidian may not have flushed a newly
    // created view, so rewriting now would overwrite the in-memory view.
    if (
      callerViewName &&
      !views.some(
        (v) =>
          typeof v === 'object' &&
          v !== null &&
          (v as Record<string, unknown>).name === callerViewName
      )
    ) {
      return content;
    }

    for (const view of views) {
      if (typeof view !== 'object' || view === null) continue;
      const viewObj = view as Record<string, unknown>;
      const viewType = viewObj.type;
      if (
        typeof viewType !== 'string' ||
        !viewType.startsWith('dynamic-views-')
      )
        continue;

      const viewName = viewObj.name as string | undefined;
      const vt = viewType === GRID_VIEW_TYPE ? 'grid' : 'masonry';
      const template = plugin.persistenceManager.getSettingsTemplate(vt);

      // Initialize views that have never been through this pass
      if (viewName) {
        // Persist what the legacy `id` clause in isUninitializedViewRecord infers, so the view survives the day that clause is deleted.
        // No changeCount: the `id` strip in the allowlist loop below always
        // rewrites the file, so this stamp rides along with it.
        if (typeof viewObj.id === 'string') viewObj.newView = false;
        // The marker `newView` replaced, mapped the same way. Gap-fill already
        // protects such a view's settings, but not a title its user cleared by
        // deleting the key — without this the seed below puts file.name back.
        // Stripped by the same allowlist loop, so again no changeCount.
        if (viewObj['_dynamic-views-initialized'] === true) {
          viewObj.newView = false;
        }

        const isNew = isUninitializedViewRecord((key) => viewObj[key]);

        if (isNew) {
          // Fills gaps rather than overwriting. A view reaching here need not be
          // brand new: an embed-only view is uninitialized for as long as it is
          // never opened standalone, and the keys it carries are its user's own
          // choices, made through the embed toolbar. Identical to overwriting for
          // a genuinely new view, whose every template key is absent. Matches the
          // reader, which has always been `config.get(key) ?? defaults`.
          if (template) {
            for (const [key, value] of Object.entries(template)) {
              // Templates store minimumColumns as number (1|2) but
              // Bases YAML uses dropdown keys ('one'|'two')
              const yamlValue =
                key === 'minimumColumns' && typeof value === 'number'
                  ? value === 1
                    ? 'one'
                    : 'two'
                  : value;
              if (!(key in viewObj)) {
                viewObj[key] = yamlValue;
                changeCount++;
              }
            }
          }
          // After the template, not before it: gap-fill leaves the template
          // unable to overwrite a seed, so a template naming a title wins only by
          // getting there first.
          // Runs once per view, ever: a property picker clears by deleting its key, so no default can express "already seeded".
          // Tests key presence, not the value. The picker clears by deletion, so a
          // stored '' never came from it — it reaches a file only by hand edit or
          // an older build, and leaving such a view titleless is the safer reading
          // now that this branch also sees views of any age.
          if (!('titleProperty' in viewObj)) {
            viewObj.titleProperty = SEEDED_TITLE_PROPERTY;
            changeCount++;
          }
          viewObj.newView = false;
          changeCount++;
        }

        newViewByName.set(viewName, isNew);
      }

      for (const key of Object.keys(viewObj)) {
        // Remove unrecognized keys
        if (!ALLOWED_VIEW_KEYS.has(key)) {
          delete viewObj[key];
          changeCount++;
          continue;
        }

        // Delete values whose type doesn't match VIEW_DEFAULTS. The 'yaml' store
        // exempts embeddedHeight, whose text control writes a string here —
        // values that parse to no cap are dropped by the sparse pass below.
        if (!hasExpectedValueType(key, viewObj[key], 'yaml')) {
          delete viewObj[key];
          changeCount++;
          continue;
        }

        // Reset stale enum values to config-level defaults
        const repaired = repairEnumValue(key, viewObj[key]);
        if (repaired !== viewObj[key]) {
          viewObj[key] = repaired;
          changeCount++;
        }
      }

      // Remove keys that match VIEW_DEFAULTS (sparse YAML).
      // Skip keys where BASES_DEFAULTS overrides VIEW_DEFAULTS — for those,
      // the VIEW_DEFAULTS value is a meaningful non-default choice in Bases context.
      // Also skip keys where a template has a different value — the VIEW_DEFAULTS
      // value is an explicit user choice that differs from the effective default.
      for (const key of Object.keys(VIEW_DEFAULTS) as (keyof ViewDefaults)[]) {
        if (key in BASES_DEFAULTS) continue;
        const value = viewObj[key];
        if (value === undefined) continue;

        // embeddedHeight compares parsed, not raw: the text control writes "" or
        // "0" for "no cap" and neither is === the 0 default, so a raw compare
        // would leave a meaningless key behind in the file.
        // (minimumColumns: YAML "one"/"two" never === VIEW_DEFAULTS number, so naturally preserved)
        const isDefault =
          key === 'embeddedHeight'
            ? parseEmbeddedHeight(value) === VIEW_DEFAULTS[key]
            : value === VIEW_DEFAULTS[key];
        if (isDefault) {
          // Preserve if template would change the effective default
          if (template && key in template) continue;
          delete viewObj[key];
          changeCount++;
        } else if (key === 'embeddedHeight') {
          // Bases' text control assigns its value only when it is a string
          // (TextComponent.setValue ignores anything else), so a number here —
          // hand-edited, or injected from a template above — leaves the field
          // blank while the cap is live. Store the parsed string form so the
          // field always shows the cap the view is actually using.
          const normalized = String(parseEmbeddedHeight(value));
          if (viewObj[key] !== normalized) {
            viewObj[key] = normalized;
            changeCount++;
          }
        }
      }
    }

    if (changeCount === 0) return content;
    return stringifyYaml(parsed);
  });

  return newViewByName;
}

/** Estimate pane entry indices from ephemeral scroll state.
 *  Returns [startIdx, endIdx) for slicing the entries array. */
export function estimatePaneRange(
  ephemeral: { top: number; height: number },
  paneHeight: number,
  totalCount: number
): [number, number] {
  const scrollHeight = ephemeral.height || 1;
  // Wide buffer (5× pane) accounts for height estimation error between
  // saved scroll state and restored placeholder-based container height
  const startFraction = Math.max(
    0,
    (ephemeral.top - paneHeight * 2) / scrollHeight
  );
  const endFraction = Math.min(
    1,
    (ephemeral.top + paneHeight * 3) / scrollHeight
  );
  return [
    Math.floor(startFraction * totalCount),
    Math.ceil(endFraction * totalCount),
  ];
}

/** Descendant query, not `:scope >` — sections are grandchildren of `.dynamic-views`,
 *  nested under `.dynamic-views-grid` or `.dynamic-views-masonry`, and that intermediate
 *  class differs per view so no single child selector covers both. */
function getGroupSections(container: HTMLElement): NodeListOf<HTMLElement> {
  return container.querySelectorAll<HTMLElement>(
    '.dynamic-views-group-section'
  );
}

/** Absolute top of a section within the scroll container's coordinate space. */
function getSectionTop(scrollEl: HTMLElement, section: HTMLElement): number {
  return (
    section.getBoundingClientRect().top -
    scrollEl.getBoundingClientRect().top +
    scrollEl.scrollTop
  );
}

/** Index of the group section occupying the top of the pane, or null when the view is
 *  ungrouped. Ungrouped Grid still renders one implicit section, so grouping is detected
 *  by the container's `is-grouped` class, never by the section count. */
export function getTopmostVisibleGroupIndex(
  scrollEl: HTMLElement,
  container: HTMLElement
): number | null {
  if (!container.classList.contains('is-grouped')) return null;

  const sections = getGroupSections(container);
  if (sections.length === 0) return null;

  const scrollTop = scrollEl.scrollTop;
  let topmost = 0;
  for (let i = 0; i < sections.length; i++) {
    // 1px slack absorbs sub-pixel rounding in the rect arithmetic
    if (getSectionTop(scrollEl, sections[i]) <= scrollTop + 1) topmost = i;
  }
  return topmost;
}

/** Scroll so the given group section's top aligns with the pane top. */
export function scrollToGroupIndex(
  scrollEl: HTMLElement,
  container: HTMLElement,
  index: number
): void {
  const section = getGroupSections(container)[index];
  if (!section) return;
  scrollEl.scrollTop = getSectionTop(scrollEl, section);
}

/** Sentinel value for undefined group keys in dataset storage */
export const UNDEFINED_GROUP_KEY_SENTINEL = '__dynamic-views-undefined__';

/**
 * Write group key to element's dataset, using sentinel for undefined
 */
export function setGroupKeyDataset(
  el: HTMLElement,
  groupKey: string | undefined
): void {
  el.dataset.groupKey =
    groupKey === undefined ? UNDEFINED_GROUP_KEY_SENTINEL : groupKey;
}

/**
 * Read group key from element's dataset, converting sentinel to undefined
 */
export function getGroupKeyDataset(el: HTMLElement): string | undefined {
  const value = el.dataset.groupKey;
  return value === UNDEFINED_GROUP_KEY_SENTINEL ? undefined : value;
}

/**
 * Setup swipe prevention on mobile if enabled based on settings
 * Uses Obsidian's native data-ignore-swipe attribute to opt out of sidebar swipe detection
 */
export function setupBasesSwipePrevention(
  containerEl: HTMLElement,
  app: App,
  pluginSettings: PluginSettings
): void {
  const shouldPrevent = app.isMobile && pluginSettings.preventSidebarSwipe;

  if (shouldPrevent) {
    containerEl.dataset.ignoreSwipe = 'true';
  } else {
    delete containerEl.dataset.ignoreSwipe;
  }
}

/**
 * Bring back a swipe-hidden multi-image indicator on the two triggers that end a
 * swipe's context without scrolling the view: a tap elsewhere, and the pane
 * losing focus. Without these the icon stays hidden until the next vertical
 * scroll, another card's swipe claims it, or the card scrolls out and back.
 *
 * Mobile only: a touch swipe is the only thing that hides the icon. The gate is
 * here rather than in `restoreActiveIndicator`, which the desktop scroll and
 * visibility paths share.
 *
 * View lifetime, not render lifetime — `containerEl` is created once per view
 * and only emptied on re-render, so a single listener covers every card without
 * accumulating.
 */
export function setupIndicatorRestoreTriggers(
  containerEl: HTMLElement,
  app: App,
  registerEvent: (event: EventRef) => void,
  register: (cleanup: () => void) => void
): void {
  if (!Platform.isMobile) return;

  // A tap that is not on a swipeable surface ends the swipe's context, so the
  // icon comes back. Capture phase: card handlers stopPropagation, and this must
  // still see the tap. pointerdown, not click, so it fires for a tap that ends up
  // being a scroll or a long press.
  const handleTapElsewhere = (e: Event): void => {
    // Skip a tap on the same kind of surface the swipe happened on — the user
    // may still be working that image.
    if (
      (e.target as HTMLElement | null)?.closest('.card-cover, .card-thumbnail')
    )
      return;
    restoreActiveIndicator();
  };
  containerEl.addEventListener('pointerdown', handleTapElsewhere, {
    capture: true,
    passive: true,
  });
  register(() =>
    containerEl.removeEventListener('pointerdown', handleTapElsewhere, {
      capture: true,
    })
  );

  // Leaving the pane ends the swipe's context too. Gated on the newly active
  // leaf not being ours — the same containment test both view constructors use
  // to find their own leaf — so activating this view does not restore.
  registerEvent(
    app.workspace.on('active-leaf-change', (leaf) => {
      if (leaf?.view?.containerEl?.contains(containerEl)) return;
      restoreActiveIndicator();
    })
  );
}

// Re-export from shared location
export {
  setupStyleSettingsObserver,
  getStyleSettingsHash,
} from '../utils/style-settings';
import {
  preserveTextPreviewHeadings,
  preserveTextPreviewNewlines,
  getOmitFirstLineMode,
} from '../utils/style-settings';

/** Interface for Bases config groupBy property */
export interface BasesGroupBy {
  property?: string;
  direction?: string;
}

/** Interface for Bases config with sort and groupBy methods. Hand-declared rather than a Pick<BasesViewConfig>: getDisplayName() must take a plain string because renderGroupHeader passes groupBy.property, which Obsidian's typings lack, and getSort() admits null and plain-string entries. */
interface BasesConfigWithSort {
  getSort(): Array<{ property: string; direction: string }> | null;
  getDisplayName(property: string): string;
  groupBy?: BasesGroupBy;
}

/** Type guard to check if config has groupBy with valid structure */
export function hasGroupBy(
  config: unknown
): config is { groupBy?: BasesGroupBy } {
  if (typeof config !== 'object' || config === null || !('groupBy' in config)) {
    return false;
  }
  const groupBy = config.groupBy;
  // groupBy can be undefined (no grouping) or object with optional property string
  return (
    groupBy === undefined ||
    (typeof groupBy === 'object' &&
      groupBy !== null &&
      (!('property' in groupBy) || typeof groupBy.property === 'string'))
  );
}

/**
 * Serialize group key to string for comparison
 * Handles Bases Value objects, date objects, and objects that would stringify to "[object Object]"
 */
export function serializeGroupKey(key: unknown): string | undefined {
  if (key === undefined || key === null) return undefined;
  if (typeof key === 'string') return key;
  if (typeof key === 'number' || typeof key === 'boolean') return String(key);

  if (typeof key === 'object' && key !== null) {
    // Check if array-like (Bases uses proxy arrays that fail Array.isArray)
    const isArrayLike =
      Array.isArray(key) ||
      (typeof (key as ArrayLike<unknown>).length === 'number' &&
        !('data' in key) &&
        !('date' in key));

    // Handle arrays of Bases Value objects (e.g., tags: [{icon, data: "#tag1"}, ...])
    if (isArrayLike) {
      // Avoid copying if already an array
      const arr = Array.isArray(key)
        ? key
        : Array.from(key as ArrayLike<unknown>);
      if (arr.length === 0) return undefined;
      // Extract .data from each element that has it
      const extracted = arr.map((item): unknown => {
        if (item && typeof item === 'object' && 'data' in item) {
          return (item as { data: unknown }).data;
        }
        return item;
      });
      // If all elements are strings/primitives after extraction, join them
      if (extracted.every((v) => typeof v === 'string')) {
        return extracted.join(', ');
      }
      if (
        extracted.every(
          (v) =>
            typeof v === 'string' ||
            typeof v === 'number' ||
            typeof v === 'boolean'
        )
      ) {
        return extracted.map(String).join(', ');
      }
      // Complex array - stringify
      try {
        return JSON.stringify(extracted);
      } catch {
        // Fall through
      }
    }

    // Handle Bases date Value objects (e.g., {date: Date, time: boolean})
    if ('date' in key && key.date instanceof Date) {
      return (key as { date: Date }).date.toISOString();
    }

    // Handle Bases Value objects with .data property (e.g., {icon: "...", data: 462})
    if ('data' in key) {
      const data = key.data;
      if (data === null || data === undefined) return undefined;
      if (typeof data === 'string') return data;
      if (typeof data === 'number' || typeof data === 'boolean')
        return String(data);
      // Recursively process .data (handles arrays of Value objects inside .data)
      if (typeof data === 'object' && data !== null) {
        return serializeGroupKey(data);
      }
    }

    // Handle Bases Value objects with .icon but no .data (empty/missing value)
    if ('icon' in key && !('data' in key)) {
      return undefined;
    }
  }

  // For objects/arrays, use JSON to avoid collision
  try {
    return JSON.stringify(key);
  } catch {
    // JSON.stringify can fail on circular references - fallback to unique string
    return `[object:${Object.prototype.toString.call(key)}]`;
  }
}

/** Interface for group data with entries */
interface GroupData {
  entries: BasesEntry[];
  hasKey(): boolean;
  key?: unknown;
}

/**
 * Process groups with shuffle logic applied
 * Extracts and optionally reorders entries within each group based on shuffle state
 */
export function processGroups<T extends GroupData>(
  groupedData: T[],
  isShuffled: boolean,
  shuffledOrder: TFile[]
): Array<{ group: T; entries: BasesEntry[] }> {
  // Built once per call rather than scanned per comparison: indexOf ran twice
  // inside the comparator, which made the sort O(n^2 log n).
  const orderIndex =
    isShuffled && shuffledOrder.length > 0
      ? new Map(shuffledOrder.map((file, index) => [file, index]))
      : null;

  return groupedData.map((group) => {
    let groupEntries = [...group.entries];
    if (orderIndex) {
      groupEntries = groupEntries.sort((a, b) => {
        // Identity, not path: a rename mutates TFile.path in place, so a path
        // lookup would both lose the renamed file's slot and hand it to
        // whatever different file later occupies the vacated path.
        // Files absent from the shuffle sort to the end.
        const indexA = orderIndex.get(a.file) ?? Infinity;
        const indexB = orderIndex.get(b.file) ?? Infinity;
        return indexA - indexB;
      });
    }
    return { group, entries: groupEntries };
  });
}

/**
 * Check if value is a tag array (array of Value objects with # prefixed data)
 * Bases proxy arrays have .data containing the actual array
 */
function isTagArray(key: unknown): boolean {
  if (!key || typeof key !== 'object') return false;

  // Bases proxy has .data property containing the actual array
  if (!('data' in key)) return false;

  const data = key.data;
  if (!data || !Array.isArray(data) || data.length === 0) return false;

  // Check if first item has .data starting with #
  const first: unknown = data[0];
  if (first && typeof first === 'object' && 'data' in first) {
    const itemData = first.data;
    return typeof itemData === 'string' && itemData.startsWith('#');
  }
  return false;
}

/**
 * Render group value with rich HTML matching vanilla Bases structure
 * Handles tags, dates, folders, and primitives
 */
function renderGroupValue(
  valueEl: HTMLElement,
  key: unknown,
  app: App,
  propertyName?: string
): void {
  // Tags: render as clickable tag elements
  if (isTagArray(key)) {
    // Bases proxy has .data containing the actual array
    const dataArr = (key as { data: unknown[] }).data;
    const arr = Array.isArray(dataArr) ? dataArr : Array.from(dataArr);
    const container = valueEl.createDiv('value-list-container');

    // Create tag elements
    arr.forEach((item) => {
      if (item && typeof item === 'object' && 'data' in item) {
        const data = item.data;
        if (typeof data === 'string' && data.startsWith('#')) {
          const element = container.createSpan('value-list-element');
          element.createEl('a', {
            cls: 'tag',
            text: data.slice(1), // Remove # prefix
            href: '#',
          });
        }
      }
    });

    // Event delegation: single listener on container handles all tag clicks
    container.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (!target.hasClass('tag')) return;
      e.preventDefault();

      const tagText = target.textContent ?? '';
      // Use Notebook Navigator if configured for tags
      if (
        shouldUseNotebookNavigator(app, 'tag') &&
        navigateToTagInNotebookNavigator(app, tagText)
      ) {
        return;
      }
      // Fallback to global search
      const searchPlugin = (
        app as unknown as {
          internalPlugins: {
            plugins: {
              'global-search'?: {
                instance?: { openGlobalSearch?: (query: string) => void };
              };
            };
          };
        }
      ).internalPlugins.plugins['global-search'];
      if (searchPlugin?.instance?.openGlobalSearch) {
        searchPlugin.instance.openGlobalSearch('tag:' + tagText);
      }
    });
    return;
  }

  // Dates: format as timestamp
  if (
    key &&
    typeof key === 'object' &&
    'date' in key &&
    key.date instanceof Date
  ) {
    const date = (key as { date: Date }).date;
    valueEl.setText(date.toLocaleDateString());
    return;
  }

  // Folders: render as clickable path segments
  if (propertyName === 'file.folder' || propertyName === 'folder') {
    // Extract folder path from Bases Value object or plain string
    const folderPath =
      key && typeof key === 'object' && 'data' in key
        ? String(key.data)
        : typeof key === 'string'
          ? key
          : null;

    if (folderPath && folderPath.length > 0) {
      const folders = folderPath.split('/').filter((f) => f);
      if (folders.length > 0) {
        const pathWrapper = valueEl.createDiv('path-wrapper');

        folders.forEach((folder, idx) => {
          const cumulativePath = folders.slice(0, idx + 1).join('/');
          const segmentWrapper = pathWrapper.createSpan('path-segment-wrapper');

          const segment = segmentWrapper.createSpan(
            'path-segment folder-segment'
          );
          segment.setText(folder);

          segment.addEventListener('click', (e) => {
            e.stopPropagation();
            const folderFile = app.vault.getAbstractFileByPath(cumulativePath);
            if (shouldUseNotebookNavigator(app, 'folder')) {
              if (
                folderFile instanceof TFolder &&
                navigateToFolderInNotebookNavigator(app, folderFile)
              ) {
                return;
              }
            }
            const fileExplorer = (
              app as unknown as {
                internalPlugins?: {
                  plugins?: {
                    'file-explorer'?: {
                      instance?: { revealInFolder?: (file: unknown) => void };
                    };
                  };
                };
              }
            ).internalPlugins?.plugins?.['file-explorer'];
            if (fileExplorer?.instance?.revealInFolder && folderFile) {
              fileExplorer.instance.revealInFolder(folderFile);
            }
          });

          segment.addEventListener('contextmenu', (e) => {
            e.stopPropagation();
            e.preventDefault();
            const folderFile = app.vault.getAbstractFileByPath(cumulativePath);
            if (folderFile instanceof TFolder) {
              const menu = new Menu();
              app.workspace.trigger(
                'file-menu',
                menu,
                folderFile,
                'file-explorer'
              );
              menu.showAtMouseEvent(e);
            }
          });

          if (idx < folders.length - 1) {
            const separator = segmentWrapper.createSpan('path-separator');
            separator.setText('/');
          }
        });
        return;
      }
    }
  }

  // Fallback: use serialized string
  const keyValue = serializeGroupKey(key) ?? '';
  valueEl.setText(keyValue);
}

/**
 * Render group header with property name and value (or "None" for empty keys)
 * Header is rendered as sibling to card group (matching vanilla Bases structure)
 */
/** Whether a click landed past the heading's own content, in the empty strip
 *  the stretched heading covers.
 *
 *  The chevron is the last child, so its inline-end edge is where the content
 *  ends. Measured from the child rather than assumed, because the heading's
 *  width is set in `cqw` to reach the pane edge and bears no relation to it.
 *  Reads `direction` so a right-to-left layout compares the other edge. */
function isBeyondHeadingContent(headerEl: HTMLElement, e: MouseEvent): boolean {
  const last = headerEl.lastElementChild;
  if (!last) return false;
  const edge = last.getBoundingClientRect();
  const rtl =
    getOwnerWindow(headerEl).getComputedStyle(headerEl).direction === 'rtl';
  return rtl ? e.clientX < edge.left : e.clientX > edge.right;
}

export function renderGroupHeader(
  containerEl: HTMLElement,
  group: { hasKey(): boolean; key?: unknown },
  config: BasesConfigWithSort,
  app: App,
  entryCount: number,
  collapsed: boolean,
  onToggleCollapse: () => void
): HTMLElement | null {
  // Don't render header when not grouping
  if (!config.groupBy?.property) return null;

  const headerEl = containerEl.createDiv('bases-group-heading mod-collapsible');

  // The heading is the click target, matching native's own listener — but only
  // as far as its content reaches.
  //
  // Native's cards heading is `position: absolute`, so it shrinks to fit and
  // the empty space beside it is simply not part of the element. This plugin
  // overrides that to `position: static` and stretches the heading to the pane
  // edge so the group value truncates against it — which would otherwise make
  // that whole empty strip fold the group on click.
  // Folder segment handlers call stopPropagation(), so they never reach this listener; tag clicks do reach it but arrive with defaultPrevented already set by the delegated .value-list-container handler.
  headerEl.addEventListener('click', (e) => {
    if (e.defaultPrevented) return;
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('a') || target.classList.contains('path-separator'))
      return;
    if (isBeyondHeadingContent(headerEl, e)) return;
    e.preventDefault();
    onToggleCollapse();
  });

  const propertyEl = headerEl.createDiv('bases-group-property');
  const propertyName = config.getDisplayName(config.groupBy.property);
  propertyEl.setText(propertyName);

  const valueEl = headerEl.createDiv('bases-group-value');

  // Show "None" for empty/missing keys (covers hasKey()=false and empty arrays)
  if (!serializeGroupKey(group.key)) {
    valueEl.setText('None');
  } else {
    renderGroupValue(valueEl, group.key, app, config.groupBy.property);
  }

  // Render result count
  const countEl = headerEl.createDiv('bases-group-count');
  const formattedCount = entryCount
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const countText = entryCount === 1 ? '1 result' : `${formattedCount} results`;
  countEl.setText(countText);

  // Chevron last, matching native — app.css positions it by source order, not by an explicit order property.
  const chevron = headerEl.createDiv('collapse-indicator collapse-icon');
  setIcon(chevron, 'lucide-chevron-right');
  setGroupHeadingCollapsed(headerEl, collapsed);

  return headerEl;
}

/**
 * Native toggles `is-collapsed` on both the heading and its chevron, because
 * app.css keys the chevron rotation off the icon and the chevron reveal off the
 * heading.
 */
export function setGroupHeadingCollapsed(
  headerEl: HTMLElement,
  collapsed: boolean
): void {
  headerEl.toggleClass('is-collapsed', collapsed);
  headerEl
    .querySelector<HTMLElement>('.collapse-icon')
    ?.toggleClass('is-collapsed', collapsed);
}

/**
 * Get sort method from Bases config.
 * Returns "property-direction" string, or "none" when no sort is configured.
 */
export function getSortMethod(config: BasesConfigWithSort): string {
  const sortConfigs = config.getSort();

  if (sortConfigs && sortConfigs.length > 0) {
    const firstSort = sortConfigs[0];
    const property = config.getDisplayName(firstSort.property);
    const direction = firstSort.direction.toLowerCase();
    return `${property}-${direction}`;
  }
  return 'none';
}

/**
 * Load text previews and images for Bases entries
 *
 * @param devicePixelRatio - Read in the view via `getOwnerWindow(containerEl)`
 *   and passed as a number: bare `window` is prohibited here, and a popout on a
 *   differently-scaled monitor genuinely has a different ratio.
 */
export async function loadContentForEntries(
  entries: BasesEntry[],
  settings: ResolvedSettings,
  app: App,
  textPreviews: WeakMap<TFile, string>,
  images: WeakMap<TFile, ImageOutcome>,
  devicePixelRatio: number
): Promise<void> {
  // Load text previews
  if (settings.textPreviewProperty || settings.showNoteContent) {
    const textPreviewEntries = entries
      // The primary corruption gate: an entry already in the cache never reaches
      // the loaders at all, so keying this on the file rather than the path is
      // what stops a renamed note being served its predecessor's content.
      .filter((entry) => !textPreviews.has(entry.file))
      .map((entry) => {
        // Existence guard only. `entry.file` stays the cache key, because it is
        // the object every read site holds; Obsidian keeps one TFile per path,
        // so the resolved file is that same object.
        if (
          !(app.vault.getAbstractFileByPath(entry.file.path) instanceof TFile)
        )
          return null;

        // Resolve text preview property - check timestamps first
        let textPreviewData: unknown = null;
        if (settings.textPreviewProperty) {
          const textPreviewProps = settings.textPreviewProperty
            .split(',')
            .map((p) => p.trim());
          for (const prop of textPreviewProps) {
            // Try timestamp property first
            const timestamp = resolveTimestampProperty(
              prop,
              entry.file.stat.ctime,
              entry.file.stat.mtime
            );
            if (timestamp) {
              textPreviewData = timestamp;
              break;
            }
            // Try regular property
            const textPreviewValue = getFirstBasesPropertyValue(
              app,
              entry,
              prop
            ) as { data?: unknown } | null;
            // Bases DateValue objects carry .date/.time and no .data, so a
            // date-typed text preview property must be read here or it falls
            // through to the note-content fallback instead of showing the date.
            const timestampData = extractTimestamp(textPreviewValue);
            if (timestampData) {
              textPreviewData = formatTimestamp(
                timestampData.timestamp,
                timestampData.isDateOnly,
                isTimestampProperty(prop, settings)
              );
              break;
            }
            const data = textPreviewValue?.data;
            if (Array.isArray(data) && data.length > 0) {
              textPreviewData = data.map(String).join(', ');
              break;
            }
            if (
              data != null &&
              data !== '' &&
              (typeof data === 'string' || typeof data === 'number')
            ) {
              textPreviewData = data;
              break;
            }
          }
        }

        // Get title for first-line comparison — the same resolution
        // basesEntryToCardData uses for the rendered title, so a timestamp or
        // array title compares against it correctly instead of against nothing
        const resolvedTitle = resolveCardTitle(
          app,
          entry,
          settings.titleProperty,
          entry.file.stat.ctime,
          entry.file.stat.mtime,
          settings
        );
        const titleString = resolvedTitle || undefined;

        return {
          file: entry.file,
          textPreviewData,
          fileName: entry.file.basename,
          titleString,
        };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);

    await loadTextPreviewsForEntries(
      textPreviewEntries,
      settings.showNoteContent,
      getOmitFirstLineMode(),
      app,
      textPreviews,
      preserveTextPreviewHeadings(),
      preserveTextPreviewNewlines()
    );
  }

  // Load images for thumbnails
  {
    const imageEntries = entries
      // One outcome per file covers images, colour, icon and emoji alike, so a
      // single presence test skips every already-resolved card and its property
      // extraction with it. Also the primary corruption gate — see the text
      // preview filter above.
      .filter((entry) => !images.has(entry.file))
      .map((entry) => {
        // Existence guard only — see the text preview branch above.
        if (
          !(app.vault.getAbstractFileByPath(entry.file.path) instanceof TFile)
        )
          return null;

        const imagePropertyValues = getAllPropertyValueStrings(
          app,
          entry,
          settings.imageProperty
        );
        return {
          file: entry.file,
          imagePropertyValues: imagePropertyValues,
        };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);

    await loadImagesForEntries(
      imageEntries,
      settings.showFileImages,
      app,
      images,
      {
        includeYoutube: settings.showYoutubeThumbnails,
        includeCardLink: settings.showCardLinkCovers,
        youtubeTargetWidth: getYouTubeTargetWidth(
          settings.imageFormat,
          settings.cardSize,
          devicePixelRatio
        ),
      }
    );
  }
}

/**
 * Throttle window for onDataUpdated calls (ms).
 * Obsidian fires duplicate calls with stale config ~150-200ms after the correct call.
 * Leading-edge throttle accepts first call and ignores subsequent calls within window.
 */
export const DATA_UPDATE_THROTTLE_MS = 250;

/**
 * Check if an onDataUpdated call should be throttled.
 * Returns true if the call should proceed, false if it should be skipped.
 * Updates lastTime in-place when proceeding.
 *
 * Hybrid throttle: Leading-edge for immediate response, optional trailing
 * to catch coalesced updates (Obsidian batches rapid config.set calls).
 */
export function shouldProcessDataUpdate(
  lastTimeRef: { value: number },
  trailingRef?: {
    timeoutId: number | null;
    callback: (() => void) | null;
    isTrailing?: boolean;
  }
): boolean {
  const now = Date.now();

  if (now - lastTimeRef.value < DATA_UPDATE_THROTTLE_MS) {
    // Schedule trailing call if callback provided
    if (trailingRef?.callback) {
      if (trailingRef.timeoutId !== null) {
        window.clearTimeout(trailingRef.timeoutId);
      }
      const remaining =
        DATA_UPDATE_THROTTLE_MS - (now - lastTimeRef.value) + 10;
      trailingRef.timeoutId = window.setTimeout(() => {
        trailingRef.timeoutId = null;
        // Flag trailing call so render path can detect stale-settings reverts.
        // Don't reset after callback — onDataUpdated defers via queueMicrotask,
        // so a synchronous reset would clear the flag before processDataUpdate reads it.
        trailingRef.isTrailing = true;
        trailingRef.callback?.();
      }, remaining);
    }
    return false;
  }

  // Clear any pending trailing call (leading call won)
  if (trailingRef && trailingRef.timeoutId !== null) {
    window.clearTimeout(trailingRef.timeoutId);
    trailingRef.timeoutId = null;
  }

  lastTimeRef.value = now;
  return true;
}
