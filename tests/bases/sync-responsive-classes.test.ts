import { vi } from 'vitest';
import { syncResponsiveClasses } from '../../src/bases/shared-renderer';
import { COMPACT_BREAKPOINT } from '../../src/core/constants';
import {
  CONTENT_HIDDEN_CLASS,
  hasStaleResponsiveClasses,
  markStaleResponsiveClasses,
} from '../../src/core/content-visibility';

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
    it('returns the cards whose classes changed, and only those', () => {
      const narrow = createCard({ width: 300 });
      const wide = createCard({ width: 400 });

      const changed = syncResponsiveClasses([narrow, wide], COMPACT_BREAKPOINT);

      expect(changed).toHaveLength(1);
      expect(changed[0]).toBe(narrow);
    });

    it('returns no card when no changes needed', () => {
      const card = createCard({ width: 300 });
      syncResponsiveClasses([card], COMPACT_BREAKPOINT); // First call applies compact-mode
      expect(syncResponsiveClasses([card], COMPACT_BREAKPOINT)).toEqual([]); // Second call: no change
    });

    it('returns no card for empty array', () => {
      expect(syncResponsiveClasses([], COMPACT_BREAKPOINT)).toEqual([]);
    });
  });

  // A content-hidden card is skipped, keeping whatever classes it had, unless the caller made it readable; only the card size observer records a card, and this pass clears the record of every card it sizes
  describe('stale responsive class record', () => {
    it('leaves the record of a content-hidden card it skips as it was, reading no size and touching no class', () => {
      const unrecorded = createCard({ width: 400 });
      const recorded = createCard({ width: 400 });
      const widthRead = vi.fn(() => 400);
      for (const card of [unrecorded, recorded]) {
        card.classList.add(CONTENT_HIDDEN_CLASS, 'compact-mode');
        Object.defineProperty(card, 'offsetWidth', {
          configurable: true,
          get: widthRead,
        });
      }
      markStaleResponsiveClasses(recorded);

      expect(
        syncResponsiveClasses([unrecorded, recorded], COMPACT_BREAKPOINT)
      ).toEqual([]);

      // A pass that changes no width must not cost the reveal a forced layout
      expect(hasStaleResponsiveClasses(unrecorded)).toBe(false);
      expect(hasStaleResponsiveClasses(recorded)).toBe(true);
      expect(widthRead).not.toHaveBeenCalled();
      expect(unrecorded.classList.contains('compact-mode')).toBe(true);
      expect(recorded.classList.contains('compact-mode')).toBe(true);
    });

    // A Masonry pass that has just turned measuring on lays out hidden cards' contents for its own height reads, so their reads force nothing more
    it('sizes and writes a content-hidden card when the caller made it readable, clearing its record', () => {
      const card = createCard({ width: 400, thumbnailWidth: 80 });
      card.classList.add(
        CONTENT_HIDDEN_CLASS,
        'compact-mode',
        'thumbnail-stack'
      );
      markStaleResponsiveClasses(card);

      const changed = syncResponsiveClasses([card], COMPACT_BREAKPOINT, true);

      expect(changed).toHaveLength(1);
      expect(changed[0]).toBe(card);
      expect(card.classList.contains('compact-mode')).toBe(false);
      expect(card.classList.contains('thumbnail-stack')).toBe(false);
      expect(hasStaleResponsiveClasses(card)).toBe(false);
    });

    it('clears the record of a card it sizes and writes, whether or not its classes change', () => {
      const changes = createCard({ width: 400 });
      changes.classList.add('compact-mode');
      const unchanged = createCard({ width: 400 });
      markStaleResponsiveClasses(changes);
      markStaleResponsiveClasses(unchanged);

      syncResponsiveClasses([changes, unchanged], COMPACT_BREAKPOINT);

      expect(changes.classList.contains('compact-mode')).toBe(false);
      expect(hasStaleResponsiveClasses(changes)).toBe(false);
      expect(hasStaleResponsiveClasses(unchanged)).toBe(false);
    });

    it('keeps the record of a card it cannot size, whose classes it leaves as they were', () => {
      const card = createCard({ width: 0 });
      markStaleResponsiveClasses(card);

      syncResponsiveClasses([card], COMPACT_BREAKPOINT);

      expect(hasStaleResponsiveClasses(card)).toBe(true);
    });
  });
});
