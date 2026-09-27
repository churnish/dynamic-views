import { vi } from 'vitest';
import type { Mock } from 'vitest';
import {
  applyHoverScale,
  canHover,
  canHoverInput,
  canPointerSwipe,
  canPrimaryHover,
  cardReadsHoverScale,
  containerReadsHoverCard,
  deferContainerHoverDrop,
  isHoverPointer,
  isTouchPointer,
  isTouchSynthesizedMouseEvent,
  setInteractSource,
  setupHoverIntent,
  setupTouchPress,
} from '../../src/core/hover-and-touch';
import { CARD_SLOT_CLASS } from '../../src/core/virtual-scroll';
import {
  SCRUB_DIRECTION_THRESHOLD,
  SWIPE_PRESS_DEFER_MS,
  TOUCH_PRESS_MIN_VISIBLE_MS,
  computeHoverScale,
} from '../../src/core/constants';
import { firePointer } from '../helpers/multi-image-fixtures';

/** Dispatches a mouse PointerEvent of the given type on the element. */
function fire(el: HTMLElement, type: string, init?: PointerEventInit): void {
  firePointer(el, type, { pointerType: 'mouse', ...init });
}

/**
 * Dispatches a bubbling touch PointerEvent on a descendant, so `e.target` is
 * what the swipe-surface check reads — not the element the listener sits on.
 */
function touch(
  target: HTMLElement,
  type: string,
  init?: PointerEventInit
): void {
  firePointer(target, type, { pointerType: 'touch', ...init });
}

describe('setupHoverIntent', () => {
  let el: HTMLElement;
  let onActivate: Mock;
  let onDeactivate: Mock;
  let controller: AbortController;

  beforeEach(() => {
    el = document.createElement('div');
    onActivate = vi.fn();
    onDeactivate = vi.fn();
    controller = new AbortController();
  });

  it('pointermove after pointerenter activates', () => {
    setupHoverIntent(el, onActivate, onDeactivate, controller.signal);

    fire(el, 'pointerenter');
    fire(el, 'pointermove');

    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('pointerenter alone does NOT trigger onActivate', () => {
    setupHoverIntent(el, onActivate, onDeactivate, controller.signal);

    fire(el, 'pointerenter');

    expect(onActivate).not.toHaveBeenCalled();
  });

  it('pointermove without a preceding pointerenter triggers onActivate (first move)', () => {
    // No pointerenter fired — the element starts with hasMoved = false,
    // so the very first pointermove should activate.
    setupHoverIntent(el, onActivate, onDeactivate, controller.signal);

    fire(el, 'pointermove');

    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('multiple pointermove events only trigger onActivate once', () => {
    setupHoverIntent(el, onActivate, onDeactivate, controller.signal);

    fire(el, 'pointerenter');
    fire(el, 'pointermove');
    fire(el, 'pointermove');
    fire(el, 'pointermove');

    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('pointerleave triggers onDeactivate and resets state so next enter+move re-activates', () => {
    setupHoverIntent(el, onActivate, onDeactivate, controller.signal);

    // First hover cycle
    fire(el, 'pointerenter');
    fire(el, 'pointermove');
    expect(onActivate).toHaveBeenCalledTimes(1);

    fire(el, 'pointerleave');
    expect(onDeactivate).toHaveBeenCalledTimes(1);

    // Second hover cycle — state must have been reset by pointerleave
    fire(el, 'pointerenter');
    fire(el, 'pointermove');
    expect(onActivate).toHaveBeenCalledTimes(2);
  });

  it('aborting the signal removes all listeners and suppresses further callbacks', () => {
    setupHoverIntent(el, onActivate, onDeactivate, controller.signal);

    controller.abort();

    fire(el, 'pointerenter');
    fire(el, 'pointermove');
    fire(el, 'pointerleave');

    expect(onActivate).not.toHaveBeenCalled();
    expect(onDeactivate).not.toHaveBeenCalled();
  });

  it('omitting onDeactivate adds no pointerleave listener', () => {
    setupHoverIntent(el, onActivate, undefined, controller.signal);

    const addEventSpy = vi.spyOn(el, 'addEventListener');

    // Re-setup to inspect what listeners are registered
    const innerController = new AbortController();
    setupHoverIntent(el, onActivate, undefined, innerController.signal);

    const registeredTypes = addEventSpy.mock.calls.map((call) => call[0]);
    expect(registeredTypes).not.toContain('pointerleave');

    // Firing pointerleave must not throw and must not invoke any callback
    expect(() => fire(el, 'pointerleave')).not.toThrow();
  });

  it('ignores touch pointer events', () => {
    setupHoverIntent(el, onActivate, onDeactivate, controller.signal);
    el.dispatchEvent(
      new PointerEvent('pointerenter', { bubbles: true, pointerType: 'touch' })
    );
    el.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerType: 'touch' })
    );
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('ignores pen contact (pressure > 0)', () => {
    setupHoverIntent(el, onActivate, onDeactivate, controller.signal);
    el.dispatchEvent(
      new PointerEvent('pointerenter', { bubbles: true, pointerType: 'pen' })
    );
    el.dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        pointerType: 'pen',
        pressure: 0.5,
      })
    );
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('activates for pen hover (pressure 0)', () => {
    setupHoverIntent(el, onActivate, onDeactivate, controller.signal);
    el.dispatchEvent(
      new PointerEvent('pointerenter', { bubbles: true, pointerType: 'pen' })
    );
    el.dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        pointerType: 'pen',
        pressure: 0,
      })
    );
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  // A pen hovers onto the card (claiming the hover source), touches down and
  // drags off, so its pointerleave carries pressure > 0. isHoverPointer rejects
  // that, and when the leave was filtered through it the claim was stranded.
  it('deactivates when a pen that hovered in leaves in contact', () => {
    setupHoverIntent(el, onActivate, onDeactivate, controller.signal);
    fire(el, 'pointerenter', { pointerType: 'pen' });
    fire(el, 'pointermove', { pointerType: 'pen', pressure: 0 });
    expect(onActivate).toHaveBeenCalledTimes(1);

    const leave = new PointerEvent('pointerleave', {
      bubbles: true,
      pointerType: 'pen',
    });
    Object.defineProperty(leave, 'pressure', { value: 0.5 });
    el.dispatchEvent(leave);
    expect(onDeactivate).toHaveBeenCalledTimes(1);

    // The latch re-armed, so the next hover claims the source again
    fire(el, 'pointerenter', { pointerType: 'pen' });
    fire(el, 'pointermove', { pointerType: 'pen', pressure: 0 });
    expect(onActivate).toHaveBeenCalledTimes(2);
  });

  it('ignores a finger leaving — a finger never claims the hover source', () => {
    setupHoverIntent(el, onActivate, onDeactivate, controller.signal);
    fire(el, 'pointerleave', { pointerType: 'touch' });
    expect(onDeactivate).not.toHaveBeenCalled();
  });

  it('re-entry after leave activates twice total', () => {
    setupHoverIntent(el, onActivate, onDeactivate, controller.signal);

    // First full cycle
    fire(el, 'pointerenter');
    fire(el, 'pointermove');
    fire(el, 'pointerleave');

    // Second full cycle
    fire(el, 'pointerenter');
    fire(el, 'pointermove');

    expect(onActivate).toHaveBeenCalledTimes(2);
    expect(onDeactivate).toHaveBeenCalledTimes(1);
  });
});

describe('isHoverPointer', () => {
  it('accepts mouse pointer', () => {
    const e = new PointerEvent('pointermove', { pointerType: 'mouse' });
    expect(isHoverPointer(e)).toBe(true);
  });

  it('accepts pen hover (pressure 0)', () => {
    const e = new PointerEvent('pointermove', {
      pointerType: 'pen',
      pressure: 0,
    });
    expect(isHoverPointer(e)).toBe(true);
  });

  it('rejects pen contact (pressure > 0)', () => {
    const e = new PointerEvent('pointermove', {
      pointerType: 'pen',
      pressure: 0.5,
    });
    expect(isHoverPointer(e)).toBe(false);
  });

  it('rejects touch', () => {
    const e = new PointerEvent('pointermove', { pointerType: 'touch' });
    expect(isHoverPointer(e)).toBe(false);
  });
});

describe('canHover', () => {
  it('returns true when (any-hover: hover) matches', () => {
    window.matchMedia = vi.fn(() => ({ matches: true })) as any;
    expect(canHover()).toBe(true);
  });

  it('returns false when (any-hover: hover) does not match', () => {
    window.matchMedia = vi.fn(() => ({ matches: false })) as any;
    expect(canHover()).toBe(false);
  });

  it('uses element owner window when provided', () => {
    const el = document.createElement('div');
    const mockWin = { matchMedia: vi.fn(() => ({ matches: true })) };
    vi.spyOn(el, 'ownerDocument', 'get').mockReturnValue({
      defaultView: mockWin,
    } as any);
    expect(canHover(el)).toBe(true);
    expect(mockWin.matchMedia).toHaveBeenCalledWith('(any-hover: hover)');
  });
});

describe('canHoverInput', () => {
  /** matchMedia answering each query from a table, so the two clauses can be driven independently. */
  const mediaTable = (table: Record<string, boolean>) =>
    vi.fn((q: string) => ({ matches: table[q] ?? false })) as any;

  it('is true for an iPad with only an Apple Pencil: any-hover false, any-pointer fine true', () => {
    window.matchMedia = mediaTable({
      '(any-hover: hover)': false,
      '(any-pointer: fine)': true,
    });
    expect(canHoverInput()).toBe(true);
    expect(canHover()).toBe(false);
  });

  it('is true when a mouse or trackpad reports hover', () => {
    window.matchMedia = mediaTable({ '(any-hover: hover)': true });
    expect(canHoverInput()).toBe(true);
  });

  it('is false for a finger-only phone, which matches neither', () => {
    window.matchMedia = mediaTable({});
    expect(canHoverInput()).toBe(false);
  });
});

describe('canPrimaryHover', () => {
  it('returns true when primary pointer supports hover', () => {
    window.matchMedia = vi.fn(() => ({ matches: true })) as any;
    expect(canPrimaryHover()).toBe(true);
  });

  it('returns false when primary pointer is touch', () => {
    window.matchMedia = vi.fn(() => ({ matches: false })) as any;
    expect(canPrimaryHover()).toBe(false);
  });

  it('checks (hover: hover) not (any-hover: hover)', () => {
    const el = document.createElement('div');
    const mockWin = { matchMedia: vi.fn(() => ({ matches: true })) };
    vi.spyOn(el, 'ownerDocument', 'get').mockReturnValue({
      defaultView: mockWin,
    } as any);
    canPrimaryHover(el);
    expect(mockWin.matchMedia).toHaveBeenCalledWith('(hover: hover)');
  });
});

describe('isTouchPointer', () => {
  it('should return true for touch', () => {
    expect(
      isTouchPointer(new PointerEvent('pointerdown', { pointerType: 'touch' }))
    ).toBe(true);
  });

  it('should return true for pen contact (pressure > 0)', () => {
    const e = new PointerEvent('pointerdown', { pointerType: 'pen' });
    Object.defineProperty(e, 'pressure', { value: 0.5 });
    expect(isTouchPointer(e)).toBe(true);
  });

  it('should return false for pen hover (pressure 0)', () => {
    expect(
      isTouchPointer(new PointerEvent('pointerdown', { pointerType: 'pen' }))
    ).toBe(false);
  });

  it('should return false for mouse', () => {
    expect(
      isTouchPointer(new PointerEvent('pointerdown', { pointerType: 'mouse' }))
    ).toBe(false);
  });
});

describe('isTouchSynthesizedMouseEvent', () => {
  it('a touch still down counts as synthesized', () => {
    expect(isTouchSynthesizedMouseEvent(1, Infinity)).toBe(true);
  });

  it('a touch that ended 399ms ago still counts as synthesized', () => {
    expect(isTouchSynthesizedMouseEvent(0, 399)).toBe(true);
  });

  it('a touch that ended 400ms ago no longer counts as synthesized', () => {
    expect(isTouchSynthesizedMouseEvent(0, 400)).toBe(false);
  });
});

describe('canPointerSwipe', () => {
  describe('mobile', () => {
    it('accepts touch', () => {
      const e = new PointerEvent('pointerdown', { pointerType: 'touch' });
      expect(canPointerSwipe(e, true)).toBe(true);
    });

    it('rejects pen hover (pressure 0)', () => {
      const e = new PointerEvent('pointerdown', { pointerType: 'pen' });
      expect(canPointerSwipe(e, true)).toBe(false);
    });

    it('rejects pen contact (pressure > 0)', () => {
      const e = new PointerEvent('pointerdown', { pointerType: 'pen' });
      Object.defineProperty(e, 'pressure', { value: 0.5 });
      expect(canPointerSwipe(e, true)).toBe(false);
    });

    it('rejects mouse', () => {
      const e = new PointerEvent('pointerdown', { pointerType: 'mouse' });
      expect(canPointerSwipe(e, true)).toBe(false);
    });
  });

  describe('non-mobile', () => {
    it('matches isTouchPointer for touch', () => {
      const e = new PointerEvent('pointerdown', { pointerType: 'touch' });
      expect(canPointerSwipe(e, false)).toBe(isTouchPointer(e));
      expect(canPointerSwipe(e, false)).toBe(true);
    });

    it('matches isTouchPointer for pen contact', () => {
      const e = new PointerEvent('pointerdown', { pointerType: 'pen' });
      Object.defineProperty(e, 'pressure', { value: 0.5 });
      expect(canPointerSwipe(e, false)).toBe(isTouchPointer(e));
      expect(canPointerSwipe(e, false)).toBe(true);
    });

    it('matches isTouchPointer for pen hover', () => {
      const e = new PointerEvent('pointerdown', { pointerType: 'pen' });
      expect(canPointerSwipe(e, false)).toBe(isTouchPointer(e));
      expect(canPointerSwipe(e, false)).toBe(false);
    });

    it('matches isTouchPointer for mouse', () => {
      const e = new PointerEvent('pointerdown', { pointerType: 'mouse' });
      expect(canPointerSwipe(e, false)).toBe(isTouchPointer(e));
      expect(canPointerSwipe(e, false)).toBe(false);
    });
  });
});

/**
 * Card DOM as shared-renderer builds it: the press is wired on `.card` and the
 * swipe surface is a descendant, so `e.target.closest()` has a real chain to
 * walk. A flat fixture of bare divs matches no swipe-surface selector, which
 * leaves the whole defer path dead while every assertion still passes.
 */
function buildPressCard(
  swipeSurfaceClasses = 'card-cover card-cover-slideshow'
): {
  cardEl: HTMLElement;
  bodyEl: HTMLElement;
  swipeEl: HTMLElement;
} {
  const cardEl = document.createElement('div');
  cardEl.className = 'card';
  const bodyEl = document.createElement('div');
  bodyEl.className = 'card-body';
  cardEl.appendChild(bodyEl);
  const swipeEl = document.createElement('div');
  swipeEl.className = swipeSurfaceClasses;
  cardEl.appendChild(swipeEl);
  return { cardEl, bodyEl, swipeEl };
}

describe('setupTouchPress', () => {
  let el: HTMLElement;
  let bodyEl: HTMLElement;
  let swipeEl: HTMLElement;
  let onActivate: Mock;
  let onDeactivate: Mock;
  let controller: AbortController;

  beforeEach(() => {
    ({ cardEl: el, bodyEl, swipeEl } = buildPressCard());
    onActivate = vi.fn();
    onDeactivate = vi.fn();
    controller = new AbortController();
    vi.useFakeTimers();
  });

  afterEach(() => {
    controller.abort();
    vi.useRealTimers();
  });

  it('should activate on touch pointerdown', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);
    el.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })
    );
    expect(onActivate).toHaveBeenCalledOnce();
  });

  it('should not activate when shouldActivate rejects the target', () => {
    const title = document.createElement('div');
    title.className = 'card-title';
    const body = document.createElement('div');
    el.append(title, body);
    setupTouchPress(el, onActivate, onDeactivate, controller.signal, (e) =>
      Boolean((e.target as HTMLElement)?.closest?.('.card-title'))
    );
    body.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })
    );
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('should activate when shouldActivate accepts the target', () => {
    const title = document.createElement('div');
    title.className = 'card-title';
    el.append(title);
    setupTouchPress(el, onActivate, onDeactivate, controller.signal, (e) =>
      Boolean((e.target as HTMLElement)?.closest?.('.card-title'))
    );
    title.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })
    );
    expect(onActivate).toHaveBeenCalledOnce();
  });

  it('should not activate on mouse pointerdown', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);
    el.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' })
    );
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('should activate on pen contact pointerdown', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);
    const e = new PointerEvent('pointerdown', {
      bubbles: true,
      pointerType: 'pen',
    });
    Object.defineProperty(e, 'pressure', { value: 0.5 });
    el.dispatchEvent(e);
    expect(onActivate).toHaveBeenCalledOnce();
  });

  it('should deactivate on pointerup', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);
    el.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })
    );
    vi.advanceTimersByTime(200);
    el.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' })
    );
    expect(onDeactivate).toHaveBeenCalledOnce();
  });

  it('should deactivate on pointercancel', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);
    el.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })
    );
    vi.advanceTimersByTime(200);
    el.dispatchEvent(
      new PointerEvent('pointercancel', {
        bubbles: true,
        pointerType: 'touch',
      })
    );
    expect(onDeactivate).toHaveBeenCalledOnce();
  });

  it('should enforce minimum 100ms visible duration', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);
    el.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })
    );
    // Immediate pointerup
    el.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' })
    );
    // Not yet deactivated
    expect(onDeactivate).not.toHaveBeenCalled();
    // After 100ms
    vi.advanceTimersByTime(100);
    expect(onDeactivate).toHaveBeenCalledOnce();
  });

  it('a press inside the previous min-visible window keeps its own highlight', () => {
    // deactivate() clears a pending timer, but a press never goes through
    // deactivate. Without activate() clearing it too, the first cycle's timer
    // fires on its original schedule and strips the second press's highlight
    // almost immediately.
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);
    const touch = { bubbles: true, pointerType: 'touch' } as const;

    el.dispatchEvent(new PointerEvent('pointerdown', touch));
    vi.advanceTimersByTime(40);
    el.dispatchEvent(new PointerEvent('pointerup', touch));

    // Second press lands 50ms later, while the first window still has 10ms left
    vi.advanceTimersByTime(50);
    el.dispatchEvent(new PointerEvent('pointerdown', touch));
    expect(onActivate).toHaveBeenCalledTimes(2);

    // The first cycle's timer would have fired here and cleared the highlight
    vi.advanceTimersByTime(20);
    expect(onDeactivate).not.toHaveBeenCalled();

    // The second press still gets its own full window
    el.dispatchEvent(new PointerEvent('pointerup', touch));
    vi.advanceTimersByTime(TOUCH_PRESS_MIN_VISIBLE_MS);
    expect(onDeactivate).toHaveBeenCalledOnce();
  });

  // ── Swipe-surface press defer ──────────────────────────────────────────

  it('defers the press on a swipe surface until the defer window elapses', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });
    expect(onActivate).not.toHaveBeenCalled();

    vi.advanceTimersByTime(SWIPE_PRESS_DEFER_MS);
    expect(onActivate).toHaveBeenCalledOnce();
  });

  it('activates immediately off a swipe surface', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(bodyEl, 'pointerdown', { clientX: 40, clientY: 40 });
    expect(onActivate).toHaveBeenCalledOnce();

    // No pending timer to double-fire it later
    vi.advanceTimersByTime(SWIPE_PRESS_DEFER_MS * 2);
    expect(onActivate).toHaveBeenCalledOnce();
  });

  // The Slide-mode cover carries `card-cover-slideshow` and no `multi-image`
  // class. A selector listing only `multi-image` matched nothing here, so a
  // Slide swipe activated at pointerdown and held the highlight all gesture.
  it('defers on a Slide cover, which carries no multi-image class', () => {
    ({ cardEl: el, swipeEl } = buildPressCard(
      'card-cover card-cover-slideshow'
    ));
    expect(swipeEl.classList.contains('multi-image')).toBe(false);
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });

    expect(onActivate).not.toHaveBeenCalled();
  });

  it.each([
    'card-cover card-cover-slideshow',
    'card-cover multi-image',
    'card-thumbnail multi-image',
  ])('defers on a "%s" surface', (classes) => {
    ({ cardEl: el, swipeEl } = buildPressCard(classes));
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });
    expect(onActivate).not.toHaveBeenCalled();

    vi.advanceTimersByTime(SWIPE_PRESS_DEFER_MS);
    expect(onActivate).toHaveBeenCalledOnce();
  });

  // `card-cover-slideshow` is matched as a whole class token, so a
  // longer-named sibling class must not be mistaken for it.
  it.each(['card-cover', 'card-thumbnail', 'card-cover-slideshow-overlay'])(
    'does not defer on a non-swipe "%s" surface',
    (classes) => {
      ({ cardEl: el, swipeEl } = buildPressCard(classes));
      setupTouchPress(el, onActivate, onDeactivate, controller.signal);

      touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });

      expect(onActivate).toHaveBeenCalledOnce();
    }
  );

  it('cancels the pending press once the finger moves past the threshold horizontally', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });
    touch(swipeEl, 'pointermove', {
      clientX: 40 + SCRUB_DIRECTION_THRESHOLD + 1,
      clientY: 40,
    });

    vi.advanceTimersByTime(SWIPE_PRESS_DEFER_MS * 2);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('cancels the pending press on vertical movement past the threshold', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });
    touch(swipeEl, 'pointermove', {
      clientX: 40,
      clientY: 40 + SCRUB_DIRECTION_THRESHOLD + 1,
    });

    vi.advanceTimersByTime(SWIPE_PRESS_DEFER_MS * 2);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('keeps the pending press for movement at the threshold', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });
    touch(swipeEl, 'pointermove', {
      clientX: 40 + SCRUB_DIRECTION_THRESHOLD,
      clientY: 40 + SCRUB_DIRECTION_THRESHOLD,
    });

    vi.advanceTimersByTime(SWIPE_PRESS_DEFER_MS);
    expect(onActivate).toHaveBeenCalledOnce();
  });

  it('a lift inside the defer window leaves the press unfired', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });
    touch(swipeEl, 'pointerup', { clientX: 40, clientY: 40 });

    vi.advanceTimersByTime(SWIPE_PRESS_DEFER_MS * 2);
    expect(onActivate).not.toHaveBeenCalled();
    expect(onDeactivate).not.toHaveBeenCalled();
  });

  it('aborting inside the defer window leaves the press unfired', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });
    controller.abort();

    vi.advanceTimersByTime(SWIPE_PRESS_DEFER_MS * 2);
    expect(onActivate).not.toHaveBeenCalled();
  });

  // Two press-release cycles inside the min-visible window each schedule a
  // deactivate timer. The sequence is call-balanced, so only the teardown leak
  // exposes it: abort clears one handle, and the stranded one fires
  // onDeactivate on a card the caller has already torn down.
  it('strands no deactivate timer when two presses land inside the min-visible window', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(bodyEl, 'pointerdown');
    touch(bodyEl, 'pointerup');
    vi.advanceTimersByTime(TOUCH_PRESS_MIN_VISIBLE_MS / 2);
    touch(bodyEl, 'pointerdown');
    touch(bodyEl, 'pointerup');

    expect(onActivate).toHaveBeenCalledTimes(2);
    expect(onDeactivate).not.toHaveBeenCalled();

    controller.abort();
    vi.advanceTimersByTime(TOUCH_PRESS_MIN_VISIBLE_MS * 2);

    expect(onDeactivate).not.toHaveBeenCalled();
  });
});

describe('deferContainerHoverDrop', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A card nested one slot below `container`, as both views render it. */
  function addSlottedCard(
    container: HTMLElement,
    ...cardClasses: string[]
  ): HTMLElement {
    const slot = document.createElement('div');
    slot.classList.add(CARD_SLOT_CLASS);
    const card = document.createElement('div');
    card.classList.add('card', ...cardClasses);
    slot.appendChild(card);
    container.appendChild(slot);
    return card;
  }

  it('removes has-hover-card after 150ms when no card is interacting', () => {
    const container = document.createElement('div');
    container.classList.add('bases-cards-group');
    const card = addSlottedCard(container);
    container.classList.add('has-hover-card');

    deferContainerHoverDrop(card);

    expect(container.classList.contains('has-hover-card')).toBe(true);
    vi.advanceTimersByTime(150);
    expect(container.classList.contains('has-hover-card')).toBe(false);
  });

  it('does NOT remove has-hover-card when another card is hovered', () => {
    const container = document.createElement('div');
    container.classList.add('bases-cards-group');
    const card1 = addSlottedCard(container);
    addSlottedCard(container, 'interact-hover');
    container.classList.add('has-hover-card');

    deferContainerHoverDrop(card1);
    vi.advanceTimersByTime(150);

    expect(container.classList.contains('has-hover-card')).toBe(true);
  });

  it('DOES remove has-hover-card when the only other card is merely pressed', () => {
    // The container raise exists so an enlarged or lifted card can paint above
    // its neighbours, and both effects are hover-only — a press must not hold
    // the container up.
    const container = document.createElement('div');
    container.classList.add('bases-cards-group');
    const card1 = addSlottedCard(container);
    addSlottedCard(container, 'interact', 'interact-press');
    container.classList.add('has-hover-card');

    deferContainerHoverDrop(card1);
    vi.advanceTimersByTime(150);

    expect(container.classList.contains('has-hover-card')).toBe(false);
  });

  it('is a no-op when card has no matching container ancestor', () => {
    const card = document.createElement('div');
    card.classList.add('card');
    expect(() => deferContainerHoverDrop(card)).not.toThrow();
  });

  // Regression coverage for the slot-aware scan: a loop that tested the
  // container's own children for `.card` saw only slots once a card sits one
  // level deeper, so it fell through and dropped the raise while another card
  // was still hovered.
  it('keeps has-hover-card while a card inside a slot is still hovered', () => {
    const container = document.createElement('div');
    container.classList.add('bases-cards-group');
    const card1 = addSlottedCard(container);
    addSlottedCard(container);
    addSlottedCard(container, 'interact-hover');
    container.classList.add('has-hover-card');

    deferContainerHoverDrop(card1);
    vi.advanceTimersByTime(150);

    expect(container.classList.contains('has-hover-card')).toBe(true);
  });

  it('drops has-hover-card when no slotted card is hovered', () => {
    const container = document.createElement('div');
    container.classList.add('bases-cards-group');
    const card1 = addSlottedCard(container);
    addSlottedCard(container);
    container.classList.add('has-hover-card');

    deferContainerHoverDrop(card1);
    vi.advanceTimersByTime(150);

    expect(container.classList.contains('has-hover-card')).toBe(false);
  });

  /** A raised container holding one card whose resolved --dynamic-views-anim-duration-fast is `duration`. */
  function raisedCardWithDuration(duration: string): {
    container: HTMLElement;
    card: HTMLElement;
  } {
    const container = document.createElement('div');
    container.classList.add('bases-cards-group', 'has-hover-card');
    const card = addSlottedCard(container);
    // jsdom does not cascade custom properties, so the card's computed value is stubbed
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      getPropertyValue: (property: string) =>
        property === '--dynamic-views-anim-duration-fast' ? duration : '',
    } as unknown as CSSStyleDeclaration);
    return { container, card };
  }

  // The card's out-transition runs on this variable, which follows the theme's
  // --anim-duration-fast. The old fixed 150ms dropped the raise mid-transition
  // under any slower theme, letting neighbours paint over the shrinking card.
  it('holds the raise for the transition duration the card resolves', () => {
    const { container, card } = raisedCardWithDuration('300ms');

    deferContainerHoverDrop(card);
    vi.advanceTimersByTime(150);
    expect(container.classList.contains('has-hover-card')).toBe(true);

    vi.advanceTimersByTime(160);
    expect(container.classList.contains('has-hover-card')).toBe(false);
    vi.restoreAllMocks();
  });

  it('reads a duration written in seconds', () => {
    const { container, card } = raisedCardWithDuration('0.3s');

    deferContainerHoverDrop(card);
    vi.advanceTimersByTime(300);
    expect(container.classList.contains('has-hover-card')).toBe(true);

    vi.advanceTimersByTime(10);
    expect(container.classList.contains('has-hover-card')).toBe(false);
    vi.restoreAllMocks();
  });

  // Two exits in a row each arm a drop, and the first to fire leaves the second nothing to do
  it('reads no slot once an earlier drop has taken the class down', () => {
    const container = document.createElement('div');
    container.classList.add('bases-cards-group', 'has-hover-card');
    const card = addSlottedCard(container);
    const readChildren = vi.spyOn(container, 'children', 'get');

    deferContainerHoverDrop(card);
    container.classList.remove('has-hover-card');
    vi.advanceTimersByTime(150);

    expect(readChildren).not.toHaveBeenCalled();
    expect(container.classList.contains('has-hover-card')).toBe(false);
    readChildren.mockRestore();
  });
});

/** Nest a card inside the given ancestors, outermost first, each a class string plus optional data-type. */
function cardInside(...ancestors: Array<{ cls: string; type?: string }>): {
  card: HTMLElement;
  container: HTMLElement;
} {
  let parent: HTMLElement = document.body;
  for (const { cls, type } of ancestors) {
    const el = document.createElement('div');
    el.className = cls;
    if (type) el.dataset.type = type;
    parent.appendChild(el);
    parent = el;
  }
  const container = document.createElement('div');
  container.className = 'dynamic-views';
  parent.appendChild(container);
  const card = document.createElement('div');
  card.className = 'card';
  container.appendChild(card);
  return { card, container };
}

describe('cardReadsHoverScale', () => {
  afterEach(() => {
    document.body.className = '';
    document.body.replaceChildren();
  });

  it('is true for a card in a Bases leaf on desktop', () => {
    const { card } = cardInside({
      cls: 'workspace-leaf-content',
      type: 'bases',
    });
    expect(cardReadsHoverScale(card)).toBe(true);
  });

  // The views resolve the answer once per pass off their own container, so it
  // must agree with every card inside it.
  it('answers the same for the view container as for its cards', () => {
    const { card, container } = cardInside({
      cls: 'workspace-leaf-content',
      type: 'bases',
    });
    expect(cardReadsHoverScale(container)).toBe(cardReadsHoverScale(card));
  });

  it('is false under a body carrying is-mobile', () => {
    document.body.classList.add('is-mobile');
    const { card } = cardInside({
      cls: 'workspace-leaf-content',
      type: 'bases',
    });
    expect(cardReadsHoverScale(card)).toBe(false);
  });

  it('is false for a ![[file.base]] embed in a Markdown leaf', () => {
    const { card } = cardInside(
      { cls: 'workspace-leaf-content', type: 'markdown' },
      { cls: 'internal-embed bases-embed' },
      { cls: 'bases-view' }
    );
    expect(cardReadsHoverScale(card)).toBe(false);
  });

  it('is false for a code-block base, which is a .bases-embed with no Bases leaf', () => {
    const { card } = cardInside(
      { cls: 'workspace-leaf-content', type: 'markdown' },
      { cls: 'block-language-base bases-embed' },
      { cls: 'bases-view' }
    );
    expect(cardReadsHoverScale(card)).toBe(false);
  });
});

describe('containerReadsHoverCard', () => {
  afterEach(() => {
    document.body.className = '';
    document.body.replaceChildren();
  });

  const BASES_LEAF = { cls: 'workspace-leaf-content', type: 'bases' };

  // Both hover effects are off by default, and they are the raise's only reason to exist
  it('is false for a card in a Bases leaf with neither Enlarge nor Lift on', () => {
    const { card } = cardInside(BASES_LEAF);
    expect(containerReadsHoverCard(card)).toBe(false);
  });

  it.each([
    'dynamic-views-card-hover-enlarge',
    'dynamic-views-card-hover-lift',
  ])('is true under %s for a card in a Bases leaf on desktop', (effect) => {
    document.body.classList.add(effect);
    const { card } = cardInside(BASES_LEAF);
    expect(containerReadsHoverCard(card)).toBe(true);
  });

  it('is false under a body carrying is-mobile, Enlarge on or not', () => {
    document.body.classList.add(
      'dynamic-views-card-hover-enlarge',
      'is-mobile'
    );
    const { card } = cardInside(BASES_LEAF);
    expect(containerReadsHoverCard(card)).toBe(false);
  });

  it('is false for a card in a note, Enlarge on or not', () => {
    document.body.classList.add('dynamic-views-card-hover-enlarge');
    const { card } = cardInside(
      { cls: 'workspace-leaf-content', type: 'markdown' },
      { cls: 'internal-embed bases-embed' },
      { cls: 'bases-view' }
    );
    expect(containerReadsHoverCard(card)).toBe(false);
  });
});

describe('applyHoverScale', () => {
  it('writes both factors from the card box', () => {
    const card = document.createElement('div');

    applyHoverScale(card, 300, 200);

    expect(card.style.getPropertyValue('--hover-scale-x')).toBe(
      computeHoverScale(300)
    );
    expect(card.style.getPropertyValue('--hover-scale-y')).toBe(
      computeHoverScale(200)
    );
  });
});

describe('setInteractSource', () => {
  let card: HTMLElement;

  beforeEach(() => {
    card = document.createElement('div');
    card.className = 'card';
  });

  it('sets the source flag class and derives interact from it', () => {
    setInteractSource(card, 'press', true);

    expect(card.classList.contains('interact-press')).toBe(true);
    expect(card.classList.contains('interact')).toBe(true);
  });

  it('keeps interact-hover as the hover source class', () => {
    setInteractSource(card, 'hover', true);

    expect(card.classList.contains('interact-hover')).toBe(true);
    expect(card.classList.contains('interact')).toBe(true);
  });

  it('never sets interact-hover for a non-hover source', () => {
    setInteractSource(card, 'press', true);
    setInteractSource(card, 'reveal', true);

    expect(card.classList.contains('interact-hover')).toBe(false);
  });

  it('drops interact only once the last source releases', () => {
    setInteractSource(card, 'hover', true);
    setInteractSource(card, 'press', true);

    setInteractSource(card, 'press', false);
    expect(card.classList.contains('interact')).toBe(true);

    setInteractSource(card, 'hover', false);
    expect(card.classList.contains('interact')).toBe(false);
  });

  it('releasing a source that was never held leaves the others alone', () => {
    setInteractSource(card, 'hover', true);

    setInteractSource(card, 'reveal', false);

    expect(card.classList.contains('interact')).toBe(true);
    expect(card.classList.contains('interact-hover')).toBe(true);
  });

  it('is idempotent', () => {
    setInteractSource(card, 'press', true);
    setInteractSource(card, 'press', true);
    setInteractSource(card, 'press', false);

    expect(card.classList.contains('interact-press')).toBe(false);
    expect(card.classList.contains('interact')).toBe(false);
  });

  it('leaves interact-restore alone — it suppresses transitions, it is not a source', () => {
    card.classList.add('interact-restore');

    setInteractSource(card, 'hover', true);
    setInteractSource(card, 'hover', false);

    expect(card.classList.contains('interact-restore')).toBe(true);
    expect(card.classList.contains('interact')).toBe(false);
  });
});

// The tablet-with-trackpad case: shared-renderer.ts wires setupHoverIntent and
// setupTouchPress to the same card, so a finger and a trackpad pointer can hold
// it at once. Both setups are driven here exactly as that renderer drives them.
describe('concurrent hover and press sources', () => {
  let card: HTMLElement;
  let bodyEl: HTMLElement;
  let controller: AbortController;

  beforeEach(() => {
    ({ cardEl: card, bodyEl } = buildPressCard());
    controller = new AbortController();
    vi.useFakeTimers();

    setupHoverIntent(
      card,
      () => setInteractSource(card, 'hover', true),
      () => setInteractSource(card, 'hover', false),
      controller.signal
    );
    setupTouchPress(
      card,
      () => setInteractSource(card, 'press', true),
      () => setInteractSource(card, 'press', false),
      controller.signal
    );
  });

  afterEach(() => {
    controller.abort();
    vi.useRealTimers();
  });

  it('releasing a press leaves interact set while the pointer still hovers', () => {
    fire(card, 'pointerenter');
    fire(card, 'pointermove');
    touch(bodyEl, 'pointerdown');
    touch(bodyEl, 'pointerup');
    vi.advanceTimersByTime(TOUCH_PRESS_MIN_VISIBLE_MS);

    expect(card.classList.contains('interact-press')).toBe(false);
    expect(card.classList.contains('interact-hover')).toBe(true);
    expect(card.classList.contains('interact')).toBe(true);
  });

  it('a hover exit leaves interact set while a press is held', () => {
    fire(card, 'pointerenter');
    fire(card, 'pointermove');
    touch(bodyEl, 'pointerdown');

    fire(card, 'pointerleave');

    expect(card.classList.contains('interact-hover')).toBe(false);
    expect(card.classList.contains('interact-press')).toBe(true);
    expect(card.classList.contains('interact')).toBe(true);
  });

  it('a finger press never sets the hover source on a hover-capable device', () => {
    touch(bodyEl, 'pointerdown');

    expect(card.classList.contains('interact')).toBe(true);
    expect(card.classList.contains('interact-hover')).toBe(false);
  });

  it('interact clears once both sources have released', () => {
    fire(card, 'pointerenter');
    fire(card, 'pointermove');
    touch(bodyEl, 'pointerdown');

    touch(bodyEl, 'pointerup');
    vi.advanceTimersByTime(TOUCH_PRESS_MIN_VISIBLE_MS);
    fire(card, 'pointerleave');

    expect(card.classList.contains('interact')).toBe(false);
  });
});
