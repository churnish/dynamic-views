import { CONTENT_HIDDEN_CLASS } from '../../src/core/content-visibility';

describe('CONTENT_HIDDEN_CLASS', () => {
  it("matches the stylesheet's 'content-hidden' class", () => {
    expect(CONTENT_HIDDEN_CLASS).toBe('content-hidden');
  });
});
