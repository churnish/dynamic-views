import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Every path that moves focus onto a card (arrow navigation, the delete restore, the redraw restore) un-hides it through unhideFocusTarget, which also catches up the row fades and poster clip a pass skipped while the card was content-hidden. Before, only arrow navigation caught them up.
 */
const {
  hasStaleScrollGradients,
  initializeScrollGradientsForCards,
  hasStalePosterClip,
  isClippablePosterCard,
  clipPosterStaticOverflowBatch,
} = vi.hoisted(() => ({
  hasStaleScrollGradients: vi.fn<(card: HTMLElement) => boolean>(),
  initializeScrollGradientsForCards: vi.fn<(cards: HTMLElement[]) => void>(),
  hasStalePosterClip: vi.fn<(card: HTMLElement) => boolean>(),
  isClippablePosterCard: vi.fn<(card: HTMLElement) => boolean>(),
  clipPosterStaticOverflowBatch: vi.fn<(cards: HTMLElement[]) => void>(),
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

import { CONTENT_HIDDEN_CLASS } from '../../src/core/content-visibility';
import { unhideFocusTarget } from '../../src/core/keyboard-nav';

function hiddenCard(): HTMLElement {
  const card = document.createElement('div');
  card.className = `card ${CONTENT_HIDDEN_CLASS}`;
  return card;
}

describe('unhideFocusTarget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hasStaleScrollGradients.mockReturnValue(false);
    hasStalePosterClip.mockReturnValue(false);
    isClippablePosterCard.mockReturnValue(true);
  });

  it('removes the content-hidden class', () => {
    const card = hiddenCard();
    unhideFocusTarget(card);
    expect(card.classList.contains(CONTENT_HIDDEN_CLASS)).toBe(false);
  });

  it('runs no pass for a card nothing skipped', () => {
    unhideFocusTarget(hiddenCard());
    expect(initializeScrollGradientsForCards).not.toHaveBeenCalled();
    expect(clipPosterStaticOverflowBatch).not.toHaveBeenCalled();
  });

  it('refreshes row fades a gradient pass skipped while hidden', () => {
    const card = hiddenCard();
    hasStaleScrollGradients.mockReturnValue(true);
    unhideFocusTarget(card);
    expect(initializeScrollGradientsForCards).toHaveBeenCalledWith([card]);
  });

  it('re-clips a poster a clip skipped while hidden, after the fades', () => {
    const card = hiddenCard();
    const order: string[] = [];
    hasStaleScrollGradients.mockReturnValue(true);
    hasStalePosterClip.mockReturnValue(true);
    initializeScrollGradientsForCards.mockImplementation(() => {
      order.push('fades');
    });
    clipPosterStaticOverflowBatch.mockImplementation(() => {
      order.push('clip');
    });
    unhideFocusTarget(card);
    expect(clipPosterStaticOverflowBatch).toHaveBeenCalledWith([card]);
    expect(order).toEqual(['fades', 'clip']);
  });

  it('leaves a stale clip alone once the card is no longer clippable', () => {
    hasStalePosterClip.mockReturnValue(true);
    isClippablePosterCard.mockReturnValue(false);
    unhideFocusTarget(hiddenCard());
    expect(clipPosterStaticOverflowBatch).not.toHaveBeenCalled();
  });
});
