import { vi } from 'vitest';
import type { MockInstance } from 'vitest';
import {
  clearCardSpacingCache,
  getCardSpacing,
} from '../../src/utils/card-spacing';

describe('getCardSpacing', () => {
  let mockGetComputedStyle: MockInstance;
  let mockClassList: Set<string>;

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

  it('should return default value of 8 on desktop', () => {
    expect(getCardSpacing()).toBe(8);
  });

  it('should return default value of 6 on phone', () => {
    mockClassList.add('is-phone');
    expect(getCardSpacing()).toBe(6);
  });

  it('should return custom desktop value from CSS variable', () => {
    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) =>
        name === '--dynamic-views-card-spacing-desktop' ? '16' : '',
    });

    expect(getCardSpacing()).toBe(16);
  });

  it('should return custom phone value from CSS variable', () => {
    mockClassList.add('is-phone');
    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) =>
        name === '--dynamic-views-card-spacing-phone' ? '10px' : '',
    });

    expect(getCardSpacing()).toBe(10);
  });

  it('should handle zero value', () => {
    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) =>
        name === '--dynamic-views-card-spacing-desktop' ? '0' : '',
    });

    expect(getCardSpacing()).toBe(0);
  });

  it('should return Obsidian spacing for embeds when the container has no gap', () => {
    const mockContainer = document.createElement('div');
    mockContainer.closest = vi.fn((selector: string) =>
      selector === '.bases-embed' ? document.createElement('div') : null
    );

    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) => (name === '--size-4-2' ? '8' : ''),
    });

    expect(getCardSpacing(mockContainer)).toBe(8);
  });

  // The per-view gap setting is authoritative — CSS gap rules apply in embeds too,
  // so the JS layout math must agree with them
  it('should prefer the container gap over Obsidian spacing inside an embed', () => {
    const mockContainer = document.createElement('div');
    mockContainer.closest = vi.fn((selector: string) =>
      selector === '.bases-embed' ? document.createElement('div') : null
    );

    mockGetComputedStyle.mockImplementation(
      (el: Element) =>
        ({
          getPropertyValue: (name: string) => {
            if (
              name === '--dynamic-views-card-spacing-desktop' &&
              el === mockContainer
            ) {
              return '24px';
            }
            return name === '--size-4-2' ? '8' : '';
          },
        }) as CSSStyleDeclaration
    );

    expect(getCardSpacing(mockContainer)).toBe(24);
  });

  it('should return custom spacing when container has CSS variable', () => {
    const mockContainer = document.createElement('div');
    mockContainer.closest = vi.fn().mockReturnValue(null);

    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) =>
        name === '--dynamic-views-card-spacing-desktop' ? '12' : '',
    });

    expect(getCardSpacing(mockContainer)).toBe(12);
  });

  it('should prefer container-local CSS variable over body', () => {
    const mockContainer = document.createElement('div');
    mockContainer.closest = vi.fn().mockReturnValue(null);

    // Mock getComputedStyle to return different values for body vs container
    mockGetComputedStyle.mockImplementation(
      (el: Element) =>
        ({
          getPropertyValue: (name: string) => {
            if (name === '--dynamic-views-card-spacing-desktop') {
              return el === mockContainer ? '20' : '8';
            }
            return '';
          },
        }) as CSSStyleDeclaration
    );

    expect(getCardSpacing(mockContainer)).toBe(20);
  });

  it('should fall through to body when container has no CSS variable', () => {
    const mockContainer = document.createElement('div');
    mockContainer.closest = vi.fn().mockReturnValue(null);

    mockGetComputedStyle.mockImplementation(
      (el: Element) =>
        ({
          getPropertyValue: (name: string) => {
            if (name === '--dynamic-views-card-spacing-desktop') {
              return el === mockContainer ? '' : '16';
            }
            return '';
          },
        }) as CSSStyleDeclaration
    );

    expect(getCardSpacing(mockContainer)).toBe(16);
  });

  // The gap write in applyViewContainerStyles clears the cache, so a changed gap is read afresh rather than served stale
  it('should serve a container from its cache until the cache is cleared', () => {
    const mockContainer = document.createElement('div');
    mockContainer.closest = vi.fn().mockReturnValue(null);
    let gap = '12';
    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) =>
        name === '--dynamic-views-card-spacing-desktop' ? gap : '',
    });

    expect(getCardSpacing(mockContainer)).toBe(12);
    gap = '20';
    expect(getCardSpacing(mockContainer)).toBe(12);

    clearCardSpacingCache();
    expect(getCardSpacing(mockContainer)).toBe(20);
  });
});
