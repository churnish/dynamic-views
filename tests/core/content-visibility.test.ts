import {
  CONTENT_HIDDEN_CLASS,
  hasStaleResponsiveClasses,
  markStaleResponsiveClasses,
  unmarkStaleResponsiveClasses,
} from '../../src/core/content-visibility';

describe('CONTENT_HIDDEN_CLASS', () => {
  it("matches the stylesheet's 'content-hidden' class", () => {
    expect(CONTENT_HIDDEN_CLASS).toBe('content-hidden');
  });
});

// The record the card size observer keeps of hidden cards it skipped at a width change, which both responsive class writers clear and the views' reveals read back
describe('stale responsive class record', () => {
  it('holds no card no writer skipped', () => {
    expect(hasStaleResponsiveClasses(document.createElement('div'))).toBe(
      false
    );
  });

  it('holds a skipped card until a writer processes it', () => {
    const card = document.createElement('div');

    markStaleResponsiveClasses(card);
    expect(hasStaleResponsiveClasses(card)).toBe(true);

    unmarkStaleResponsiveClasses(card);
    expect(hasStaleResponsiveClasses(card)).toBe(false);
  });

  it('keeps each card apart', () => {
    const skipped = document.createElement('div');
    const other = document.createElement('div');

    markStaleResponsiveClasses(skipped);

    expect(hasStaleResponsiveClasses(skipped)).toBe(true);
    expect(hasStaleResponsiveClasses(other)).toBe(false);
  });
});
