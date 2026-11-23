/** The ellipsis on a truncated property value paints with its clipping block's text color, and only layout tells which piece of the value the cut lands in. */

import { swapExclusiveClass } from '../utils/class-swap';
import { getOwnerWindow } from '../utils/owner-window';

export type CutLinkKind = 'internal' | 'unresolved' | 'external';

/** The truncation arms in `_properties.scss` read these names, so a rename must change both. */
export const CUT_LINK_CLASSES: Record<CutLinkKind, string> = {
  internal: 'cut-in-internal-link',
  unresolved: 'cut-in-unresolved-link',
  external: 'cut-in-external-link',
};

export const CUT_LINK_CLASS_LIST: readonly string[] =
  Object.values(CUT_LINK_CLASSES);

/** One em, not less: the ellipsis advances 0.80em and starts 1–12px inside the block's right edge (Chromium 150, 13px interface font), and in a width sweep right − 1em classified 172 of 172 cut rows where right − 0.5em missed 2. The band it leaves: a link hidden whole while the text before it is complete takes the value color over the last 0.2em of widths before right − 1em reaches it, because the ellipsis start itself is not readable (measured in Chromium, 0.25px steps). */
const CUT_PROBE_INSET_EM = 1;

/** The kind of the link `probeX` falls in, or null when it falls in text or between links. Links arrive in document order, which on a value's one line is left to right, so the scan stops at the first one starting past the probe. */
export function pickCutLink(
  probeX: number,
  links: readonly { left: number; right: number; kind: CutLinkKind }[]
): CutLinkKind | null {
  for (const link of links) {
    if (link.left > probeX) return null;
    if (probeX < link.right) return link.kind;
  }
  return null;
}

function cutLinkKindOf(link: Element): CutLinkKind {
  if (link.classList.contains('external-link')) return 'external';
  return link.classList.contains('is-unresolved') ? 'unresolved' : 'internal';
}

/** The kind of link the ellipsis of a truncated `.property-content` cuts into, or null when it cuts plain text. Layout reads only, so a gradient pass can take it under the layout its width reads already forced. */
export function readCutLinkKind(content: HTMLElement): CutLinkKind | null {
  const linkEls = content.querySelectorAll<HTMLElement>(
    'a.internal-link, a.external-link'
  );
  // A value without links has no link color to give the ellipsis, so it skips the style and rect reads
  if (linkEls.length === 0) return null;
  const fontSize = parseFloat(
    getOwnerWindow(content).getComputedStyle(content).fontSize
  );
  const probeX =
    content.getBoundingClientRect().right - CUT_PROBE_INSET_EM * fontSize;
  const links = Array.from(linkEls, (link) => {
    const { left, right } = link.getBoundingClientRect();
    return { left, right, kind: cutLinkKindOf(link) };
  });
  return pickCutLink(probeX, links);
}

/** Marks `content` with the class of the link kind its ellipsis cuts, or clears every such class for null. */
export function applyCutLinkKind(
  content: HTMLElement,
  kind: CutLinkKind | null
): void {
  if (kind !== null) {
    swapExclusiveClass(content, CUT_LINK_CLASS_LIST, CUT_LINK_CLASSES[kind]);
    return;
  }
  // toggle(cls, false) writes nothing when the class is absent, where remove() writes the class attribute anyway, and this runs on every measured field of every gradient pass
  for (const cls of CUT_LINK_CLASS_LIST) content.classList.toggle(cls, false);
}
