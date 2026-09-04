import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  computeEdgeFade,
  createEmbedScrollFade,
  FADE_DISTANCE,
} from '../../src/core/embed-scroll-fade';

describe('computeEdgeFade', () => {
  // A 400px pane over 1000px of content: 600px of overflow.
  const scrollHeight = 1000;
  const clientHeight = 400;

  it('shows no top fade at rest', () => {
    expect(computeEdgeFade(0, scrollHeight, clientHeight).top).toBe(0);
  });

  it('shows a full bottom fade at rest', () => {
    expect(computeEdgeFade(0, scrollHeight, clientHeight).bottom).toBe(1);
  });

  it('reaches a full top fade at the fade distance', () => {
    expect(computeEdgeFade(FADE_DISTANCE, scrollHeight, clientHeight).top).toBe(
      1
    );
  });

  it('clamps the top fade past the fade distance', () => {
    expect(computeEdgeFade(500, scrollHeight, clientHeight).top).toBe(1);
  });

  it('tracks the top fade continuously through the first half', () => {
    expect(
      computeEdgeFade(FADE_DISTANCE / 2, scrollHeight, clientHeight).top
    ).toBe(0.5);
  });

  it('mirrors the bottom fade against the remaining overflow', () => {
    const overflow = scrollHeight - clientHeight;
    expect(
      computeEdgeFade(overflow - FADE_DISTANCE / 2, scrollHeight, clientHeight)
        .bottom
    ).toBe(0.5);
  });

  it('drops the bottom fade at the end of the scroll', () => {
    const overflow = scrollHeight - clientHeight;
    expect(computeEdgeFade(overflow, scrollHeight, clientHeight).bottom).toBe(
      0
    );
  });

  it('shows both edges mid-scroll', () => {
    const result = computeEdgeFade(300, scrollHeight, clientHeight);
    expect(result.top).toBe(1);
    expect(result.bottom).toBe(1);
  });

  it('yields zero at both edges when the content fits the pane', () => {
    // A zero divisor would give NaN, which CSS drops as an invalid opacity.
    expect(computeEdgeFade(0, 400, 400)).toEqual({ top: 0, bottom: 0 });
  });

  it('yields zero at both edges when the pane exceeds the content', () => {
    expect(computeEdgeFade(0, 200, 400)).toEqual({ top: 0, bottom: 0 });
  });
});

describe('createEmbedScrollFade', () => {
  /** jsdom has no ResizeObserver, and the controller constructs one unconditionally. */
  class StubResizeObserver {
    static instances: StubResizeObserver[] = [];
    observed: Element[] = [];
    disconnected = false;
    constructor(public callback: () => void) {
      StubResizeObserver.instances.push(this);
    }
    observe(el: Element): void {
      this.observed.push(el);
    }
    unobserve(): void {}
    disconnect(): void {
      this.disconnected = true;
    }
  }

  /** .bases-view holding the single content child the strips must bracket. */
  function mount(): { scrollEl: HTMLElement; containerEl: HTMLElement } {
    const scrollEl = document.createElement('div');
    scrollEl.className = 'bases-view';
    const containerEl = document.createElement('div');
    containerEl.className = 'dynamic-views';
    scrollEl.appendChild(containerEl);
    document.body.appendChild(scrollEl);
    return { scrollEl, containerEl };
  }

  const topEl = (el: HTMLElement) =>
    el.querySelector('.dynamic-views-embed-fade-top');
  const bottomEl = (el: HTMLElement) =>
    el.querySelector('.dynamic-views-embed-fade-bottom');

  beforeEach(() => {
    StubResizeObserver.instances = [];
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver =
      StubResizeObserver;
    document.body.className = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
  });

  // The sticky offsets and negative margins only resolve when the strips
  // bracket the content — presence alone is not enough.
  it('mounts the strips as the scroller first and last child', () => {
    const { scrollEl, containerEl } = mount();

    createEmbedScrollFade(scrollEl, containerEl);

    expect(scrollEl.firstElementChild).toBe(topEl(scrollEl));
    expect(scrollEl.lastElementChild).toBe(bottomEl(scrollEl));
  });

  it('re-attaches both strips after a re-render empties the scroller', () => {
    const { scrollEl, containerEl } = mount();
    const fade = createEmbedScrollFade(scrollEl, containerEl);
    scrollEl.replaceChildren(containerEl);
    expect(topEl(scrollEl)).toBeNull();
    expect(bottomEl(scrollEl)).toBeNull();

    fade.update();

    expect(scrollEl.firstElementChild).toBe(topEl(scrollEl));
    expect(scrollEl.lastElementChild).toBe(bottomEl(scrollEl));
  });

  it('restores the bracket when a later child displaces the bottom strip', () => {
    const { scrollEl, containerEl } = mount();
    const fade = createEmbedScrollFade(scrollEl, containerEl);
    scrollEl.appendChild(document.createElement('div'));

    fade.update();

    expect(scrollEl.lastElementChild).toBe(bottomEl(scrollEl));
  });

  it('observes both the scroller and the content element', () => {
    const { scrollEl, containerEl } = mount();

    createEmbedScrollFade(scrollEl, containerEl);

    expect(StubResizeObserver.instances[0].observed).toEqual([
      scrollEl,
      containerEl,
    ]);
  });

  it('removes both strips and disconnects the observer on destroy', () => {
    const { scrollEl, containerEl } = mount();
    const fade = createEmbedScrollFade(scrollEl, containerEl);

    fade.destroy();

    expect(topEl(scrollEl)).toBeNull();
    expect(bottomEl(scrollEl)).toBeNull();
    expect(StubResizeObserver.instances[0].disconnected).toBe(true);
  });

  // Every rule that sizes and paints the strips is gated on the class being
  // absent, so there is nothing to drive — and nothing to insert — while it is on.
  it('writes nothing while the fade opt-out class is set', () => {
    document.body.className = 'dynamic-views-hide-embed-scroll-fade';
    const { scrollEl, containerEl } = mount();

    createEmbedScrollFade(scrollEl, containerEl);

    expect(scrollEl.children).toHaveLength(1);
  });

  // A ResizeObserver built from the main window silently never fires on a
  // popout element, so the constructor has to come off the element's own window.
  it('builds the observer from the element own window', () => {
    const mainObserve = vi.fn();
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe = mainObserve;
      unobserve(): void {}
      disconnect(): void {}
    };
    const popoutObserve = vi.fn();
    const scrollEl = document.createElement('div');
    Object.defineProperty(scrollEl, 'ownerDocument', {
      configurable: true,
      value: {
        defaultView: {
          ResizeObserver: class {
            observe = popoutObserve;
            unobserve(): void {}
            disconnect(): void {}
          },
          createDiv: (cls: string) => {
            const el = document.createElement('div');
            el.className = cls;
            return el;
          },
        },
      },
    });

    createEmbedScrollFade(scrollEl, scrollEl);

    expect(popoutObserve).toHaveBeenCalledWith(scrollEl);
    expect(mainObserve).not.toHaveBeenCalled();
  });
});
