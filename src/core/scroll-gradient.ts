import { getOwnerWindow } from '../utils/owner-window';
import { CONTENT_HIDDEN_CLASS } from './content-visibility';
import { SCROLL_TOLERANCE } from './constants';
import {
  applyCutLinkKind,
  readCutLinkKind,
  type CutLinkKind,
} from './truncation-cut';

/** Gradient class names */
const GRADIENT_CLASSES = [
  'scroll-gradient-left',
  'scroll-gradient-right',
  'scroll-gradient-both',
] as const;

/** Cache for wrapper/content element refs (auto-cleans via WeakMap) */
const wrapperCache = new WeakMap<HTMLElement, HTMLElement | null>();
const contentCache = new WeakMap<HTMLElement, HTMLElement | null>();

/** Cache for current gradient class to skip no-op updates */
const gradientClassCache = new WeakMap<HTMLElement, string | null>();

/** Vertical gradient class names */
const VERTICAL_GRADIENT_CLASSES = [
  'scroll-gradient-top',
  'scroll-gradient-bottom',
  'scroll-gradient-vertical-both',
] as const;

/** Separate cache for vertical gradient classes (element can have both horizontal + vertical) */
const verticalGradientClassCache = new WeakMap<HTMLElement, string | null>();

/** Cards a property gradient pass skipped while content-hidden. A reveal changes no size, so nothing else re-runs the pass, and the reveal paths catch these cards up from here. Weak, so a culled card leaves nothing behind. */
const staleGradientCards = new WeakSet<HTMLElement>();

/** True when `field` sits in a content-hidden card, which is then recorded as stale. A dimension read inside such a card forces layout of a subtree the browser skipped and raises Chromium's content-visibility warning, so every property gradient pass skips it. */
function deferIfContentHidden(field: HTMLElement): boolean {
  const card = field.closest<HTMLElement>('.card');
  if (!card?.classList.contains(CONTENT_HIDDEN_CLASS)) return false;
  staleGradientCards.add(card);
  return true;
}

/** True when a property gradient pass skipped `card` while it was content-hidden and none has refreshed it since. A set lookup, so a reveal can test every card it shows without reading layout. */
export function hasStaleScrollGradients(card: HTMLElement): boolean {
  return staleGradientCards.has(card);
}

/**
 * Creates a throttled version of a function using requestAnimationFrame.
 * Limits execution to once per animation frame for smooth updates.
 */
function throttleRAF<T extends (...args: unknown[]) => void>(
  fn: T,
  element?: Element
): (...args: Parameters<T>) => void {
  let scheduled = false;
  return (...args: Parameters<T>) => {
    if (scheduled) return;
    scheduled = true;
    getOwnerWindow(element).requestAnimationFrame(() => {
      fn(...args);
      scheduled = false;
    });
  };
}

/**
 * Determines the appropriate gradient class based on scroll position
 * Returns null if no gradient needed (not scrollable or at both ends)
 */
function getGradientClass(
  scrollLeft: number,
  scrollWidth: number,
  clientWidth: number
): string | null {
  const atStart = scrollLeft <= SCROLL_TOLERANCE;
  const atEnd = scrollLeft + clientWidth >= scrollWidth - SCROLL_TOLERANCE;

  if (atStart && !atEnd) return 'scroll-gradient-right';
  if (atEnd && !atStart) return 'scroll-gradient-left';
  if (!atStart && !atEnd) return 'scroll-gradient-both';
  return null;
}

/**
 * Sets the appropriate gradient class on an element, removing others
 * Skips update if class unchanged (cached)
 */
function setGradientClasses(
  element: HTMLElement,
  targetClass: string | null
): void {
  // Skip if class unchanged
  const currentClass = gradientClassCache.get(element);
  if (currentClass === targetClass) return;

  gradientClassCache.set(element, targetClass);
  for (const cls of GRADIENT_CLASSES) {
    element.classList.toggle(cls, cls === targetClass);
  }
}

/**
 * Updates scroll gradient classes for a simple scrollable element
 * Used for elements that are both the scrolling container and gradient target
 *
 * @param element - The scrollable element that receives gradient classes
 */
export function updateElementScrollGradient(element: HTMLElement): void {
  // Guard: skip if element disconnected, in a content-hidden card (a dimension read there forces layout of a skipped subtree, as in updateScrollGradient), or not measured
  if (
    !element.isConnected ||
    element.closest('.card')?.classList.contains(CONTENT_HIDDEN_CLASS) ||
    element.clientWidth === 0
  ) {
    return;
  }

  const isScrollable = element.scrollWidth > element.clientWidth;
  const targetClass = isScrollable
    ? getGradientClass(
        element.scrollLeft,
        element.scrollWidth,
        element.clientWidth
      )
    : null;

  setGradientClasses(element, targetClass);
}

/**
 * Updates scroll gradient classes based on scroll position
 * Adds visual indicators when content extends beyond visible area
 *
 * @param element - The property field element (parent container)
 */
export function updateScrollGradient(element: HTMLElement): void {
  // Guard: skip if element disconnected or in content-hidden card, which the reveal then refreshes
  if (!element.isConnected || deferIfContentHidden(element)) {
    return;
  }

  // Get cached refs or query once and cache (only cache successful finds)
  let wrapper = wrapperCache.get(element);
  let content = contentCache.get(element);

  if (!wrapper) {
    wrapper = element.querySelector<HTMLElement>('.property-value-wrapper');
    if (wrapper) wrapperCache.set(element, wrapper);
  }
  if (!content) {
    content = element.querySelector<HTMLElement>('.property-value');
    if (content) contentCache.set(element, content);
  }

  if (!wrapper || !content) {
    return;
  }

  // Read dimensions once
  const wrapperWidth = wrapper.clientWidth;
  const contentScrollWidth = content.scrollWidth;

  // Skip if elements not visible/measured - don't clear existing gradients with invalid data
  if (wrapperWidth === 0 || content.clientWidth === 0) {
    return;
  }

  // Check if content exceeds wrapper space
  const isScrollable = contentScrollWidth > wrapperWidth;

  if (!isScrollable) {
    setGradientClasses(wrapper, null);
    return;
  }

  // Calculate and apply gradient class (use contentScrollWidth for consistency)
  const targetClass = getGradientClass(
    wrapper.scrollLeft,
    contentScrollWidth,
    wrapperWidth
  );
  setGradientClasses(wrapper, targetClass);
}

/**
 * Sets up scroll gradient for a single element (title/subtitle)
 * Attaches throttled scroll listener with optional cleanup via AbortSignal
 *
 * @param element - The scrollable element
 * @param signal - Optional AbortSignal for listener cleanup
 */
export function setupElementScrollGradient(
  element: HTMLElement,
  signal?: AbortSignal
): void {
  // Initial gradient update
  getOwnerWindow(element).requestAnimationFrame(() => {
    updateElementScrollGradient(element);
  });

  // Throttled scroll handler
  const throttledUpdate = throttleRAF(() => {
    updateElementScrollGradient(element);
  }, element);

  element.addEventListener('scroll', throttledUpdate, { signal });
}

/**
 * Keeps every property row's scroll gradient in step with the user's horizontal scrolling, for all the cards `viewContainer` holds, through one capturing `scroll` listener on the container.
 *
 * `scroll` does not bubble, but its capture phase passes every ancestor, so one listener sees each row's wrapper scroll. A card therefore wires nothing at mount, where a per-row listener would cost a query per row and a listener with its closures on every mount, scroll-time mounts included, and most would never fire (with Truncate long properties on a row's wrapper is not a scroll container, and a checkbox's never is).
 *
 * The rows scrolled since the last frame update together in the next one, each at most once, through `updateScrollGradient`, which writes the gradient class only. The frame comes from the container's current window, which follows the view into a popout.
 *
 * @returns Removes the listener and cancels a pending frame; the view runs it at unload.
 */
export function watchPropertyScrollGradients(
  viewContainer: HTMLElement
): () => void {
  const scrolledFields = new Set<HTMLElement>();
  // The window is kept beside the id, since frame ids are per window
  let frame: { win: Window; id: number } | null = null;

  const flush = (): void => {
    frame = null;
    for (const field of scrolledFields) updateScrollGradient(field);
    scrolledFields.clear();
  };

  const onScroll = (event: Event): void => {
    // A class test rather than instanceof, which before Obsidian 1.16 is false for a popout's elements (minAppVersion predates 1.16)
    const target = event.target as Element | null;
    if (!target?.classList?.contains('property-value-wrapper')) return;
    const field = target.closest<HTMLElement>('.property');
    if (!field) return;
    scrolledFields.add(field);
    const win = getOwnerWindow(viewContainer);
    if (frame?.win === win) return;
    // A frame pending in the window the view just left may never run there
    if (frame) frame.win.cancelAnimationFrame(frame.id);
    frame = { win, id: win.requestAnimationFrame(flush) };
  };

  viewContainer.addEventListener('scroll', onScroll, {
    capture: true,
    passive: true,
  });
  return () => {
    viewContainer.removeEventListener('scroll', onScroll, { capture: true });
    if (frame) frame.win.cancelAnimationFrame(frame.id);
    frame = null;
    scrolledFields.clear();
  };
}

/**
 * Core gradient initialization for a set of property fields.
 * Uses read-then-write pattern to avoid layout thrashing.
 */
function initializeGradientFields(fields: Iterable<HTMLElement>): void {
  // Phase 1: Read all dimensions (single forced layout)
  const measurements: Array<{
    wrapper: HTMLElement;
    content: HTMLElement;
    targetClass: string | null;
    cutLinkKind: CutLinkKind | null;
  }> = [];
  // Read off the page rather than the typed setting: the pass has no settings in reach, and what it measures is the layout the class produces
  let isTruncating: boolean | undefined;

  for (const field of fields) {
    // Get cached refs or query and cache (only cache successful finds)
    let wrapper = wrapperCache.get(field);
    let content = contentCache.get(field);

    if (!wrapper) {
      wrapper = field.querySelector<HTMLElement>('.property-value-wrapper');
      if (wrapper) wrapperCache.set(field, wrapper);
    }
    if (!content) {
      content = field.querySelector<HTMLElement>('.property-value');
      if (content) contentCache.set(field, content);
    }

    if (!wrapper || !content) continue;

    // Read dimensions
    const wrapperWidth = wrapper.clientWidth;
    const contentScrollWidth = content.scrollWidth;

    // Skip unmeasured elements
    if (wrapperWidth === 0 || content.clientWidth === 0) continue;

    const isScrollable = contentScrollWidth > wrapperWidth;
    const targetClass = isScrollable
      ? getGradientClass(wrapper.scrollLeft, contentScrollWidth, wrapperWidth)
      : null;
    isTruncating ??= field.ownerDocument.body.classList.contains(
      'dynamic-views-truncate-property-values'
    );
    // With truncation on, a value that overflows is a value cut short
    const cutLinkKind =
      isScrollable && isTruncating ? readCutLinkKind(content) : null;

    measurements.push({ wrapper, content, targetClass, cutLinkKind });
  }

  // Phase 2: Apply all classes (no layout reads)
  for (const { wrapper, content, targetClass, cutLinkKind } of measurements) {
    setGradientClasses(wrapper, targetClass);
    applyCutLinkKind(content, cutLinkKind);
  }
}

/**
 * Batch-initialize scroll gradients for all property fields in a container.
 * Uses read-then-write pattern to avoid layout thrashing:
 * - Phase 1: Read all dimensions (forces ONE layout recalc)
 * - Phase 2: Apply all classes (no layout reads)
 *
 * Call this AFTER all cards are rendered to apply initial gradients efficiently.
 *
 * @param container - The container element with property fields
 */
export function initializeScrollGradients(container: HTMLElement): void {
  const allFields = container.querySelectorAll<HTMLElement>('.property');

  // Fields in content-hidden cards are skipped, and their cards left for the reveal to refresh
  const fields = Array.from(allFields).filter((f) => !deferIfContentHidden(f));

  initializeGradientFields(fields);
}

/**
 * Card-scoped variant — initializes gradients for specific cards only.
 * Use in appendBatch to avoid re-scanning old hidden cards in the container.
 */
export function initializeScrollGradientsForCards(cards: HTMLElement[]): void {
  if (cards.length === 0) return;

  const fields: HTMLElement[] = [];
  for (const card of cards) {
    // The same skip deferIfContentHidden makes per field, taken once per card; a card read here is caught up, so its reveal has nothing left to refresh
    if (card.classList.contains(CONTENT_HIDDEN_CLASS)) {
      staleGradientCards.add(card);
      continue;
    }
    staleGradientCards.delete(card);
    fields.push(...card.querySelectorAll<HTMLElement>('.property'));
  }

  initializeGradientFields(fields);
}

/**
 * Determines the vertical gradient class based on scroll position.
 * Returns null if not scrollable or scrolled to both ends.
 */
function getVerticalGradientClass(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number
): string | null {
  const atTop = scrollTop <= SCROLL_TOLERANCE;
  const atBottom = scrollTop + clientHeight >= scrollHeight - SCROLL_TOLERANCE;

  if (atTop && !atBottom) return 'scroll-gradient-bottom';
  if (atBottom && !atTop) return 'scroll-gradient-top';
  if (!atTop && !atBottom) return 'scroll-gradient-vertical-both';
  return null;
}

/**
 * Sets the appropriate vertical gradient class on an element.
 * Uses a separate cache from horizontal gradients.
 */
function setVerticalGradientClasses(
  element: HTMLElement,
  targetClass: string | null
): void {
  const currentClass = verticalGradientClassCache.get(element);
  if (currentClass === targetClass) return;

  verticalGradientClassCache.set(element, targetClass);
  for (const cls of VERTICAL_GRADIENT_CLASSES) {
    element.classList.toggle(cls, cls === targetClass);
  }
}

/**
 * Updates vertical scroll gradient classes for a scrollable element.
 */
export function updateVerticalScrollGradient(element: HTMLElement): void {
  if (!element.isConnected || element.clientHeight === 0) return;

  const isScrollable = element.scrollHeight > element.clientHeight;
  const targetClass = isScrollable
    ? getVerticalGradientClass(
        element.scrollTop,
        element.scrollHeight,
        element.clientHeight
      )
    : null;

  setVerticalGradientClasses(element, targetClass);
}

/**
 * Sets up vertical scroll gradient for a poster card body.
 * Attaches throttled scroll listener with cleanup via AbortSignal.
 */
export function setupVerticalScrollGradient(
  element: HTMLElement,
  signal: AbortSignal
): void {
  getOwnerWindow(element).requestAnimationFrame(() => {
    updateVerticalScrollGradient(element);
  });

  const throttledUpdate = throttleRAF(() => {
    updateVerticalScrollGradient(element);
  }, element);

  element.addEventListener('scroll', throttledUpdate, { signal });
}
