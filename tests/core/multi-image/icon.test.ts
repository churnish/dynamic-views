import {
  claimIndicator,
  releaseIndicator,
  restoreActiveIndicator,
  restoreActiveIndicatorWithin,
} from '../../../src/core/multi-image/icon';

const HIDDEN_CLASS = 'dynamic-views-icon-hidden';

/** Indicator already carrying the hidden class, as a claim leaves it. */
function hiddenIndicator(): HTMLElement {
  const el = document.createElement('div');
  el.className = 'thumbnail-indicator';
  el.classList.add(HIDDEN_CLASS);
  return el;
}

function isHidden(el: HTMLElement): boolean {
  return el.classList.contains(HIDDEN_CLASS);
}

describe('indicator exclusivity slot', () => {
  // The module-level slot survives between tests, so every test that claims
  // must hand the slot back or the next one starts with a stale holder.
  afterEach(() => restoreActiveIndicator());

  it('restores the previous indicator when a second one claims the slot', () => {
    const first = hiddenIndicator();
    const second = hiddenIndicator();

    claimIndicator(first);
    claimIndicator(second);

    expect(isHidden(first)).toBe(false);
    expect(isHidden(second)).toBe(true);
  });

  it('leaves the holder hidden when it re-claims its own slot', () => {
    const indicator = hiddenIndicator();

    claimIndicator(indicator);
    claimIndicator(indicator);

    expect(isHidden(indicator)).toBe(true);
  });

  it('restores only the newest of a chain of claims', () => {
    const first = hiddenIndicator();
    const second = hiddenIndicator();
    const third = hiddenIndicator();

    claimIndicator(first);
    claimIndicator(second);
    claimIndicator(third);
    restoreActiveIndicator();

    expect([first, second, third].map(isHidden)).toEqual([false, false, false]);
  });
});

const SWIPED_CLASS = 'dynamic-views-swiped';

/** A multi-image surface holding its icon, as the renderer builds it. */
function surfaceWithIcon(surfaceClass: 'card-cover' | 'card-thumbnail'): {
  surface: HTMLElement;
  icon: HTMLElement;
} {
  const surface = document.createElement('div');
  surface.className = `${surfaceClass} multi-image`;
  const icon = document.createElement('div');
  icon.className =
    surfaceClass === 'card-cover' ? 'multi-image-icon' : 'thumbnail-indicator';
  surface.appendChild(icon);
  return { surface, icon };
}

describe('swiped surface mark', () => {
  afterEach(() => restoreActiveIndicator());

  it.each(['card-cover', 'card-thumbnail'] as const)(
    'hides the icon and marks its %s swiped on claim',
    (surfaceClass) => {
      const { surface, icon } = surfaceWithIcon(surfaceClass);

      claimIndicator(icon);

      expect(isHidden(icon)).toBe(true);
      expect(surface.classList.contains(SWIPED_CLASS)).toBe(true);
    }
  );

  it('clears the previous surface when another claims the slot', () => {
    const first = surfaceWithIcon('card-cover');
    const second = surfaceWithIcon('card-thumbnail');

    claimIndicator(first.icon);
    claimIndicator(second.icon);

    expect(first.surface.classList.contains(SWIPED_CLASS)).toBe(false);
    expect(second.surface.classList.contains(SWIPED_CLASS)).toBe(true);
  });

  it('clears the surface on release', () => {
    const { surface, icon } = surfaceWithIcon('card-cover');

    claimIndicator(icon);
    releaseIndicator(icon);

    expect(surface.classList.contains(SWIPED_CLASS)).toBe(false);
  });

  it('clears the surface when the active indicator is restored', () => {
    const { surface, icon } = surfaceWithIcon('card-thumbnail');

    claimIndicator(icon);
    restoreActiveIndicator();

    expect(surface.classList.contains(SWIPED_CLASS)).toBe(false);
  });
});

describe('releaseIndicator', () => {
  afterEach(() => restoreActiveIndicator());

  it('unhides the indicator and gives up the slot', () => {
    const indicator = hiddenIndicator();
    claimIndicator(indicator);

    releaseIndicator(indicator);

    expect(isHidden(indicator)).toBe(false);
    // Slot is free: a later restore has nothing to do, and re-hiding the same
    // element is not undone by it.
    indicator.classList.add(HIDDEN_CLASS);
    restoreActiveIndicator();
    expect(isHidden(indicator)).toBe(true);
  });

  it('is null-safe', () => {
    expect(() => releaseIndicator(null)).not.toThrow();
  });

  it('is idempotent', () => {
    const indicator = hiddenIndicator();
    claimIndicator(indicator);

    releaseIndicator(indicator);
    releaseIndicator(indicator);

    expect(isHidden(indicator)).toBe(false);
  });

  // A restore arriving late for a card that no longer holds the slot must not
  // strand the indicator another card has since hidden.
  it('leaves the current holder claimed when a stale indicator is released', () => {
    const stale = hiddenIndicator();
    const current = hiddenIndicator();
    claimIndicator(stale);
    claimIndicator(current);
    stale.classList.add(HIDDEN_CLASS);

    releaseIndicator(stale);

    expect(isHidden(stale)).toBe(false);
    expect(isHidden(current)).toBe(true);

    restoreActiveIndicator();
    expect(isHidden(current)).toBe(false);
  });
});

describe('restoreActiveIndicator', () => {
  afterEach(() => restoreActiveIndicator());

  it('unhides whichever indicator holds the slot', () => {
    const indicator = hiddenIndicator();
    claimIndicator(indicator);

    restoreActiveIndicator();

    expect(isHidden(indicator)).toBe(false);
  });

  it('is safe to call when nothing is hidden', () => {
    expect(() => restoreActiveIndicator()).not.toThrow();
  });

  it('is idempotent — a second call does not re-restore a re-hidden indicator', () => {
    const indicator = hiddenIndicator();
    claimIndicator(indicator);

    restoreActiveIndicator();
    indicator.classList.add(HIDDEN_CLASS);
    restoreActiveIndicator();

    expect(isHidden(indicator)).toBe(true);
  });
});

describe('restoreActiveIndicatorWithin', () => {
  afterEach(() => restoreActiveIndicator());

  it('restores the hidden indicator when it sits inside the root', () => {
    const root = document.createElement('div');
    const indicator = hiddenIndicator();
    root.appendChild(indicator);
    claimIndicator(indicator);

    restoreActiveIndicatorWithin(root);

    expect(isHidden(indicator)).toBe(false);
  });

  // One open view's scroll must not bring back the icon a swipe hid in another
  it('leaves an indicator hidden outside the root alone', () => {
    const root = document.createElement('div');
    const indicator = hiddenIndicator();
    claimIndicator(indicator);

    restoreActiveIndicatorWithin(root);

    expect(isHidden(indicator)).toBe(true);
  });

  it('is safe to call when nothing is hidden', () => {
    expect(() =>
      restoreActiveIndicatorWithin(document.createElement('div'))
    ).not.toThrow();
  });
});
