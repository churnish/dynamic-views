/**
 * Tests for Grid row equalization (src/bases/grid-equalize.ts).
 *
 * These drive the shipped equalizeRowRatios and the shipped cover and poster
 * configs. They replaced a hand-copied replica that had drifted: it computed
 * "fixed height active" as the absence of the -grid and -both classes, the
 * opposite of production's presence of -masonry or -none, and asserted that an
 * unclassed body clears the row variable when production trims it.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  COVER_ROW_EQUALIZE,
  POSTER_ROW_EQUALIZE,
  equalizeRowRatios,
  type RowEqualizeContext,
} from '../../src/bases/grid-equalize';
import {
  TRIM_COVER_BARS_GRID,
  TRIM_COVER_BARS_MASONRY,
  TRIM_COVER_BARS_NONE,
  TRIM_POSTER_BARS_BOTH,
  TRIM_POSTER_BARS_GRID,
  TRIM_POSTER_BARS_MASONRY,
  TRIM_POSTER_BARS_NONE,
} from '../../src/core/constants';

// ---------------------------------------------------------------------------
// Mock element factory
// ---------------------------------------------------------------------------

type MockElement = HTMLElement & {
  _classes: Set<string>;
  _cssProps: Map<string, string>;
  _computedProps: Map<string, string>;
};

function mockElement(
  opts: {
    classes?: string[];
    computedProps?: Record<string, string>;
  } = {}
): MockElement {
  const classes = new Set(opts.classes ?? []);
  const cssProps = new Map<string, string>();
  const computedProps = new Map(Object.entries(opts.computedProps ?? {}));
  return {
    isConnected: true,
    classList: {
      contains: (c: string) => classes.has(c),
      add: (c: string) => classes.add(c),
      remove: (c: string) => classes.delete(c),
    },
    style: {
      getPropertyValue: (k: string) => cssProps.get(k) ?? '',
      removeProperty: (k: string) => cssProps.delete(k),
      setProperty: (k: string, v: string) => cssProps.set(k, v),
    },
    _classes: classes,
    _cssProps: cssProps,
    _computedProps: computedProps,
  } as unknown as MockElement;
}

// ---------------------------------------------------------------------------
// Context factory
// ---------------------------------------------------------------------------

interface CtxOptions {
  imageFormat?: string;
  imageFit?: string;
  /** Body classes; defaults to one that leaves Grid trimming. */
  bodyClasses?: string[];
  groups?: Map<string | undefined, { el: MockElement | null }[]>;
  columns?: number;
  isPaneCollapsed?: () => boolean;
}

function makeCtx(opts: CtxOptions = {}): RowEqualizeContext {
  const body = document.createElement('div');
  body.classList.add(...(opts.bodyClasses ?? [TRIM_POSTER_BARS_GRID]));
  return {
    settings: {
      imageFormat: opts.imageFormat ?? 'poster',
      imageFit: opts.imageFit ?? 'contain',
    } as RowEqualizeContext['settings'],
    isPaneCollapsed: opts.isPaneCollapsed ?? (() => false),
    bodyClasses: body.classList,
    groups: opts.groups ?? new Map(),
    columns: opts.columns ?? 3,
    readAspectRatio: (el) =>
      (el as MockElement)._computedProps.get('--actual-aspect-ratio') ?? '',
  };
}

/** One group holding the given cards, under the ungrouped key. */
const oneGroup = (cards: MockElement[]) =>
  new Map([[undefined, cards.map((el) => ({ el }))]]);

const posterCard = (ratio?: string, hasPoster = true) =>
  mockElement({
    classes: ['image-format-poster', ...(hasPoster ? ['has-poster'] : [])],
    computedProps:
      ratio === undefined ? {} : { '--actual-aspect-ratio': ratio },
  });

const POSTER_VAR = POSTER_ROW_EQUALIZE.cssVariable;
const COVER_VAR = COVER_ROW_EQUALIZE.cssVariable;

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('equalizeRowRatios', () => {
  it('format mismatch: early return, no changes', () => {
    const card = posterCard('0.8');

    equalizeRowRatios(
      POSTER_ROW_EQUALIZE,
      makeCtx({ imageFormat: 'cover', groups: oneGroup([card]) })
    );

    expect(card._cssProps.has(POSTER_VAR)).toBe(false);
  });

  // One of the two passes in every remeasure trio always mismatches, and the
  // collapsed-pane test is a clientHeight read that would force a layout flush.
  it('checks the format before asking whether the pane is collapsed', () => {
    const isPaneCollapsed = vi.fn(() => false);

    equalizeRowRatios(
      POSTER_ROW_EQUALIZE,
      makeCtx({ imageFormat: 'cover', isPaneCollapsed })
    );

    expect(isPaneCollapsed).not.toHaveBeenCalled();
  });

  it('collapsed pane: no reads, no writes', () => {
    const card = posterCard('0.8');
    const ctx = makeCtx({
      groups: oneGroup([card]),
      isPaneCollapsed: () => true,
    });
    const readAspectRatio = vi.spyOn(ctx, 'readAspectRatio');

    equalizeRowRatios(POSTER_ROW_EQUALIZE, ctx);

    expect(readAspectRatio).not.toHaveBeenCalled();
    expect(card._cssProps.has(POSTER_VAR)).toBe(false);
  });

  it.each([TRIM_POSTER_BARS_MASONRY, TRIM_POSTER_BARS_NONE])(
    'fixed height active under %s: clears the variable on every matching card',
    (fixedClass) => {
      const card1 = posterCard('0.8');
      card1.style.setProperty(POSTER_VAR, '1.2');
      const card2 = posterCard('1.4');
      card2.style.setProperty(POSTER_VAR, '0.8');

      equalizeRowRatios(
        POSTER_ROW_EQUALIZE,
        makeCtx({ bodyClasses: [fixedClass], groups: oneGroup([card1, card2]) })
      );

      expect(card1._cssProps.has(POSTER_VAR)).toBe(false);
      expect(card2._cssProps.has(POSTER_VAR)).toBe(false);
    }
  );

  // Grid trims by default: with Style Settings absent no trim class is set at
  // all, and the CSS gate is :not(-masonry, -none). The replica had this backwards.
  it.each([[[]], [[TRIM_POSTER_BARS_GRID]], [[TRIM_POSTER_BARS_BOTH]]])(
    'trims — equalizes rather than clears — with body classes %j',
    (bodyClasses) => {
      const cards = [posterCard('0.8'), posterCard('1.2')];

      equalizeRowRatios(
        POSTER_ROW_EQUALIZE,
        makeCtx({ bodyClasses, groups: oneGroup(cards) })
      );

      for (const card of cards) {
        expect(card._cssProps.get(POSTER_VAR)).toBe('1.2');
      }
    }
  );

  it('single row equalization: all cards get the max ratio', () => {
    const cards = [posterCard('0.8'), posterCard('1.2'), posterCard('0.5')];

    equalizeRowRatios(
      POSTER_ROW_EQUALIZE,
      makeCtx({ columns: 3, groups: oneGroup(cards) })
    );

    for (const card of cards) {
      expect(card._cssProps.get(POSTER_VAR)).toBe('1.2');
    }
  });

  it('multi-row: each row gets its own max independently', () => {
    // 6 cards, 3 columns → 2 rows
    const cards = [
      posterCard('0.8'),
      posterCard('1.2'),
      posterCard('0.5'),
      posterCard('2.0'),
      posterCard('1.5'),
      posterCard('1.8'),
    ];

    equalizeRowRatios(
      POSTER_ROW_EQUALIZE,
      makeCtx({ columns: 3, groups: oneGroup(cards) })
    );

    for (const card of cards.slice(0, 3)) {
      expect(card._cssProps.get(POSTER_VAR)).toBe('1.2');
    }
    for (const card of cards.slice(3)) {
      expect(card._cssProps.get(POSTER_VAR)).toBe('2');
    }
  });

  // Each group is its own subgrid, so its first card starts a fresh row.
  it('counts rows within each group, not across groups', () => {
    const groupA = [posterCard('0.8'), posterCard('1.2')];
    const groupB = [posterCard('2.0'), posterCard('0.5')];

    equalizeRowRatios(
      POSTER_ROW_EQUALIZE,
      makeCtx({
        columns: 3,
        groups: new Map([
          ['A', groupA.map((el) => ({ el }))],
          ['B', groupB.map((el) => ({ el }))],
        ]),
      })
    );

    for (const card of groupA) {
      expect(card._cssProps.get(POSTER_VAR)).toBe('1.2');
    }
    for (const card of groupB) {
      expect(card._cssProps.get(POSTER_VAR)).toBe('2');
    }
  });

  it('mixed content: imageless cards take the row ratio and never set it', () => {
    // The imageless card's own ratio sits above both poster ratios: a failed
    // image keeps a real --actual-aspect-ratio, so only the has-poster gate can
    // exclude it.
    const imageless = posterCard('2.0', false);
    const poster1 = posterCard('0.8');
    const poster2 = posterCard('1.4');

    equalizeRowRatios(
      POSTER_ROW_EQUALIZE,
      makeCtx({ columns: 3, groups: oneGroup([imageless, poster1, poster2]) })
    );

    expect(imageless._cssProps.get(POSTER_VAR)).toBe('1.4');
    expect(poster1._cssProps.get(POSTER_VAR)).toBe('1.4');
    expect(poster2._cssProps.get(POSTER_VAR)).toBe('1.4');
  });

  it('all-imageless row: every card gets 0 (aspect-ratio degenerates to natural height)', () => {
    const cards = [posterCard('2.0', false), posterCard('0.5', false)];

    equalizeRowRatios(
      POSTER_ROW_EQUALIZE,
      makeCtx({ columns: 3, groups: oneGroup(cards) })
    );

    // Row max is 0 — written, not skipped, so no stale ratio from a previous
    // row composition survives.
    for (const card of cards) {
      expect(card._cssProps.get(POSTER_VAR)).toBe('0');
    }
  });

  it('crop fit: clears the CSS variable instead of equalizing', () => {
    const card = posterCard('0.8');
    card.style.setProperty(POSTER_VAR, '1.2');

    equalizeRowRatios(
      POSTER_ROW_EQUALIZE,
      makeCtx({ imageFit: 'crop', groups: oneGroup([card]) })
    );

    // A literal left behind would cap a later switch back to contain
    expect(card._cssProps.has(POSTER_VAR)).toBe(false);
  });

  it('cover row with no loaded image: clears rather than pinning the row at 0', () => {
    // A cover without image-ratio-known contributes nothing even while it resolves a real --actual-aspect-ratio, so only the class gate can exclude it.
    const failed = mockElement({
      classes: ['card-cover-top', 'image-format-cover', 'has-cover'],
      computedProps: { '--actual-aspect-ratio': '0.75' },
    });
    const pending = mockElement({
      classes: ['card-cover-top', 'image-format-cover', 'has-cover'],
    });
    pending.style.setProperty(COVER_VAR, '0.6');

    equalizeRowRatios(
      COVER_ROW_EQUALIZE,
      makeCtx({
        imageFormat: 'cover',
        bodyClasses: [TRIM_COVER_BARS_GRID],
        columns: 3,
        groups: oneGroup([failed, pending]),
      })
    );

    expect(failed._cssProps.has(COVER_VAR)).toBe(false);
    expect(pending._cssProps.has(COVER_VAR)).toBe(false);
  });

  it('cover row with one loaded image: the unloaded card takes the row ratio', () => {
    const loaded = mockElement({
      classes: [
        'card-cover-top',
        'image-format-cover',
        'has-cover',
        'image-ratio-known',
      ],
      computedProps: { '--actual-aspect-ratio': '0.6' },
    });
    const pending = mockElement({
      classes: ['card-cover-top', 'image-format-cover', 'has-cover'],
    });

    equalizeRowRatios(
      COVER_ROW_EQUALIZE,
      makeCtx({
        imageFormat: 'cover',
        bodyClasses: [TRIM_COVER_BARS_GRID],
        columns: 3,
        groups: oneGroup([loaded, pending]),
      })
    );

    expect(loaded._cssProps.get(COVER_VAR)).toBe('0.6');
    expect(pending._cssProps.get(COVER_VAR)).toBe('0.6');
  });

  // The error path writes the fallback with image-ratio-known and drops has-cover, so has-cover is what keeps one broken picture from letterboxing its whole row to 4:3
  it('cover row with a failed image: its fallback ratio stays out of the row max', () => {
    const failed = mockElement({
      classes: ['card-cover-top', 'image-format-cover', 'image-ratio-known'],
      computedProps: { '--actual-aspect-ratio': '0.75' },
    });
    const loaded = mockElement({
      classes: [
        'card-cover-top',
        'image-format-cover',
        'has-cover',
        'image-ratio-known',
      ],
      computedProps: { '--actual-aspect-ratio': '0.5' },
    });

    equalizeRowRatios(
      COVER_ROW_EQUALIZE,
      makeCtx({
        imageFormat: 'cover',
        columns: 3,
        groups: oneGroup([failed, loaded]),
      })
    );

    expect(loaded._cssProps.get(COVER_VAR)).toBe('0.5');
    expect(failed._cssProps.get(COVER_VAR)).toBe('0.5');
  });

  it.each([TRIM_COVER_BARS_MASONRY, TRIM_COVER_BARS_NONE])(
    'cover config keeps the full slider height under %s',
    (fixedClass) => {
      const card = mockElement({
        classes: ['card-cover-top', 'image-format-cover', 'image-ratio-known'],
        computedProps: { '--actual-aspect-ratio': '0.6' },
      });
      card.style.setProperty(COVER_VAR, '0.6');

      equalizeRowRatios(
        COVER_ROW_EQUALIZE,
        makeCtx({
          imageFormat: 'cover',
          bodyClasses: [fixedClass],
          groups: oneGroup([card]),
        })
      );

      expect(card._cssProps.has(COVER_VAR)).toBe(false);
    }
  );

  it('cover config ignores side covers', () => {
    const side = mockElement({
      classes: ['card-cover-left', 'image-format-cover', 'image-ratio-known'],
      computedProps: { '--actual-aspect-ratio': '0.6' },
    });

    equalizeRowRatios(
      COVER_ROW_EQUALIZE,
      makeCtx({
        imageFormat: 'cover',
        bodyClasses: [TRIM_COVER_BARS_GRID],
        groups: oneGroup([side]),
      })
    );

    expect(side._cssProps.has(COVER_VAR)).toBe(false);
  });
});
