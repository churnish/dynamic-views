/** How long a discarded card's downloads stay open for a successor to join: a redraw or a view switch asked for the same pictures 20–70ms after discarding the old cards (desktop, measured), and a large base's content load takes longer. */
const DISCARDED_IMAGE_RELEASE_DELAY_MS = 2000;

function stripImage(img: HTMLImageElement): void {
  img.removeAttribute('src');
  img.removeAttribute('srcset');
}

/** Strips src and srcset from every img under `root`, ahead of an unmount. Removing an element does not abort its image request, so a detached img keeps downloading to completion; on Chromium one left with neither attribute aborts it, and it hints WKWebView to release the decoded bitmap sooner. Removed rather than set to '': an empty src fires error, an absent one fires nothing. */
export function releaseCardImages(root: ParentNode): void {
  for (const img of root.querySelectorAll('img')) stripImage(img);
}

/** Releases the pictures of cards a redraw, a picture change, a group collapse or a view unload discards, once their successors have had time to ask for the same pictures. Stripped at discard time, a download the next card asks for starts again from zero on Chromium, and an uncacheable one downloads twice on WebKit, where removal never aborts. Timed on the main window, whose timers outlive a closing popout. */
export function releaseDiscardedCardImages(root: ParentNode): void {
  const images = Array.from(root.querySelectorAll('img'));
  if (images.length === 0) return;
  window.setTimeout(() => {
    for (const img of images) stripImage(img);
  }, DISCARDED_IMAGE_RELEASE_DELAY_MS);
}
