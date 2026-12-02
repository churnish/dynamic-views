import { describe, expect, it } from 'vitest';
import {
  isEditableKeyTarget,
  isInEditableRegion,
} from '../../src/utils/editable-target';

/**
 * A key typed into an editor belongs to the editor: the key-scroll guard does not stamp it, and the hover handler does not turn it into card navigation.
 */
describe('isEditableKeyTarget', () => {
  it.each(['input', 'textarea', 'select'])('is true for a %s', (tag) => {
    expect(isEditableKeyTarget(document.createElement(tag))).toBe(true);
  });

  it('is true inside a contenteditable region', () => {
    const region = document.createElement('div');
    region.setAttribute('contenteditable', 'true');
    expect(isEditableKeyTarget(region.createSpan())).toBe(true);
  });

  it('is true inside a CodeMirror editor, whose content is contenteditable', () => {
    const line = document
      .createElement('div')
      .createDiv('cm-editor')
      .createDiv({ cls: 'cm-content', attr: { contenteditable: 'true' } })
      .createDiv('cm-line');
    expect(isEditableKeyTarget(line)).toBe(true);
  });

  it('is false inside a contenteditable="false" island in an editable region', () => {
    const region = document.createElement('div');
    region.setAttribute('contenteditable', 'true');
    const island = region.createDiv({ attr: { contenteditable: 'false' } });
    expect(isEditableKeyTarget(island.createSpan())).toBe(false);
  });

  it('is false for a card of a base shown in Live Preview, a widget inside the editor', () => {
    // The chain measured in Live Preview: card → … → .bases-embed → .cm-embed-block[contenteditable=false] → .cm-content[contenteditable=true] → … → .cm-editor
    const card = document
      .createElement('div')
      .createDiv('cm-editor')
      .createDiv('cm-scroller')
      .createDiv({ cls: 'cm-content', attr: { contenteditable: 'true' } })
      .createDiv({ cls: 'cm-embed-block', attr: { contenteditable: 'false' } })
      .createDiv('bases-embed')
      .createDiv('dynamic-views-grid')
      .createDiv('card');
    expect(isEditableKeyTarget(card)).toBe(false);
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

/**
 * An editor keeps Tab, where a form field hands it on: a Tab typed in the note around an embed moves no focus, so no card view places its tab stop for it.
 */
describe('isInEditableRegion', () => {
  it('is true inside a CodeMirror editor, whose content is contenteditable', () => {
    const line = document
      .createElement('div')
      .createDiv({ cls: 'cm-content', attr: { contenteditable: 'true' } })
      .createDiv('cm-line');
    expect(isInEditableRegion(line)).toBe(true);
  });

  it('is false for a form field outside any editable region', () => {
    expect(isInEditableRegion(document.createElement('input'))).toBe(false);
  });

  it("is false for a field in a base's toolbar inside a Live Preview note", () => {
    const search = document
      .createElement('div')
      .createDiv({ cls: 'cm-content', attr: { contenteditable: 'true' } })
      .createDiv({ cls: 'cm-embed-block', attr: { contenteditable: 'false' } })
      .createEl('input');
    expect(isInEditableRegion(search)).toBe(false);
  });

  it('is false for a target that is no element', () => {
    expect(isInEditableRegion(document)).toBe(false);
    expect(isInEditableRegion(null)).toBe(false);
  });
});
