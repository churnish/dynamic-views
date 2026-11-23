/**
 * Tests for Grid row equalization (src/bases/grid-equalize.ts).
 *
 * These drive the shipped equalizeRowRatios and the shipped cover and poster
 * configs. They replaced a hand-copied replica that had drifted: it computed
 * "fixed height active" as the absence of the grid and both values, the
 * opposite of production's presence of masonry or none, and asserted that both,
 * then the default, clears the row variable when production trims it.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  COVER_ROW_EQUALIZE,
  POSTER_ROW_EQUALIZE,
  equalizeRowRatios,
  rememberedRatiosOf,
  rowEqualizeApplies,
  rowRatioFromModel,
  seedRowRatio,
  type RowEqualizeContext,
  type RowMemberRatioSource,
} from '../../src/bases/grid-equalize';
import type { ViewScopePreset } from '../../src/types';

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
    connected?: boolean;
  } = {}
): MockElement {
  const classes = new Set(opts.classes ?? []);
  const cssProps = new Map<string, string>();
  const computedProps = new Map(Object.entries(opts.computedProps ?? {}));
  return {
    isConnected: opts.connected ?? true,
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
  /** Trim letterbox bars, which covers and posters share; defaults to a value that leaves Grid trimming. */
  trimLetterboxBars?: ViewScopePreset;
  groups?: Map<
    string | undefined,
    { el: MockElement | null; lastKnownImageRatio?: number }[]
  >;
  columns?: number;
  isPaneCollapsed?: () => boolean;
  /** Defaults to an empty image set for every member. */
  memberImageUrls?: RowEqualizeContext['memberImageUrls'];
  /** Defaults to a cache that knows nothing. */
  lookupCachedRatio?: RowEqualizeContext['lookupCachedRatio'];
}

function makeCtx(opts: CtxOptions = {}): RowEqualizeContext {
  return {
    settings: {
      imageFormat: opts.imageFormat ?? 'poster',
      imageFit: opts.imageFit ?? 'contain',
      trimLetterboxBars: opts.trimLetterboxBars ?? 'grid',
    } as RowEqualizeContext['settings'],
    isPaneCollapsed: opts.isPaneCollapsed ?? (() => false),
    groups: opts.groups ?? new Map(),
    columns: opts.columns ?? 3,
    readAspectRatio: (el) =>
      (el as MockElement)._computedProps.get('--actual-aspect-ratio') ?? '',
    memberImageUrls: opts.memberImageUrls ?? (() => []),
    lookupCachedRatio: opts.lookupCachedRatio ?? (() => undefined),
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

/** A top cover whose image loaded at `ratio`, mounted unless `connected` is false. */
const loadedTopCover = (ratio: string, connected = true) =>
  mockElement({
    classes: [
      'card-cover-top',
      'image-format-cover',
      'has-cover',
      'image-ratio-known',
    ],
    computedProps: { '--actual-aspect-ratio': ratio },
    connected,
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

  it.each(['masonry', 'none'] as const)(
    'fixed height active under %s: clears the variable on every matching card',
    (trimLetterboxBars) => {
      const card1 = posterCard('0.8');
      card1.style.setProperty(POSTER_VAR, '1.2');
      const card2 = posterCard('1.4');
      card2.style.setProperty(POSTER_VAR, '0.8');

      equalizeRowRatios(
        POSTER_ROW_EQUALIZE,
        makeCtx({ trimLetterboxBars, groups: oneGroup([card1, card2]) })
      );

      expect(card1._cssProps.has(POSTER_VAR)).toBe(false);
      expect(card2._cssProps.has(POSTER_VAR)).toBe(false);
    }
  );

  // Grid trims whenever the setting names it — both included. The replica had this backwards.
  it.each(['grid', 'both'] as const)(
    'trims — equalizes rather than clears — under %s',
    (trimLetterboxBars) => {
      const cards = [posterCard('0.8'), posterCard('1.2')];

      equalizeRowRatios(
        POSTER_ROW_EQUALIZE,
        makeCtx({ trimLetterboxBars, groups: oneGroup(cards) })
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

  // Pending covers — has-cover from the render, no image-ratio-known until a load or a failure writes one — have no ratio yet, and a row of them at 0 would never grow once their images arrive
  it('cover row where no image has loaded yet: clears rather than pinning the row at 0', () => {
    const pending = [
      mockElement({
        classes: ['card-cover-top', 'image-format-cover', 'has-cover'],
      }),
      mockElement({
        classes: ['card-cover-top', 'image-format-cover', 'has-cover'],
      }),
    ];
    // Left by an earlier pass, and the clear must take it off too
    pending[1].style.setProperty(COVER_VAR, '0.6');
    const ctx = makeCtx({
      imageFormat: 'cover',
      columns: 3,
      groups: oneGroup(pending),
    });
    const readAspectRatio = vi.spyOn(ctx, 'readAspectRatio');

    equalizeRowRatios(COVER_ROW_EQUALIZE, ctx);

    // The class gate answers for both without a style read
    expect(readAspectRatio).not.toHaveBeenCalled();
    for (const card of pending) {
      expect(card._cssProps.has(COVER_VAR)).toBe(false);
    }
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

  it.each(['masonry', 'none'] as const)(
    'cover config keeps the full slider height under %s',
    (trimLetterboxBars) => {
      const card = mockElement({
        classes: ['card-cover-top', 'image-format-cover', 'image-ratio-known'],
        computedProps: { '--actual-aspect-ratio': '0.6' },
      });
      card.style.setProperty(COVER_VAR, '0.6');

      equalizeRowRatios(
        COVER_ROW_EQUALIZE,
        makeCtx({
          imageFormat: 'cover',
          trimLetterboxBars,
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
        groups: oneGroup([side]),
      })
    );

    expect(side._cssProps.has(COVER_VAR)).toBe(false);
  });

  // Measured on a jump away and back: the scroll anchor kept one card mounted while its row mates unmounted, and a max over it alone shrank its cover from 172px to 135.79px
  it('counts the ratio an unmounted row mate showed at its last unmount', () => {
    const anchor = loadedTopCover('0.526');

    equalizeRowRatios(
      COVER_ROW_EQUALIZE,
      makeCtx({
        imageFormat: 'cover',
        columns: 4,
        groups: new Map([
          [
            undefined,
            [
              { el: anchor },
              { el: null, lastKnownImageRatio: 0.667 },
              { el: null, lastKnownImageRatio: 0.667 },
              { el: null, lastKnownImageRatio: 0.667 },
            ],
          ],
        ]),
      })
    );

    expect(anchor._cssProps.get(COVER_VAR)).toBe('0.667');
  });

  it('counts an unmounted row mate with no memory through the first cached ratio in its image set', () => {
    const mounted = loadedTopCover('0.526');
    const unmounted = { el: null };
    const memberImageUrls: RowEqualizeContext['memberImageUrls'] = (item) =>
      item === unmounted ? ['first.png', 'second.png'] : [];
    const lookupCachedRatio = (src: string) =>
      src === 'second.png' ? 0.75 : undefined;

    equalizeRowRatios(
      COVER_ROW_EQUALIZE,
      makeCtx({
        imageFormat: 'cover',
        columns: 3,
        groups: new Map([[undefined, [{ el: mounted }, unmounted]]]),
        memberImageUrls,
        lookupCachedRatio,
      })
    );

    expect(mounted._cssProps.get(COVER_VAR)).toBe('0.75');
  });

  it('reads no row mate and writes nothing in a row without a mounted card', () => {
    const topRow = [loadedTopCover('0.5'), loadedTopCover('0.5')];
    const detached = loadedTopCover('0.9', false);
    const memberImageUrls = vi.fn(() => ['cached.png']);

    equalizeRowRatios(
      COVER_ROW_EQUALIZE,
      makeCtx({
        imageFormat: 'cover',
        columns: 2,
        groups: new Map([
          [
            undefined,
            [...topRow.map((el) => ({ el })), { el: detached }, { el: null }],
          ],
        ]),
        memberImageUrls,
        lookupCachedRatio: () => 0.8,
      })
    );

    for (const card of topRow) {
      expect(card._cssProps.get(COVER_VAR)).toBe('0.5');
    }
    expect(detached._cssProps.has(COVER_VAR)).toBe(false);
    expect(memberImageUrls).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Mount-time row seed
// ---------------------------------------------------------------------------

const TOP_COVER_CLASSES = ['card-cover-top', 'image-format-cover'];
/** The slider the stand-in cases resolve a var() reference to. */
const SLIDER = 2.5;

/** A top cover card with the given extra classes and inline style. */
function topCover(
  extraClasses: string[] = [],
  inline: Record<string, string> = {}
): MockElement {
  const el = mockElement({ classes: [...TOP_COVER_CLASSES, ...extraClasses] });
  for (const [key, value] of Object.entries(inline)) {
    el.style.setProperty(key, value);
  }
  return el;
}

/** A row member with nothing known unless overridden. */
function member(
  overrides: Partial<RowMemberRatioSource> = {}
): RowMemberRatioSource {
  return {
    el: null,
    lastKnownImageRatio: undefined,
    lastKnownRowRatio: undefined,
    imageUrls: [],
    ...overrides,
  };
}

const noCachedRatio = () => undefined;

describe('rowRatioFromModel', () => {
  it("prefers a mounted member's inline row ratio over its own ratio", () => {
    const el = topCover(['has-cover', 'image-ratio-known'], {
      [COVER_VAR]: '0.5',
      '--actual-aspect-ratio': '1.2',
    });

    expect(
      rowRatioFromModel(
        COVER_ROW_EQUALIZE,
        [member({ el })],
        noCachedRatio,
        SLIDER
      )
    ).toBe(0.5);
  });

  it('counts a mounted member without a row ratio through its own ratio', () => {
    const el = topCover(['has-cover', 'image-ratio-known'], {
      '--actual-aspect-ratio': '0.8',
    });

    expect(
      rowRatioFromModel(
        COVER_ROW_EQUALIZE,
        [member({ el })],
        noCachedRatio,
        SLIDER
      )
    ).toBe(0.8);
  });

  // The error path writes its fallback with image-ratio-known and drops has-cover, the same gate equalizeRowRatios applies
  it('takes nothing from the element of a failed cover, whose own ratio is the fallback', () => {
    const failed = topCover(['image-ratio-known'], {
      '--actual-aspect-ratio': '0.75',
    });

    expect(
      rowRatioFromModel(
        COVER_ROW_EQUALIZE,
        [member({ el: failed })],
        noCachedRatio,
        SLIDER
      )
    ).toBe(0);
  });

  it('counts an unmounted member through the ratio it showed at its last unmount', () => {
    expect(
      rowRatioFromModel(
        COVER_ROW_EQUALIZE,
        [member(), member({ lastKnownImageRatio: 0.5625 })],
        noCachedRatio,
        SLIDER
      )
    ).toBe(0.5625);
  });

  it('counts an unmounted member through the cache on a later picture when the first misses', () => {
    const lookup = vi.fn((src: string) =>
      src === 'second.png' ? 0.6 : undefined
    );

    expect(
      rowRatioFromModel(
        COVER_ROW_EQUALIZE,
        [member({ imageUrls: ['first.png', 'second.png'] })],
        lookup,
        SLIDER
      )
    ).toBe(0.6);
    expect(lookup).toHaveBeenCalledWith('first.png');
  });

  // A colour, icon or emoji stand-in declares var(--dynamic-views-image-aspect-ratio) so it tracks the slider, and computed style would resolve it to the slider
  it("resolves a stand-in's var() reference to the slider", () => {
    const standIn = topCover(['has-cover', 'image-ratio-known'], {
      '--actual-aspect-ratio': 'var(--dynamic-views-image-aspect-ratio)',
    });

    expect(
      rowRatioFromModel(
        COVER_ROW_EQUALIZE,
        [member({ el: standIn })],
        noCachedRatio,
        SLIDER
      )
    ).toBe(SLIDER);
  });

  it('returns 0 when nothing is known about any member', () => {
    const pending = topCover(['has-cover']);

    expect(
      rowRatioFromModel(
        COVER_ROW_EQUALIZE,
        [member({ el: pending }), member({ imageUrls: ['a.png'] })],
        noCachedRatio,
        SLIDER
      )
    ).toBe(0);
  });

  it('falls back to the remembered row ratio only when nothing else is known', () => {
    // The remembered row ratio sits above every member's own ratio, so it would win the max if it were consulted alongside them
    const rows = [
      member({ lastKnownImageRatio: 0.5, lastKnownRowRatio: 1.4 }),
      member({ imageUrls: ['cached.png'], lastKnownRowRatio: 1.4 }),
    ];

    expect(rowRatioFromModel(COVER_ROW_EQUALIZE, rows, () => 0.6, SLIDER)).toBe(
      0.6
    );
    expect(
      rowRatioFromModel(
        COVER_ROW_EQUALIZE,
        [member({ lastKnownRowRatio: 1.4 })],
        noCachedRatio,
        SLIDER
      )
    ).toBe(1.4);
  });
});

describe('seedRowRatio', () => {
  it('writes the row ratio on a matching card', () => {
    const card = topCover(['has-cover']);

    seedRowRatio(card, COVER_ROW_EQUALIZE, 0.5625);

    expect(card._cssProps.get(COVER_VAR)).toBe('0.5625');
  });

  it('keeps a row ratio the card already carries', () => {
    const card = topCover(['has-cover'], { [COVER_VAR]: '0.75' });

    seedRowRatio(card, COVER_ROW_EQUALIZE, 0.5625);

    expect(card._cssProps.get(COVER_VAR)).toBe('0.75');
  });

  it('writes nothing on a cover for a row that knows nothing, leaving the row collapsed', () => {
    const card = topCover(['has-cover']);

    seedRowRatio(card, COVER_ROW_EQUALIZE, 0);

    expect(card._cssProps.has(COVER_VAR)).toBe(false);
  });

  it('writes 0 on a poster for a row that knows nothing, as the equalize pass does, so it takes natural height', () => {
    const poster = mockElement({ classes: ['image-format-poster'] });

    seedRowRatio(poster, POSTER_ROW_EQUALIZE, 0);

    expect(poster._cssProps.get('--row-poster-aspect-ratio')).toBe('0');
  });

  it('writes nothing on a side cover, which the equalize pass never writes either', () => {
    const side = mockElement({
      classes: ['card-cover-left', 'image-format-cover', 'has-cover'],
    });

    seedRowRatio(side, COVER_ROW_EQUALIZE, 0.5625);

    expect(side._cssProps.has(COVER_VAR)).toBe(false);
  });
});

describe('rememberedRatiosOf', () => {
  it('remembers both the own and the row ratio of a loaded top cover', () => {
    const card = topCover(['has-cover', 'image-ratio-known'], {
      '--actual-aspect-ratio': '0.5625',
      [COVER_VAR]: '0.75',
    });

    expect(rememberedRatiosOf(card)).toEqual({
      imageRatio: 0.5625,
      rowRatio: 0.75,
    });
  });

  it('remembers only the row ratio of a failed cover, whose own ratio is the fallback', () => {
    const failed = topCover(['image-ratio-known'], {
      '--actual-aspect-ratio': '0.75',
      [COVER_VAR]: '0.5625',
    });

    expect(rememberedRatiosOf(failed)).toEqual({
      imageRatio: undefined,
      rowRatio: 0.5625,
    });
  });
});

describe('rowEqualizeApplies', () => {
  const settings = (
    overrides: Partial<NonNullable<RowEqualizeContext['settings']>> = {}
  ) =>
    ({
      imageFormat: 'cover',
      imageFit: 'contain',
      trimLetterboxBars: 'grid',
      ...overrides,
    }) as RowEqualizeContext['settings'];

  it('applies to Contain covers that Grid trims', () => {
    expect(rowEqualizeApplies(COVER_ROW_EQUALIZE, settings())).toBe(true);
  });

  it('does not apply to another format', () => {
    expect(rowEqualizeApplies(POSTER_ROW_EQUALIZE, settings())).toBe(false);
  });

  it('does not apply when trimming names Masonry alone', () => {
    expect(
      rowEqualizeApplies(
        COVER_ROW_EQUALIZE,
        settings({ trimLetterboxBars: 'masonry' })
      )
    ).toBe(false);
  });

  it('does not apply to crop fit', () => {
    expect(
      rowEqualizeApplies(COVER_ROW_EQUALIZE, settings({ imageFit: 'crop' }))
    ).toBe(false);
  });
});
