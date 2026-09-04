/**
 * The `.bases-embed` wrapper `el` sits inside, or null when it is not embedded.
 *
 * `.bases-embed`, not `.internal-embed`: core sets it on both embed wrappers,
 * where `.internal-embed` misses the base code-block form.
 */
export function getBasesEmbedWrapper(el: Element): HTMLElement | null {
  return el.closest<HTMLElement>('.bases-embed');
}
