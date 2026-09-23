import { describe, expect, it } from 'vitest';
import {
  planCardReveal,
  verticalRevealBlock,
} from '../../src/core/keyboard-nav';

/**
 * planCardReveal decides where scrollIntoView aligns a navigation target.
 * Vertical alignment follows the target's POSITION relative to the scroll
 * port, not the key that reached it — see the comment above the function's
 * final return for why key-based alignment overshot once the previously
 * focused card had scrolled out of view.
 */

function rect(
  left: number,
  top: number,
  width: number,
  height: number
): DOMRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}

/** A scroll port with a card inside, matching what findScrollPort walks for:
 *  overflow-y auto and scrollHeight greater than clientHeight. */
function makePort(
  portRect: DOMRect,
  cardRect: DOMRect
): { port: HTMLElement; card: HTMLElement } {
  const port = document.createElement('div');
  port.style.overflowY = 'auto';
  // scrollHeight/clientHeight are getter-only in jsdom; a direct assignment
  // throws under strict mode, which every ES module runs in.
  Object.defineProperty(port, 'scrollHeight', {
    value: portRect.height + 1000,
    configurable: true,
  });
  Object.defineProperty(port, 'clientHeight', {
    value: portRect.height,
    configurable: true,
  });
  port.getBoundingClientRect = () => portRect;
  document.body.appendChild(port);

  const container = document.createElement('div');
  port.appendChild(container);

  const card = document.createElement('div');
  card.className = 'card';
  card.getBoundingClientRect = () => cardRect;
  container.appendChild(card);

  return { port, card };
}

const PORT = rect(0, 0, 800, 400);

describe('planCardReveal: vertical alignment follows the target position', () => {
  it('aligns to the end when ArrowUp lands on a card entirely below the port', () => {
    const { card } = makePort(PORT, rect(0, 500, 80, 60));
    expect(planCardReveal(card, 'ArrowUp')).toBe('end');
  });

  it('aligns to the start when ArrowDown lands on a card entirely above the port', () => {
    const { card } = makePort(PORT, rect(0, -200, 80, 60));
    expect(planCardReveal(card, 'ArrowDown')).toBe('start');
  });

  it('aligns to the end when ArrowUp lands on a card clipped at the bottom', () => {
    const { card } = makePort(PORT, rect(0, 350, 80, 100));
    expect(planCardReveal(card, 'ArrowUp')).toBe('end');
  });

  it('aligns to the start when ArrowDown lands on a card clipped at the top', () => {
    const { card } = makePort(PORT, rect(0, -50, 80, 100));
    expect(planCardReveal(card, 'ArrowDown')).toBe('start');
  });

  it('still aligns to the end when ArrowDown lands on a card entirely below', () => {
    const { card } = makePort(PORT, rect(0, 500, 80, 60));
    expect(planCardReveal(card, 'ArrowDown')).toBe('end');
  });

  it('still aligns to the start when ArrowUp lands on a card entirely above', () => {
    const { card } = makePort(PORT, rect(0, -200, 80, 60));
    expect(planCardReveal(card, 'ArrowUp')).toBe('start');
  });

  it('aligns a card taller than the port to the start, whichever key reached it', () => {
    const below = rect(0, 450, 80, 500);
    expect(planCardReveal(makePort(PORT, below).card, 'ArrowUp')).toBe('start');
    expect(planCardReveal(makePort(PORT, below).card, 'ArrowDown')).toBe(
      'start'
    );
  });

  it('keeps the minimal nearest scroll for a fully visible card', () => {
    const { card } = makePort(PORT, rect(0, 100, 80, 60));
    expect(planCardReveal(card, 'ArrowDown')).toBe('nearest');
  });
});

describe('planCardReveal: horizontal alignment is unchanged', () => {
  it('settles for nearest when ArrowRight lands on a card entirely below the port', () => {
    const { card } = makePort(PORT, rect(0, 500, 80, 60));
    expect(planCardReveal(card, 'ArrowRight')).toBe('nearest');
  });

  it('aligns to the start when ArrowRight lands on a card entirely above the port', () => {
    const { card } = makePort(PORT, rect(0, -200, 80, 60));
    expect(planCardReveal(card, 'ArrowRight')).toBe('start');
  });
});

/** A grouped view: sections in order, each a heading over one card. `folded`
 *  marks a section whose heading is collapsed; `cardOffset` is how far the
 *  target card sits below its own section's top. */
function makeGroupedPort(options: {
  scrollTop: number;
  sectionsBefore: { folded: boolean }[];
  cardOffset: number;
}): HTMLElement {
  const port = document.createElement('div');
  port.style.overflowY = 'auto';
  Object.defineProperty(port, 'scrollHeight', {
    value: 2000,
    configurable: true,
  });
  Object.defineProperty(port, 'clientHeight', {
    value: 400,
    configurable: true,
  });
  Object.defineProperty(port, 'scrollTop', {
    value: options.scrollTop,
    writable: true,
    configurable: true,
  });
  port.getBoundingClientRect = () => PORT;
  document.body.appendChild(port);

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
  const card = document.createElement('div');
  card.className = 'card';
  // Fully inside the port, so only the top-row rule can ask for a scroll
  card.getBoundingClientRect = () => rect(0, 20 + options.cardOffset, 80, 60);
  section.appendChild(card);
  return card;
}

describe('planCardReveal: ArrowUp into the view top row scrolls to the very top', () => {
  it('asks for a scroll even when the top-row card is already fully visible', () => {
    const card = makeGroupedPort({
      scrollTop: 20,
      sectionsBefore: [],
      cardOffset: 40,
    });
    expect(planCardReveal(card, 'ArrowUp')).toBe('start');
  });

  // Scrolling to zero would bring the folded headers back on screen
  it('leaves the first open group below folded groups to the usual rules', () => {
    const card = makeGroupedPort({
      scrollTop: 20,
      sectionsBefore: [{ folded: true }, { folded: true }],
      cardOffset: 40,
    });
    expect(planCardReveal(card, 'ArrowUp')).toBe('nearest');
  });

  it('leaves a later group with an open group above it to the usual rules', () => {
    const card = makeGroupedPort({
      scrollTop: 20,
      sectionsBefore: [{ folded: false }],
      cardOffset: 40,
    });
    expect(planCardReveal(card, 'ArrowUp')).toBe('nearest');
  });

  it('leaves a second-row card to the usual rules', () => {
    const card = makeGroupedPort({
      scrollTop: 20,
      sectionsBefore: [],
      cardOffset: 140,
    });
    expect(planCardReveal(card, 'ArrowUp')).toBe('nearest');
  });

  it('asks for nothing when the view is already at the top', () => {
    const card = makeGroupedPort({
      scrollTop: 0,
      sectionsBefore: [],
      cardOffset: 40,
    });
    expect(planCardReveal(card, 'ArrowUp')).toBe('nearest');
  });
});

/**
 * verticalRevealBlock is the position rule planCardReveal's vertical branch
 * and revealIfClipped both align by — extracted so a delete's successor,
 * which arrow-key navigation never chooses from what is on screen, lands the
 * same way an arrow key would. Its four outcomes, tested directly here since
 * revealIfClipped's own effect is a scrollIntoView call several async frames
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
