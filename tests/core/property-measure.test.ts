import { vi } from 'vitest';
import { TFile } from 'obsidian';

// Asserted by which fields reach the refresh, not by the classes it writes — scroll-gradient.test.ts covers those.
vi.mock('../../src/core/scroll-gradient', () => ({
  updateScrollGradients: vi.fn(),
}));

import {
  measureCardPairsBatch,
  registerCardMeasurementIdentity,
  remeasureCardPairs,
  resetPersistentWidthCache,
} from '../../src/core/property-measure';
import { updateScrollGradients } from '../../src/core/scroll-gradient';

/** jsdom resolves `getComputedStyle().gap` to '', so the measurement falls back to its 8px field gap and 4px label gap. */
const CONTAINER_WIDTH = 408;
const AVAILABLE_WIDTH = CONTAINER_WIDTH - 8;
const LABEL_GAP = 4;

type WidthSource = number | (() => number);

/** jsdom lays nothing out, so every width the measurement reads is pinned. It also resolves a computed `width` to '' unless a test sets one inline, so the measurement falls back to these scrollWidth pins. */
function pin(
  el: HTMLElement,
  prop: 'clientWidth' | 'scrollWidth',
  width: WidthSource
): void {
  Object.defineProperty(el, prop, {
    configurable: true,
    get: typeof width === 'function' ? width : () => width,
  });
}

interface FieldSpec {
  /** The content's scrollWidth. Null renders no `.property-content` at all. */
  content: WidthSource | null;
  inlineLabel?: number;
  aboveLabel?: number;
}

interface Pair {
  set: HTMLElement;
  left: HTMLElement;
  right: HTMLElement;
}

interface CardFixture {
  card: HTMLElement;
  props: HTMLElement;
  pairs: Pair[];
  file: TFile;
}

function buildField(
  side: 'pair-left' | 'pair-right',
  spec: FieldSpec
): HTMLElement {
  const field = document.createElement('div');
  field.className = `property ${side}`;
  if (spec.aboveLabel !== undefined) {
    const label = document.createElement('div');
    label.className = 'property-name';
    pin(label, 'scrollWidth', spec.aboveLabel);
    field.appendChild(label);
  }
  if (spec.inlineLabel !== undefined) {
    const label = document.createElement('span');
    label.className = 'property-name-inline';
    pin(label, 'scrollWidth', spec.inlineLabel);
    field.appendChild(label);
  }
  const wrapper = document.createElement('div');
  wrapper.className = 'property-content-wrapper';
  field.appendChild(wrapper);
  if (spec.content !== null) {
    const content = document.createElement('div');
    content.className = 'property-content';
    pin(content, 'scrollWidth', spec.content);
    wrapper.appendChild(content);
  }
  return field;
}

function buildPairs(specs: Array<[FieldSpec, FieldSpec]>): Pair[] {
  return specs.map(([leftSpec, rightSpec]) => {
    const set = document.createElement('div');
    set.className = 'property-pair';
    const left = buildField('pair-left', leftSpec);
    const right = buildField('pair-right', rightSpec);
    set.append(left, right);
    return { set, left, right };
  });
}

/** A connected `.dynamic-views > .card > .card-properties` holding one `.property-pair` per spec, registered as a rendered card showing `file`. */
function buildCard(
  specs: Array<[FieldSpec, FieldSpec]>,
  options: { width?: WidthSource; file?: TFile; viewClass?: string } = {}
): CardFixture {
  const view = document.createElement('div');
  view.className = options.viewClass
    ? `dynamic-views ${options.viewClass}`
    : 'dynamic-views';
  const card = document.createElement('div');
  card.className = 'card';
  const props = document.createElement('div');
  props.className = 'card-properties card-properties-bottom';
  pin(props, 'clientWidth', options.width ?? CONTAINER_WIDTH);
  const pairs = buildPairs(specs);
  props.append(...pairs.map(({ set }) => set));
  card.appendChild(props);
  view.appendChild(card);
  document.body.appendChild(view);

  const file = options.file ?? new TFile();
  registerCardMeasurementIdentity(card, file, 'left\x00right');
  return { card, props, pairs, file };
}

/** Swaps a card's pair rows for fresh ones, as an in-place property update does. */
function rebuildPairs(
  fixture: CardFixture,
  specs: Array<[FieldSpec, FieldSpec]>
): void {
  fixture.pairs = buildPairs(specs);
  fixture.props.replaceChildren(...fixture.pairs.map(({ set }) => set));
}

const widthsOf = (set: HTMLElement): [string, string] => [
  set.style.getPropertyValue('--field1-width'),
  set.style.getPropertyValue('--field2-width'),
];

const gradientFields = (): HTMLElement[] =>
  vi
    .mocked(updateScrollGradients)
    .mock.calls.flatMap(([fields]) => [...fields]);

beforeEach(() => {
  resetPersistentWidthCache();
  vi.mocked(updateScrollGradients).mockClear();
});

afterEach(() => {
  document.body.replaceChildren();
});

describe('measureCardPairsBatch', () => {
  it('allocates every pair of two cards in one call — all four split cases and both empty-field cases', () => {
    const half = AVAILABLE_WIDTH / 2;
    const first = buildCard([
      // Both fit at natural width
      [{ content: 100 }, { content: 150 }],
      // Only field1 fits in half
      [{ content: 150 }, { content: 300 }],
      // Only field2 fits in half
      [{ content: 300 }, { content: 150 }],
    ]);
    const second = buildCard([
      // Both need more than half
      [{ content: 300 }, { content: 250 }],
      // Field1 empty: no content element at all
      [{ content: null }, { content: 120 }],
      // Field2 empty: content of zero width
      [{ content: 120 }, { content: 0 }],
    ]);

    measureCardPairsBatch([first.card, second.card]);

    expect(first.pairs.map(({ set }) => widthsOf(set))).toEqual([
      ['100px', `${AVAILABLE_WIDTH - 100}px`],
      ['150px', `${AVAILABLE_WIDTH - 150}px`],
      [`${AVAILABLE_WIDTH - 150}px`, '150px'],
    ]);
    expect(second.pairs.map(({ set }) => widthsOf(set))).toEqual([
      [`${half}px`, `${half}px`],
      // A lone field takes the whole container, with no gap to leave
      ['0px', `${CONTAINER_WIDTH}px`],
      [`${CONTAINER_WIDTH}px`, '0px'],
    ]);
    for (const { set } of [...first.pairs, ...second.pairs]) {
      expect(set.classList.contains('property-measured')).toBe(true);
      expect(set.classList.contains('property-measuring')).toBe(false);
    }

    // One refresh for the whole batch, over the non-empty fields only. Membership by identity: toEqual compares DOM nodes with isEqualNode, which cannot tell two identically built fields apart.
    expect(updateScrollGradients).toHaveBeenCalledTimes(1);
    const [, emptyLeft, emptyRight] = second.pairs;
    const expected = [
      ...first.pairs.flatMap(({ left, right }) => [left, right]),
      second.pairs[0].left,
      second.pairs[0].right,
      emptyLeft.right,
      emptyRight.left,
    ];
    const refreshed = gradientFields();
    expect(refreshed).toHaveLength(expected.length);
    for (const field of expected) expect(refreshed).toContain(field);
  });

  it('adds an inline label plus its gap, and widens a field to an above label wider than its content', () => {
    const { card, pairs } = buildCard([
      // Both fit, so field1 gets exactly what it needs
      [{ content: 100, inlineLabel: 30 }, { content: 150 }],
      // Only field2 fits in half, so it gets exactly what it needs
      [{ content: 350 }, { content: 50, aboveLabel: 90 }],
    ]);

    measureCardPairsBatch([card]);

    const inlineField = 100 + 30 + LABEL_GAP;
    expect(widthsOf(pairs[0].set)).toEqual([
      `${inlineField}px`,
      `${AVAILABLE_WIDTH - inlineField}px`,
    ]);
    expect(widthsOf(pairs[1].set)).toEqual([
      `${AVAILABLE_WIDTH - 90}px`,
      '90px',
    ]);
  });

  // scrollWidth rounds 57.4 down to 57, so a field given exactly that came up short and Truncate long properties ellipsized a value that fits
  it('rounds a fractional layout width up instead of reading the rounded scrollWidth', () => {
    const { card, pairs } = buildCard([
      [{ content: 57, inlineLabel: 30 }, { content: 150 }],
    ]);
    const field = pairs[0].left;
    field.querySelector<HTMLElement>('.property-content')!.style.width =
      '57.4px';
    field.querySelector<HTMLElement>('.property-name-inline')!.style.width =
      '30.2px';

    measureCardPairsBatch([card]);

    const inlineField = 58 + 31 + LABEL_GAP;
    expect(widthsOf(pairs[0].set)).toEqual([
      `${inlineField}px`,
      `${AVAILABLE_WIDTH - inlineField}px`,
    ]);
  });

  it('skips compact, content-hidden and column-mode cards without reading their width', () => {
    const spec: Array<[FieldSpec, FieldSpec]> = [
      [{ content: 100 }, { content: 150 }],
    ];
    const compact = buildCard(spec);
    compact.card.classList.add('compact-mode');
    const hidden = buildCard(spec);
    hidden.card.classList.add('content-hidden');
    const column = buildCard(spec, {
      viewClass: 'dynamic-views-paired-property-column',
    });
    const fixtures = [compact, hidden, column];
    const widthReads = fixtures.map(({ props }) =>
      vi.spyOn(props, 'clientWidth', 'get')
    );

    measureCardPairsBatch(fixtures.map(({ card }) => card));

    for (const read of widthReads) expect(read).not.toHaveBeenCalled();
    for (const { pairs } of fixtures) {
      expect(pairs[0].set.classList.contains('property-measured')).toBe(false);
      expect(widthsOf(pairs[0].set)).toEqual(['', '']);
    }
    expect(updateScrollGradients).not.toHaveBeenCalled();
  });

  it('skips a measured card until its width moves past the tolerance', () => {
    let width = CONTAINER_WIDTH;
    let contentWidth = 100;
    const { card, pairs } = buildCard(
      [[{ content: () => contentWidth }, { content: 150 }]],
      { width: () => width }
    );
    measureCardPairsBatch([card]);
    vi.mocked(updateScrollGradients).mockClear();
    // Would allocate differently if the pair were measured again
    contentWidth = 120;

    width = CONTAINER_WIDTH + 0.3;
    measureCardPairsBatch([card]);

    expect(widthsOf(pairs[0].set)[0]).toBe('100px');
    expect(updateScrollGradients).not.toHaveBeenCalled();

    width = CONTAINER_WIDTH + 20;
    measureCardPairsBatch([card]);

    expect(widthsOf(pairs[0].set)).toEqual([
      '120px',
      `${CONTAINER_WIDTH + 20 - 8 - 120}px`,
    ]);
  });

  it('applies a persistent-cache hit to a re-mounted card without entering the measuring state', () => {
    const spec: Array<[FieldSpec, FieldSpec]> = [
      [{ content: 100 }, { content: 150 }],
      [{ content: 300 }, { content: 250 }],
    ];
    const original = buildCard(spec);
    measureCardPairsBatch([original.card]);
    const measuredWidths = original.pairs.map(({ set }) => widthsOf(set));
    original.card.closest('.dynamic-views')!.remove();

    // A re-mount: a fresh element for the same file, whose content reads all throw
    const remounted = buildCard(
      [
        [{ content: failLayoutRead }, { content: failLayoutRead }],
        [{ content: failLayoutRead }, { content: failLayoutRead }],
      ],
      { file: original.file }
    );
    const addClass = remounted.pairs.map(({ set }) =>
      vi.spyOn(set.classList, 'add')
    );
    vi.mocked(updateScrollGradients).mockClear();

    measureCardPairsBatch([remounted.card]);

    expect(remounted.pairs.map(({ set }) => widthsOf(set))).toEqual(
      measuredWidths
    );
    for (const add of addClass) {
      expect(add).toHaveBeenCalledWith('property-measured');
      expect(add).not.toHaveBeenCalledWith('property-measuring');
    }
    expect(updateScrollGradients).toHaveBeenCalledTimes(1);
  });

  it('re-measures pairs rebuilt in place at an unchanged width instead of serving the cached widths', () => {
    const fixture = buildCard([[{ content: 100 }, { content: 150 }]]);
    measureCardPairsBatch([fixture.card]);

    rebuildPairs(fixture, [[{ content: 180 }, { content: 150 }]]);
    measureCardPairsBatch([fixture.card]);

    expect(widthsOf(fixture.pairs[0].set)).toEqual([
      '180px',
      `${AVAILABLE_WIDTH - 180}px`,
    ]);
  });

  it('leaves no pair in the measuring state when a read throws', () => {
    const first = buildCard([
      [{ content: 100 }, { content: 150 }],
      [{ content: 100 }, { content: 150 }],
    ]);
    const second = buildCard([
      [
        { content: 100 },
        {
          content: () => {
            throw new Error('read failed');
          },
        },
      ],
    ]);

    expect(() => measureCardPairsBatch([first.card, second.card])).toThrow(
      'read failed'
    );

    expect(document.querySelectorAll('.property-measuring')).toHaveLength(0);
  });
});

describe('remeasureCardPairs', () => {
  it('applies the new allocation for a card whose content width changed at an unchanged container width', () => {
    let contentWidth = 100;
    const { card, pairs } = buildCard([
      [{ content: () => contentWidth }, { content: 150 }],
    ]);
    measureCardPairsBatch([card]);
    expect(widthsOf(pairs[0].set)[0]).toBe('100px');

    contentWidth = 120;
    remeasureCardPairs([card]);

    expect(widthsOf(pairs[0].set)).toEqual([
      '120px',
      `${AVAILABLE_WIDTH - 120}px`,
    ]);
  });

  // Pins the failure remeasureCardPairs exists to fix: at an unchanged container width, a still-measured pair makes measureCardPairsBatch skip the card outright, so it never sees the resized content on its own.
  it('measureCardPairsBatch alone keeps the stale allocation at an unchanged width', () => {
    let contentWidth = 100;
    const { card, pairs } = buildCard([
      [{ content: () => contentWidth }, { content: 150 }],
    ]);
    measureCardPairsBatch([card]);
    expect(widthsOf(pairs[0].set)[0]).toBe('100px');

    contentWidth = 120;
    measureCardPairsBatch([card]);

    expect(widthsOf(pairs[0].set)[0]).toBe('100px');
  });
});

function failLayoutRead(): never {
  throw new Error('a persistent-cache hit must not read layout');
}
