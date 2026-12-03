import { vi } from 'vitest';
import type { Mock } from 'vitest';
import {
  applyHoverScale,
  canHover,
  canHoverInput,
  canPointerSwipe,
  canPrimaryHover,
  cardReadsHoverScale,
  endCardHover,
  isHoverPointer,
  isTouchPointer,
  isTouchSynthesizedMouseEvent,
  setInteractSource,
  setupCardHoverIntent,
  setupHoverIntent,
  setupTouchPress,
  subscribeCardHoverIntent,
} from '../../src/core/hover-and-touch';
import { VIEWER_ACTIVE_CLASS } from '../../src/core/viewer-dismissal';
import {
  SCRUB_DIRECTION_THRESHOLD,
  TOUCH_PRESS_DEFER_MS,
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
  // that, so a leave filtered through it would strand the claim.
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

describe('setupCardHoverIntent', () => {
  let card: HTMLElement;
  let controller: AbortController;
  let calls: string[];

  /** Wires the card's intent with two subscribers, every hook logging into `calls` so their order can be read back. */
  function wireCard(): void {
    setupCardHoverIntent(
      card,
      {
        onStart: () => calls.push('start'),
        onEnd: () => calls.push('end'),
      },
      controller.signal
    );
    subscribeCardHoverIntent(card, {
      onActivate: () => calls.push('activate 1'),
      onDeactivate: () => calls.push('deactivate 1'),
    });
    subscribeCardHoverIntent(card, {
      onActivate: () => calls.push('activate 2'),
      onDeactivate: () => calls.push('deactivate 2'),
    });
  }

  beforeEach(() => {
    card = document.createElement('div');
    controller = new AbortController();
    calls = [];
  });

  afterEach(() => {
    controller.abort();
  });

  it('first hover move after entry claims the hover source, then runs onStart and each subscriber in subscription order', () => {
    wireCard();
    fire(card, 'pointerenter');
    expect(calls).toEqual([]);

    fire(card, 'pointermove');
    expect(card.classList.contains('interact-hover')).toBe(true);
    expect(card.classList.contains('interact')).toBe(true);
    expect(calls).toEqual(['start', 'activate 1', 'activate 2']);

    // Later moves are the same hover session
    fire(card, 'pointermove');
    expect(calls).toEqual(['start', 'activate 1', 'activate 2']);
  });

  it('a hover leave releases the hover source, then runs onEnd and each onDeactivate', () => {
    wireCard();
    fire(card, 'pointerenter');
    fire(card, 'pointermove');
    calls = [];

    fire(card, 'pointerleave');
    expect(card.classList.contains('interact-hover')).toBe(false);
    expect(card.classList.contains('interact')).toBe(false);
    expect(calls).toEqual(['end', 'deactivate 1', 'deactivate 2']);
  });

  it('the leave the open image viewer overlay fires ends nothing', () => {
    wireCard();
    fire(card, 'pointerenter');
    fire(card, 'pointermove');
    calls = [];

    card.classList.add(VIEWER_ACTIVE_CLASS);
    fire(card, 'pointerleave');
    expect(card.classList.contains('interact-hover')).toBe(true);
    expect(calls).toEqual([]);
  });

  it("a finger's pointer events run nothing", () => {
    wireCard();
    touch(card, 'pointerenter');
    touch(card, 'pointermove');
    touch(card, 'pointerleave');
    expect(card.classList.contains('interact-hover')).toBe(false);
    expect(calls).toEqual([]);
  });

  it('endCardHover runs the same end as a leave', () => {
    wireCard();
    fire(card, 'pointerenter');
    fire(card, 'pointermove');
    calls = [];

    endCardHover(card);
    expect(card.classList.contains('interact-hover')).toBe(false);
    expect(calls).toEqual(['end', 'deactivate 1', 'deactivate 2']);
  });

  it('endCardHover on a card with no intent only releases the hover source', () => {
    setInteractSource(card, 'hover', true);
    setInteractSource(card, 'press', true);

    endCardHover(card);
    expect(card.classList.contains('interact-hover')).toBe(false);
    // The press source is not the hover end's to release
    expect(card.classList.contains('interact')).toBe(true);
  });

  it('subscribeCardHoverIntent on a card with no intent takes no subscriber', () => {
    const onActivate = vi.fn();
    subscribeCardHoverIntent(card, { onActivate });
    // Wiring the intent afterwards starts a fresh list, so the earlier subscriber never runs
    setupCardHoverIntent(
      card,
      { onStart: () => {}, onEnd: () => {} },
      controller.signal
    );
    fire(card, 'pointerenter');
    fire(card, 'pointermove');
    expect(onActivate).not.toHaveBeenCalled();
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

/** Card DOM as shared-renderer builds it: the press is wired on `.card`, with the body and an image swipe surface as descendants, so a press can land on either. */
function buildPressCard(swipeSurfaceClasses = 'card-cover card-cover-slide'): {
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
    expect(onActivate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS);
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
    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS);
    expect(onActivate).toHaveBeenCalledOnce();
  });

  // A pen is not captured by the card it presses, so one slid off the card and lifted elsewhere sends the card no pointerup
  it('ends a pen press when that pen leaves the card', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);
    el.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerType: 'pen',
        pressure: 0.5,
        pointerId: 7,
      })
    );
    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS);
    expect(onActivate).toHaveBeenCalledOnce();

    el.dispatchEvent(
      new PointerEvent('pointerleave', {
        pointerType: 'pen',
        pressure: 0.5,
        pointerId: 7,
      })
    );
    vi.runAllTimers();

    expect(onDeactivate).toHaveBeenCalledOnce();
  });

  // A drag takes the pen, so its leave and lift never reach the card
  it('ends a pen press when the press turns into a drag', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);
    el.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerType: 'pen',
        pressure: 0.5,
        pointerId: 7,
      })
    );
    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS);
    expect(onActivate).toHaveBeenCalledOnce();

    el.dispatchEvent(new Event('dragstart', { bubbles: true }));
    vi.runAllTimers();

    expect(onDeactivate).toHaveBeenCalledOnce();
  });

  // A trackpad pointer leaving a hybrid device's card says nothing about the finger still pressing it
  it('keeps a press through another pointer leaving the card', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);
    el.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerType: 'touch',
        pointerId: 3,
      })
    );

    el.dispatchEvent(
      new PointerEvent('pointerleave', { pointerType: 'mouse', pointerId: 1 })
    );
    vi.runAllTimers();

    expect(onDeactivate).not.toHaveBeenCalled();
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
    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS);
    expect(onActivate).toHaveBeenCalledOnce();
  });

  it('should deactivate on pointerup', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);
    el.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })
    );
    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS + TOUCH_PRESS_MIN_VISIBLE_MS);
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
    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS + TOUCH_PRESS_MIN_VISIBLE_MS);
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
    // almost immediately. Two quick taps: each flashes at its lift.
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);
    const touch = { bubbles: true, pointerType: 'touch' } as const;

    el.dispatchEvent(new PointerEvent('pointerdown', touch));
    vi.advanceTimersByTime(30);
    el.dispatchEvent(new PointerEvent('pointerup', touch));

    // Second tap lifts 60ms later, while the first window still has 40ms left
    vi.advanceTimersByTime(30);
    el.dispatchEvent(new PointerEvent('pointerdown', touch));
    vi.advanceTimersByTime(30);
    el.dispatchEvent(new PointerEvent('pointerup', touch));
    expect(onActivate).toHaveBeenCalledTimes(2);

    // The first cycle's timer would have fired here and cleared the highlight
    vi.advanceTimersByTime(50);
    expect(onDeactivate).not.toHaveBeenCalled();

    // The second tap still gets its own full window
    vi.advanceTimersByTime(TOUCH_PRESS_MIN_VISIBLE_MS);
    expect(onDeactivate).toHaveBeenCalledOnce();
  });

  it('defers the press on a swipe surface until the defer window elapses', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });
    expect(onActivate).not.toHaveBeenCalled();

    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS);
    expect(onActivate).toHaveBeenCalledOnce();
  });

  // A scroll of the pane starts on the card body: a highlight switched on at pointerdown and off at the flick's lift stopped its momentum on iPad
  it('defers the press off a swipe surface too, where a scroll starts', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(bodyEl, 'pointerdown', { clientX: 40, clientY: 40 });
    expect(onActivate).not.toHaveBeenCalled();

    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS);
    expect(onActivate).toHaveBeenCalledOnce();

    // No second timer to double-fire it later
    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS * 2);
    expect(onActivate).toHaveBeenCalledOnce();
  });

  it('cancels the pending press when the scroll takes the pointer', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(bodyEl, 'pointerdown', { clientX: 40, clientY: 40 });
    touch(bodyEl, 'pointercancel', { clientX: 40, clientY: 40 });
    touch(bodyEl, 'pointerup', { clientX: 40, clientY: 40 });

    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS * 2);
    expect(onActivate).not.toHaveBeenCalled();
    expect(onDeactivate).not.toHaveBeenCalled();
  });

  // The Slide-mode cover carries `card-cover-slide` and no `multi-image`
  // class. A selector listing only `multi-image` matched nothing here, so a
  // Slide swipe activated at pointerdown and held the highlight all gesture.
  it('defers on a Slide cover, which carries no multi-image class', () => {
    ({ cardEl: el, swipeEl } = buildPressCard('card-cover card-cover-slide'));
    expect(swipeEl.classList.contains('multi-image')).toBe(false);
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });

    expect(onActivate).not.toHaveBeenCalled();
  });

  it.each([
    'card-cover card-cover-slide',
    'card-cover multi-image',
    'card-thumbnail multi-image',
  ])('defers on a "%s" surface', (classes) => {
    ({ cardEl: el, swipeEl } = buildPressCard(classes));
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });
    expect(onActivate).not.toHaveBeenCalled();

    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS);
    expect(onActivate).toHaveBeenCalledOnce();
  });

  it('cancels the pending press once the finger moves past the threshold horizontally', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });
    touch(swipeEl, 'pointermove', {
      clientX: 40 + SCRUB_DIRECTION_THRESHOLD + 1,
      clientY: 40,
    });

    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS * 2);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('cancels the pending press on vertical movement past the threshold', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });
    touch(swipeEl, 'pointermove', {
      clientX: 40,
      clientY: 40 + SCRUB_DIRECTION_THRESHOLD + 1,
    });

    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS * 2);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('keeps the pending press for movement at the threshold', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });
    touch(swipeEl, 'pointermove', {
      clientX: 40 + SCRUB_DIRECTION_THRESHOLD,
      clientY: 40 + SCRUB_DIRECTION_THRESHOLD,
    });

    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS);
    expect(onActivate).toHaveBeenCalledOnce();
  });

  it('a tap that lifts inside the defer window flashes the press for the minimum time', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });
    touch(swipeEl, 'pointerup', { clientX: 40, clientY: 40 });
    expect(onActivate).toHaveBeenCalledOnce();
    expect(onDeactivate).not.toHaveBeenCalled();

    vi.advanceTimersByTime(TOUCH_PRESS_MIN_VISIBLE_MS);
    expect(onDeactivate).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS * 2);
    expect(onActivate).toHaveBeenCalledOnce();
  });

  // Ended at the lift instead, the class change stopped the flick's momentum on iPad
  it('ends a held press at the first scroll of a scroller the card sits in, skipping the minimum visible time', () => {
    const pane = document.createElement('div');
    document.body.appendChild(pane);
    pane.appendChild(el);
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(bodyEl, 'pointerdown', { clientX: 40, clientY: 40 });
    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS);
    expect(onActivate).toHaveBeenCalledOnce();

    pane.dispatchEvent(new Event('scroll'));
    expect(onDeactivate).toHaveBeenCalledOnce();

    // The lift that follows has nothing left to end
    touch(bodyEl, 'pointerup', { clientX: 40, clientY: 200 });
    vi.advanceTimersByTime(TOUCH_PRESS_MIN_VISIBLE_MS * 2);
    expect(onDeactivate).toHaveBeenCalledOnce();
    pane.remove();
  });

  it('keeps a held press through a scroll elsewhere in the document', () => {
    const pane = document.createElement('div');
    const other = document.createElement('div');
    document.body.append(pane, other);
    pane.appendChild(el);
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(bodyEl, 'pointerdown', { clientX: 40, clientY: 40 });
    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS);
    other.dispatchEvent(new Event('scroll'));

    expect(onDeactivate).not.toHaveBeenCalled();
    pane.remove();
    other.remove();
  });

  it('a lift after the finger moved leaves the press unfired', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(bodyEl, 'pointerdown', { clientX: 40, clientY: 40 });
    touch(bodyEl, 'pointermove', {
      clientX: 40,
      clientY: 40 + SCRUB_DIRECTION_THRESHOLD + 1,
    });
    touch(bodyEl, 'pointerup', { clientX: 40, clientY: 80 });

    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS * 2);
    expect(onActivate).not.toHaveBeenCalled();
    expect(onDeactivate).not.toHaveBeenCalled();
  });

  it('aborting inside the defer window leaves the press unfired', () => {
    setupTouchPress(el, onActivate, onDeactivate, controller.signal);

    touch(swipeEl, 'pointerdown', { clientX: 40, clientY: 40 });
    controller.abort();

    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS * 2);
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
    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS);

    fire(card, 'pointerleave');

    expect(card.classList.contains('interact-hover')).toBe(false);
    expect(card.classList.contains('interact-press')).toBe(true);
    expect(card.classList.contains('interact')).toBe(true);
  });

  it('a finger press never sets the hover source on a hover-capable device', () => {
    touch(bodyEl, 'pointerdown');
    vi.advanceTimersByTime(TOUCH_PRESS_DEFER_MS);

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
