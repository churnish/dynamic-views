/** Keyboard navigation for the card views: arrow navigation between cards, hover-to-start activation, and the guards that leave a press to a modal or the image viewer. Re-exports what the views and the card renderer use from the folder's other modules. */

import { GRID_CONTAINER_CLASS, MASONRY_CONTAINER_CLASS } from '../../constants';
import { isEditableKeyTarget } from '../../utils/editable-target';
import { hasOpenViewer } from '../image-viewer';
import {
  isOutsideScrollPort,
  isRevealInFlight,
  planCardReveal,
  revealCard,
  revealIfClipped,
  type SmoothScrollReport,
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
  writeVirtualCardRect,
  type VirtualCardRect,
} from './nav-target';

/** Grid's or Masonry's card container, the element focus-state keeps keyboard-nav state for. */
const CARD_VIEW_CONTAINER_SELECTOR = `.${MASONRY_CONTAINER_CLASS}, .${GRID_CONTAINER_CLASS}`;
const MODAL_CONTAINER_SELECTOR = '.modal-container';
const OPEN_IMAGE_VIEWER_SELECTOR =
  '.dynamic-views-image-embed.is-zoomed:not([data-closing])';

/** What Grid or Masonry supplies to one arrow press. */
export interface ArrowNavigationInputs {
  /** Stored positions for every card, mounted or not, from the view's getVirtualRects. */
  virtualRects: readonly VirtualCardRect[];
  /** The focused card's position in `virtualRects`, which the card's own index already gives, so a press never scans the array for it. */
  currentIndex: number;
  /**
   * Whether the layout has genuine ROWS, which decides if vertical navigation may leave its column. A fact about the view, so the view states it rather than core reading it back off a container class.
   *
   * Grid does: every card belongs to a row, and the row below is the next thing in reading order, so Down must fall back to it when the column itself ends — without that fallback Down is a dead key over a partial last row (#329).
   *
   * Masonry does not. Its columns are independent streams of differing height, so a card "below" in another column is a sideways jump that merely happens to sit lower, and Down-then-Up does not return to where it started. There, the bottom of a column is the end of the line; the rest is reached with Left/Right first.
   */
  rowLayout: boolean;
  /** The view's own scroller, the only port the reveal may scroll to the very top for the view's top row. */
  viewScroller: HTMLElement | null;
  /** Mounts an unmounted card, returning its element. */
  onMountItem: (index: number) => HTMLElement | null;
  /** Shows the target if it is content-hidden and catches up the passes it skipped while hidden: the view's own un-hide, which every path that moves focus onto a card goes through. */
  unhide: (card: HTMLElement) => void;
  /** Told of each smooth scroll the press's reveal issues, with the scroller it moves, so the view holds the compensating writes that would cancel it. */
  onSmoothScroll: SmoothScrollReport;
}

/**
 * Handle arrow key navigation between cards using 2D spatial positioning.
 *
 * Navigates the view's stored positions for every card, mounted or not, rather than querying the DOM. If the target card is unmounted, calls `onMountItem` to mount it before focusing. Every target is un-hidden through `unhide` before `onNavigate` runs.
 *
 * @param e - KeyboardEvent from keydown handler
 * @param onNavigate - Callback when navigation occurs, before the target takes focus
 * @param view - What the view supplies to the press: its rects, the focused card's index in them, its layout, its scroller, its mount and un-hide, and its smooth-scroll report
 */
export function handleArrowNavigation(
  e: KeyboardEvent,
  onNavigate: (targetCard: HTMLElement, index: number) => void,
  view: ArrowNavigationInputs
): void {
  const { virtualRects, currentIndex } = view;
  if (virtualRects.length <= 1) return;
  const current = virtualRects[currentIndex];
  if (!current) return;

  const targetIndex = findNavigationTarget(
    e.key,
    current,
    virtualRects,
    currentIndex,
    view.rowLayout
  );
  if (targetIndex < 0) return;

  const target = virtualRects[targetIndex];
  const targetEl = target.el ?? view.onMountItem(target.index);
  if (!targetEl) return;

  const plan = planCardReveal(targetEl, e.key, view.viewScroller);
  // Un-hide before the callback, never after: under content-visibility: hidden the card measures clientWidth 0, so any measurement the callback runs finds nothing to measure.
  view.unhide(targetEl);
  onNavigate(targetEl, target.index);
  targetEl.focus({ preventScroll: true });
  revealCard(targetEl, plan, e.repeat, view.onSmoothScroll);
}

/**
 * True when a modal is open in this document, so arrow keys belong to it.
 *
 * A plain `Modal` registers nothing for arrows, so Obsidian does not stop propagation (it stops a key only when a scope handler returns a literal `false`) and this capture-phase listener would otherwise focus a card sitting behind the modal. Suggest-type modals are already immune — their arrow keys are stopped before they reach here.
 *
 * A DOM-presence test is sound for arrows, unlike for Escape: nothing detaches `.modal-container` during an arrow dispatch, whereas Escape closes the modal and detaches it synchronously before any document listener runs — which is why the image viewer runs on Obsidian's keymap stack instead.
 *
 * Observed in Obsidian 1.13.6.
 */
function isModalOpen(doc: Document): boolean {
  return !!doc.querySelector(MODAL_CONTAINER_SELECTOR);
}

/** Check if image viewer should block keyboard navigation for a container. */
export function isImageViewerBlockingNav(
  container: HTMLElement | null
): boolean {
  // O(1) module state before a document-wide query: this runs on every arrow keypress, once per open Grid or Masonry view, and no image viewer open is the common case
  if (!hasOpenViewer()) return false;
  const doc = container?.ownerDocument ?? document;
  // A closing clone stays mounted, and keeps `.is-zoomed`, for the length of its close animation — but its keys are already gone, so it must not keep blocking card navigation for those frames.
  // Any open image viewer blocks every view in its document: it covers the whole window, so no card behind it is reachable whichever view owns it.
  return !!doc.querySelector(OPEN_IMAGE_VIEWER_SELECTOR);
}

/**
 * Setup keyboard navigation for hover-to-start pattern. Handles the initial activation of visible focus from arrow keys.
 *
 * Priority order:
 * 1. If any card is visibly focused, defer to that card's keydown handler — unless its ring lies wholly outside its scroll pane with no reveal of it still in flight, and another card holds hover intent: that card then takes the press as in 2
 * 2. If hovering over a card, visibly focus that card and bring it into view
 * 3. If a card has DOM focus but no ring, leave the press to that card's keydown handler, which switches its ring on
 * 4. Otherwise, do nothing (let arrow keys scroll the page, etc.)
 *
 * Uses capture phase to intercept before individual card handlers.
 * @returns `cleanup` to remove the event listener, and `reattach` — call once the container exists and again after the view changes document; idempotent.
 */
export function setupHoverKeyboardNavigation(
  getHoveredCard: () => HTMLElement | null,
  getContainerRef: () => HTMLElement | null,
  /** Runs for the press that STARTS navigation from a hovered card. That press is swallowed here, so the card's own keydown branch — which handles the preview for every later press — never sees it. */
  onNavigationStart: (e: KeyboardEvent, cardEl: HTMLElement) => void,
  /** The view's scroller, smooth-scroll report and un-hide, for the hovered card the press focuses, as an arrow press takes them. */
  reveal: Pick<
    ArrowNavigationInputs,
    'viewScroller' | 'onSmoothScroll' | 'unhide'
  >
): { cleanup: () => void; reattach: () => void } {
  const handleKeydown = (e: KeyboardEvent) => {
    // Cheapest test first: this listener is document-level and capture-phase, one instance per open Grid or Masonry view, so it sees every keystroke in the window — including typing in an editor in another pane
    if (!isArrowKey(e.key)) return;

    // Cases 3 and 4: with no card holding hover intent, the press is the focused card's own, or nobody's. Settled before the guards below, which query the document, because it is the common case for an arrow pressed anywhere else in the window. Case 3's ring is switched on by the card's own handler, never here: a ring this listener switched on made another view's listener, when attached later, refuse its hovered card the press.
    const hoveredCard = getHoveredCard();
    if (!hoveredCard?.isConnected) return;

    const containerRef = getContainerRef();
    const doc = containerRef?.ownerDocument ?? document;
    const activeEl = doc.activeElement as HTMLElement | null;
    const focusedCard = activeEl?.classList.contains(CARD_CLASS)
      ? activeEl
      : null;

    // Check the DOM-focused card's container for visible focus state
    const focusedCardContainer =
      focusedCard?.closest<HTMLElement>(CARD_VIEW_CONTAINER_SELECTOR) ?? null;
    const isVisiblyFocused = isKeyboardNavActive(focusedCardContainer);

    // Case 1: Any card is visibly focused → return early so the card's handler (in shared-renderer) can call handleArrowNavigation() to move focus to an adjacent card. Settled before the guards below as well: it is the common case during navigation, the card's handler consults none of them, and the modal guard walks the whole document.
    // Except when the ring has left the pane and a card here holds hover intent: the pointer then marks where the user is, and navigating from the unseen card scrolled the pane away from it — measured, from 3000 back to 266. A ring still partly in view keeps navigating, and so does one whose reveal is still in flight: a quick press lands while the previous press's scroll is still bringing the ring in, so only a user scroll can leave it unseen.
    const hoverMayTakeOverRing =
      focusedCard !== null &&
      isVisiblyFocused &&
      hoveredCard !== focusedCard &&
      !isRevealInFlight(focusedCard);
    if (isVisiblyFocused && !hoverMayTakeOverRing) return;

    // An arrow typed into an editor or input belongs to it, even while a card holds hover intent
    if (isEditableKeyTarget(e.target)) return;
    if (isImageViewerBlockingNav(containerRef)) return;
    if (isModalOpen(doc)) return;
    // A layout read, so taken only once every cheaper test has let the press through
    if (
      hoverMayTakeOverRing &&
      !isOutsideScrollPort(focusedCard, reveal.viewScroller)
    ) {
      return;
    }

    // Case 2: Hovering over a card → visibly focus that card. Hover takes priority because user's cursor indicates intent
    e.preventDefault();
    e.stopImmediatePropagation();
    onNavigationStart(e, hoveredCard);
    // Un-hidden before the ring and focus, as every other focus move onto a card is
    reveal.unhide(hoveredCard);
    setKeyboardNavActive(containerRef, true);
    // The card's own focus listener moves the roving tab stop and records its note
    hoveredCard.focus({ preventScroll: true });
    // Revealed by position, as every other focus move onto a card is, rather than by the browser's focus scroll, which centers a card the pane cuts
    revealIfClipped(hoveredCard, reveal.viewScroller, {
      onSmoothScroll: reveal.onSmoothScroll,
    });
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
