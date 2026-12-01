import {
  CONTENT_HIDDEN_CLASS,
  hasStaleResponsiveClasses,
  hasStaleTextPreviewClamp,
  markStaleResponsiveClasses,
  markStaleTextPreviewClamp,
  unmarkStaleResponsiveClasses,
  unmarkStaleTextPreviewClamp,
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

// The record a clamp pass keeps of hidden cards whose paragraphs it skipped, which a visible visit clears and the views' reveals read back
describe('stale text preview clamp record', () => {
  it('holds no card no clamp pass skipped', () => {
    expect(hasStaleTextPreviewClamp(document.createElement('div'))).toBe(false);
  });

  it('holds a skipped card until a pass visits it visible', () => {
    const card = document.createElement('div');

    markStaleTextPreviewClamp(card);
    expect(hasStaleTextPreviewClamp(card)).toBe(true);

    unmarkStaleTextPreviewClamp(card);
    expect(hasStaleTextPreviewClamp(card)).toBe(false);
  });

  it('keeps each card apart, and apart from the responsive record', () => {
    const skipped = document.createElement('div');
    const other = document.createElement('div');

    markStaleTextPreviewClamp(skipped);

    expect(hasStaleTextPreviewClamp(skipped)).toBe(true);
    expect(hasStaleTextPreviewClamp(other)).toBe(false);
    expect(hasStaleResponsiveClasses(skipped)).toBe(false);
  });
});
