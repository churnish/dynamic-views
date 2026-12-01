/**
 * Key targets that edit text.
 */

/** Form fields, which take typed keys for themselves. */
const FORM_FIELD = 'input, textarea, select';

/** Elements that set contenteditable, the nearest of which decides whether its contents edit. */
const CONTENTEDITABLE = '[contenteditable]';

/** Whether a key event's target is itself an element that edits text, so the key belongs to it rather than to a card view. Its own editability, never editor ancestry: a base in a note shown in Live Preview is a `contenteditable="false"` widget inside the editor's `contenteditable="true"` content, so its cards edit nothing, though they sit inside `.cm-editor`. The nearest `[contenteditable]` rather than `isContentEditable`, which jsdom lacks. Duck-typed through `closest` rather than `instanceof Element`, which is false for a popout's elements, and false for a target that is no element at all, such as the document. */
export function isEditableKeyTarget(target: EventTarget | null): boolean {
  const el = target as Element | null;
  if (!el?.closest) return false;
  if (el.matches(FORM_FIELD)) return true;
  const region = el.closest(CONTENTEDITABLE);
  return !!region && region.getAttribute('contenteditable') !== 'false';
}
