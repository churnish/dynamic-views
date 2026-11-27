/**
 * Per-container keyboard navigation state for the card views: whether the ring shows, its fade, the delete hold, and the focus listeners that switch it on and off.
 *
 * Focus terminology:
 * - "DOM focus": The browser's native focus (document.activeElement)
 * - "Visible focus": When isKeyboardNavActive(container) is true, showing focus ring via CSS
 *
 * A card can have DOM focus without visible focus (e.g., after mouse click).
 * Visible focus requires explicit activation via keyboard interaction.
 */

import { parseCssTimeMs } from '../../utils/css-time';
import { getOwnerWindow } from '../../utils/owner-window';
import { cancelPendingRevealWithin } from './card-reveal';
import { CARD_CLASS, CARD_SELECTOR } from './selectors';

/** A card view container's focus management state. */
interface ContainerFocusState {
  /** When true, shows focus ring on focused card. Set true on keyboard activation, false on mouse click, Escape, or focusout. */
  active: boolean;
  /** Cleanup function for the focus listeners, used to prevent duplicate handler registration on re-initialization. */
  focusCleanup?: () => void;
  /** Closes the window in which the ring may animate in. */
  ringFadeTimer?: number;
  /** True while a delete is in flight, which suppresses the focusout reset. See holdKeyboardNavAcrossDelete. */
  deleteHold: boolean;
  /** Ceiling on a completed delete's hold. See lapseKeyboardNavHold. */
  deleteHoldTimer?: number;
}

/** Kept beside the container rather than as expando properties on it, so the state is typed without widening HTMLElement and lives exactly as long as its container. */
const containerFocusStates = new WeakMap<HTMLElement, ContainerFocusState>();

/** `container`'s state, created on first use. */
function focusStateOf(container: HTMLElement): ContainerFocusState {
  let state = containerFocusStates.get(container);
  if (!state) {
    state = { active: false, deleteHold: false };
    containerFocusStates.set(container, state);
  }
  return state;
}

/** Whether `container`'s keyboard focus ring is showing. */
export function isKeyboardNavActive(container: HTMLElement | null): boolean {
  return !!container && containerFocusStates.get(container)?.active === true;
}

/** Whether a delete's hold is suppressing `container`'s focusout reset, and whether a completed delete's ceiling is running on it. Production code reads the hold only through the focusout handler; this exists for the suites that pin its lifecycle. */
export function readKeyboardNavHold(container: HTMLElement): {
  held: boolean;
  ceilingArmed: boolean;
} {
  const state = containerFocusStates.get(container);
  return {
    held: state?.deleteHold === true,
    ceilingArmed: state?.deleteHoldTimer !== undefined,
  };
}

/** Class mirroring the container's active state so CSS can see it.
 *  The focus ring cannot key on `:focus-visible`: WebKit does not carry that
 *  state across a script-driven `focus()`, so arrow navigation — which is
 *  nothing but script-driven focus — drew no ring on iPadOS at all, except on
 *  cards at a grid edge where the arrow found no neighbor and focus never
 *  moved. Chromium carries it, which is why desktop looked correct. */
const KEYBOARD_NAV_CLASS = 'dynamic-views-keyboard-nav';

/** Marks the window in which the ring is allowed to animate. The ring and the
 *  card border share one box-shadow on `.card::after`, so the CSS cannot give
 *  them separate timings — it suppresses the shared transition for as long as
 *  navigation is running, and this class lifts the suppression for the fade IN.
 *  The fade OUT needs no marker: deactivation removes KEYBOARD_NAV_CLASS, which
 *  stops the suppressing rule matching at all. */
const RING_FADE_CLASS = 'dynamic-views-keyboard-nav-fading';

/** Fallback for the fade window when the duration custom property is missing or
 *  unparseable — the same 140ms the stylesheet falls back to. */
const RING_FADE_FALLBACK_MS = 140;

/** Ceiling on a completed delete's hold, in case its render never replaces the container. Counted from the prompt settling, never from the keypress: Obsidian can follow the confirmation with a second prompt about unlinked attachments, and a ceiling that ran out while the user read the first let the second one's focusout switch navigation off. */
const NAV_DELETE_HOLD_MS = 2000;

/** The ring's fade length, in milliseconds, as the stylesheet resolves it. Read
 *  from the container rather than hardcoded so a theme overriding Obsidian's
 *  `--anim-duration-fast` moves the JS window with it. */
function readRingFadeMs(container: HTMLElement): number {
  const fadeMs = parseCssTimeMs(
    getOwnerWindow(container)
      .getComputedStyle(container)
      .getPropertyValue('--dynamic-views-anim-duration-fast')
  );
  return fadeMs !== null && fadeMs > 0 ? fadeMs : RING_FADE_FALLBACK_MS;
}

/** Single writer for keyboard-nav visibility: the state drives JS decisions,
 *  the class drives the ring, and they must never disagree. */
export function setKeyboardNavActive(
  container: HTMLElement | null,
  active: boolean,
  options?: { animate?: boolean }
): void {
  if (!container) return;
  const state = focusStateOf(container);
  const wasActive = state.active;
  state.active = active;
  container.classList.toggle(KEYBOARD_NAV_CLASS, active);
  if (active === wasActive) return;

  // `window`, NOT getOwnerWindow(container): a timer scheduled on a popout window
  // dies with that window, so its callback silently never runs. Timers are
  // process-level and fire wherever they were scheduled from, so the main window
  // is both correct and safe — see docs/patterns/popout-window-safety.md.
  window.clearTimeout(state.ringFadeTimer);
  state.ringFadeTimer = undefined;
  // Moving the ring between cards never reaches here — the flag is already true
  // — so only the ring's first appearance opens a fade window. Removing the
  // class mid-transition would cancel the fade, so the window outlasts it.
  if (!active) {
    container.classList.remove(RING_FADE_CLASS);
    // A ring switched off has nothing left to reveal, so Escape, a click or focus leaving the view stops this view's pending scroll and correction from pulling the pane after a card the user has left. Another view's reveal is not this one's to stop.
    cancelPendingRevealWithin(container);
    return;
  }
  // A ring restored under the user rather than summoned by them must not fade in:
  // after a delete the successor card is already where the eye is, and animating
  // reads as a second event.
  if (options?.animate === false) return;
  container.classList.add(RING_FADE_CLASS);
  state.ringFadeTimer = window.setTimeout(() => {
    container.classList.remove(RING_FADE_CLASS);
    state.ringFadeTimer = undefined;
  }, readRingFadeMs(container));
}

/** Keep keyboard-nav visibility alive across a delete's focus churn.
 *
 *  A confirmation modal takes focus off the card, and that focusout carries a
 *  null relatedTarget, so the container's own handler would deactivate nav —
 *  leaving a canceled delete's card ringless once the modal hands focus back.
 *  Holds for as long as the prompt is open. The cancel path releases it; a completed delete's render replaces the container instead, so completion only starts a ceiling — see lapseKeyboardNavHold. */
export function holdKeyboardNavAcrossDelete(
  container: HTMLElement | null
): void {
  if (!container) return;
  const state = focusStateOf(container);
  window.clearTimeout(state.deleteHoldTimer);
  state.deleteHoldTimer = undefined;
  state.deleteHold = true;
}

/** Let a completed delete's hold run out. Its render normally replaces the container first, so this is only a ceiling. */
export function lapseKeyboardNavHold(container: HTMLElement | null): void {
  if (!container) return;
  const state = focusStateOf(container);
  // Main window, never the popout's — see the note in setKeyboardNavActive.
  window.clearTimeout(state.deleteHoldTimer);
  state.deleteHoldTimer = window.setTimeout(() => {
    state.deleteHold = false;
    state.deleteHoldTimer = undefined;
  }, NAV_DELETE_HOLD_MS);
}

/** End the hold set by holdKeyboardNavAcrossDelete. */
export function releaseKeyboardNavHold(container: HTMLElement | null): void {
  if (!container) return;
  const state = focusStateOf(container);
  window.clearTimeout(state.deleteHoldTimer);
  state.deleteHoldTimer = undefined;
  state.deleteHold = false;
}

/** Stands in for `:focus` in the ring's selector. Obsidian's delete confirmation takes focus the moment it opens, so a ring keyed on focus alone left the card being decided about ringless under the dialog. */
const RING_HELD_CLASS = 'dynamic-views-ring-held';

/** Keep drawing `card`'s ring while something else holds focus, or stop. Still shows only while nav is active, like the ring itself. */
export function setCardRingHeld(card: HTMLElement, held: boolean): void {
  card.classList.toggle(RING_HELD_CLASS, held);
}

/** Whether an element holds DOM focus, or contains what does. Virtual scroll
 *  uses it to leave the focused card mounted. */
export function holdsFocus(el: HTMLElement | null): boolean {
  if (!el?.isConnected) return false;
  return el.contains(el.ownerDocument.activeElement);
}

/**
 * Initialize focus management on a container element.
 * Sets up focusout handler and initializes state.
 * Call this when container is created/re-created.
 * @returns Cleanup function to remove handlers
 */
export function initializeContainerFocus(container: HTMLElement): () => void {
  const state = focusStateOf(container);

  // Skip if already initialized (avoid duplicate handlers)
  if (state.focusCleanup) {
    return state.focusCleanup;
  }

  // Initialize focus state
  setKeyboardNavActive(container, false);

  // Reset keyboard nav mode when focus leaves this view's cards
  const handleFocusout = (e: FocusEvent) => {
    // A delete in flight has parked focus on one of its prompts, so this
    // would strip the ring from a card the user may yet decide to keep.
    if (state.deleteHold) return;
    const relatedTarget = e.relatedTarget as HTMLElement | null;
    // Only a card in THIS container keeps nav on: a card in another view is that view's to activate. `contains` rather than an `instanceof Node` test, which is false for a popout's elements; optional chaining on classList because a relatedTarget need not be an element.
    if (!(
      relatedTarget?.classList?.contains(CARD_CLASS) &&
      container.contains(relatedTarget)
    )) {
      setKeyboardNavActive(container, false);
    }
  };

  // Tab-focus is the one keyboard path that does not go through an arrow key,
  // so it needs its own activation. :focus-visible is used as an INPUT here,
  // never as the ring's selector — as a selector it also fires for the focus
  // that lands on a card when an image viewer is dismissed with Escape, which
  // is a genuine key press the user did not aim at the card.
  const handleFocusin = (e: FocusEvent) => {
    const card = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(
      CARD_SELECTOR
    );
    if (!card) return;
    if (card.dataset.viewerDismissing) return;
    try {
      if (!card.matches(':focus-visible')) return;
    } catch {
      return;
    }
    setKeyboardNavActive(container, true);
  };

  container.addEventListener('focusin', handleFocusin);
  container.addEventListener('focusout', handleFocusout);

  // Store and return cleanup function
  state.focusCleanup = () => {
    container.removeEventListener('focusin', handleFocusin);
    container.removeEventListener('focusout', handleFocusout);
    window.clearTimeout(state.ringFadeTimer);
    state.ringFadeTimer = undefined;
    releaseKeyboardNavHold(container);
    container.classList.remove(RING_FADE_CLASS);
    state.focusCleanup = undefined;
  };

  return state.focusCleanup;
}
