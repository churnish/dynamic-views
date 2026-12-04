import { vi } from 'vitest';
import {
  updateElementScrollGradient,
  updateScrollGradient,
  setupElementScrollGradient,
  watchPropertyScrollGradients,
  initializeScrollGradients,
  initializeScrollGradientsForCards,
  hasStaleScrollGradients,
} from '../../src/core/scroll-gradient';
import { SCROLL_TOLERANCE } from '../../src/core/constants';
import { installFakeRaf, type FakeRaf } from '../helpers/frame-queue';

/**
 * Creates a mock scrollable element with configurable dimensions
 */
function createScrollableElement(options: {
  scrollLeft?: number;
  scrollWidth?: number;
  clientWidth?: number;
  isConnected?: boolean;
}): HTMLElement {
  const el = document.createElement('div');
  Object.defineProperty(el, 'scrollLeft', {
    value: options.scrollLeft ?? 0,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(el, 'scrollWidth', {
    value: options.scrollWidth ?? 100,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(el, 'clientWidth', {
    value: options.clientWidth ?? 100,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(el, 'isConnected', {
    value: options.isConnected ?? true,
    configurable: true,
  });
  return el;
}

/**
 * Creates a property field with wrapper and content elements
 */
function createPropertyField(options: {
  wrapperScrollLeft?: number;
  wrapperClientWidth?: number;
  contentScrollWidth?: number;
  contentClientWidth?: number;
  isConnected?: boolean;
}): HTMLElement {
  const field = document.createElement('div');
  field.className = 'property';
  Object.defineProperty(field, 'isConnected', {
    value: options.isConnected ?? true,
    configurable: true,
  });

  const wrapper = document.createElement('div');
  wrapper.className = 'property-value-wrapper';
  Object.defineProperty(wrapper, 'scrollLeft', {
    value: options.wrapperScrollLeft ?? 0,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(wrapper, 'clientWidth', {
    value: options.wrapperClientWidth ?? 100,
    writable: true,
    configurable: true,
  });

  const content = document.createElement('div');
  content.className = 'property-value';
  Object.defineProperty(content, 'scrollWidth', {
    value: options.contentScrollWidth ?? 100,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(content, 'clientWidth', {
    value: options.contentClientWidth ?? 100,
    writable: true,
    configurable: true,
  });

  wrapper.appendChild(content);
  field.appendChild(wrapper);

  return field;
}

describe('scroll-gradient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Mock requestAnimationFrame
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 0;
    });
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  describe('updateElementScrollGradient', () => {
    it('✓ adds no gradient when content fits', () => {
      const el = createScrollableElement({
        scrollWidth: 100,
        clientWidth: 100,
      });

      updateElementScrollGradient(el);

      expect(el.classList.contains('scroll-gradient-left')).toBe(false);
      expect(el.classList.contains('scroll-gradient-right')).toBe(false);
      expect(el.classList.contains('scroll-gradient-both')).toBe(false);
    });

    it('✓ adds right gradient when at start with overflow', () => {
      const el = createScrollableElement({
        scrollLeft: 0,
        scrollWidth: 200,
        clientWidth: 100,
      });

      updateElementScrollGradient(el);

      expect(el.classList.contains('scroll-gradient-right')).toBe(true);
      expect(el.classList.contains('scroll-gradient-left')).toBe(false);
      expect(el.classList.contains('scroll-gradient-both')).toBe(false);
    });

    it('✓ adds left gradient when at end with overflow', () => {
      const el = createScrollableElement({
        scrollLeft: 100,
        scrollWidth: 200,
        clientWidth: 100,
      });

      updateElementScrollGradient(el);

      expect(el.classList.contains('scroll-gradient-left')).toBe(true);
      expect(el.classList.contains('scroll-gradient-right')).toBe(false);
      expect(el.classList.contains('scroll-gradient-both')).toBe(false);
    });

    it('✓ adds both gradients when in middle', () => {
      const el = createScrollableElement({
        scrollLeft: 50,
        scrollWidth: 200,
        clientWidth: 100,
      });

      updateElementScrollGradient(el);

      expect(el.classList.contains('scroll-gradient-both')).toBe(true);
      expect(el.classList.contains('scroll-gradient-left')).toBe(false);
      expect(el.classList.contains('scroll-gradient-right')).toBe(false);
    });

    it('✓ respects SCROLL_TOLERANCE at start boundary', () => {
      const el = createScrollableElement({
        scrollLeft: SCROLL_TOLERANCE,
        scrollWidth: 200,
        clientWidth: 100,
      });

      updateElementScrollGradient(el);

      // At exactly tolerance, should still be considered "at start"
      expect(el.classList.contains('scroll-gradient-right')).toBe(true);
    });

    it('✓ respects SCROLL_TOLERANCE at end boundary', () => {
      const el = createScrollableElement({
        scrollLeft: 100 - SCROLL_TOLERANCE,
        scrollWidth: 200,
        clientWidth: 100,
      });

      updateElementScrollGradient(el);

      // At exactly tolerance from end, should still be considered "at end"
      expect(el.classList.contains('scroll-gradient-left')).toBe(true);
    });

    it('✓ skips update when element disconnected', () => {
      const el = createScrollableElement({
        scrollWidth: 200,
        clientWidth: 100,
        isConnected: false,
      });

      updateElementScrollGradient(el);

      expect(el.classList.contains('scroll-gradient-right')).toBe(false);
    });

    it('✓ skips update when clientWidth is zero', () => {
      const el = createScrollableElement({
        scrollWidth: 200,
        clientWidth: 0,
      });

      updateElementScrollGradient(el);

      expect(el.classList.contains('scroll-gradient-right')).toBe(false);
    });

    it('✓ removes gradient when content no longer overflows', () => {
      const el = createScrollableElement({
        scrollLeft: 0,
        scrollWidth: 200,
        clientWidth: 100,
      });

      updateElementScrollGradient(el);
      expect(el.classList.contains('scroll-gradient-right')).toBe(true);

      // Simulate resize where content now fits
      Object.defineProperty(el, 'scrollWidth', {
        value: 100,
        configurable: true,
      });
      updateElementScrollGradient(el);

      expect(el.classList.contains('scroll-gradient-right')).toBe(false);
    });

    it('✓ caches gradient class to skip no-op updates', () => {
      const el = createScrollableElement({
        scrollLeft: 0,
        scrollWidth: 200,
        clientWidth: 100,
      });

      const toggleSpy = vi.spyOn(el.classList, 'toggle');

      updateElementScrollGradient(el);
      expect(toggleSpy).toHaveBeenCalled();

      toggleSpy.mockClear();
      updateElementScrollGradient(el);
      // Second call with same state should skip (cached)
      expect(toggleSpy).not.toHaveBeenCalled();
    });
  });

  describe('updateScrollGradient', () => {
    it('✓ adds gradient to wrapper when content overflows', () => {
      const field = createPropertyField({
        wrapperClientWidth: 100,
        contentScrollWidth: 200,
        contentClientWidth: 200,
      });

      updateScrollGradient(field);

      const wrapper = field.querySelector('.property-value-wrapper')!;
      expect(wrapper.classList.contains('scroll-gradient-right')).toBe(true);
    });

    it('✓ removes gradient when content fits', () => {
      const field = createPropertyField({
        wrapperClientWidth: 100,
        contentScrollWidth: 80,
        contentClientWidth: 80,
      });

      updateScrollGradient(field);

      const wrapper = field.querySelector('.property-value-wrapper')!;
      expect(wrapper.classList.contains('scroll-gradient-right')).toBe(false);
    });

    it('✓ skips when element disconnected', () => {
      const field = createPropertyField({
        wrapperClientWidth: 100,
        contentScrollWidth: 200,
        isConnected: false,
      });

      updateScrollGradient(field);

      expect(
        field
          .querySelector('.property-value-wrapper')!
          .classList.contains('scroll-gradient-right')
      ).toBe(false);
    });

    it('✓ skips when wrapper not found', () => {
      const field = document.createElement('div');
      field.className = 'property';
      Object.defineProperty(field, 'isConnected', {
        value: true,
        configurable: true,
      });

      expect(() => updateScrollGradient(field)).not.toThrow();
    });

    it('✓ skips when content not found', () => {
      const field = document.createElement('div');
      field.className = 'property';
      Object.defineProperty(field, 'isConnected', {
        value: true,
        configurable: true,
      });

      const wrapper = document.createElement('div');
      wrapper.className = 'property-value-wrapper';
      field.appendChild(wrapper);

      expect(() => updateScrollGradient(field)).not.toThrow();
    });

    it('✓ skips when wrapper has zero width', () => {
      const field = createPropertyField({
        wrapperClientWidth: 0,
        contentScrollWidth: 200,
        contentClientWidth: 200,
      });

      updateScrollGradient(field);

      expect(
        field
          .querySelector('.property-value-wrapper')!
          .classList.contains('scroll-gradient-right')
      ).toBe(false);
    });

    it('✓ skips when content has zero width', () => {
      const field = createPropertyField({
        wrapperClientWidth: 100,
        contentScrollWidth: 200,
        contentClientWidth: 0,
      });

      updateScrollGradient(field);

      expect(
        field
          .querySelector('.property-value-wrapper')!
          .classList.contains('scroll-gradient-right')
      ).toBe(false);
    });

    it('✓ uses contentScrollWidth for gradient calculation', () => {
      const field = createPropertyField({
        wrapperScrollLeft: 50,
        wrapperClientWidth: 100,
        contentScrollWidth: 200,
        contentClientWidth: 200,
      });

      updateScrollGradient(field);

      const wrapper = field.querySelector('.property-value-wrapper')!;
      // In middle: should have both gradients
      expect(wrapper.classList.contains('scroll-gradient-both')).toBe(true);
    });
  });

  describe('setupElementScrollGradient', () => {
    it('✓ attaches scroll listener', () => {
      const el = createScrollableElement({
        scrollWidth: 200,
        clientWidth: 100,
      });
      const addEventSpy = vi.spyOn(el, 'addEventListener');

      setupElementScrollGradient(el);

      expect(addEventSpy).toHaveBeenCalledWith(
        'scroll',
        expect.any(Function),
        expect.objectContaining({ signal: undefined })
      );
    });

    it('✓ applies initial gradient via RAF', () => {
      const el = createScrollableElement({
        scrollLeft: 0,
        scrollWidth: 200,
        clientWidth: 100,
      });

      setupElementScrollGradient(el);

      expect(el.classList.contains('scroll-gradient-right')).toBe(true);
    });

    it('✓ respects AbortSignal', () => {
      const el = createScrollableElement({
        scrollWidth: 200,
        clientWidth: 100,
      });
      const controller = new AbortController();
      const addEventSpy = vi.spyOn(el, 'addEventListener');

      setupElementScrollGradient(el, controller.signal);

      expect(addEventSpy).toHaveBeenCalledWith(
        'scroll',
        expect.any(Function),
        expect.objectContaining({ signal: controller.signal })
      );
    });
  });

  describe('watchPropertyScrollGradients', () => {
    let raf: FakeRaf;
    let stopWatching: (() => void) | null;

    beforeEach(() => {
      // The suite's synchronous frame stub would hide whether an update waits for the frame
      vi.mocked(window.requestAnimationFrame).mockRestore();
      raf = installFakeRaf();
      stopWatching = null;
    });

    afterEach(() => {
      stopWatching?.();
      raf.restore();
    });

    /** A row at the start of an overflowing value, inside a card inside the view container. */
    function mountRow(container: HTMLElement): {
      field: HTMLElement;
      wrapper: HTMLElement;
    } {
      const field = createPropertyField({
        wrapperScrollLeft: 0,
        wrapperClientWidth: 100,
        contentScrollWidth: 200,
        contentClientWidth: 200,
      });
      container.createDiv('card').appendChild(field);
      return {
        field,
        wrapper: field.querySelector<HTMLElement>('.property-value-wrapper')!,
      };
    }

    /** A user scroll of `wrapper` to `scrollLeft`: a scroll event does not bubble, so only a capturing ancestor sees it. */
    function scrollTo(wrapper: HTMLElement, scrollLeft: number): void {
      Object.defineProperty(wrapper, 'scrollLeft', {
        value: scrollLeft,
        writable: true,
        configurable: true,
      });
      wrapper.dispatchEvent(new Event('scroll'));
    }

    it('✓ updates a scrolled row in the next frame', () => {
      const container = document.createElement('div');
      const { wrapper } = mountRow(container);
      stopWatching = watchPropertyScrollGradients(container);

      scrollTo(wrapper, 50);
      expect(wrapper.classList.contains('scroll-gradient-both')).toBe(false);
      raf.flush();

      expect(wrapper.classList.contains('scroll-gradient-both')).toBe(true);
    });

    // A card mounted after the watch started, as every virtual mount is, needs no wiring of its own
    it('✓ covers rows mounted after the watch started', () => {
      const container = document.createElement('div');
      stopWatching = watchPropertyScrollGradients(container);
      const { wrapper } = mountRow(container);

      scrollTo(wrapper, 100);
      raf.flush();

      expect(wrapper.classList.contains('scroll-gradient-left')).toBe(true);
    });

    it('✓ attaches no listener to a row', () => {
      const container = document.createElement('div');
      const { wrapper } = mountRow(container);
      const addListener = vi.spyOn(wrapper, 'addEventListener');

      stopWatching = watchPropertyScrollGradients(container);

      expect(addListener).not.toHaveBeenCalled();
    });

    // Scroll events arrive several times a frame
    it('✓ updates every row scrolled within a frame in one frame, each once', () => {
      const container = document.createElement('div');
      const first = mountRow(container);
      const second = mountRow(container);
      stopWatching = watchPropertyScrollGradients(container);

      scrollTo(first.wrapper, 20);
      scrollTo(first.wrapper, 40);
      scrollTo(second.wrapper, 100);
      expect(raf.pending()).toBe(1);
      // Each update reads the row's scrollLeft once
      let firstReads = 0;
      Object.defineProperty(first.wrapper, 'scrollLeft', {
        get: () => {
          firstReads++;
          return 40;
        },
        configurable: true,
      });
      raf.flush();

      expect(firstReads).toBe(1);
      expect(first.wrapper.classList.contains('scroll-gradient-both')).toBe(
        true
      );
      expect(second.wrapper.classList.contains('scroll-gradient-left')).toBe(
        true
      );
    });

    // Titles, subtitles and poster bodies keep listeners of their own
    it('✓ ignores a scroll of anything but a row wrapper', () => {
      const container = document.createElement('div');
      const title = container.createDiv('card').createDiv('card-title');
      stopWatching = watchPropertyScrollGradients(container);

      title.dispatchEvent(new Event('scroll'));

      expect(raf.pending()).toBe(0);
    });

    it('✓ removes the listener and cancels a pending frame when stopped', () => {
      const container = document.createElement('div');
      const { wrapper } = mountRow(container);
      const stop = watchPropertyScrollGradients(container);
      scrollTo(wrapper, 50);

      stop();
      expect(raf.pending()).toBe(0);
      scrollTo(wrapper, 60);

      expect(raf.pending()).toBe(0);
      expect(wrapper.classList.contains('scroll-gradient-both')).toBe(false);
    });

    // A view moved into a popout must schedule from the popout's window: a frame left pending in the window it left may never run
    it("✓ moves a pending frame to the container's new window", () => {
      const container = document.createElement('div');
      const { wrapper } = mountRow(container);
      stopWatching = watchPropertyScrollGradients(container);
      scrollTo(wrapper, 50);
      expect(raf.pending()).toBe(1);
      const popoutFrames: FrameRequestCallback[] = [];
      const popoutWindow = {
        requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
          popoutFrames.push(cb);
          return 7;
        }),
        cancelAnimationFrame: vi.fn(),
      };
      Object.defineProperty(container, 'ownerDocument', {
        value: { defaultView: popoutWindow },
        configurable: true,
      });

      scrollTo(wrapper, 100);

      expect(raf.pending()).toBe(0);
      expect(popoutWindow.requestAnimationFrame).toHaveBeenCalledTimes(1);
      popoutFrames[0](0);
      expect(wrapper.classList.contains('scroll-gradient-left')).toBe(true);
    });
  });

  describe('initializeScrollGradients', () => {
    it('✓ batch-initializes all property fields', () => {
      const container = document.createElement('div');
      const field1 = createPropertyField({
        wrapperClientWidth: 100,
        contentScrollWidth: 200,
        contentClientWidth: 200,
      });
      const field2 = createPropertyField({
        wrapperClientWidth: 100,
        contentScrollWidth: 80,
        contentClientWidth: 80,
      });
      container.appendChild(field1);
      container.appendChild(field2);

      initializeScrollGradients(container);

      const wrapper1 = field1.querySelector('.property-value-wrapper')!;
      const wrapper2 = field2.querySelector('.property-value-wrapper')!;

      expect(wrapper1.classList.contains('scroll-gradient-right')).toBe(true);

      expect(wrapper2.classList.contains('scroll-gradient-right')).toBe(false);
    });

    it('✓ processes side-by-side fields on the first pass', () => {
      const container = document.createElement('div');
      const propertyPair = document.createElement('div');
      propertyPair.className = 'property-pair';

      const field = createPropertyField({
        wrapperClientWidth: 100,
        contentScrollWidth: 200,
        contentClientWidth: 200,
      });
      field.classList.add('pair-left');
      propertyPair.appendChild(field);
      container.appendChild(propertyPair);

      initializeScrollGradients(container);

      expect(
        field
          .querySelector('.property-value-wrapper')!
          .classList.contains('scroll-gradient-right')
      ).toBe(true);
    });

    it('✓ processes side-by-side fields in compact mode', () => {
      const container = document.createElement('div');
      const card = document.createElement('div');
      card.className = 'card compact-mode';

      const propertyPair = document.createElement('div');
      propertyPair.className = 'property-pair';

      const field = createPropertyField({
        wrapperClientWidth: 100,
        contentScrollWidth: 200,
        contentClientWidth: 200,
      });
      field.classList.add('pair-left');
      propertyPair.appendChild(field);
      card.appendChild(propertyPair);
      container.appendChild(card);

      initializeScrollGradients(container);

      expect(
        field
          .querySelector('.property-value-wrapper')!
          .classList.contains('scroll-gradient-right')
      ).toBe(true);
    });

    it('✓ skips fields with zero-width wrapper', () => {
      const container = document.createElement('div');
      const field = createPropertyField({
        wrapperClientWidth: 0,
        contentScrollWidth: 200,
        contentClientWidth: 200,
      });
      container.appendChild(field);

      initializeScrollGradients(container);

      expect(
        field
          .querySelector('.property-value-wrapper')!
          .classList.contains('scroll-gradient-right')
      ).toBe(false);
    });

    it('✓ skips fields with zero-width content', () => {
      const container = document.createElement('div');
      const field = createPropertyField({
        wrapperClientWidth: 100,
        contentScrollWidth: 200,
        contentClientWidth: 0,
      });
      container.appendChild(field);

      initializeScrollGradients(container);

      expect(
        field
          .querySelector('.property-value-wrapper')!
          .classList.contains('scroll-gradient-right')
      ).toBe(false);
    });

    it('✓ removes the fade when content fits', () => {
      const container = document.createElement('div');
      const field = createPropertyField({
        wrapperClientWidth: 100,
        contentScrollWidth: 80,
        contentClientWidth: 80,
      });
      field
        .querySelector('.property-value-wrapper')!
        .classList.add('scroll-gradient-right');
      container.appendChild(field);

      initializeScrollGradients(container);

      expect(
        field
          .querySelector('.property-value-wrapper')!
          .classList.contains('scroll-gradient-right')
      ).toBe(false);
    });
  });

  // With truncation on, an overflowing value is cut short, and the pass records which link its ellipsis lands in for the stylesheet to color it
  describe('cut link classes', () => {
    const TRUNCATE_CLASS = 'dynamic-views-truncate-property-values';

    afterEach(() => {
      document.body.classList.remove(TRUNCATE_CLASS);
    });

    /** A value 100px wide at 10px font, so the cut probe sits at x = 90, spanned by one internal link. Overflowing, it is 200px wide in a 100px wrapper; otherwise it fits. In the document, since a detached element has no computed font size. */
    function fieldWithLinkAtProbe(options: { overflowing: boolean }): {
      container: HTMLElement;
      content: HTMLElement;
    } {
      const field = createPropertyField({
        wrapperClientWidth: 100,
        contentScrollWidth: options.overflowing ? 200 : 80,
        contentClientWidth: options.overflowing ? 100 : 80,
      });
      const content = field.querySelector<HTMLElement>('.property-value')!;
      content.style.fontSize = '10px';
      content.getBoundingClientRect = () => new DOMRect(0, 0, 100, 20);
      const link = document.createElement('a');
      link.className = 'internal-link';
      link.getBoundingClientRect = () => new DOMRect(50, 0, 100, 20);
      content.appendChild(link);
      const container = document.body.appendChild(
        document.createElement('div')
      );
      container.appendChild(field);
      return { container, content };
    }

    it('✓ marks the link an overflowing value is cut in', () => {
      document.body.classList.add(TRUNCATE_CLASS);
      const { container, content } = fieldWithLinkAtProbe({
        overflowing: true,
      });

      initializeScrollGradients(container);

      expect(content.classList.contains('cut-in-internal-link')).toBe(true);
    });

    it('✓ clears the mark when truncation is off', () => {
      const { container, content } = fieldWithLinkAtProbe({
        overflowing: true,
      });
      content.classList.add('cut-in-internal-link');

      initializeScrollGradients(container);

      expect(content.classList.contains('cut-in-internal-link')).toBe(false);
    });

    it('✓ clears the mark when the value fits', () => {
      document.body.classList.add(TRUNCATE_CLASS);
      const { container, content } = fieldWithLinkAtProbe({
        overflowing: false,
      });
      content.classList.add('cut-in-internal-link');

      initializeScrollGradients(container);

      expect(content.classList.contains('cut-in-internal-link')).toBe(false);
    });
  });

  // A reveal changes no size, so the gradient passes record every card they skip while it is content-hidden, for the reveal paths to catch up
  describe('stale gradients on content-hidden cards', () => {
    /** A card holding one row that overflows its 100px wrapper, so any pass that reads it writes a right fade. */
    function cardWithOverflowingRow(options: { hidden: boolean }): {
      card: HTMLElement;
      field: HTMLElement;
      wrapper: HTMLElement;
    } {
      const card = document.createElement('div');
      card.className = options.hidden ? 'card content-hidden' : 'card';
      const field = createPropertyField({
        wrapperClientWidth: 100,
        contentScrollWidth: 200,
        contentClientWidth: 200,
      });
      card.appendChild(field);
      const wrapper = field.querySelector<HTMLElement>(
        '.property-value-wrapper'
      )!;
      return { card, field, wrapper };
    }

    it('✓ initializeScrollGradientsForCards skips a hidden card and reports it stale', () => {
      const { card, wrapper } = cardWithOverflowingRow({ hidden: true });

      initializeScrollGradientsForCards([card]);

      expect(wrapper.classList.contains('scroll-gradient-right')).toBe(false);
      expect(hasStaleScrollGradients(card)).toBe(true);
    });

    it('✓ initializeScrollGradientsForCards catches the card up once un-hidden and clears its stale state', () => {
      const { card, wrapper } = cardWithOverflowingRow({ hidden: true });
      initializeScrollGradientsForCards([card]);

      card.classList.remove('content-hidden');
      initializeScrollGradientsForCards([card]);

      expect(wrapper.classList.contains('scroll-gradient-right')).toBe(true);
      expect(hasStaleScrollGradients(card)).toBe(false);
    });

    it('✓ initializeScrollGradients records a hidden card and not a visible one', () => {
      const hidden = cardWithOverflowingRow({ hidden: true });
      const visible = cardWithOverflowingRow({ hidden: false });
      const container = document.createElement('div');
      container.append(hidden.card, visible.card);

      initializeScrollGradients(container);

      expect(
        hidden.field
          .querySelector('.property-value-wrapper')!
          .classList.contains('scroll-gradient-right')
      ).toBe(false);
      expect(hasStaleScrollGradients(hidden.card)).toBe(true);
      expect(
        visible.field
          .querySelector('.property-value-wrapper')!
          .classList.contains('scroll-gradient-right')
      ).toBe(true);
      expect(hasStaleScrollGradients(visible.card)).toBe(false);
    });

    it('✓ the field-scoped pass records a hidden card too', () => {
      const single = cardWithOverflowingRow({ hidden: true });

      updateScrollGradient(single.field);

      expect(hasStaleScrollGradients(single.card)).toBe(true);
    });
  });

  describe('gradient class mutual exclusivity', () => {
    it('✓ only one gradient class active at a time', () => {
      const el = createScrollableElement({
        scrollLeft: 0,
        scrollWidth: 200,
        clientWidth: 100,
      });

      updateElementScrollGradient(el);
      expect(el.classList.contains('scroll-gradient-right')).toBe(true);

      Object.defineProperty(el, 'scrollLeft', {
        value: 50,
        configurable: true,
      });
      updateElementScrollGradient(el);

      const classes = [
        el.classList.contains('scroll-gradient-left'),
        el.classList.contains('scroll-gradient-right'),
        el.classList.contains('scroll-gradient-both'),
      ];
      const activeCount = classes.filter(Boolean).length;

      expect(activeCount).toBeLessThanOrEqual(1);
    });
  });

  describe('edge cases', () => {
    it('✓ handles exactly scrollable boundary', () => {
      // Need overflow > SCROLL_TOLERANCE for gradient to appear
      const el = createScrollableElement({
        scrollWidth: 100 + SCROLL_TOLERANCE + 1,
        clientWidth: 100,
      });

      updateElementScrollGradient(el);

      expect(el.classList.contains('scroll-gradient-right')).toBe(true);
    });

    it('✓ handles large scroll values', () => {
      const el = createScrollableElement({
        scrollLeft: 10000,
        scrollWidth: 20000,
        clientWidth: 100,
      });

      updateElementScrollGradient(el);

      expect(el.classList.contains('scroll-gradient-both')).toBe(true);
    });

    it('✓ handles empty container gracefully', () => {
      const container = document.createElement('div');

      expect(() => initializeScrollGradients(container)).not.toThrow();
      expect(() => watchPropertyScrollGradients(container)()).not.toThrow();
    });
  });

  describe('scroll event handling', () => {
    beforeEach(() => {
      // Mock RAF to execute synchronously for predictable testing
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
        cb(0);
        return 0;
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('✓ scroll event triggers gradient update on scrollable element', () => {
      // Test updateElementScrollGradient with a directly scrollable element (like title)
      const el = createScrollableElement({
        scrollLeft: 0,
        scrollWidth: 200,
        clientWidth: 100,
      });

      // Setup scroll gradient (attaches listener to element itself)
      setupElementScrollGradient(el, undefined);

      // Initially should have right gradient (at start)
      expect(el.classList.contains('scroll-gradient-right')).toBe(true);

      // Simulate scroll to middle
      Object.defineProperty(el, 'scrollLeft', {
        value: 50,
        writable: true,
        configurable: true,
      });

      // Dispatch scroll event
      el.dispatchEvent(new Event('scroll'));

      // Should now show both gradients
      expect(el.classList.contains('scroll-gradient-both')).toBe(true);
    });

    it('✓ abort signal stops scroll listener', () => {
      // Test with directly scrollable element (like title)
      const el = createScrollableElement({
        scrollLeft: 0,
        scrollWidth: 200,
        clientWidth: 100,
      });

      const controller = new AbortController();
      setupElementScrollGradient(el, controller.signal);

      // Initially should have right gradient
      expect(el.classList.contains('scroll-gradient-right')).toBe(true);

      // Abort controller
      controller.abort();

      // Simulate scroll to middle
      Object.defineProperty(el, 'scrollLeft', {
        value: 50,
        writable: true,
        configurable: true,
      });

      // Dispatch scroll event - should NOT update since aborted
      el.dispatchEvent(new Event('scroll'));

      // Should still show right gradient (not updated to "both")
      expect(el.classList.contains('scroll-gradient-right')).toBe(true);
      expect(el.classList.contains('scroll-gradient-both')).toBe(false);
    });

    it('✓ scroll event on wrapper updates field gradient', () => {
      const container = document.createElement('div');
      const field = createPropertyField({
        wrapperScrollLeft: 0,
        wrapperClientWidth: 100,
        contentScrollWidth: 200,
        contentClientWidth: 200,
      });
      container.appendChild(field);

      const wrapper = field.querySelector(
        '.property-value-wrapper'
      ) as HTMLElement;

      // Setup via the view-level watch
      const stopWatching = watchPropertyScrollGradients(container);
      initializeScrollGradients(container);

      expect(wrapper.classList.contains('scroll-gradient-right')).toBe(true);

      // Scroll to end
      Object.defineProperty(wrapper, 'scrollLeft', {
        value: 100,
        writable: true,
        configurable: true,
      });

      wrapper.dispatchEvent(new Event('scroll'));

      expect(wrapper.classList.contains('scroll-gradient-left')).toBe(true);
      stopWatching();
    });
  });
});
