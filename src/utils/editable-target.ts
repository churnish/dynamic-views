/**
 * Key targets that edit text.
 */

/** Form fields, which take typed keys for themselves. */
const FORM_FIELD = 'input, textarea, select';

/** Elements that set contenteditable, the nearest of which decides whether its contents edit. */
const CONTENTEDITABLE = '[contenteditable]';

/** Whether a key event's target is itself an element that edits text, so the key belongs to it rather than to Grid or Masonry. Its own editability, never editor ancestry: a base in a note shown in Edit view is a `contenteditable="false"` widget inside the editor's `contenteditable="true"` content, so its cards edit nothing, though they sit inside `.cm-editor`. The nearest `[contenteditable]` rather than `isContentEditable`, which jsdom lacks. */
export function isEditableKeyTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.matches(FORM_FIELD) || isInEditableRegion(target);
}

/** Whether a key event's target sits inside an editable `contenteditable` region, such as a note's editor: the nearest `[contenteditable]` decides, so a `contenteditable="false"` widget such as a base in a note in Edit view, and a form field inside it, edit nothing here. Form fields elsewhere are not counted, since one can hand a key such as Tab on where an editor keeps it. */
export function isInEditableRegion(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const region = target.closest(CONTENTEDITABLE);
  return !!region && region.getAttribute('contenteditable') !== 'false';
}
