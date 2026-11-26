/**
 * Key targets that edit text.
 */

/** Elements that take typed keys for themselves: form fields, contenteditable regions and CodeMirror editors. */
const EDITABLE_KEY_TARGET = 'input, textarea, [contenteditable], .cm-editor';

/** Whether a key event's target sits inside an element that edits text, so the key belongs to it rather than to a card view. Duck-typed through `closest` rather than `instanceof Element`, which is false for a popout's elements, and false for a target that is no element at all, such as the document. */
export function isEditableKeyTarget(target: EventTarget | null): boolean {
  return !!(target as Element | null)?.closest?.(EDITABLE_KEY_TARGET);
}
