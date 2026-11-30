import {
  applyOpenFileActionClass,
  OPEN_ON_CARD_CLASS,
  OPEN_ON_TITLE_CLASS,
} from '../../src/core/open-file-action';

describe('applyOpenFileActionClass', () => {
  it('sets the title-opens class when openFilesFromTitle is true', () => {
    const container = document.createElement('div');
    applyOpenFileActionClass(container, true);
    expect(container.classList.contains(OPEN_ON_TITLE_CLASS)).toBe(true);
    expect(container.classList.contains(OPEN_ON_CARD_CLASS)).toBe(false);
  });

  it('sets the card-opens class when openFilesFromTitle is false', () => {
    const container = document.createElement('div');
    applyOpenFileActionClass(container, false);
    expect(container.classList.contains(OPEN_ON_CARD_CLASS)).toBe(true);
    expect(container.classList.contains(OPEN_ON_TITLE_CLASS)).toBe(false);
  });

  it('switches from card to title on a later call', () => {
    const container = document.createElement('div');
    applyOpenFileActionClass(container, false);
    applyOpenFileActionClass(container, true);
    expect(container.classList.contains(OPEN_ON_TITLE_CLASS)).toBe(true);
    expect(container.classList.contains(OPEN_ON_CARD_CLASS)).toBe(false);
  });

  it('switches from title to card on a later call', () => {
    const container = document.createElement('div');
    applyOpenFileActionClass(container, true);
    applyOpenFileActionClass(container, false);
    expect(container.classList.contains(OPEN_ON_CARD_CLASS)).toBe(true);
    expect(container.classList.contains(OPEN_ON_TITLE_CLASS)).toBe(false);
  });

  it('leaves unrelated classes on the container untouched', () => {
    const container = document.createElement('div');
    container.classList.add('dynamic-views');
    applyOpenFileActionClass(container, true);
    expect(container.classList.contains('dynamic-views')).toBe(true);
  });
});
