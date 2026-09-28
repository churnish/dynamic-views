/** Batched measurement of side-by-side property pair widths. Every guard, cache decision and width allocation runs phase by phase across all the cards passed rather than card by card, so a batch pays the forced layouts of a single card however many it holds. */

import type { TFile } from 'obsidian';
import { getOwnerWindow } from '../utils/owner-window';
import { CONTENT_HIDDEN_CLASS } from './content-visibility';
import { updateScrollGradients } from './scroll-gradient';

/** Cache of last measured container width per card (auto-cleans via WeakMap) */
const cardWidthCache = new WeakMap<HTMLElement, number>();

interface CachedPairWidths {
  field1: string;
  field2: string;
}

interface CachedCardMeasurement {
  containerWidth: number;
  pairs: CachedPairWidths[];
}

/** What a rendered card is measuring: which file, and which paired properties.
 *  Registered at render time because the measurement path itself only ever
 *  holds an element — its callers pass a bare `.card`. */
interface CardMeasurementIdentity {
  file: TFile;
  pairKey: string;
}

const cardMeasurementIdentity = new WeakMap<
  HTMLElement,
  CardMeasurementIdentity
>();

/** Persistent width cache keyed by file identity — survives DOM element
 *  lifecycle, and survives rename, which mutates `TFile.path` in place.
 *  Applied on re-mount to skip forced reflows.
 *
 *  The inner key is the pair key, because the widths depend on which properties
 *  are paired and in what order: two views showing the same file with different
 *  visible properties would otherwise cross-serve each other's widths. */
const persistentWidthCache = new Map<
  TFile,
  Map<string, CachedCardMeasurement>
>();

/** Cached gap values — Obsidian's --size-* vars are hardcoded constants,
 *  so these are read once on first use and never reset. */
let cachedFieldGap: number | undefined;
let cachedLabelGap: number | undefined;

/** Clear persistent width cache when settings change (label mode, pairing config) */
export function resetPersistentWidthCache(): void {
  persistentWidthCache.clear();
}

/** Record which file and property pairing a card's widths belong to.
 *  Called at render time, where the entry — and so the TFile — is in scope. */
export function registerCardMeasurementIdentity(
  cardEl: HTMLElement,
  file: TFile,
  pairKey: string
): void {
  cardMeasurementIdentity.set(cardEl, { file, pairKey });
}

/** Drop every cached width for a file. Called when the file's content changes
 *  or it leaves the vault — a strong Map would otherwise both serve widths
 *  measured from pre-edit values and hold a deleted file alive. */
export function evictWidthCacheForFile(file: TFile): void {
  persistentWidthCache.delete(file);
}

/** Width cache tolerance to avoid redundant measurements from rounding */
const WIDTH_TOLERANCE = 0.5;

/** Field selector for left side of pair */
const LEFT_FIELD_SELECTOR = '.pair-left';

/** Field selector for right side of pair */
const RIGHT_FIELD_SELECTOR = '.pair-right';

/** A card that passed the measurement guards, with the pairs it holds. */
interface PairedCard {
  card: HTMLElement;
  identity: CardMeasurementIdentity;
  sets: HTMLElement[];
  /** The card's first `.card-properties`, whose width keys both width caches. */
  cardProps: HTMLElement;
}

/** A card whose pairs are re-applied or re-measured at `width`. */
interface CardToMeasure extends PairedCard {
  width: number;
}

/** A pair put into the measuring state, with the elements its reads need. */
interface PairMeasureTarget {
  set: HTMLElement;
  /** The pair's own `.card-properties` — a top and a bottom row each measure against theirs. */
  setProps: HTMLElement;
  field1: HTMLElement;
  field2: HTMLElement;
}

/** A card that missed the persistent cache, with the pairs it put into the measuring state. */
interface CardInMeasure extends CardToMeasure {
  targets: PairMeasureTarget[];
}

/** The widths allocated to one pair, and which of its fields hold no content. */
interface PairAllocation {
  field1Width: string;
  field2Width: string;
  field1Empty: boolean;
  field2Empty: boolean;
}

/** What the last phase touches once every width is set. */
interface PairScrollQueue {
  /** Content wrappers to scroll back to the start. */
  wrappers: HTMLElement[];
  /** Non-empty fields to refresh scroll gradients on. */
  fields: HTMLElement[];
}

/**
 * Measures and applies the side-by-side widths of every property pair in the cards passed, in phases that span the whole batch:
 *
 * 1. Filter — the guards that need no layout read.
 * 2. Read — each card's properties width, against the width cache.
 * 3. Write — reset every pair, apply persistent-cache hits outright, and put every remaining pair into the measuring state.
 * 4. Read — every measuring pair's natural widths, under one forced layout.
 * 5. Write — the allocated widths, and each card's persistent cache entry.
 * 6. Scroll resets, then one gradient refresh over every measured field.
 */
export function measureCardPairsBatch(cards: Iterable<HTMLElement>): void {
  const toMeasure = selectCardsToMeasure(collectPairedCards(cards));
  if (toMeasure.length === 0) return;

  const queue: PairScrollQueue = { wrappers: [], fields: [] };
  const measuring = prepareCards(toMeasure, queue);

  try {
    // The first read forces the one layout every pair in the batch shares
    const allocations = measuring.map((entry) =>
      entry.targets.map(readPairAllocation)
    );
    applyAllocations(measuring, allocations, queue);
  } finally {
    // A throw mid-read must not strand a pair in the measuring state, which lifts its width constraints
    for (const { targets } of measuring) {
      for (const { set } of targets) set.classList.remove('property-measuring');
    }
  }

  // Written after every width is set, so only the first scroll reset forces layout and the gradient reads that follow find it clean
  for (const wrapper of queue.wrappers) wrapper.scrollLeft = 0;
  updateScrollGradients(queue.fields);
}

/** Re-measure the pairs on `cards` after their text changed size in place — a style change that re-renders nothing and resizes no card. Unmarking a pair is the in-place-update signal selectCardsToMeasure already honours: it drops the card's persistent entry and reads natural widths afresh. A content-hidden card or a hidden pane stays unmarked, and the reveal paths and the card size observer measure it when it shows. */
export function remeasureCardPairs(cards: Iterable<HTMLElement>): void {
  const list = Array.from(cards);
  for (const card of list) {
    for (const set of card.querySelectorAll('.property-pair')) {
      set.classList.remove('property-measured');
    }
  }
  measureCardPairsBatch(list);
}

/** Phase 1 — the guards that need no layout read. */
function collectPairedCards(cards: Iterable<HTMLElement>): PairedCard[] {
  // A batch usually spans one view, so the column-mode test runs once per container rather than once per card
  const columnModeByContainer = new Map<Element | null, boolean>();
  const paired: PairedCard[] = [];

  for (const card of cards) {
    if (!card.isConnected) continue;
    // Compact mode: CSS overrides measurement with 100% width. Content-hidden: dimension reads trigger Chromium warnings and return nothing usable.
    if (
      card.classList.contains('compact-mode') ||
      card.classList.contains(CONTENT_HIDDEN_CLASS)
    )
      continue;

    const viewContainer = card.closest('.dynamic-views');
    let isColumnMode = columnModeByContainer.get(viewContainer);
    if (isColumnMode === undefined) {
      isColumnMode =
        viewContainer?.classList.contains(
          'dynamic-views-paired-property-column'
        ) ?? false;
      columnModeByContainer.set(viewContainer, isColumnMode);
    }
    // Column mode's 50-50 split is CSS-only
    if (isColumnMode) continue;

    // An empty pair key means the card rendered no paired set and so holds no `.property-pair` — the lookup spares a DOM query per pairless card
    const identity = cardMeasurementIdentity.get(card);
    if (!identity || identity.pairKey === '') continue;
    const sets = Array.from(
      card.querySelectorAll<HTMLElement>('.property-pair')
    );
    if (sets.length === 0) continue;
    const cardProps = card.querySelector<HTMLElement>('.card-properties');
    if (!cardProps) continue;

    paired.push({ card, identity, sets, cardProps });
  }
  return paired;
}

/** Phase 2 — read each card's properties width and keep the cards whose pairs need work. */
function selectCardsToMeasure(paired: PairedCard[]): CardToMeasure[] {
  const toMeasure: CardToMeasure[] = [];

  for (const entry of paired) {
    const width = entry.cardProps.clientWidth;
    if (width <= 0) continue;

    const lastWidth = cardWidthCache.get(entry.card);
    if (
      lastWidth !== undefined &&
      Math.abs(lastWidth - width) < WIDTH_TOLERANCE
    ) {
      if (
        entry.sets.every((set) => set.classList.contains('property-measured'))
      )
        continue;
      // Same element at the same width with an unmeasured pair: an in-place update rebuilt the rows, so the persistent entry may hold widths from before the value change. A re-mount arrives with no width cache entry and keeps trusting it.
      persistentWidthCache
        .get(entry.identity.file)
        ?.delete(entry.identity.pairKey);
    }
    toMeasure.push({ ...entry, width });
  }
  return toMeasure;
}

/** Phase 3 — reset every pair, apply persistent-cache hits, and put the rest into the measuring state. Returns the cards left to measure. */
function prepareCards(
  toMeasure: CardToMeasure[],
  queue: PairScrollQueue
): CardInMeasure[] {
  const measuring: CardInMeasure[] = [];

  for (const entry of toMeasure) {
    cardWidthCache.set(entry.card, entry.width);

    // A pair still marked from the old width would otherwise keep its stale widths
    for (const set of entry.sets) {
      set.classList.remove('property-measured');
      set.style.removeProperty('--field1-width');
      set.style.removeProperty('--field2-width');
    }

    const cached = persistentWidthCache
      .get(entry.identity.file)
      ?.get(entry.identity.pairKey);
    if (
      cached &&
      cached.pairs.length === entry.sets.length &&
      Math.abs(cached.containerWidth - entry.width) < WIDTH_TOLERANCE
    ) {
      applyCachedWidths(entry.sets, cached.pairs, queue);
      continue;
    }

    const targets: PairMeasureTarget[] = [];
    for (const set of entry.sets) {
      if (!set.isConnected) continue;
      const setProps = set.closest<HTMLElement>('.card-properties');
      const field1 = set.querySelector<HTMLElement>(LEFT_FIELD_SELECTOR);
      const field2 = set.querySelector<HTMLElement>(RIGHT_FIELD_SELECTOR);
      if (!setProps || !field1 || !field2) continue;
      // Lifts the pair's width constraints so phase 4 reads natural widths
      set.classList.add('property-measuring');
      targets.push({ set, setProps, field1, field2 });
    }
    measuring.push({ ...entry, targets });
  }
  return measuring;
}

/** Persistent-cache hit: widths measured when the same file last mounted at this width, applied with no layout read. */
function applyCachedWidths(
  sets: HTMLElement[],
  pairs: CachedPairWidths[],
  queue: PairScrollQueue
): void {
  for (let i = 0; i < sets.length; i++) {
    const set = sets[i];
    if (!set.isConnected) continue;
    const pair = pairs[i];
    set.style.setProperty('--field1-width', pair.field1);
    set.style.setProperty('--field2-width', pair.field2);
    set.classList.add('property-measured');
    queuePairScrollAndGradients(
      set.querySelector<HTMLElement>(LEFT_FIELD_SELECTOR),
      set.querySelector<HTMLElement>(RIGHT_FIELD_SELECTOR),
      pair.field1 === '0px',
      pair.field2 === '0px',
      queue
    );
  }
}

/** A measured box's untransformed layout width rounded up to a whole pixel, or 0 when there is no box. Not scrollWidth, which rounds: a field given exactly its value's width came up a fraction of a pixel short, which the scroller hid and Truncate long properties ellipsized. Not getBoundingClientRect() either, which any ancestor `transform: scale()` inflates. Where the computed width is not a number — `auto` on an inline box, '' in jsdom — scrollWidth stands in. */
function readWidthRoundedUp(el: HTMLElement | null, win: Window): number {
  if (!el) return 0;
  const layoutWidth = parseFloat(win.getComputedStyle(el).width);
  return Math.ceil(Number.isNaN(layoutWidth) ? el.scrollWidth : layoutWidth);
}

/** Phase 4 — read one pair in the measuring state and allocate its widths. Null when the pair has no room, which leaves it unmeasured. */
function readPairAllocation(target: PairMeasureTarget): PairAllocation | null {
  const { set, setProps, field1, field2 } = target;
  const win = getOwnerWindow(set);

  // The content, not its wrapper, which may be flex-grown. A field with no content element, or one of zero width, is empty.
  const contentWidth1 = readWidthRoundedUp(
    field1.querySelector<HTMLElement>('.property-content'),
    win
  );
  const contentWidth2 = readWidthRoundedUp(
    field2.querySelector<HTMLElement>('.property-content'),
    win
  );
  const field1Empty = contentWidth1 === 0;
  const field2Empty = contentWidth2 === 0;

  // Already net of card padding and side cover constraints
  const containerWidth = setProps.clientWidth;
  if (containerWidth <= 0) return null;

  // A lone field takes the full width, with no gap to leave
  if (field1Empty) {
    return {
      field1Width: '0px',
      field2Width: `${containerWidth}px`,
      field1Empty,
      field2Empty,
    };
  }
  if (field2Empty) {
    return {
      field1Width: `${containerWidth}px`,
      field2Width: '0px',
      field1Empty,
      field2Empty,
    };
  }

  // A label above the value widens its field to the wider of label and content
  let width1 = Math.max(
    contentWidth1,
    readWidthRoundedUp(field1.querySelector<HTMLElement>('.property-name'), win)
  );
  let width2 = Math.max(
    contentWidth2,
    readWidthRoundedUp(field2.querySelector<HTMLElement>('.property-name'), win)
  );

  // An inline label adds its own width plus the gap before the value
  if (cachedLabelGap === undefined) {
    cachedLabelGap =
      parseFloat(getOwnerWindow(field1).getComputedStyle(field1).gap) || 4;
  }
  const inlineLabel1 = field1.querySelector<HTMLElement>(
    '.property-name-inline'
  );
  const inlineLabel2 = field2.querySelector<HTMLElement>(
    '.property-name-inline'
  );
  if (inlineLabel1) {
    width1 += readWidthRoundedUp(inlineLabel1, win) + cachedLabelGap;
  }
  if (inlineLabel2) {
    width2 += readWidthRoundedUp(inlineLabel2, win) + cachedLabelGap;
  }

  if (cachedFieldGap === undefined) {
    cachedFieldGap =
      parseFloat(getOwnerWindow(set).getComputedStyle(set).gap) || 8;
  }
  const availableWidth = containerWidth - cachedFieldGap;
  if (availableWidth <= 0) return null;

  return {
    ...allocatePairWidths(width1, width2, availableWidth),
    field1Empty,
    field2Empty,
  };
}

/** Splits `availableWidth` between two non-empty fields that need `width1` and `width2`. */
function allocatePairWidths(
  width1: number,
  width2: number,
  availableWidth: number
): Pick<PairAllocation, 'field1Width' | 'field2Width'> {
  // Both fit at natural width, or field1 fits in half: field1 exact, field2 fills the remainder
  if (width1 + width2 <= availableWidth || width1 <= availableWidth / 2) {
    return {
      field1Width: `${width1}px`,
      field2Width: `${availableWidth - width1}px`,
    };
  }
  // Field2 fits in half: field2 exact, field1 fills the remainder
  if (width2 <= availableWidth / 2) {
    return {
      field1Width: `${availableWidth - width2}px`,
      field2Width: `${width2}px`,
    };
  }
  // Both need more than half: split 50-50
  const half = availableWidth / 2;
  return { field1Width: `${half}px`, field2Width: `${half}px` };
}

/** Phase 5 — apply every allocation, and store each card's widths in the persistent cache. */
function applyAllocations(
  measuring: CardInMeasure[],
  allocations: (PairAllocation | null)[][],
  queue: PairScrollQueue
): void {
  for (let c = 0; c < measuring.length; c++) {
    const { identity, sets, targets, width } = measuring[c];
    const widthsBySet = new Map<HTMLElement, CachedPairWidths>();

    for (let i = 0; i < targets.length; i++) {
      const allocation = allocations[c][i];
      if (!allocation) continue;
      const { set, field1, field2 } = targets[i];
      set.style.setProperty('--field1-width', allocation.field1Width);
      set.style.setProperty('--field2-width', allocation.field2Width);
      set.classList.add('property-measured');
      widthsBySet.set(set, {
        field1: allocation.field1Width,
        field2: allocation.field2Width,
      });
      queuePairScrollAndGradients(
        field1,
        field2,
        allocation.field1Empty,
        allocation.field2Empty,
        queue
      );
    }

    // A pair that could not be measured is stored as '0px' on both sides, so a later cache hit still lines up index for index with the card's sets
    storePersistentWidths(identity, {
      containerWidth: width,
      pairs: sets.map(
        (set) => widthsBySet.get(set) ?? { field1: '0px', field2: '0px' }
      ),
    });
  }
}

function storePersistentWidths(
  identity: CardMeasurementIdentity,
  measurement: CachedCardMeasurement
): void {
  const byPairKey = persistentWidthCache.get(identity.file);
  if (byPairKey) byPairKey.set(identity.pairKey, measurement);
  else
    persistentWidthCache.set(
      identity.file,
      new Map([[identity.pairKey, measurement]])
    );
}

/** Queues a pair's wrappers for the scroll reset and its non-empty fields for the gradient refresh — how both the measured and the cached path end a pair once its widths are set. */
function queuePairScrollAndGradients(
  field1: HTMLElement | null,
  field2: HTMLElement | null,
  field1Empty: boolean,
  field2Empty: boolean,
  queue: PairScrollQueue
): void {
  const wrapper1 = field1?.querySelector<HTMLElement>(
    '.property-content-wrapper'
  );
  const wrapper2 = field2?.querySelector<HTMLElement>(
    '.property-content-wrapper'
  );
  if (wrapper1) queue.wrappers.push(wrapper1);
  if (wrapper2) queue.wrappers.push(wrapper2);
  if (field1 && !field1Empty) queue.fields.push(field1);
  if (field2 && !field2Empty) queue.fields.push(field2);
}
