/**
 * Card gap reads for the layout math, cached per view container.
 */

import { VIEW_DEFAULTS } from '../constants';
import { getBasesEmbedWrapper } from './bases-embed';
import { hasBodyClass } from './body-class';
import { getOwnerWindow } from './owner-window';

/** Phone card gap is fixed — a phone pane has no room to benefit from a wider gap. */
export const PHONE_CARD_GAP = 6;

/** Obsidian's own default for `--size-4-2`, the spacing an embed falls back to when the body variable cannot be read. */
const OBSIDIAN_SIZE_4_2_DEFAULT = 8;

/** Per-container cache for getCardSpacing results. WeakMap, not Map: a strong Map kept every container it had ever seen alive, pinning detached containers and their whole card subtrees after the last leaf closed. */
let containerSpacingCache = new WeakMap<HTMLElement, number>();

/** Drop `containerEl`'s cached gap, or every cached gap when called without one. Call after writing a container's gap variable — the cached answer is stale from then on. */
export function clearCardSpacingCache(containerEl?: HTMLElement): void {
  if (containerEl) {
    containerSpacingCache.delete(containerEl);
    return;
  }
  // WeakMap has no clear() — a fresh instance is the equivalent, and drops the last references this module held to any container.
  containerSpacingCache = new WeakMap();
}

/** The gap variable for the phone or the desktop layout — the one name the writer in applyViewContainerStyles and the reader below share. Pass the `is-phone` body class, which the stylesheet's phone gap rules gate on, or `Platform.isPhone`, which Obsidian updates in the same step. */
export function cardSpacingVar(isPhone: boolean): string {
  return isPhone
    ? '--dynamic-views-card-spacing-phone'
    : '--dynamic-views-card-spacing-desktop';
}

/** A numeric CSS variable on the main window's body, or `defaultValue` when it is unset or unparseable. */
function readBodyVariableAsNumber(name: string, defaultValue: number): number {
  const value = getComputedStyle(document.body).getPropertyValue(name).trim();
  if (value === '') return defaultValue;
  const parsed = parseFloat(value);
  return isNaN(parsed) ? defaultValue : parsed;
}

/**
 * Get card spacing from CSS variable.
 *
 * Reads from containerEl first — the per-view gap setting is written there and is authoritative everywhere, including embeds. Falls back to Obsidian's own spacing inside embeds, and to the body-level value otherwise. Any element inside the view container works — CSS variables inherit through the DOM tree.
 */
export function getCardSpacing(containerEl?: HTMLElement): number {
  if (containerEl) {
    const cached = containerSpacingCache.get(containerEl);
    if (cached !== undefined) return cached;
  }
  const isPhone = hasBodyClass('is-phone');
  const varName = cardSpacingVar(isPhone);

  // Container-local value wins everywhere, including embeds — the per-view setting is authoritative and the CSS gap rules already apply in embeds. Read through the container's own window, which a popout does not share.
  if (containerEl) {
    const value = getOwnerWindow(containerEl)
      .getComputedStyle(containerEl)
      .getPropertyValue(varName)
      .trim();
    const parsed = parseFloat(value);
    if (value !== '' && !isNaN(parsed)) {
      containerSpacingCache.set(containerEl, parsed);
      return parsed;
    }
  }

  // Embeds otherwise follow Obsidian's own spacing rather than plugin defaults
  if (containerEl && getBasesEmbedWrapper(containerEl)) {
    const result = readBodyVariableAsNumber(
      '--size-4-2',
      OBSIDIAN_SIZE_4_2_DEFAULT
    );
    containerSpacingCache.set(containerEl, result);
    return result;
  }

  const result = readBodyVariableAsNumber(
    varName,
    isPhone ? PHONE_CARD_GAP : VIEW_DEFAULTS.cardGap
  );
  if (containerEl) containerSpacingCache.set(containerEl, result);
  return result;
}
