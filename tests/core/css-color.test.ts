import { vi, describe, it, expect, beforeEach } from 'vitest';

/**
 * jsdom ships no colour parser, so `CSS.supports` is a stand-in allow-list.
 * That makes the accept/reject cases assertions about delegation — the engine
 * decides, `isCssColor` only decides what reaches it. The CSS-wide keywords and
 * the length cap are in the list deliberately: they must be rejected before the
 * engine is consulted, and a list that recognised them proves it.
 */
const RECOGNISED = new Set([
  'red',
  'rebeccapurple',
  'transparent',
  '#f00',
  '#ff0000',
  '#ff000080',
  'rgb(255 0 0)',
  'rgba(255, 0, 0, 0.5)',
  'hsl(0 100% 50%)',
  'oklch(0.7 0.2 30)',
  'color-mix(in srgb, red 50%, blue)',
  'light-dark(white, black)',
  // The real engine answers true for anything containing var(), unresolvable
  // references included — accepted unvalidated by design.
  'var(--nope)',
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
  'currentColor',
  'a'.repeat(200),
  'a'.repeat(201),
]);

let supports: ReturnType<typeof vi.fn>;
let isCssColor: (value: unknown) => boolean;
let MAX_COLOR_MEMO_ENTRIES: number;

beforeEach(async () => {
  // Drops the module-level memo, so each case starts with a cold cache
  vi.resetModules();
  supports = vi.fn(
    (property: string, value: string) =>
      property === 'color' && RECOGNISED.has(value)
  );
  (globalThis as any).CSS = { supports };
  ({ isCssColor, MAX_COLOR_MEMO_ENTRIES } =
    await import('../../src/core/css-color'));
});

describe('isCssColor', () => {
  it.each([
    'red',
    'rebeccapurple',
    'transparent',
    '#f00',
    '#ff0000',
    '#ff000080',
    'rgb(255 0 0)',
    'rgba(255, 0, 0, 0.5)',
    'hsl(0 100% 50%)',
    'oklch(0.7 0.2 30)',
    'color-mix(in srgb, red 50%, blue)',
    'light-dark(white, black)',
  ])('accepts %s', (value) => {
    expect(isCssColor(value)).toBe(true);
  });

  it.each([
    'not-a-colour',
    'photo.png',
    'Attachments/cover.jpg',
    'https://example.com/a.png',
    '[[cover.png]]',
  ])('rejects %s', (value) => {
    expect(isCssColor(value)).toBe(false);
  });

  it('passes var() through to the engine unfiltered', () => {
    expect(isCssColor('var(--nope)')).toBe(true);
    expect(supports).toHaveBeenCalledWith('color', 'var(--nope)');
  });

  it('trims before asking the engine', () => {
    expect(isCssColor('  red  ')).toBe(true);
    expect(supports).toHaveBeenCalledWith('color', 'red');
  });

  describe('CSS-wide keywords', () => {
    it.each([
      'inherit',
      'initial',
      'unset',
      'revert',
      'revert-layer',
      'currentColor',
    ])('rejects %s without consulting the engine', (keyword) => {
      expect(isCssColor(keyword)).toBe(false);
      expect(supports).not.toHaveBeenCalled();
    });

    it('matches keywords case-insensitively', () => {
      expect(isCssColor('INHERIT')).toBe(false);
      expect(supports).not.toHaveBeenCalled();
    });
  });

  describe('length cap', () => {
    it('rejects a value over 200 characters without consulting the engine', () => {
      expect(isCssColor('a'.repeat(201))).toBe(false);
      expect(supports).not.toHaveBeenCalled();
    });

    it('lets 200 characters through', () => {
      expect(isCssColor('a'.repeat(200))).toBe(true);
    });
  });

  describe('empty and non-string', () => {
    it.each(['', '   ', '\n\t'])(
      'rejects %j without consulting the engine',
      (value) => {
        expect(isCssColor(value)).toBe(false);
        expect(supports).not.toHaveBeenCalled();
      }
    );

    it.each([[null], [undefined], [42], [true], [{}], [['red']]])(
      'rejects %j',
      (value) => {
        expect(isCssColor(value)).toBe(false);
        expect(supports).not.toHaveBeenCalled();
      }
    );
  });

  describe('memoisation', () => {
    it('asks the engine once per distinct value', () => {
      expect(isCssColor('red')).toBe(true);
      expect(isCssColor('red')).toBe(true);
      expect(isCssColor('  red')).toBe(true);
      expect(supports).toHaveBeenCalledTimes(1);
    });

    it('memoises rejections too', () => {
      expect(isCssColor('not-a-colour')).toBe(false);
      expect(isCssColor('not-a-colour')).toBe(false);
      expect(supports).toHaveBeenCalledTimes(1);
    });

    it('keeps distinct values apart', () => {
      expect(isCssColor('red')).toBe(true);
      expect(isCssColor('not-a-colour')).toBe(false);
      expect(supports).toHaveBeenCalledTimes(2);
    });

    // Image and Icon property values pass through too, mostly unique per note
    it('starts over once the memo is full, rather than growing without bound', () => {
      isCssColor('red');
      for (let i = 1; i < MAX_COLOR_MEMO_ENTRIES; i++)
        isCssColor(`cover-${i}.png`);
      expect(supports).toHaveBeenCalledTimes(MAX_COLOR_MEMO_ENTRIES);

      // Still memoised at the cap
      isCssColor('red');
      expect(supports).toHaveBeenCalledTimes(MAX_COLOR_MEMO_ENTRIES);

      // One more distinct value clears it, so the first one is asked again
      isCssColor('cover-overflow.png');
      isCssColor('red');
      expect(supports).toHaveBeenCalledTimes(MAX_COLOR_MEMO_ENTRIES + 2);
    });
  });

  describe('missing CSS support', () => {
    it('rejects everything when CSS is absent', async () => {
      vi.resetModules();
      delete (globalThis as any).CSS;
      ({ isCssColor } = await import('../../src/core/css-color'));

      expect(isCssColor('red')).toBe(false);
    });

    it('rejects everything when CSS carries no supports()', async () => {
      vi.resetModules();
      (globalThis as any).CSS = {};
      ({ isCssColor } = await import('../../src/core/css-color'));

      expect(isCssColor('red')).toBe(false);
    });
  });
});
