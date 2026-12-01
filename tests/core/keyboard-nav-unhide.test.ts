import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Every path that moves focus onto a card (arrow navigation, the delete restore, the redraw restore) un-hides it through CardViewShared's unhideFocusTarget, which runs the same catch-up as the views' own scroll-sync reveal: the responsive classes the card size observer could not decide, then the row fades, then the poster clip. Arrow navigation reaches it through the `unhide` input, so core holds no copy of its own.
 */
const {
  hasStaleScrollGradients,
  initializeScrollGradientsForCards,
  hasStalePosterClip,
  isClippablePosterCard,
  clipPosterStaticOverflowBatch,
  syncResponsiveClasses,
} = vi.hoisted(() => ({
  hasStaleScrollGradients: vi.fn<(card: HTMLElement) => boolean>(),
  initializeScrollGradientsForCards: vi.fn<(cards: HTMLElement[]) => void>(),
  hasStalePosterClip: vi.fn<(card: HTMLElement) => boolean>(),
  isClippablePosterCard: vi.fn<(card: HTMLElement) => boolean>(),
  clipPosterStaticOverflowBatch: vi.fn<(cards: HTMLElement[]) => void>(),
  syncResponsiveClasses:
    vi.fn<(cards: HTMLElement[], breakpoint: number) => HTMLElement[]>(),
}));

vi.mock('../../src/core/scroll-gradient', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  hasStaleScrollGradients,
  initializeScrollGradientsForCards,
}));
vi.mock('../../src/core/poster', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  hasStalePosterClip,
  isClippablePosterCard,
  clipPosterStaticOverflowBatch,
}));
vi.mock('../../src/bases/shared-renderer', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  syncResponsiveClasses,
}));

import { CardViewShared } from '../../src/bases/card-view-shared';
import {
  CONTENT_HIDDEN_CLASS,
  markStaleResponsiveClasses,
} from '../../src/core/content-visibility';
import { handleArrowNavigation } from '../../src/core/keyboard-nav';
import { toVirtualCardRect } from '../../src/core/keyboard-nav/nav-target';
import { rect } from '../helpers/scroll-port';

const BREAKPOINT = 300;

interface UnhideView {
  lastRenderedSettings: { compactBreakpoint: number } | null;
  unhideFocusTarget(el: HTMLElement): void;
}

/** A prototype stub: the un-hide reads nothing of the view but its last settings. */
function unhideView(): UnhideView {
  return Object.assign(Object.create(CardViewShared.prototype), {
    lastRenderedSettings: { compactBreakpoint: BREAKPOINT },
  }) as UnhideView;
}

/** A content-hidden card with the inline height the hidden-zone pass writes. */
function hiddenCard(): HTMLElement {
  const card = document.createElement('div');
  card.className = `card ${CONTENT_HIDDEN_CLASS}`;
  card.style.setProperty('contain-intrinsic-height', '200px');
  return card;
}

describe('CardViewShared unhideFocusTarget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hasStaleScrollGradients.mockReturnValue(false);
    hasStalePosterClip.mockReturnValue(false);
    isClippablePosterCard.mockReturnValue(true);
    syncResponsiveClasses.mockReturnValue([]);
  });

  it('removes the content-hidden class and the height the hide wrote', () => {
    const card = hiddenCard();
    unhideView().unhideFocusTarget(card);
    expect(card.classList.contains(CONTENT_HIDDEN_CLASS)).toBe(false);
    expect(card.style.getPropertyValue('contain-intrinsic-height')).toBe('');
  });

  it('runs no pass for a card nothing skipped', () => {
    unhideView().unhideFocusTarget(hiddenCard());
    expect(syncResponsiveClasses).not.toHaveBeenCalled();
    expect(initializeScrollGradientsForCards).not.toHaveBeenCalled();
    expect(clipPosterStaticOverflowBatch).not.toHaveBeenCalled();
  });

  it('re-syncs responsive classes the card size observer could not decide while hidden, and refreshes the row fades of a card whose classes changed', () => {
    const card = hiddenCard();
    markStaleResponsiveClasses(card);
    syncResponsiveClasses.mockReturnValue([card]);
    unhideView().unhideFocusTarget(card);
    expect(syncResponsiveClasses).toHaveBeenCalledWith([card], BREAKPOINT);
    expect(initializeScrollGradientsForCards).toHaveBeenCalledWith([card]);
  });

  it('leaves the row fades alone when the re-sync changed no class and no gradient pass skipped the card', () => {
    const card = hiddenCard();
    markStaleResponsiveClasses(card);
    unhideView().unhideFocusTarget(card);
    expect(syncResponsiveClasses).toHaveBeenCalledTimes(1);
    expect(initializeScrollGradientsForCards).not.toHaveBeenCalled();
  });

  it('refreshes row fades a gradient pass skipped while hidden', () => {
    const card = hiddenCard();
    hasStaleScrollGradients.mockReturnValue(true);
    unhideView().unhideFocusTarget(card);
    expect(initializeScrollGradientsForCards).toHaveBeenCalledWith([card]);
  });

  it("runs the catch-ups in the views' reveal order: classes, fades, then the poster clip", () => {
    const card = hiddenCard();
    const order: string[] = [];
    markStaleResponsiveClasses(card);
    hasStaleScrollGradients.mockReturnValue(true);
    hasStalePosterClip.mockReturnValue(true);
    syncResponsiveClasses.mockImplementation(() => {
      order.push('classes');
      return [];
    });
    initializeScrollGradientsForCards.mockImplementation(() => {
      order.push('fades');
    });
    clipPosterStaticOverflowBatch.mockImplementation(() => {
      order.push('clip');
    });
    unhideView().unhideFocusTarget(card);
    expect(clipPosterStaticOverflowBatch).toHaveBeenCalledWith([card]);
    expect(order).toEqual(['classes', 'fades', 'clip']);
  });

  it('leaves a stale clip alone once the card is no longer clippable', () => {
    hasStalePosterClip.mockReturnValue(true);
    isClippablePosterCard.mockReturnValue(false);
    unhideView().unhideFocusTarget(hiddenCard());
    expect(clipPosterStaticOverflowBatch).not.toHaveBeenCalled();
  });
});

describe('arrow navigation un-hides through the view', () => {
  it('hands the target to the view un-hide before onNavigate', () => {
    const cards = [0, 1].map((i) => {
      const card = document.body.appendChild(hiddenCard());
      card.tabIndex = -1;
      card.scrollIntoView = vi.fn();
      card.getBoundingClientRect = () => rect(i * 100, 0, 100, 80);
      return card;
    });
    const order: string[] = [];
    const unhide = vi.fn((card: HTMLElement) => {
      order.push(`unhide ${cards.indexOf(card)}`);
    });

    handleArrowNavigation(
      new KeyboardEvent('keydown', { key: 'ArrowRight' }),
      (_target, index) => order.push(`navigate ${index}`),
      {
        virtualRects: cards.map((el, i) =>
          toVirtualCardRect(
            { x: i * 100, y: 0, width: 100, height: 80, el },
            i,
            0
          )
        ),
        currentIndex: 0,
        rowLayout: true,
        viewScroller: null,
        onMountItem: () => null,
        unhide,
        onSmoothScroll: () => {},
      }
    );

    expect(order).toEqual(['unhide 1', 'navigate 1']);
    expect(document.activeElement).toBe(cards[1]);
    for (const card of cards) card.remove();
  });
});
