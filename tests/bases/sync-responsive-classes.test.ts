import { vi } from 'vitest';
import { syncResponsiveClasses } from '../../src/bases/shared-renderer';
import { COMPACT_BREAKPOINT } from '../../src/core/constants';
import { measureCardPairsBatch } from '../../src/core/property-measure';

// Pair measurement has its own suite in property-measure.test.ts; here only which cards reach it, and when, matters.
vi.mock('../../src/core/property-measure', () => ({
  measureCardPairsBatch: vi.fn(),
  registerCardMeasurementIdentity: vi.fn(),
}));

function createCard(opts: {
  width: number;
  thumbnailWidth?: number;
  placeholder?: boolean;
}): HTMLElement {
  const card = document.createElement('div');
  Object.defineProperty(card, 'offsetWidth', {
    configurable: true,
    value: opts.width,
  });

  if (opts.thumbnailWidth !== undefined) {
    const thumb = document.createElement('div');
    thumb.classList.add(
      opts.placeholder ? 'card-thumbnail-placeholder' : 'card-thumbnail'
    );
    Object.defineProperty(thumb, 'offsetWidth', {
      configurable: true,
      value: opts.thumbnailWidth,
    });
    card.appendChild(thumb);
  }

  return card;
}

describe('syncResponsiveClasses', () => {
  describe('compact-mode', () => {
    it('adds compact-mode below breakpoint', () => {
      const card = createCard({ width: 300 });
      syncResponsiveClasses([card], COMPACT_BREAKPOINT);
      expect(card.classList.contains('compact-mode')).toBe(true);
    });

    it('does not add compact-mode above breakpoint', () => {
      const card = createCard({ width: 400 });
      syncResponsiveClasses([card], COMPACT_BREAKPOINT);
      expect(card.classList.contains('compact-mode')).toBe(false);
    });
  });

  describe('thumbnail-stack', () => {
    // THUMBNAIL_STACK_MULTIPLIER = 3, so threshold = thumbnailWidth * 3

    it('adds thumbnail-stack when card narrower than 3× thumbnail', () => {
      const card = createCard({ width: 200, thumbnailWidth: 80 }); // 200 < 80*3=240
      syncResponsiveClasses([card], COMPACT_BREAKPOINT);
      expect(card.classList.contains('thumbnail-stack')).toBe(true);
    });

    it('does not add thumbnail-stack when card wider than 3× thumbnail', () => {
      const card = createCard({ width: 300, thumbnailWidth: 80 }); // 300 > 240
      syncResponsiveClasses([card], COMPACT_BREAKPOINT);
      expect(card.classList.contains('thumbnail-stack')).toBe(false);
    });

    it('applies thumbnail-stack regardless of text preview presence', () => {
      // Card with thumbnail only (no text preview child)
      const cardNoText = createCard({ width: 200, thumbnailWidth: 80 });
      syncResponsiveClasses([cardNoText], COMPACT_BREAKPOINT);
      expect(cardNoText.classList.contains('thumbnail-stack')).toBe(true);

      // Card with thumbnail and text preview
      const cardWithText = createCard({ width: 200, thumbnailWidth: 80 });
      const textPreview = document.createElement('div');
      textPreview.classList.add('card-text-preview-wrapper');
      cardWithText.appendChild(textPreview);
      syncResponsiveClasses([cardWithText], COMPACT_BREAKPOINT);
      expect(cardWithText.classList.contains('thumbnail-stack')).toBe(true);
    });

    it('applies thumbnail-stack to placeholder thumbnails', () => {
      const card = createCard({
        width: 200,
        thumbnailWidth: 80,
        placeholder: true,
      });
      syncResponsiveClasses([card], COMPACT_BREAKPOINT);
      expect(card.classList.contains('thumbnail-stack')).toBe(true);
    });

    it('does not add thumbnail-stack when no thumbnail element', () => {
      const card = createCard({ width: 200 }); // No thumbnail
      syncResponsiveClasses([card], COMPACT_BREAKPOINT);
      expect(card.classList.contains('thumbnail-stack')).toBe(false);
    });

    it('does not add thumbnail-stack when thumbnail has zero width', () => {
      const card = createCard({ width: 200, thumbnailWidth: 0 });
      syncResponsiveClasses([card], COMPACT_BREAKPOINT);
      expect(card.classList.contains('thumbnail-stack')).toBe(false);
    });

    it('removes thumbnail-stack when card widens', () => {
      const card = createCard({ width: 200, thumbnailWidth: 80 });
      syncResponsiveClasses([card], COMPACT_BREAKPOINT);
      expect(card.classList.contains('thumbnail-stack')).toBe(true);

      // Widen card
      Object.defineProperty(card, 'offsetWidth', {
        configurable: true,
        value: 300,
      });
      syncResponsiveClasses([card], COMPACT_BREAKPOINT);
      expect(card.classList.contains('thumbnail-stack')).toBe(false);
    });
  });

  describe('compact-mode cleanup', () => {
    it('removes compact-mode when card widens above breakpoint', () => {
      // Start narrow: card has the class pre-applied (as set by the per-card RO)
      const card = createCard({ width: 300 });
      card.classList.add('compact-mode');

      // Widen above the 390px breakpoint
      Object.defineProperty(card, 'offsetWidth', {
        configurable: true,
        value: 400,
      });
      syncResponsiveClasses([card], COMPACT_BREAKPOINT);

      expect(card.classList.contains('compact-mode')).toBe(false);
    });
  });

  describe('return value', () => {
    it('returns true when classes changed', () => {
      const card = createCard({ width: 300 });
      expect(syncResponsiveClasses([card], COMPACT_BREAKPOINT)).toBe(true);
    });

    it('returns false when no changes needed', () => {
      const card = createCard({ width: 300 });
      syncResponsiveClasses([card], COMPACT_BREAKPOINT); // First call applies compact-mode
      expect(syncResponsiveClasses([card], COMPACT_BREAKPOINT)).toBe(false); // Second call: no change
    });

    it('returns false for empty array', () => {
      expect(syncResponsiveClasses([], COMPACT_BREAKPOINT)).toBe(false);
    });
  });

  describe('property pair measurement', () => {
    beforeEach(() => {
      vi.mocked(measureCardPairsBatch).mockReset();
    });

    /** The cards the one measurement call received, by identity — toEqual compares DOM nodes with isEqualNode. */
    function measuredCards(): unknown[] {
      expect(measureCardPairsBatch).toHaveBeenCalledTimes(1);
      return [...vi.mocked(measureCardPairsBatch).mock.calls[0][0]];
    }

    it('measures every card passed, after the compact toggles', () => {
      const narrow = createCard({ width: 300 });
      const wide = createCard({ width: 400 });
      // A card leaving compact mode must already have lost the class, or the measurement skips it
      let compactWhenMeasured: boolean[] = [];
      vi.mocked(measureCardPairsBatch).mockImplementation((cards) => {
        compactWhenMeasured = [...cards].map((card) =>
          card.classList.contains('compact-mode')
        );
      });

      syncResponsiveClasses([narrow, wide], COMPACT_BREAKPOINT);

      const cards = measuredCards();
      expect(cards).toHaveLength(2);
      expect(cards[0]).toBe(narrow);
      expect(cards[1]).toBe(wide);
      expect(compactWhenMeasured).toEqual([true, false]);
    });

    it('still measures at a zero breakpoint, where the class sync is skipped', () => {
      const card = createCard({ width: 300 });

      expect(syncResponsiveClasses([card], 0)).toBe(false);

      expect(card.classList.contains('compact-mode')).toBe(false);
      const cards = measuredCards();
      expect(cards).toHaveLength(1);
      expect(cards[0]).toBe(card);
    });
  });
});
