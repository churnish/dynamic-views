/**
 * Shared keyboard navigation utilities for card/Masonry views
 *
 * Focus terminology:
 * - "DOM focus": The browser's native focus (document.activeElement)
 * - "Visible focus": When _keyboardNavActive=true, showing focus ring via CSS
 *
 * A card can have DOM focus without visible focus (e.g., after mouse click).
 * Visible focus requires explicit activation via keyboard interaction.
 */

import { getOwnerWindow } from '../utils/owner-window';
import { CONTENT_HIDDEN_CLASS } from './content-visibility';
import { getViewerSourceEmbed, hasOpenViewer } from './image-viewer';

const CARD_SELECTOR = '.card';

/** Tolerance in pixels for same-column detection (handles floating point variance) */
const COLUMN_TOLERANCE = 5;

/** Weight applied to cross-axis distance in navigation calculations */
const CROSS_AXIS_WEIGHT = 0.5;

interface CardRect {
  card: HTMLElement;
  left: number;
  centerX: number;
  centerY: number;
}

/** Stored card position for virtual scrolling keyboard navigation */
export interface VirtualCardRect {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  el: HTMLElement | null;
}

/**
 * Calculate weighted distance between current position and target
 * Primary axis distance + weighted cross-axis distance
 */
function calculateDistance(primaryDist: number, crossAxisDist: number): number {
  return primaryDist + crossAxisDist * CROSS_AXIS_WEIGHT;
}

/**
 * Check if two cards are in the same column (within tolerance)
 */
function isSameColumn(leftA: number, leftB: number): boolean {
  return Math.abs(leftA - leftB) <= COLUMN_TOLERANCE;
}

/**
 * Handle arrow key navigation between cards using 2D spatial positioning.
 *
 * When `virtualRects` is provided, uses stored positions for all items
 * (including unmounted ones) instead of querying the DOM. If the target card
 * is unmounted, calls `onMountItem` to mount it before focusing.
 *
 * @param e - KeyboardEvent from keydown handler
 * @param currentCard - Currently focused card element
 * @param container - Parent container holding all cards
 * @param onNavigate - Optional callback when navigation occurs
 * @param virtualRects - Stored positions for all cards (virtual scrolling)
 * @param onMountItem - Callback to mount an unmounted card (returns mounted element)
 */
export function handleArrowNavigation(
  e: KeyboardEvent,
  currentCard: HTMLElement,
  container: HTMLElement,
  onNavigate?: (targetCard: HTMLElement, index: number) => void,
  virtualRects?: readonly VirtualCardRect[],
  onMountItem?: (index: number) => HTMLElement | null
): void {
  // Virtual scrolling path: use stored positions for all items
  if (virtualRects?.length) {
    handleVirtualArrowNavigation(
      e,
      currentCard,
      virtualRects,
      onNavigate,
      onMountItem
    );
    return;
  }

  // DOM-based path: query mounted cards
  const cards = Array.from(
    container.querySelectorAll<HTMLElement>(CARD_SELECTOR)
  );
  const currentIndex = cards.indexOf(currentCard);

  if (currentIndex === -1 || cards.length <= 1) return;

  // Batch all getBoundingClientRect calls to avoid layout thrashing
  const cardRects: CardRect[] = cards.map((card) => {
    const rect = card.getBoundingClientRect();
    return {
      card,
      left: rect.left,
      centerX: rect.left + rect.width / 2,
      centerY: rect.top + rect.height / 2,
    };
  });

  const current = cardRects[currentIndex];
  const targetIdx = findBestTargetIndex(
    e.key,
    current,
    cardRects,
    currentIndex
  );

  if (targetIdx >= 0) {
    const targetCard = cards[targetIdx];
    onNavigate?.(targetCard, targetIdx);
    targetCard.classList.remove(CONTENT_HIDDEN_CLASS);
    targetCard.focus();
    targetCard.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

/** Find index of best navigation target from a list of positional rects */
function findBestTargetIndex(
  key: string,
  current: { left: number; centerX: number; centerY: number },
  candidates: { left: number; centerX: number; centerY: number }[],
  currentIndex: number
): number {
  let bestIndex = -1;
  let minDistance = Infinity;

  for (let i = 0; i < candidates.length; i++) {
    if (i === currentIndex) continue;

    const candidate = candidates[i];
    let isValid = false;
    let distance = 0;

    switch (key) {
      case 'ArrowDown':
        if (
          candidate.centerY > current.centerY &&
          isSameColumn(candidate.left, current.left)
        ) {
          distance = calculateDistance(
            candidate.centerY - current.centerY,
            Math.abs(candidate.centerX - current.centerX)
          );
          isValid = true;
        }
        break;

      case 'ArrowUp':
        if (
          candidate.centerY < current.centerY &&
          isSameColumn(candidate.left, current.left)
        ) {
          distance = calculateDistance(
            current.centerY - candidate.centerY,
            Math.abs(candidate.centerX - current.centerX)
          );
          isValid = true;
        }
        break;

      case 'ArrowRight':
        if (candidate.centerX > current.centerX) {
          distance = calculateDistance(
            candidate.centerX - current.centerX,
            Math.abs(candidate.centerY - current.centerY)
          );
          isValid = true;
        }
        break;

      case 'ArrowLeft':
        if (candidate.centerX < current.centerX) {
          distance = calculateDistance(
            current.centerX - candidate.centerX,
            Math.abs(candidate.centerY - current.centerY)
          );
          isValid = true;
        }
        break;
    }

    if (isValid && distance < minDistance) {
      minDistance = distance;
      bestIndex = i;
    }
  }

  return bestIndex;
}

/** Arrow navigation using stored virtual positions (works with unmounted cards) */
function handleVirtualArrowNavigation(
  e: KeyboardEvent,
  currentCard: HTMLElement,
  virtualRects: readonly VirtualCardRect[],
  onNavigate?: (targetCard: HTMLElement, index: number) => void,
  onMountItem?: (index: number) => HTMLElement | null
): void {
  // Find current card in virtual rects
  const currentIdx = virtualRects.findIndex((r) => r.el === currentCard);
  if (currentIdx === -1 || virtualRects.length <= 1) return;

  // Build card rects from stored positions (container-relative coordinates)
  const rects = virtualRects.map((r) => ({
    left: r.x,
    centerX: r.x + r.width / 2,
    centerY: r.y + r.height / 2,
  }));

  const current = rects[currentIdx];
  const targetIdx = findBestTargetIndex(e.key, current, rects, currentIdx);
  if (targetIdx < 0) return;

  const targetVirt = virtualRects[targetIdx];

  // Mount if unmounted
  let targetEl = targetVirt.el;
  if (!targetEl && onMountItem) {
    targetEl = onMountItem(targetVirt.index);
  }
  if (!targetEl) return;

  onNavigate?.(targetEl, targetVirt.index);
  targetEl.classList.remove(CONTENT_HIDDEN_CLASS);
  targetEl.focus();
  targetEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/**
 * Check if a key is an arrow key
 */
export function isArrowKey(key: string): boolean {
  return ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key);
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
  return !!doc.querySelector('.modal-container');
}

/** Check if image viewer should block keyboard navigation for a container. */
export function isImageViewerBlockingNav(
  container: HTMLElement | null
): boolean {
  // O(1) module state before a document-wide query: this runs on every arrow
  // keypress, once per open card view, and no viewer open is the common case
  if (!hasOpenViewer()) return false;
  const doc = container?.ownerDocument ?? document;
  // A closing clone stays mounted, and keeps `.is-zoomed`, for the length of its
  // close animation — but its keys are already gone, so it must not keep
  // blocking card navigation for those frames
  const viewer = doc.querySelector(
    '.dynamic-views-image-embed.is-zoomed:not([data-closing])'
  );
  if (!viewer) return false;
  // Fullscreen viewer → block all nav
  if (!viewer.classList.contains('dynamic-views-viewer-constrained'))
    return true;
  // Constrained viewer → block only if original embed is in the same view
  const originalEmbed = getViewerSourceEmbed(viewer);
  if (!originalEmbed || !container) return false;
  return container.contains(originalEmbed);
}

/**
 * Container element with focus management properties
 *
 * @property _keyboardNavActive - When true, shows focus ring on focused card.
 *   Set true on keyboard activation, false on mouse click, Escape, or focusout.
 * @property _intentionalFocus - Guards against focus event handlers rejecting
 *   programmatic focus changes. Set true before focus(), cleared on next frame.
 * @property _focusCleanup - Cleanup function for focusout listener, used to
 *   prevent duplicate handler registration on re-initialization.
 */
export interface FocusManagedContainer extends HTMLElement {
  _keyboardNavActive?: boolean;
  _intentionalFocus?: boolean;
  _focusCleanup?: () => void;
}

/**
 * Initialize focus management on a container element.
 * Sets up focusout handler and initializes state.
 * Call this when container is created/re-created.
 * @returns Cleanup function to remove handlers
 */
/** Class mirroring `_keyboardNavActive` so CSS can see it.
 *  The focus ring cannot key on `:focus-visible`: WebKit does not carry that
 *  state across a script-driven `focus()`, so arrow navigation — which is
 *  nothing but script-driven focus — drew no ring on iPadOS at all, except on
 *  cards at a grid edge where the arrow found no neighbour and focus never
 *  moved. Chromium carries it, which is why desktop looked correct. */
const KEYBOARD_NAV_CLASS = 'dynamic-views-keyboard-nav';

/** Single writer for keyboard-nav visibility: the property drives JS decisions,
 *  the class drives the ring, and they must never disagree. */
export function setKeyboardNavActive(
  container: HTMLElement | null,
  active: boolean
): void {
  if (!container) return;
  (container as FocusManagedContainer)._keyboardNavActive = active;
  container.classList.toggle(KEYBOARD_NAV_CLASS, active);
}

export function initializeContainerFocus(container: HTMLElement): () => void {
  const el = container as FocusManagedContainer;

  // Skip if already initialized (avoid duplicate handlers)
  if (el._focusCleanup) {
    return el._focusCleanup;
  }

  // Initialize focus state
  setKeyboardNavActive(el, false);
  el._intentionalFocus = false;

  // Reset keyboard nav mode when focus leaves all cards
  const handleFocusout = (e: FocusEvent) => {
    const relatedTarget = e.relatedTarget as HTMLElement | null;
    // Only reset if focus is leaving to something that's not a card
    // Use optional chaining for defensive access to classList
    if (!relatedTarget?.classList?.contains('card')) {
      setKeyboardNavActive(el, false);
    }
  };

  // Tab-focus is the one keyboard path that does not go through an arrow key,
  // so it needs its own activation. :focus-visible is used as an INPUT here,
  // never as the ring's selector — as a selector it also fires for the focus
  // that lands on a card when an image viewer is dismissed with Escape, which
  // is a genuine key press the user did not aim at the card.
  const handleFocusin = (e: FocusEvent) => {
    const card = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(
      '.card'
    );
    if (!card) return;
    if (card.dataset.viewerDismissing) return;
    try {
      if (!card.matches(':focus-visible')) return;
    } catch {
      return;
    }
    setKeyboardNavActive(el, true);
  };

  container.addEventListener('focusin', handleFocusin);
  container.addEventListener('focusout', handleFocusout);

  // Store and return cleanup function
  el._focusCleanup = () => {
    container.removeEventListener('focusin', handleFocusin);
    container.removeEventListener('focusout', handleFocusout);
    delete el._focusCleanup;
  };

  return el._focusCleanup;
}

/**
 * Setup keyboard navigation for hover-to-start pattern.
 * Handles the initial activation of visible focus from arrow keys.
 *
 * Priority order:
 * 1. If any card is visibly focused, defer to that card's keydown handler
 * 2. If hovering over a card, visibly focus that card
 * 3. If a card has DOM focus (but not visible), activate visible focus
 * 4. Otherwise, do nothing (let arrow keys scroll the page, etc.)
 *
 * Uses capture phase to intercept before individual card handlers.
 * @returns Cleanup function to remove event listener
 */
export function setupHoverKeyboardNavigation(
  getHoveredCard: () => HTMLElement | null,
  getContainerRef: () => FocusManagedContainer | null,
  setFocusableIndex: (index: number) => void
): { cleanup: () => void; reattach: () => void } {
  const handleKeydown = (e: KeyboardEvent) => {
    // Cheapest test first: this listener is document-level and capture-phase,
    // one instance per open card view, so it sees every keystroke in the
    // window — including typing in an editor in another pane
    if (!isArrowKey(e.key)) return;

    const containerRef = getContainerRef();
    const doc = containerRef?.ownerDocument ?? document;
    if (isImageViewerBlockingNav(containerRef)) return;
    if (isModalOpen(doc)) return;

    const hoveredCard = getHoveredCard();
    const activeEl = doc.activeElement as HTMLElement | null;
    const isCardFocused = activeEl?.classList.contains('card');

    // Check the DOM-focused card's container for visible focus state
    const focusedCardContainer = activeEl?.closest(
      '.dynamic-views-masonry, .dynamic-views-grid'
    ) as (HTMLElement & { _keyboardNavActive?: boolean }) | null;
    const isVisiblyFocused =
      focusedCardContainer?._keyboardNavActive && isCardFocused;

    // Case 1: Any card is visibly focused → let card's keydown handler navigate
    // Return early so the card's handler (in card-renderer/shared-renderer)
    // can call handleArrowNavigation() to move focus to an adjacent card
    if (isVisiblyFocused) return;

    // Case 2: Hovering over a card → visibly focus that card
    // Hover takes priority because user's cursor indicates intent
    if (hoveredCard?.isConnected) {
      e.preventDefault();
      e.stopImmediatePropagation();

      const container = getContainerRef();

      if (container?.isConnected) {
        container._intentionalFocus = true;
        setKeyboardNavActive(container, true);
      }

      hoveredCard.focus();

      if (container?.isConnected) {
        const allCards = container.querySelectorAll('.card');
        const index = Array.from(allCards).indexOf(hoveredCard);
        if (index >= 0) {
          setFocusableIndex(index);
        }
        // Capture container reference to prevent stale closure
        const containerSnapshot = container;
        getOwnerWindow(containerSnapshot).requestAnimationFrame(() => {
          if (containerSnapshot?.isConnected) {
            containerSnapshot._intentionalFocus = false;
          }
        });
      }
      return;
    }

    // Case 3: Not hovering but card has DOM focus → activate visible focus
    // and let the event propagate to the card's keydown handler for navigation.
    // Do NOT call preventDefault/stopImmediatePropagation — the card's own
    // keydown handler must receive this event to perform arrow navigation.
    // Only activate for cards in OUR container — when multiple views exist,
    // each registers this handler, and we must not activate focus cross-view.
    if (
      isCardFocused &&
      focusedCardContainer &&
      focusedCardContainer === getContainerRef()
    ) {
      setKeyboardNavActive(focusedCardContainer, true);
    }

    // Case 4: Not hovering and no card has DOM focus → do nothing
  };

  // Deferred attach — container ref is null at init for all 3 call sites.
  // Polls until mounted, then binds to the correct document (popout-safe).
  let listenerDoc: Document | null = null;
  let timeoutId: number | null = null;

  const attach = () => {
    const doc = getContainerRef()?.ownerDocument ?? document;
    if (listenerDoc === doc) return; // Already on correct document
    if (listenerDoc)
      listenerDoc.removeEventListener('keydown', handleKeydown, {
        capture: true,
      });
    doc.addEventListener('keydown', handleKeydown, { capture: true });
    listenerDoc = doc;
  };

  // Polls until the container mounts (typically <1 frame). Cleanup
  // cancels the timeout if the view is destroyed before mount.
  const waitForContainer = () => {
    if (getContainerRef()) {
      attach();
    } else {
      timeoutId = window.setTimeout(waitForContainer, 0);
    }
  };
  waitForContainer();

  return {
    cleanup: () => {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (listenerDoc)
        listenerDoc.removeEventListener('keydown', handleKeydown, {
          capture: true,
        });
    },
    reattach: attach,
  };
}
