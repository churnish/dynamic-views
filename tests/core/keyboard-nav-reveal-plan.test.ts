import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cancelPendingReveal,
  planCardReveal,
  revealIfClipped,
  verticalRevealBlock,
} from '../../src/core/keyboard-nav/card-reveal';
import { installFakeRaf, type FakeRaf } from '../helpers/frame-queue';
import { makeCard, makeScrollPort, rect } from '../helpers/scroll-port';
import { makeGridRects, pressArrow } from '../helpers/virtual-card-rects';

/**
 * planCardReveal decides where a navigation target lands. Vertical alignment follows the target's POSITION relative to the scroll port, not the key that reached it — see the comment above verticalRevealBlock's final return for why key-based alignment overshoots once the previously focused card has scrolled out of view. A target already wholly inside the port gets a null block: it needs no scroll. The reveal then scrolls that port alone, and a scroller around it only as far as keeps the card in sight.
 */

/** A card at `cardRect` inside a port at `portRect`. */
function makePort(
  portRect: DOMRect,
  cardRect: DOMRect
): { port: HTMLElement; card: HTMLElement } {
  const port = makeScrollPort({ rect: portRect });
  const container = document.createElement('div');
  port.appendChild(container);
  return { port, card: makeCard(container, cardRect) };
}

const PORT = rect(0, 0, 800, 400);

afterEach(() => {
  document.body.empty();
});

describe('planCardReveal: vertical alignment follows the target position', () => {
  it('aligns to the end when ArrowUp lands on a card entirely below the port', () => {
    const { port, card } = makePort(PORT, rect(0, 500, 80, 60));
    expect(planCardReveal(card, 'ArrowUp', port).block).toBe('end');
  });

  it('aligns to the start when ArrowDown lands on a card entirely above the port', () => {
    const { port, card } = makePort(PORT, rect(0, -200, 80, 60));
    expect(planCardReveal(card, 'ArrowDown', port).block).toBe('start');
  });

  it('aligns to the end when ArrowUp lands on a card clipped at the bottom', () => {
    const { port, card } = makePort(PORT, rect(0, 350, 80, 100));
    expect(planCardReveal(card, 'ArrowUp', port).block).toBe('end');
  });

  it('aligns to the start when ArrowDown lands on a card clipped at the top', () => {
    const { port, card } = makePort(PORT, rect(0, -50, 80, 100));
    expect(planCardReveal(card, 'ArrowDown', port).block).toBe('start');
  });

  it('still aligns to the end when ArrowDown lands on a card entirely below', () => {
    const { port, card } = makePort(PORT, rect(0, 500, 80, 60));
    expect(planCardReveal(card, 'ArrowDown', port).block).toBe('end');
  });

  it('still aligns to the start when ArrowUp lands on a card entirely above', () => {
    const { port, card } = makePort(PORT, rect(0, -200, 80, 60));
    expect(planCardReveal(card, 'ArrowUp', port).block).toBe('start');
  });

  it('aligns a card taller than the port to the start, whichever key reached it', () => {
    const below = rect(0, 450, 80, 500);
    for (const key of ['ArrowUp', 'ArrowDown']) {
      const { port, card } = makePort(PORT, below);
      expect(planCardReveal(card, key, port).block).toBe('start');
    }
  });

  it('asks for no scroll for a fully visible card', () => {
    const { port, card } = makePort(PORT, rect(0, 100, 80, 60));
    expect(planCardReveal(card, 'ArrowDown', port).block).toBeNull();
  });

  it('hands back the port it measured against, so the reveal need not look it up again', () => {
    const { port, card } = makePort(PORT, rect(0, 500, 80, 60));
    expect(planCardReveal(card, 'ArrowDown', port).port).toBe(port);
  });

  it('falls back to the minimal nearest scroll when no ancestor scrolls', () => {
    const card = makeCard(document.body, rect(0, 500, 80, 60));
    expect(planCardReveal(card, 'ArrowDown', null)).toEqual({
      block: 'nearest',
      port: null,
      portIsViewScroller: false,
      outerScrollers: [],
    });
  });
});

describe('planCardReveal: horizontal alignment guarantees only the top edge', () => {
  it('settles for nearest when ArrowRight lands on a card entirely below the port', () => {
    const { port, card } = makePort(PORT, rect(0, 500, 80, 60));
    expect(planCardReveal(card, 'ArrowRight', port).block).toBe('nearest');
  });

  it('aligns to the start when ArrowRight lands on a card entirely above the port', () => {
    const { port, card } = makePort(PORT, rect(0, -200, 80, 60));
    expect(planCardReveal(card, 'ArrowRight', port).block).toBe('start');
  });

  it('settles for nearest when ArrowRight lands on a card the port clips at the bottom', () => {
    const { port, card } = makePort(PORT, rect(0, 350, 80, 100));
    expect(planCardReveal(card, 'ArrowRight', port).block).toBe('nearest');
  });

  it('asks for no scroll when ArrowRight lands on a fully visible card', () => {
    const { port, card } = makePort(PORT, rect(0, 100, 80, 60));
    expect(planCardReveal(card, 'ArrowRight', port).block).toBeNull();
  });
});

/** A grouped view: sections in order, each a heading over one card. `folded`
 *  marks a section whose heading is collapsed; `cardOffset` is how far the
 *  target card sits below its own section's top. */
function makeGroupedPort(options: {
  scrollTop: number;
  sectionsBefore: { folded: boolean }[];
  cardOffset: number;
}): { port: HTMLElement; card: HTMLElement } {
  const port = makeScrollPort({
    rect: PORT,
    scrollHeight: 2000,
    scrollTop: options.scrollTop,
  });

  const feed = document.createElement('div');
  port.appendChild(feed);
  const addSection = (folded: boolean): HTMLElement => {
    const section = document.createElement('div');
    section.className = 'dynamic-views-group-section';
    const heading = document.createElement('div');
    heading.className = folded
      ? 'bases-group-heading is-collapsed'
      : 'bases-group-heading';
    section.appendChild(heading);
    feed.appendChild(section);
    return section;
  };
  for (const { folded } of options.sectionsBefore) addSection(folded);

  const section = addSection(false);
  section.getBoundingClientRect = () => rect(0, 20, 800, 600);
  // Fully inside the port, so only the top-row rule can ask for a scroll
  return {
    port,
    card: makeCard(section, rect(0, 20 + options.cardOffset, 80, 60)),
  };
}

describe('planCardReveal: ArrowUp into the view top row scrolls to the very top', () => {
  it('asks for a scroll even when the top-row card is already fully visible', () => {
    const { port, card } = makeGroupedPort({
      scrollTop: 20,
      sectionsBefore: [],
      cardOffset: 40,
    });
    expect(planCardReveal(card, 'ArrowUp', port).block).toBe('start');
  });

  // Scrolling to zero would bring the folded headers back on screen
  it('leaves the first open group below folded groups to the usual rules', () => {
    const { port, card } = makeGroupedPort({
      scrollTop: 20,
      sectionsBefore: [{ folded: true }, { folded: true }],
      cardOffset: 40,
    });
    expect(planCardReveal(card, 'ArrowUp', port).block).toBeNull();
  });

  it('leaves a later group with an open group above it to the usual rules', () => {
    const { port, card } = makeGroupedPort({
      scrollTop: 20,
      sectionsBefore: [{ folded: false }],
      cardOffset: 40,
    });
    expect(planCardReveal(card, 'ArrowUp', port).block).toBeNull();
  });

  it('leaves a second-row card to the usual rules', () => {
    const { port, card } = makeGroupedPort({
      scrollTop: 20,
      sectionsBefore: [],
      cardOffset: 140,
    });
    expect(planCardReveal(card, 'ArrowUp', port).block).toBeNull();
  });

  it('asks for nothing when the view is already at the top', () => {
    const { port, card } = makeGroupedPort({
      scrollTop: 0,
      sectionsBefore: [],
      cardOffset: 40,
    });
    expect(planCardReveal(card, 'ArrowUp', port).block).toBeNull();
  });
});

/**
 * verticalRevealBlock is the position rule planCardReveal's vertical branch
 * and revealIfClipped both align by — shared so a delete's successor,
 * which arrow-key navigation never chooses from what is on screen, lands the
 * same way an arrow key would. Its four outcomes, tested directly here since
 * revealIfClipped's own effect is a port scroll several async frames
 * deep.
 */
describe('verticalRevealBlock: the four outcomes revealIfClipped shares with planCardReveal', () => {
  it('asks for no scroll when the card is fully visible', () => {
    expect(verticalRevealBlock(rect(0, 100, 80, 60), PORT)).toBeNull();
  });

  it('aligns to the start when the card is taller than the port, wherever it sits', () => {
    // Overlaps the port on both edges — neither "above" nor "below" alone describes it.
    expect(verticalRevealBlock(rect(0, -50, 80, 500), PORT)).toBe('start');
  });

  it('aligns to the start when the card sits above the port', () => {
    expect(verticalRevealBlock(rect(0, -200, 80, 60), PORT)).toBe('start');
  });

  it('aligns to the end otherwise — the card sits below the port', () => {
    expect(verticalRevealBlock(rect(0, 500, 80, 60), PORT)).toBe('end');
  });
});

describe("planCardReveal: the top row goes to the very top only on the view's own scroller", () => {
  it('leaves a wholly visible top-row card alone when its port is the note around a view that does not overflow', () => {
    const { port, card } = makeGroupedPort({
      scrollTop: 20,
      sectionsBefore: [],
      cardOffset: 40,
    });
    // Any element but the port stands for the view's own scroller, as for a view that fits its content inside a scrolling note
    const view = document.createElement('div');
    expect(planCardReveal(card, 'ArrowUp', view).block).toBeNull();
    expect(planCardReveal(card, 'ArrowUp', port).block).toBe('start');
  });
});

/**
 * A base in a note: the view's own scroller inside the note's. scrollIntoView aligns every scrolling ancestor, so a reveal that used it scrolled the note as well, putting the card at the note pane's edge, and a top-row reveal against a view that does not overflow scrolled the note to its very top.
 */
describe('reveal inside another scroller', () => {
  let raf: FakeRaf;

  beforeEach(() => {
    raf = installFakeRaf();
  });

  afterEach(() => {
    cancelPendingReveal();
    raf.restore();
  });

  /** Run a reveal's two frames, so a `start` or `end` reveal issues its scroll. */
  function flushFrames(): void {
    raf.flush();
    raf.flush();
  }

  it("aligns a top-row card in the note's scroller rather than scrolling the note to zero when the view does not overflow", () => {
    const note = makeScrollPort({ rect: PORT, scrollTop: 100 });
    // Fits its content, so findScrollPort walks past it to the note
    const view = makeScrollPort({
      rect: rect(0, -100, 800, 300),
      scrollHeight: 300,
      parent: note,
    });
    const section = view.createDiv('dynamic-views-group-section');
    section.createDiv('bases-group-heading');
    section.getBoundingClientRect = () => rect(0, -90, 800, 280);
    // In the view's first row, its top above the note's pane
    const card = makeCard(section, rect(0, -50, 80, 60));

    revealIfClipped(card, view);
    flushFrames();

    // The section comes in at the note's top, heading included: 100 - 90
    expect(note.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 10,
      behavior: 'smooth',
    });
    expect(view.scrollTo).not.toHaveBeenCalled();
  });

  it("scrolls the view's own scroller alone when the card lands inside the note", () => {
    const note = makeScrollPort({ rect: rect(0, 0, 800, 600) });
    const view = makeScrollPort({ rect: rect(0, 100, 800, 400), parent: note });
    const container = view.createDiv('dynamic-views-grid');
    // Below the view's pane, which ends at 500
    const card = makeCard(container, rect(0, 600, 80, 60));

    revealIfClipped(card, view);
    flushFrames();

    expect(view.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 160,
      behavior: 'smooth',
    });
    expect(note.scrollTo).not.toHaveBeenCalled();
  });

  it('scrolls the note the least that brings the card in when the view lands it outside the note', () => {
    const note = makeScrollPort({ rect: rect(0, 0, 800, 600), scrollTop: 300 });
    // The note has scrolled the view's top half above its pane
    const view = makeScrollPort({
      rect: rect(0, -200, 800, 400),
      scrollTop: 500,
      parent: note,
    });
    const container = view.createDiv('dynamic-views-grid');
    const card = makeCard(container, rect(0, -300, 80, 60));

    revealIfClipped(card, view);
    flushFrames();

    // Top-aligned in the view, 100px up, which leaves it at -200: the note brings it to its own top
    expect(view.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 400,
      behavior: 'smooth',
    });
    expect(note.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 100,
      behavior: 'smooth',
    });
  });

  /** A view the note has scrolled half out of its pane, with a row of two cards wholly inside the view's own pane but above the note's. */
  function makeRowAboveNote() {
    const note = makeScrollPort({ rect: rect(0, 0, 800, 600), scrollTop: 300 });
    // The view's pane spans -200 to 200 on screen, the note's 0 to 600
    const view = makeScrollPort({
      rect: rect(0, -200, 800, 400),
      scrollTop: 500,
      parent: note,
    });
    const row = makeGridRects(
      [
        { x: 0, y: -150 },
        { x: 100, y: -150 },
      ],
      { w: 80, h: 60 },
      view
    );
    return { note, view, row };
  }

  it("brings a card wholly inside the view's pane into the note's view when the note has scrolled it out of sight", () => {
    const { note, view, row } = makeRowAboveNote();
    const onSmoothScroll = vi.fn();

    pressArrow('ArrowRight', { ...row, onSmoothScroll }, 0);

    // The least that brings the card's top to the note's: 300 - 150
    expect(note.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 150,
      behavior: 'smooth',
    });
    expect(view.scrollTo).not.toHaveBeenCalled();
    expect(onSmoothScroll).toHaveBeenCalledExactlyOnceWith(note);
  });

  it('jumps the note there on a key repeat', () => {
    const { note, row } = makeRowAboveNote();

    pressArrow('ArrowRight', row, 0, { repeat: true });

    expect(note.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 150,
      behavior: 'instant',
    });
  });

  it("brings a delete's successor wholly inside the view's pane into the note's view the same way", () => {
    const { note, view, row } = makeRowAboveNote();

    revealIfClipped(row.cards[1], view);

    expect(note.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 150,
      behavior: 'smooth',
    });
    expect(view.scrollTo).not.toHaveBeenCalled();
  });

  it('scrolls nothing for a card wholly inside both panes', () => {
    const note = makeScrollPort({ rect: rect(0, 0, 800, 600) });
    const view = makeScrollPort({ rect: rect(0, 100, 800, 400), parent: note });
    const row = makeGridRects(
      [
        { x: 0, y: 150 },
        { x: 100, y: 150 },
      ],
      { w: 80, h: 60 },
      view
    );

    pressArrow('ArrowRight', row, 0);

    expect(note.scrollTo).not.toHaveBeenCalled();
    expect(view.scrollTo).not.toHaveBeenCalled();
  });
});

/**
 * A card in its group's first row sits just under the group heading. A top-aligned reveal brings in the whole section so the heading comes with it, while a bottom-aligned one aligns the card itself: the heading is on screen anyway, and aligning the section's bottom would scroll far past the card.
 */
describe('reveal anchor for a group heading', () => {
  let raf: FakeRaf;

  beforeEach(() => {
    raf = installFakeRaf();
  });

  afterEach(() => {
    cancelPendingReveal();
    raf.restore();
  });

  /** A port at scrollTop 1000 with a group above, and a second group whose section sits at `sectionTop` with a card 40px into it, in its first row. */
  function makeSecondGroup(sectionTop: number): {
    port: HTMLElement;
    card: HTMLElement;
  } {
    const port = makeScrollPort({ rect: PORT, scrollTop: 1000 });
    const feed = port.createDiv();
    // A group above, so the card is not in the view's top row
    feed.createDiv('dynamic-views-group-section');
    const section = feed.createDiv('dynamic-views-group-section');
    section.createDiv('bases-group-heading');
    section.getBoundingClientRect = () => rect(0, sectionTop, 800, 600);
    return { port, card: makeCard(section, rect(0, sectionTop + 40, 80, 60)) };
  }

  it('aligns the section for a start reveal, so the heading comes in above the card', () => {
    const { port, card } = makeSecondGroup(-150);
    revealIfClipped(card, port);
    raf.flush();
    raf.flush();
    expect(port.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 850,
      behavior: 'smooth',
    });
  });

  it('aligns the card for an end reveal', () => {
    const { port, card } = makeSecondGroup(380);
    revealIfClipped(card, port);
    raf.flush();
    raf.flush();
    // The card's bottom, at 480, to the port's: the section's would be 980
    expect(port.scrollTo).toHaveBeenCalledExactlyOnceWith({
      top: 1080,
      behavior: 'smooth',
    });
  });
});
