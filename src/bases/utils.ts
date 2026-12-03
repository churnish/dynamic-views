/**
 * Shared utilities for Bases views (Grid and Masonry)
 * Eliminates code duplication between view implementations
 */

import type { EventRef } from 'obsidian';
import { BasesEntry, TFile, TFolder, Menu, App, setIcon } from 'obsidian';
import {
  resolveCardTitle,
  resolveTimestampProperty,
} from '../core/data-transform';
import { SCROLL_THROTTLE_MS } from '../core/constants';
import {
  restoreActiveIndicator,
  restoreActiveIndicatorWithin,
} from '../core/multi-image/icon';
import {
  getBasesPropertyValue,
  getAllPropertyValues,
} from '../core/property-extraction';
import { splitPropertyNames } from '../core/property-display';
import { isFolderProperty } from '../core/property-helpers';
import {
  loadTextPreviewsForEntries,
  loadImagesForEntries,
} from '../core/content-loader';
import { hasTextPreviewValue } from '../core/text-preview';
import { readPlainTextData } from '../core/url-value';
import {
  extractTimestamp,
  formatTimestamp,
  resolveListSeparator,
} from '../core/render-utils';
import { getYouTubeTargetWidth } from '../core/youtube-preview';
import {
  shouldUseNotebookNavigator,
  navigateToFolderInNotebookNavigator,
  openTagSearch,
} from '../core/notebook-navigator';
import type { ImageOutcome, PluginSettings, ResolvedSettings } from '../types';
import { getOwnerWindow } from '../utils/owner-window';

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
 * Whether Disable sidebar swipe has anything to guard: with long properties truncated and image navigation off, nothing in a card moves sideways, so the guard would only take sidebar swipes away. The settings tab hides the toggle on the same test.
 */
export function sidebarSwipeGuardApplies(
  settings: Pick<
    PluginSettings,
    'truncateLongProperties' | 'disableImageNavigation'
  >
): boolean {
  return !(settings.truncateLongProperties && settings.disableImageNavigation);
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
  const shouldPrevent =
    app.isMobile &&
    pluginSettings.disableSidebarSwipe &&
    sidebarSwipeGuardApplies(pluginSettings);

  if (shouldPrevent) {
    containerEl.dataset.ignoreSwipe = 'true';
  } else {
    delete containerEl.dataset.ignoreSwipe;
  }
}

/**
 * Bring back a swipe-hidden multi-image indicator on the three triggers that end a swipe's context: the view's scroll, a tap elsewhere, and the pane losing focus. Without these the icon stays hidden until another card's swipe claims it.
 *
 * Wired on every platform, not just mobile: `canPointerSwipe` admits a touch swipe on desktop too (a touchscreen laptop, for instance), so a non-mobile build can hide the icon exactly like a phone or tablet can.
 *
 * View lifetime, not render lifetime — `containerEl` and `scrollEl` are created once per view and only emptied on re-render, so a single listener of each kind covers every card without accumulating.
 */
export function setupIndicatorRestoreTriggers(
  containerEl: HTMLElement,
  scrollEl: HTMLElement,
  app: App,
  registerEvent: (event: EventRef) => void,
  register: (cleanup: () => void) => void
): void {
  // One listener for the whole view, where a per-card one would walk every mounted card's callback on each tick when only the one hidden icon can be restored. Throttled, and scoped to this view's cards, so another open view's swipe keeps its icon hidden.
  let lastScrollRestore = 0;
  const handleScroll = (): void => {
    const now = Date.now();
    if (now - lastScrollRestore < SCROLL_THROTTLE_MS) return;
    lastScrollRestore = now;
    restoreActiveIndicatorWithin(scrollEl);
  };
  scrollEl.addEventListener('scroll', handleScroll, { passive: true });
  register(() => scrollEl.removeEventListener('scroll', handleScroll));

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
    // Copied only to sort, since sort works in place on an array Bases owns; unshuffled, callers read the group's own array and none of them writes to it
    const groupEntries = orderIndex
      ? [...group.entries].sort((a, b) => {
          // Identity, not path: a rename mutates TFile.path in place, so a path
          // lookup would both lose the renamed file's slot and hand it to
          // whatever different file later occupies the vacated path.
          // Files absent from the shuffle sort to the end.
          const indexA = orderIndex.get(a.file) ?? Infinity;
          const indexB = orderIndex.get(b.file) ?? Infinity;
          return indexA - indexB;
        })
      : group.entries;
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

      openTagSearch(app, target.textContent ?? '');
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
  if (isFolderProperty(propertyName)) {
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
            const fileExplorer =
              app.internalPlugins?.plugins?.['file-explorer'];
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

/**
 * Render group header with property name and value (or "None" for empty keys)
 * Header is rendered as sibling to card group (matching vanilla Bases structure)
 */
export function renderGroupHeader(
  containerEl: HTMLElement,
  group: { hasKey(): boolean; key?: unknown },
  config: BasesConfigWithSort,
  app: App,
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
    // The property id, never its display name: a display name follows the app language and any rename in the base, so Match timestamp to sort order could not match a timestamp sort against it
    const property = firstSort.property;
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
  // The two passes run together, not one after the other: on a phone's cold start the text previews wait about 100ms on disk, which the image pass's own reads overlap. readNote() gives both passes one read per note.
  let textPass: Promise<void> = Promise.resolve();
  // Load text previews
  if (
    settings.textPreviewProperty ||
    settings.showNoteContentIfPropertyUnavailable
  ) {
    // Split once for the batch — every entry walks the same two lists
    const textPreviewProperties = splitPropertyNames(
      settings.textPreviewProperty
    );
    const titleProperties = splitPropertyNames(settings.titleProperty);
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
          for (const prop of textPreviewProperties) {
            // Try timestamp property first
            const timestamp = resolveTimestampProperty(
              prop,
              entry.file.stat.ctime,
              entry.file.stat.mtime,
              settings
            );
            if (timestamp) {
              textPreviewData = timestamp;
              break;
            }
            // Try regular property
            const textPreviewValue = getBasesPropertyValue(
              app,
              entry,
              prop
            ) as { data?: unknown } | null;
            // Bases DateValue objects carry .date/.time and no .data, so a
            // date-typed text preview property must be read here or it falls
            // through to the note-content fallback instead of showing the date.
            const timestampData = extractTimestamp(textPreviewValue);
            if (timestampData) {
              // Never shortened: Shorten recent and past timestamps apply to property rows only
              textPreviewData = formatTimestamp(
                timestampData.timestamp,
                settings,
                timestampData.isDateOnly
              );
              break;
            }
            const data = readPlainTextData(app, textPreviewValue);
            // A list joins with the separator property rows print. The cache needs no key for it: a List separator change drops every view's cached previews (bindPluginSettingsListener)
            const candidate = Array.isArray(data)
              ? data.map(String).join(resolveListSeparator(settings))
              : data;
            // The rule every later gate reads, so a blank value here moves on to the next property rather than ending the search with nothing to show
            if (hasTextPreviewValue(candidate)) {
              textPreviewData = candidate;
              break;
            }
          }
        }

        // Only a Markdown note the loader will read and compare needs the title: a property value or a non-Markdown file resolves without the note, and nothing else here reads it
        const comparesFirstLine =
          settings.omitFirstLineInTextPreview === 'ifMatchesTitle' &&
          settings.showNoteContentIfPropertyUnavailable &&
          entry.file.extension === 'md' &&
          !hasTextPreviewValue(textPreviewData);
        // Get title for first-line comparison — the same resolution
        // basesEntryToCardData uses for the rendered title, so a timestamp or
        // array title compares against it correctly instead of against nothing
        const titleString = comparesFirstLine
          ? resolveCardTitle(
              app,
              entry,
              titleProperties,
              entry.file.stat.ctime,
              entry.file.stat.mtime,
              settings
            ) || undefined
          : undefined;

        return {
          file: entry.file,
          textPreviewData,
          fileName: entry.file.basename,
          titleString,
        };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);

    textPass = loadTextPreviewsForEntries(
      textPreviewEntries,
      app,
      {
        showNoteContentIfPropertyUnavailable:
          settings.showNoteContentIfPropertyUnavailable,
        omitFirstLineInTextPreview: settings.omitFirstLineInTextPreview,
      },
      textPreviews
    );
  }

  let imagePass: Promise<void>;
  // Load images for thumbnails
  {
    const imageEntries = entries
      // One outcome per file covers images, color, icon, html and text alike, so a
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

        const imagePropertyValues = getAllPropertyValues(
          app,
          entry,
          settings.imageProperty,
          settings
        );
        return {
          file: entry.file,
          imagePropertyValues: imagePropertyValues,
        };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);

    imagePass = loadImagesForEntries(
      imageEntries,
      app,
      settings.showFileImages,
      images,
      {
        includeYoutube: settings.showYouTubeThumbnails,
        includeCardLink: settings.showCardLinkImages,
        youtubeTargetWidth: getYouTubeTargetWidth(
          settings.imageFormat,
          settings.cardSize,
          devicePixelRatio
        ),
      }
    );
  }
  await Promise.all([textPass, imagePass]);
}

/**
 * Throttle window for onDataUpdated calls (ms).
 * Obsidian fires duplicate calls with stale config ~150-200ms after the correct call.
 * Leading-edge throttle accepts first call and ignores subsequent calls within window.
 */
const DATA_UPDATE_THROTTLE_MS = 250;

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
