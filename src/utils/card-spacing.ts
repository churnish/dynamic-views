/**
 * Card gap reads for the layout math, cached per view container.
 */

import { PHONE_CARD_GAP } from '../core/constants';
import { getBasesEmbedWrapper } from './bases-embed';
import { hasBodyClass } from './body-class';
import { getOwnerWindow } from './owner-window';

/** Per-container cache for getCardSpacing results. WeakMap, not Map: a strong Map kept every container it had ever seen alive, pinning detached containers and their whole card subtrees after the last leaf closed. */
let containerSpacingCache = new WeakMap<HTMLElement, number>();

/** Drop every cached gap. Call after writing a container's gap variable — the cached answer is stale from then on. */
export function clearCardSpacingCache(): void {
  // WeakMap has no clear() — a fresh instance is the equivalent, and drops the last references this module held to any container.
  containerSpacingCache = new WeakMap();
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
  const varName = isPhone
    ? '--dynamic-views-card-spacing-phone'
    : '--dynamic-views-card-spacing-desktop';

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
    const result = readBodyVariableAsNumber('--size-4-2', 8);
    containerSpacingCache.set(containerEl, result);
    return result;
  }

  const result = readBodyVariableAsNumber(
    varName,
    isPhone ? PHONE_CARD_GAP : 8
  );
  if (containerEl) containerSpacingCache.set(containerEl, result);
  return result;
}
