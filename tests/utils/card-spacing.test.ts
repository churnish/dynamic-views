import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { MockInstance } from 'vitest';
import {
  cardSpacingVar,
  clearCardSpacingCache,
  getCardSpacing,
} from '../../src/utils/card-spacing';
import { VIEW_DEFAULTS } from '../../src/constants';
import { PHONE_CARD_GAP } from '../../src/core/constants';

// The writer in applyViewContainerStyles and getCardSpacing's reader must name the same variable
describe('cardSpacingVar', () => {
  it('names the phone variable for the phone layout', () => {
    expect(cardSpacingVar(true)).toBe('--dynamic-views-card-spacing-phone');
  });

  it('names the desktop variable for every other layout', () => {
    expect(cardSpacingVar(false)).toBe('--dynamic-views-card-spacing-desktop');
  });
});

describe('getCardSpacing', () => {
  let mockGetComputedStyle: MockInstance;
  let mockClassList: Set<string>;

  /** A container outside any embed. */
  function makeContainer(): HTMLElement {
    const container = document.createElement('div');
    container.closest = vi.fn().mockReturnValue(null);
    return container;
  }

  /** A container inside a `.bases-embed` wrapper. */
  function makeEmbeddedContainer(): HTMLElement {
    const container = document.createElement('div');
    container.closest = vi.fn((selector: string) =>
      selector === '.bases-embed' ? document.createElement('div') : null
    );
    return container;
  }

  beforeEach(() => {
    clearCardSpacingCache();

    mockGetComputedStyle = vi
      .spyOn(window, 'getComputedStyle')
      .mockReturnValue({
        getPropertyValue: (name: string) => '',
      } as CSSStyleDeclaration);

    // Mock body classList
    mockClassList = new Set<string>();
    Object.defineProperty(document.body, 'classList', {
      value: {
        contains: (className: string) => mockClassList.has(className),
        add: (className: string) => mockClassList.add(className),
        remove: (className: string) => mockClassList.delete(className),
      },
      configurable: true,
    });
  });

  afterEach(() => {
    mockGetComputedStyle.mockRestore();
    mockClassList.clear();
    // The stub is an own property on the one document.body every suite shares, so deleting it is what lets the prototype's real classList answer again
    delete (document.body as unknown as Record<string, unknown>).classList;
  });

  it('falls back to the per-view default gap on desktop', () => {
    expect(getCardSpacing()).toBe(VIEW_DEFAULTS.cardGap);
  });

  it('falls back to the fixed phone gap on phone', () => {
    mockClassList.add('is-phone');
    expect(getCardSpacing()).toBe(PHONE_CARD_GAP);
  });

  it('reads a custom desktop gap from the body variable', () => {
    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) =>
        name === '--dynamic-views-card-spacing-desktop' ? '16' : '',
    });

    expect(getCardSpacing()).toBe(16);
  });

  it('reads a custom phone gap from the body variable', () => {
    mockClassList.add('is-phone');
    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) =>
        name === '--dynamic-views-card-spacing-phone' ? '10px' : '',
    });

    expect(getCardSpacing()).toBe(10);
  });

  it('keeps a zero gap rather than falling back', () => {
    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) =>
        name === '--dynamic-views-card-spacing-desktop' ? '0' : '',
    });

    expect(getCardSpacing()).toBe(0);
  });

  it('follows Obsidian spacing inside an embed whose container has no gap', () => {
    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) => (name === '--size-4-2' ? '12' : ''),
    });

    expect(getCardSpacing(makeEmbeddedContainer())).toBe(12);
  });

  it("falls back to Obsidian's own --size-4-2 default inside an embed when the body carries none", () => {
    expect(getCardSpacing(makeEmbeddedContainer())).toBe(8);
  });

  // The per-view gap setting is authoritative — CSS gap rules apply in embeds too,
  // so the JS layout math must agree with them
  it('prefers the container gap over Obsidian spacing inside an embed', () => {
    const container = makeEmbeddedContainer();

    mockGetComputedStyle.mockImplementation(
      (el: Element) =>
        ({
          getPropertyValue: (name: string) => {
            if (
              name === '--dynamic-views-card-spacing-desktop' &&
              el === container
            ) {
              return '24px';
            }
            return name === '--size-4-2' ? '8' : '';
          },
        }) as CSSStyleDeclaration
    );

    expect(getCardSpacing(container)).toBe(24);
  });

  it('reads the gap the container carries', () => {
    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) =>
        name === '--dynamic-views-card-spacing-desktop' ? '12' : '',
    });

    expect(getCardSpacing(makeContainer())).toBe(12);
  });

  it('prefers the container gap over the body gap', () => {
    const container = makeContainer();

    mockGetComputedStyle.mockImplementation(
      (el: Element) =>
        ({
          getPropertyValue: (name: string) => {
            if (name === '--dynamic-views-card-spacing-desktop') {
              return el === container ? '20' : '8';
            }
            return '';
          },
        }) as CSSStyleDeclaration
    );

    expect(getCardSpacing(container)).toBe(20);
  });

  it('falls through to the body gap when the container carries none', () => {
    const container = makeContainer();

    mockGetComputedStyle.mockImplementation(
      (el: Element) =>
        ({
          getPropertyValue: (name: string) => {
            if (name === '--dynamic-views-card-spacing-desktop') {
              return el === container ? '' : '16';
            }
            return '';
          },
        }) as CSSStyleDeclaration
    );

    expect(getCardSpacing(container)).toBe(16);
  });

  // The gap write in applyViewContainerStyles clears the cache, so a changed gap is read afresh rather than served stale
  it('serves a container from its cache until the cache is cleared', () => {
    const container = makeContainer();
    let gap = '12';
    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) =>
        name === '--dynamic-views-card-spacing-desktop' ? gap : '',
    });

    expect(getCardSpacing(container)).toBe(12);
    gap = '20';
    expect(getCardSpacing(container)).toBe(12);

    clearCardSpacingCache();
    expect(getCardSpacing(container)).toBe(20);
  });

  // The writer clears only the container whose gap it just wrote, so every other view keeps its cached answer
  it('clears only the container it is given', () => {
    const written = makeContainer();
    const untouched = makeContainer();
    let gap = '12';
    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) =>
        name === '--dynamic-views-card-spacing-desktop' ? gap : '',
    });
    getCardSpacing(written);
    getCardSpacing(untouched);
    gap = '20';

    clearCardSpacingCache(written);

    expect(getCardSpacing(written)).toBe(20);
    expect(getCardSpacing(untouched)).toBe(12);
  });
});
