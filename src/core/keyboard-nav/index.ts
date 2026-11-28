/** Keyboard navigation for the card views: arrow navigation between cards, hover-to-start activation, and the guards that leave a press to a modal or the image viewer. Re-exports what the views and the card renderer use from the folder's other modules. */

import { isEditableKeyTarget } from '../../utils/editable-target';
import { CONTENT_HIDDEN_CLASS } from '../content-visibility';
import { hasOpenViewer } from '../image-viewer';
import {
  clipPosterStaticOverflowBatch,
  hasStalePosterClip,
  isClippablePosterCard,
} from '../poster';
import {
  hasStaleScrollGradients,
  initializeScrollGradientsForCards,
} from '../scroll-gradient';
import {
  isOutsideScrollPort,
  isRevealInFlight,
  planCardReveal,
  revealCard,
} from './card-reveal';
import { isKeyboardNavActive, setKeyboardNavActive } from './focus-state';
import {
  findNavigationTarget,
  isArrowKey,
  type VirtualCardRect,
} from './nav-target';
import { CARD_CLASS } from './selectors';

export { revealIfClipped } from './card-reveal';
export {
  findNearestIndex,
  resolveEmptiedGroupSuccessor,
  resolveSuccessorIndex,
} from './delete-successor';
export {
  holdKeyboardNavAcrossDelete,
  holdsFocus,
  initializeContainerFocus,
  isKeyboardNavActive,
  lapseKeyboardNavHold,
  releaseKeyboardNavHold,
  setCardRingHeld,
  setKeyboardNavActive,
} from './focus-state';
export {
  isArrowKey,
  toVirtualCardRect,
  type VirtualCardRect,
} from './nav-target';

const MASONRY_VIEW_SELECTOR = '.dynamic-views-masonry';
/** Either card view's container, the element focus-state keeps keyboard-nav state for. */
const CARD_VIEW_CONTAINER_SELECTOR = `${MASONRY_VIEW_SELECTOR}, .dynamic-views-grid`;
const MODAL_CONTAINER_SELECTOR = '.modal-container';
const OPEN_IMAGE_VIEWER_SELECTOR =
  '.dynamic-views-image-embed.is-zoomed:not([data-closing])';

/**
 * Handle arrow key navigation between cards using 2D spatial positioning.
 *
 * Navigates the view's stored positions for every card, mounted or not, rather
 * than querying the DOM. If the target card is unmounted, calls `onMountItem`
 * to mount it before focusing.
 *
 * @param e - KeyboardEvent from keydown handler
 * @param currentCard - Currently focused card element
 * @param onNavigate - Callback when navigation occurs, before the target takes focus
 * @param virtualRects - Stored positions for all cards, from the view's getVirtualRects
 * @param onMountItem - Callback to mount an unmounted card (returns mounted element)
 */
export function handleArrowNavigation(
  e: KeyboardEvent,
  currentCard: HTMLElement,
  onNavigate: (targetCard: HTMLElement, index: number) => void,
  virtualRects: readonly VirtualCardRect[],
  onMountItem: (index: number) => HTMLElement | null
): void {
  if (virtualRects.length <= 1) return;
  const currentIndex = virtualRects.findIndex((r) => r.el === currentCard);
  if (currentIndex === -1) return;

  const targetIndex = findNavigationTarget(
    e.key,
    virtualRects[currentIndex],
    virtualRects,
    currentIndex,
    hasRowLayout(currentCard)
  );
  if (targetIndex < 0) return;

  const target = virtualRects[targetIndex];
  const targetEl = target.el ?? onMountItem(target.index);
  if (!targetEl) return;

  const plan = planCardReveal(targetEl, e.key);
  // Un-hide before the callback, never after: under content-visibility: hidden
  // the card measures clientWidth 0, so any measurement the callback runs finds
  // nothing to measure.
  unhideFocusTarget(targetEl);
  onNavigate(targetEl, target.index);
  targetEl.focus({ preventScroll: true });
  revealCard(targetEl, plan, e.repeat);
}

/** Show a card that focus is about to land on, and catch up the passes that skipped it while it was content-hidden. Every path that moves focus onto a card (arrow navigation, the delete restore, the redraw restore) goes through here: the views' own un-hide pass catches up only the cards it un-hides itself, so a card un-hidden anywhere else kept stale row fades and an unclipped poster. */
export function unhideFocusTarget(card: HTMLElement): void {
  card.classList.remove(CONTENT_HIDDEN_CLASS);
  if (hasStaleScrollGradients(card)) {
    initializeScrollGradientsForCards([card]);
  }
  // After the row fades, as the views' reveals order it. Only while still clippable: the view can leave static mode while a card is hidden.
  if (hasStalePosterClip(card) && isClippablePosterCard(card)) {
    clipPosterStaticOverflowBatch([card]);
  }
}

/**
 * Whether the card's layout has genuine ROWS, which decides if vertical
 * navigation may leave its column.
 *
 * Grid does: every card belongs to a row, and the row below is the next thing
 * in reading order, so Down must fall back to it when the column itself ends —
 * without that fallback Down is a dead key over a partial last row (#329).
 *
 * Masonry does not. Its columns are independent streams of differing height, so
 * a card "below" in another column is a sideways jump that merely happens to sit
 * lower, and Down-then-Up does not return to where it started. There, the bottom
 * of a column is the end of the line; the rest is reached with Left/Right first.
 */
function hasRowLayout(card: HTMLElement): boolean {
  return !card.closest(MASONRY_VIEW_SELECTOR);
}

/**
 * True when a modal is open in this document, so arrow keys belong to it.
 *
 * A plain `Modal` registers nothing for arrows, so Obsidian does not stop
 * propagation (`Keymap.onKeyEvent`, app.js:59570-59571, only fires on a literal
 * `false`) and this capture-phase listener would otherwise focus a card sitting
 * behind the modal. Suggest-type modals are already immune — `Suggest.moveUp`
 * and `Suggest.moveDown` return `false` (app.js:64096-64103), so the event
 * never reaches here.
 *
 * A DOM-presence test is sound for arrows, unlike for Escape: nothing detaches
 * `.modal-container` during an arrow dispatch, whereas `Modal.close` detaches it
 * synchronously on Escape before any document listener runs — which is why the
 * image viewer had to move onto Obsidian's keymap stack instead.
 *
 * Line numbers read against Obsidian 1.13.6; re-resolve by symbol.
 */
function isModalOpen(doc: Document): boolean {
  return !!doc.querySelector(MODAL_CONTAINER_SELECTOR);
}

/** Check if image viewer should block keyboard navigation for a container. */
export function isImageViewerBlockingNav(
  container: HTMLElement | null
): boolean {
  // O(1) module state before a document-wide query: this runs on every arrow
  // keypress, once per open Grid or Masonry view, and no image viewer open is the common case
  if (!hasOpenViewer()) return false;
  const doc = container?.ownerDocument ?? document;
  // A closing clone stays mounted, and keeps `.is-zoomed`, for the length of its
  // close animation — but its keys are already gone, so it must not keep
  // blocking card navigation for those frames.
  // Any open image viewer blocks every view in its document: it covers the whole
  // window, so no card behind it is reachable whichever view owns it.
  return !!doc.querySelector(OPEN_IMAGE_VIEWER_SELECTOR);
}

/**
 * Setup keyboard navigation for hover-to-start pattern.
 * Handles the initial activation of visible focus from arrow keys.
 *
 * Priority order:
 * 1. If any card is visibly focused, defer to that card's keydown handler —
 *    unless its ring lies wholly outside its scroll pane with no reveal of it
 *    still in flight, and another card holds hover intent: that card then takes
 *    the press as in 2
 * 2. If hovering over a card, visibly focus that card
 * 3. If a card has DOM focus (but not visible), activate visible focus
 * 4. Otherwise, do nothing (let arrow keys scroll the page, etc.)
 *
 * Uses capture phase to intercept before individual card handlers.
 * @returns `cleanup` to remove the event listener, and `reattach` — call once the container exists and again after the view changes document; idempotent.
 */
export function setupHoverKeyboardNavigation(
  getHoveredCard: () => HTMLElement | null,
  getContainerRef: () => HTMLElement | null,
  /** Runs for the press that STARTS navigation from a hovered card. That press is
   *  swallowed here, so the card's own keydown branch — which handles the preview
   *  for every later press — never sees it. */
  onNavigationStart?: (e: KeyboardEvent, cardEl: HTMLElement) => void
): { cleanup: () => void; reattach: () => void } {
  const handleKeydown = (e: KeyboardEvent) => {
    // Cheapest test first: this listener is document-level and capture-phase,
    // one instance per open Grid or Masonry view, so it sees every keystroke in the
    // window — including typing in an editor in another pane
    if (!isArrowKey(e.key)) return;

    const containerRef = getContainerRef();
    const doc = containerRef?.ownerDocument ?? document;
    const hoveredCard = getHoveredCard();
    const activeEl = doc.activeElement as HTMLElement | null;
    const focusedCard = activeEl?.classList.contains(CARD_CLASS)
      ? activeEl
      : null;

    // Case 4: Not hovering and no card has DOM focus → do nothing. Settled before the guards below, which query the document, because it is the common case for an arrow pressed anywhere else in the window.
    if (!hoveredCard?.isConnected && !focusedCard) return;
    // An arrow typed into an editor or input belongs to it, even while a card holds hover intent
    if (isEditableKeyTarget(e.target)) return;
    if (isImageViewerBlockingNav(containerRef)) return;
    if (isModalOpen(doc)) return;

    // Check the DOM-focused card's container for visible focus state
    const focusedCardContainer =
      focusedCard?.closest<HTMLElement>(CARD_VIEW_CONTAINER_SELECTOR) ?? null;
    const isVisiblyFocused = isKeyboardNavActive(focusedCardContainer);

    // Case 1: Any card is visibly focused → let card's keydown handler navigate
    // Return early so the card's handler (in shared-renderer) can call
    // handleArrowNavigation() to move focus to an adjacent card
    // Except when the ring has left the pane and a card here holds hover intent: the pointer then marks where the user is, and navigating from the unseen card scrolled the pane away from it — measured, from 3000 back to 266. A ring still partly in view keeps navigating, and so does one whose reveal is still in flight: a quick press lands while the previous press's scroll is still bringing the ring in, so only a user scroll can leave it unseen.
    const hoverTakesOverUnseenRing =
      focusedCard !== null &&
      isVisiblyFocused &&
      !!hoveredCard?.isConnected &&
      hoveredCard !== focusedCard &&
      !isRevealInFlight(focusedCard) &&
      isOutsideScrollPort(focusedCard);
    if (isVisiblyFocused && !hoverTakesOverUnseenRing) return;

    // Case 2: Hovering over a card → visibly focus that card
    // Hover takes priority because user's cursor indicates intent
    if (hoveredCard?.isConnected) {
      e.preventDefault();
      e.stopImmediatePropagation();
      onNavigationStart?.(e, hoveredCard);

      if (containerRef?.isConnected) {
        setKeyboardNavActive(containerRef, true);
      }

      // The roving tabindex follows from the card's own focus listener, which reports its item index; a count of mounted cards would misnumber every card past an unmounted one
      hoveredCard.focus();
      return;
    }

    // Case 3: Not hovering but card has DOM focus → activate visible focus
    // and let the event propagate to the card's keydown handler for navigation.
    // Do NOT call preventDefault/stopImmediatePropagation — the card's own
    // keydown handler must receive this event to perform arrow navigation.
    // Only activate for cards in OUR container — when multiple views exist,
    // each registers this handler, and we must not activate focus cross-view.
    if (focusedCardContainer && focusedCardContainer === containerRef) {
      setKeyboardNavActive(focusedCardContainer, true);
    }
  };

  // Binds to the container's own document (popout-safe), and only once the container exists: the view calls reattach() when it creates it. Never poll for it — a view Bases feeds no data never renders, and a zero-delay poll spun ~210 times a second for as long as such a view stayed loaded.
  let listenerDoc: Document | null = null;

  const attach = () => {
    const doc = getContainerRef()?.ownerDocument;
    if (!doc || listenerDoc === doc) return;
    if (listenerDoc)
      listenerDoc.removeEventListener('keydown', handleKeydown, {
        capture: true,
      });
    doc.addEventListener('keydown', handleKeydown, { capture: true });
    listenerDoc = doc;
  };
  attach();

  return {
    cleanup: () => {
      if (listenerDoc)
        listenerDoc.removeEventListener('keydown', handleKeydown, {
          capture: true,
        });
    },
    reattach: attach,
  };
}
