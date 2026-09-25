import { vi } from 'vitest';
import type { MockInstance } from 'vitest';
import {
  getCardSpacing,
  shouldShowRecentTimeOnly,
  shouldShowOlderDateOnly,
  getListSeparator,
  getEmptyValueMarker,
  shouldHideMissingProperties,
  getHideEmptyMode,
  clearStyleSettingsCache,
  getOmitFirstLineMode,
  preserveTextPreviewHeadings,
  preserveTextPreviewNewlines,
  getStyleSettingsLayoutHash,
  getStyleSettingsHash,
  getFileTypeIndicatorMode,
  getCompactBreakpoint,
  getDateFormat,
  getTimeFormat,
  getDatetimeFormat,
  isFixedHeightForMasonry,
  isCoverScrubMode,
  setupStyleSettingsObserver,
} from '../../src/utils/style-settings';
import {
  TRIM_COVER_BARS_GRID,
  TRIM_COVER_BARS_MASONRY,
  TRIM_COVER_BARS_BOTH,
  TRIM_COVER_BARS_NONE,
  TRIM_POSTER_BARS_GRID,
  TRIM_POSTER_BARS_MASONRY,
  TRIM_POSTER_BARS_BOTH,
  TRIM_POSTER_BARS_NONE,
} from '../../src/core/constants';

describe('style-settings', () => {
  let mockGetComputedStyle: MockInstance;
  let mockClassList: Set<string>;

  beforeEach(() => {
    // Clear CSS variable cache to ensure fresh reads in each test
    clearStyleSettingsCache();

    // Mock getComputedStyle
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

  describe('getCardSpacing', () => {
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
  });

  describe('shouldShowRecentTimeOnly', () => {
    it('should return false by default (full datetime is default behavior)', () => {
      expect(shouldShowRecentTimeOnly()).toBe(false);
    });

    it('should return true when short timestamp class is present', () => {
      mockClassList.add('dynamic-views-timestamp-recent-short');
      expect(shouldShowRecentTimeOnly()).toBe(true);
    });
  });

  describe('shouldShowOlderDateOnly', () => {
    it('should return false by default (full datetime is default behavior)', () => {
      expect(shouldShowOlderDateOnly()).toBe(false);
    });

    it('should return true when short timestamp class is present', () => {
      mockClassList.add('dynamic-views-timestamp-past-short');
      expect(shouldShowOlderDateOnly()).toBe(true);
    });
  });

  // getCSSTextVariable caches by `name|defaultValue`, so the cache must be
  // cleared again after the mock is replaced inside a test
  describe('date formats', () => {
    const withValue = (name: string, value: string) => {
      mockGetComputedStyle.mockReturnValue({
        getPropertyValue: (prop: string) => (prop === name ? value : ''),
      });
      clearStyleSettingsCache();
    };

    it('should return the locale date token when unset', () => {
      expect(getDateFormat()).toBe('L');
    });

    it('should return the locale time token when unset', () => {
      expect(getTimeFormat()).toBe('LT');
    });

    it('should return the locale date + time tokens when unset', () => {
      expect(getDatetimeFormat()).toBe('L, LT');
    });

    it('should return the custom date format from CSS variable', () => {
      withValue('--dynamic-views-date-format', 'DD.MM.YYYY');
      expect(getDateFormat()).toBe('DD.MM.YYYY');
    });

    it('should return the custom time format from CSS variable', () => {
      withValue('--dynamic-views-time-format', 'hh:mm A');
      expect(getTimeFormat()).toBe('hh:mm A');
    });

    it('should return the custom datetime format from CSS variable', () => {
      withValue('--dynamic-views-datetime-format', 'DD.MM.YYYY hh:mm A');
      expect(getDatetimeFormat()).toBe('DD.MM.YYYY hh:mm A');
    });
  });

  describe('getListSeparator', () => {
    it('should return default " " (single space)', () => {
      expect(getListSeparator()).toBe(' ');
    });

    it('should return ", " when overridden with a comma space', () => {
      mockGetComputedStyle.mockReturnValue({
        getPropertyValue: (name: string) =>
          name === '--dynamic-views-list-separator' ? '", "' : '',
      });

      expect(getListSeparator()).toBe(', ');
    });

    it('should return custom value from CSS variable', () => {
      mockGetComputedStyle.mockReturnValue({
        getPropertyValue: (name: string) =>
          name === '--dynamic-views-list-separator' ? '" | "' : '',
      });

      expect(getListSeparator()).toBe(' | ');
    });

    it('should strip double quotes', () => {
      mockGetComputedStyle.mockReturnValue({
        getPropertyValue: (name: string) =>
          name === '--dynamic-views-list-separator' ? '" • "' : '',
      });

      expect(getListSeparator()).toBe(' • ');
    });

    it('should strip single quotes', () => {
      mockGetComputedStyle.mockReturnValue({
        getPropertyValue: (name: string) =>
          name === '--dynamic-views-list-separator' ? "' / '" : '',
      });

      expect(getListSeparator()).toBe(' / ');
    });

    it('should return default when value is only whitespace (trimmed to empty)', () => {
      mockGetComputedStyle.mockReturnValue({
        getPropertyValue: (name: string) =>
          name === '--dynamic-views-list-separator' ? '   ' : '',
      });

      // Whitespace-only is trimmed to empty, so falls back to default
      expect(getListSeparator()).toBe(' ');
    });

    it('should not strip quotes if only one side matches', () => {
      mockGetComputedStyle.mockReturnValue({
        getPropertyValue: (name: string) =>
          name === '--dynamic-views-list-separator' ? '"hello' : '',
      });

      expect(getListSeparator()).toBe('"hello');
    });

    it('should handle empty string after quote stripping', () => {
      mockGetComputedStyle.mockReturnValue({
        getPropertyValue: (name: string) =>
          name === '--dynamic-views-list-separator' ? '""' : '',
      });

      expect(getListSeparator()).toBe(' '); // Falls back to default
    });
  });

  describe('getCompactBreakpoint', () => {
    const withValue = (value: string) =>
      mockGetComputedStyle.mockReturnValue({
        getPropertyValue: (name: string) =>
          name === '--dynamic-views-compact-breakpoint' ? value : '',
      });

    it('should return 390 when unset', () => {
      expect(getCompactBreakpoint()).toBe(390);
    });

    it.each([
      ['bare number', '420'],
      ['number with px', '420px'],
      ['quoted bare number', '"420"'],
      ['quoted number with px', '"420px"'],
      ['single-quoted number with px', "'420px'"],
      ['padded value', '  420px  '],
    ])('should accept a %s', (_label, value) => {
      withValue(value);
      expect(getCompactBreakpoint()).toBe(420);
    });

    it('should accept other length units', () => {
      withValue('30rem');
      expect(getCompactBreakpoint()).toBe(30);
    });

    it('should accept 0, which disables compact mode', () => {
      withValue('0');
      expect(getCompactBreakpoint()).toBe(0);
    });

    it('should fall back to 390 when unparseable', () => {
      withValue('"wide"');
      expect(getCompactBreakpoint()).toBe(390);
    });
  });

  describe('getEmptyValueMarker', () => {
    it('should return default "—" (em dash)', () => {
      expect(getEmptyValueMarker()).toBe('—');
    });

    it('should return custom value from CSS variable', () => {
      mockGetComputedStyle.mockReturnValue({
        getPropertyValue: (name: string) =>
          name === '--dynamic-views-empty-value-marker' ? 'N/A' : '',
      });

      expect(getEmptyValueMarker()).toBe('N/A');
    });

    it('should strip double quotes', () => {
      mockGetComputedStyle.mockReturnValue({
        getPropertyValue: (name: string) =>
          name === '--dynamic-views-empty-value-marker' ? '"..."' : '',
      });

      expect(getEmptyValueMarker()).toBe('...');
    });

    it('should strip single quotes', () => {
      mockGetComputedStyle.mockReturnValue({
        getPropertyValue: (name: string) =>
          name === '--dynamic-views-empty-value-marker' ? "'—'" : '',
      });

      expect(getEmptyValueMarker()).toBe('—');
    });

    it('should handle empty string after quote stripping', () => {
      mockGetComputedStyle.mockReturnValue({
        getPropertyValue: (name: string) =>
          name === '--dynamic-views-empty-value-marker' ? '""' : '',
      });

      expect(getEmptyValueMarker()).toBe('—'); // Falls back to default
    });

    it('should preserve special characters', () => {
      mockGetComputedStyle.mockReturnValue({
        getPropertyValue: (name: string) =>
          name === '--dynamic-views-empty-value-marker' ? '∅' : '',
      });

      expect(getEmptyValueMarker()).toBe('∅');
    });
  });

  describe('shouldHideMissingProperties', () => {
    it('should return false by default', () => {
      expect(shouldHideMissingProperties()).toBe(false);
    });

    it('should return true when class is present', () => {
      mockClassList.add('dynamic-views-hide-missing-properties');
      expect(shouldHideMissingProperties()).toBe(true);
    });
  });

  describe('getHideEmptyMode', () => {
    it('should return names-hidden by default', () => {
      expect(getHideEmptyMode()).toBe('names-hidden');
    });

    it('should return show when show class is present', () => {
      mockClassList.add('dynamic-views-empty-properties-show');
      expect(getHideEmptyMode()).toBe('show');
    });

    it('should return all when all class is present', () => {
      mockClassList.add('dynamic-views-empty-properties-hide');
      expect(getHideEmptyMode()).toBe('all');
    });
  });

  describe('getOmitFirstLineMode', () => {
    it('should return "always" when always class is present', () => {
      mockClassList.add('dynamic-views-omit-first-line-always');
      expect(getOmitFirstLineMode()).toBe('always');
    });

    it('should return "never" when never class is present', () => {
      mockClassList.add('dynamic-views-omit-first-line-never');
      expect(getOmitFirstLineMode()).toBe('never');
    });

    it('should return "ifMatchesTitle" when neither class is present', () => {
      expect(getOmitFirstLineMode()).toBe('ifMatchesTitle');
    });
  });

  describe('preserveTextPreviewHeadings', () => {
    it('should return true when preserve-headings class is present', () => {
      mockClassList.add('dynamic-views-text-preview-preserve-headings');
      expect(preserveTextPreviewHeadings()).toBe(true);
    });

    it('should return false when class is absent', () => {
      expect(preserveTextPreviewHeadings()).toBe(false);
    });
  });

  describe('preserveTextPreviewNewlines', () => {
    it('should return true when preserve-line-breaks class is present', () => {
      mockClassList.add('dynamic-views-text-preview-preserve-line-breaks');
      expect(preserveTextPreviewNewlines()).toBe(true);
    });

    it('should return false when class is absent', () => {
      expect(preserveTextPreviewNewlines()).toBe(false);
    });
  });

  describe('getFileTypeIndicatorMode', () => {
    it('should return flair when the flair class is present', () => {
      mockClassList.add('dynamic-views-file-type-flair');
      expect(getFileTypeIndicatorMode()).toBe('flair');
    });

    it('should return icon when the icon class is present', () => {
      mockClassList.add('dynamic-views-file-type-icon');
      expect(getFileTypeIndicatorMode()).toBe('icon');
    });

    it('should return none when the none class is present', () => {
      mockClassList.add('dynamic-views-file-type-none');
      expect(getFileTypeIndicatorMode()).toBe('none');
    });

    // Style Settings absent — the plugin never adds the default class itself
    it('should default to none when no class is present', () => {
      expect(getFileTypeIndicatorMode()).toBe('none');
    });
  });

  describe('isFixedHeightForMasonry', () => {
    it.each(['cover', 'poster'] as const)(
      'should return true for crop regardless of trim classes (%s)',
      (prefix) => {
        expect(isFixedHeightForMasonry(document.body, prefix, 'crop')).toBe(
          true
        );
        mockClassList.add(
          prefix === 'cover'
            ? TRIM_COVER_BARS_MASONRY
            : TRIM_POSTER_BARS_MASONRY
        );
        expect(isFixedHeightForMasonry(document.body, prefix, 'crop')).toBe(
          true
        );
      }
    );

    it.each([
      ['cover', TRIM_COVER_BARS_GRID],
      ['cover', TRIM_COVER_BARS_NONE],
      ['poster', TRIM_POSTER_BARS_GRID],
      ['poster', TRIM_POSTER_BARS_NONE],
    ] as const)(
      'should return true for contain when trimming is off for Masonry (%s, %s)',
      (prefix, cls) => {
        mockClassList.add(cls);
        expect(isFixedHeightForMasonry(document.body, prefix, 'contain')).toBe(
          true
        );
      }
    );

    it.each([
      ['cover', TRIM_COVER_BARS_MASONRY],
      ['cover', TRIM_COVER_BARS_BOTH],
      ['poster', TRIM_POSTER_BARS_MASONRY],
      ['poster', TRIM_POSTER_BARS_BOTH],
    ] as const)(
      'should return false for contain when trimming is on for Masonry (%s, %s)',
      (prefix, cls) => {
        mockClassList.add(cls);
        expect(isFixedHeightForMasonry(document.body, prefix, 'contain')).toBe(
          false
        );
      }
    );

    // No class present means Style Settings has not named any view for
    // trimming, which leaves trimming on — same as -masonry/-both.
    it.each(['cover', 'poster'] as const)(
      'should return false for contain when no trim class is present (%s)',
      (prefix) => {
        expect(isFixedHeightForMasonry(document.body, prefix, 'contain')).toBe(
          false
        );
      }
    );
  });

  describe('isCoverScrubMode', () => {
    it('should be true on mobile even when the slide class is set', () => {
      mockClassList.add('is-mobile');
      mockClassList.add('dynamic-views-cover-navigation-slide');
      expect(isCoverScrubMode()).toBe(true);
    });
  });

  // The mode changes card DOM but no card's extracted text, so it belongs to the
  // layout hash only — the content hash gates the text preview cache wipe.
  describe('getStyleSettingsHash', () => {
    it('should not change when the file type indicator changes', () => {
      const before = getStyleSettingsHash();
      mockClassList.add('dynamic-views-file-type-icon');
      clearStyleSettingsCache();
      expect(getStyleSettingsHash()).toBe(before);
    });

    // The prefix is text on every rendered tag, so a toggle must reach a render
    it('should change when the tag hash prefix is toggled', () => {
      const before = getStyleSettingsHash();
      mockClassList.add('dynamic-views-show-tag-hash');
      clearStyleSettingsCache();
      expect(getStyleSettingsHash()).not.toBe(before);
    });
  });

  // getStyleSettingsLayoutHash reads body.className directly, which the shared
  // classList mock does not cover — set and reset className per test
  describe('getStyleSettingsLayoutHash', () => {
    afterEach(() => {
      document.body.className = '';
    });

    it('should return an empty string when no file type indicator class is present', () => {
      document.body.className = 'theme-dark is-phone';
      expect(getStyleSettingsLayoutHash()).toBe('');
    });

    it('should pick the file type indicator class out of the other body classes', () => {
      document.body.className = 'theme-dark dynamic-views-file-type-flair';
      expect(getStyleSettingsLayoutHash()).toBe(
        'dynamic-views-file-type-flair'
      );
    });

    // Tag style, hyphenate and group heading settings repaint without changing card DOM.
    it.each([
      ['dynamic-views-tag-style-outline'],
      ['dynamic-views-subtitle-hyphenate'],
      ['dynamic-views-show-group-result-count'],
    ])('should ignore the non-layout class %s', (cls) => {
      document.body.className = cls;
      expect(getStyleSettingsLayoutHash()).toBe('');
    });

    it.each([
      ['dynamic-views-file-type-none'],
      ['dynamic-views-file-type-flair'],
      ['dynamic-views-file-type-icon'],
    ])('should match the file type indicator mode %s', (cls) => {
      document.body.className = cls;
      expect(getStyleSettingsLayoutHash()).toBe(cls);
    });

    it('should change when the file type indicator mode is switched', () => {
      document.body.className = 'dynamic-views-file-type-icon';
      const before = getStyleSettingsLayoutHash();
      document.body.className = 'dynamic-views-file-type-flair';
      expect(getStyleSettingsLayoutHash()).not.toBe(before);
    });
  });
});

// Outside the suite above, whose beforeEach replaces body.classList with a stub
// that ignores the className these tests write.
describe('setupStyleSettingsObserver — stylesheet observer', () => {
  let mockGetComputedStyle: MockInstance;

  beforeEach(() => {
    clearStyleSettingsCache();
    mockGetComputedStyle = vi
      .spyOn(window, 'getComputedStyle')
      .mockReturnValue({
        getPropertyValue: (name: string) => '',
      } as CSSStyleDeclaration);
  });

  afterEach(() => {
    mockGetComputedStyle.mockRestore();
    document.getElementById('css-settings-manager')?.remove();
    document.body.className = '';
  });

  function makeStyleManager(text: string): HTMLStyleElement {
    const styleEl = document.createElement('style');
    styleEl.id = 'css-settings-manager';
    styleEl.textContent = text;
    document.head.appendChild(styleEl);
    return styleEl;
  }

  function flushMutations(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  it('ignores a stylesheet rewrite that leaves Dynamic Views declarations unchanged', async () => {
    const styleEl = makeStyleManager(
      'body{--dynamic-views-card-padding: 8px;--other-plugin-var: 1;}'
    );
    const containerEl = document.createElement('div');
    document.body.appendChild(containerEl);
    const onStyleChange = vi.fn();
    const teardown = setupStyleSettingsObserver(onStyleChange, containerEl);

    // Style Settings rewrites the whole element on every write, even for an
    // unrelated plugin/theme — Dynamic Views' own declarations are unchanged.
    styleEl.textContent =
      'body{--dynamic-views-card-padding: 8px;--other-plugin-var: 2;}';
    await flushMutations();

    expect(onStyleChange).not.toHaveBeenCalled();

    teardown();
    containerEl.remove();
  });

  it('fires when a Dynamic Views declaration actually changes', async () => {
    const styleEl = makeStyleManager(
      'body{--dynamic-views-card-padding: 8px;}'
    );
    const containerEl = document.createElement('div');
    document.body.appendChild(containerEl);
    const onStyleChange = vi.fn();
    const teardown = setupStyleSettingsObserver(onStyleChange, containerEl);

    styleEl.textContent = 'body{--dynamic-views-card-padding: 12px;}';
    await flushMutations();

    expect(onStyleChange).toHaveBeenCalledTimes(1);

    teardown();
    containerEl.remove();
  });

  it('fires when the stylesheet element is replaced, as a popout copy is on every write', async () => {
    const oldEl = makeStyleManager('body{--dynamic-views-card-padding: 8px;}');
    const containerEl = document.createElement('div');
    document.body.appendChild(containerEl);
    const onStyleChange = vi.fn();
    const teardown = setupStyleSettingsObserver(onStyleChange, containerEl);

    oldEl.remove();
    makeStyleManager('body{--dynamic-views-card-padding: 12px;}');
    await flushMutations();
    expect(onStyleChange).toHaveBeenCalledTimes(1);

    // A second write reaches the observer too: it watches <head>, not the detached element.
    document.getElementById('css-settings-manager')?.remove();
    makeStyleManager('body{--dynamic-views-card-padding: 16px;}');
    await flushMutations();
    expect(onStyleChange).toHaveBeenCalledTimes(2);

    teardown();
    containerEl.remove();
  });

  it('picks up a stylesheet created after setup', async () => {
    const containerEl = document.createElement('div');
    document.body.appendChild(containerEl);
    const onStyleChange = vi.fn();
    const teardown = setupStyleSettingsObserver(onStyleChange, containerEl);

    makeStyleManager('body{--dynamic-views-card-padding: 12px;}');
    await flushMutations();
    expect(onStyleChange).toHaveBeenCalledTimes(1);

    teardown();
    containerEl.remove();
  });

  it('ignores other <head> changes', async () => {
    makeStyleManager('body{--dynamic-views-card-padding: 8px;}');
    const containerEl = document.createElement('div');
    document.body.appendChild(containerEl);
    const onStyleChange = vi.fn();
    const teardown = setupStyleSettingsObserver(onStyleChange, containerEl);

    const other = document.createElement('style');
    other.textContent = 'body{--dynamic-views-card-padding: 99px;}';
    document.head.appendChild(other);
    await flushMutations();
    expect(onStyleChange).not.toHaveBeenCalled();

    other.remove();
    teardown();
    containerEl.remove();
  });

  it('clears the CSS variable cache before firing, so a getter reads the fresh value', async () => {
    const styleEl = makeStyleManager(
      'body{--dynamic-views-list-separator: " ";}'
    );
    const containerEl = document.createElement('div');
    document.body.appendChild(containerEl);

    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) =>
        name === '--dynamic-views-list-separator' ? '" "' : '',
    });
    expect(getListSeparator()).toBe(' '); // primes cssTextCache

    const teardown = setupStyleSettingsObserver(() => {}, containerEl);

    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) =>
        name === '--dynamic-views-list-separator' ? '","' : '',
    });
    styleEl.textContent = 'body{--dynamic-views-list-separator: ",";}';
    await flushMutations();

    expect(getListSeparator()).toBe(',');

    teardown();
    containerEl.remove();
  });
});

// The pair lives in module state keyed by document, so every test releases what
// it subscribed — otherwise the next test inherits a live pair and its counts.
describe('setupStyleSettingsObserver — one observer pair per document', () => {
  let mockGetComputedStyle: MockInstance;
  let constructed: RecordingMutationObserver[];
  const unsubscribes: Array<() => void> = [];

  /** Delegates to the real observer so mutations still deliver, recording what it was asked to watch and when it was disconnected. */
  class RecordingMutationObserver extends MutationObserver {
    readonly targets: Node[] = [];
    disconnectCount = 0;

    constructor(callback: MutationCallback) {
      super(callback);
      constructed.push(this);
    }

    observe(target: Node, options?: MutationObserverInit): void {
      this.targets.push(target);
      super.observe(target, options);
    }

    disconnect(): void {
      this.disconnectCount += 1;
      super.disconnect();
    }
  }

  beforeEach(() => {
    clearStyleSettingsCache();
    mockGetComputedStyle = vi
      .spyOn(window, 'getComputedStyle')
      .mockReturnValue({
        getPropertyValue: () => '',
      } as unknown as CSSStyleDeclaration);
    constructed = [];
    vi.stubGlobal('MutationObserver', RecordingMutationObserver);
  });

  afterEach(() => {
    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
    vi.unstubAllGlobals();
    mockGetComputedStyle.mockRestore();
    document.body.className = '';
  });

  function subscribe(
    onStyleChange: () => void,
    doc = document,
    onMeasureOnlyChange?: () => void
  ): () => void {
    const unsubscribe = setupStyleSettingsObserver(
      onStyleChange,
      doc.createElement('div'),
      onMeasureOnlyChange
    );
    unsubscribes.push(unsubscribe);
    return unsubscribe;
  }

  function flushMutations(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  /** A layout-hash class, so setting it alone changes the hash. */
  const HASHED_CLASS = 'dynamic-views-file-type-icon';

  it('builds one body observer and one head observer for two views on one document', () => {
    subscribe(vi.fn());
    subscribe(vi.fn());

    expect(constructed).toHaveLength(2);
    expect(constructed.flatMap((observer) => observer.targets)).toEqual([
      document.body,
      document.head,
    ]);
  });

  it('notifies each view once when a body class change alters the hash', async () => {
    const first = vi.fn();
    const second = vi.fn();
    subscribe(first);
    subscribe(second);

    document.body.className = HASHED_CLASS;
    await flushMutations();

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('keeps the other view notified after one unsubscribes, even twice', async () => {
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribeFirst = subscribe(first);
    subscribe(second);

    unsubscribeFirst();
    unsubscribeFirst();
    document.body.className = HASHED_CLASS;
    await flushMutations();

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(constructed.map((observer) => observer.disconnectCount)).toEqual([
      0, 0,
    ]);
  });

  it('disconnects the pair when the last view unsubscribes', () => {
    const unsubscribeFirst = subscribe(vi.fn());
    const unsubscribeSecond = subscribe(vi.fn());

    unsubscribeFirst();
    expect(constructed.map((observer) => observer.disconnectCount)).toEqual([
      0, 0,
    ]);

    unsubscribeSecond();
    unsubscribeSecond();
    expect(constructed.map((observer) => observer.disconnectCount)).toEqual([
      1, 1,
    ]);

    // The entry went with the pair, so the next view gets live observers
    // rather than joining the disconnected ones.
    subscribe(vi.fn());
    expect(constructed).toHaveLength(4);
  });

  it('gives a second document its own pair', async () => {
    const otherDoc = document.implementation.createHTMLDocument('popout');
    const mainView = vi.fn();
    const otherView = vi.fn();
    const unsubscribeMain = subscribe(mainView);
    subscribe(otherView, otherDoc);

    expect(constructed.flatMap((observer) => observer.targets)).toEqual([
      document.body,
      document.head,
      otherDoc.body,
      otherDoc.head,
    ]);

    unsubscribeMain();
    expect(constructed.map((observer) => observer.disconnectCount)).toEqual([
      1, 1, 0, 0,
    ]);

    // The hashes read the main window's body, so it changes too — the other
    // document's own mutation is what delivers the update there.
    document.body.className = HASHED_CLASS;
    otherDoc.body.className = HASHED_CLASS;
    await flushMutations();

    expect(mainView).not.toHaveBeenCalled();
    expect(otherView).toHaveBeenCalledTimes(1);
  });

  it('still notifies the next view when one throws', async () => {
    const error = new Error('render failed');
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const second = vi.fn();
    subscribe(() => {
      throw error;
    });
    subscribe(second);

    document.body.className = HASHED_CLASS;
    await flushMutations();

    expect(second).toHaveBeenCalledTimes(1);
    expect(consoleSpy).toHaveBeenCalledWith(
      'Dynamic Views: Style Settings subscriber failed',
      error
    );
    consoleSpy.mockRestore();
  });

  // Per-view observers behaved this way: a disconnected observer delivered
  // nothing more, and a new one never saw records queued before it existed.
  it('skips a view unsubscribed mid-fan-out and holds a view subscribed mid-fan-out for the next change', async () => {
    const removed = vi.fn();
    const added = vi.fn();
    let unsubscribeRemoved: () => void = () => {};
    subscribe(
      vi.fn().mockImplementationOnce(() => {
        unsubscribeRemoved();
        subscribe(added);
      })
    );
    unsubscribeRemoved = subscribe(removed);

    document.body.className = HASHED_CLASS;
    await flushMutations();
    expect(removed).not.toHaveBeenCalled();
    expect(added).not.toHaveBeenCalled();

    document.body.className = 'dynamic-views-file-type-flair';
    await flushMutations();
    expect(added).toHaveBeenCalledTimes(1);
  });

  it('rebaselines the hash on a stylesheet change, so a following unrelated body class change notifies nobody', async () => {
    const styleEl = document.createElement('style');
    styleEl.id = 'css-settings-manager';
    styleEl.textContent = 'body{--dynamic-views-list-separator: " ";}';
    document.head.appendChild(styleEl);
    let separator = '" "';
    mockGetComputedStyle.mockReturnValue({
      getPropertyValue: (name: string) =>
        name === '--dynamic-views-list-separator' ? separator : '',
    });
    const onStyleChange = vi.fn();
    subscribe(onStyleChange);

    separator = '","';
    styleEl.textContent = 'body{--dynamic-views-list-separator: ",";}';
    await flushMutations();
    expect(onStyleChange).toHaveBeenCalledTimes(1);

    // A Dynamic Views class in neither hash: the body observer diffs it and finds the hash unchanged since the stylesheet write
    document.body.className = 'dynamic-views-probe';
    await flushMutations();
    expect(onStyleChange).toHaveBeenCalledTimes(1);

    styleEl.remove();
  });

  // Hyphenation sits in neither hash: it moves text metrics, which a poster re-clip answers without a render
  it.each([
    'dynamic-views-title-hyphenate',
    'dynamic-views-subtitle-hyphenate',
  ])('re-measures without re-rendering when %s is set', async (cls) => {
    const onStyleChange = vi.fn();
    const onMeasureOnlyChange = vi.fn();
    subscribe(onStyleChange, document, onMeasureOnlyChange);

    document.body.className = cls;
    await flushMutations();

    expect(onMeasureOnlyChange).toHaveBeenCalledTimes(1);
    expect(onStyleChange).not.toHaveBeenCalled();
  });

  // The alignment setting is gone — a class carrying its old name must not trigger a measure-only re-clip anymore
  it('does not re-measure when a class named for the removed alignment setting is set', async () => {
    const onStyleChange = vi.fn();
    const onMeasureOnlyChange = vi.fn();
    subscribe(onStyleChange, document, onMeasureOnlyChange);

    document.body.className = 'dynamic-views-title-align-center';
    await flushMutations();

    expect(onMeasureOnlyChange).not.toHaveBeenCalled();
  });

  // Control for the two cases below: a rehash reads the stylesheet variables, so the getComputedStyle count is what tells a skipped change from a rehashed one
  it('rehashes, without notifying, for a Dynamic Views class in neither hash', async () => {
    const onStyleChange = vi.fn();
    subscribe(onStyleChange);
    mockGetComputedStyle.mockClear();

    document.body.className = 'dynamic-views-probe';
    await flushMutations();

    expect(mockGetComputedStyle).toHaveBeenCalled();
    expect(onStyleChange).not.toHaveBeenCalled();
  });

  it('neither rehashes nor notifies for a body class outside the plugin prefix', async () => {
    const onStyleChange = vi.fn();
    const onMeasureOnlyChange = vi.fn();
    subscribe(onStyleChange, document, onMeasureOnlyChange);
    mockGetComputedStyle.mockClear();

    document.body.className = 'is-grabbing';
    await flushMutations();

    expect(mockGetComputedStyle).not.toHaveBeenCalled();
    expect(onStyleChange).not.toHaveBeenCalled();
    expect(onMeasureOnlyChange).not.toHaveBeenCalled();
  });

  // The plugin's own runtime classes carry the prefix but are no Style Settings option, and they toggle on every drag and every image viewer open and close
  it.each(['dynamic-views-dragging', 'dynamic-views-image-zoomed'])(
    'neither rehashes nor notifies when %s is added and removed',
    async (cls) => {
      const onStyleChange = vi.fn();
      const onMeasureOnlyChange = vi.fn();
      subscribe(onStyleChange, document, onMeasureOnlyChange);
      mockGetComputedStyle.mockClear();

      document.body.className = cls;
      await flushMutations();
      document.body.className = '';
      await flushMutations();

      expect(mockGetComputedStyle).not.toHaveBeenCalled();
      expect(onStyleChange).not.toHaveBeenCalled();
      expect(onMeasureOnlyChange).not.toHaveBeenCalled();
    }
  );
});
