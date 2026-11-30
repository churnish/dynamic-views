/**
 * Per-view classes for the open file action.
 *
 * The regime is read by CSS, not JS, so it travels as a class. It used to be a
 * body class, but the regime is per view rather than per document: a view whose
 * title property is unset renders no title link and opens on the card whatever
 * the plugin setting says. The class therefore lands on the view's own
 * container, and two views in one window can carry different regimes.
 */

import { swapExclusiveClass } from '../utils/class-swap';

/** Set on the view container when the card itself opens the file */
export const OPEN_ON_CARD_CLASS = 'dynamic-views-open-on-card';

/** Set on the view container when the title link opens the file */
export const OPEN_ON_TITLE_CLASS = 'dynamic-views-open-on-title';

const OPEN_ON_CLASSES = [OPEN_ON_CARD_CLASS, OPEN_ON_TITLE_CLASS] as const;

/** Swap the open file action class on one view container */
export function applyOpenFileActionClass(
  container: HTMLElement,
  openFilesFromTitle: boolean
): void {
  swapExclusiveClass(
    container,
    OPEN_ON_CLASSES,
    openFilesFromTitle ? OPEN_ON_TITLE_CLASS : OPEN_ON_CARD_CLASS
  );
}
