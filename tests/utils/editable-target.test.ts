import { describe, expect, it } from 'vitest';
import { isEditableKeyTarget } from '../../src/utils/editable-target';

/**
 * A key typed into an editor belongs to the editor: the key-scroll guard does not stamp it, and the hover handler does not turn it into card navigation.
 */
describe('isEditableKeyTarget', () => {
  it.each(['input', 'textarea'])('is true for a %s', (tag) => {
    expect(isEditableKeyTarget(document.createElement(tag))).toBe(true);
  });

  it('is true inside a contenteditable region', () => {
    const region = document.createElement('div');
    region.setAttribute('contenteditable', 'true');
    expect(isEditableKeyTarget(region.createSpan())).toBe(true);
  });

  it('is true inside a CodeMirror editor', () => {
    const editor = document.createElement('div');
    editor.className = 'cm-editor';
    expect(isEditableKeyTarget(editor.createDiv('cm-line'))).toBe(true);
  });

  it('is false for a card', () => {
    const card = document.createElement('div');
    card.className = 'card';
    expect(isEditableKeyTarget(card)).toBe(false);
  });

  it('is false for a target that is no element', () => {
    expect(isEditableKeyTarget(document)).toBe(false);
    expect(isEditableKeyTarget(null)).toBe(false);
  });
});
