/**
 * The image viewer's pose: the animation timing, class names and FLIP geometry both the open and the close read, so the pose the image grows out of is the pose it shrinks back into.
 *
 * See docs/arch/image-viewer.md.
 */

import { roleElements } from './multi-image/frame-state';
import { isSlidingIn } from './multi-image/steps';
import { VIEWER_CURVE_CSS } from './viewer-gestures/tuning';

/**
 * Open/close animation timing — native's for the same transition (measured, Obsidian 1.15.1), on the curve the gestures run on (`viewer-gestures/tuning.ts`). Native runs it on every platform and does not consult `prefers-reduced-motion`; both are deliberate here too.
 */
const VIEWER_ANIM_DURATION_MS = 200;

/** The one timing every open and close animation runs on. `fill: 'none'`, never `'forwards'`: a forwards fill outranks inline style permanently, which would override every transform the gesture backend writes for the rest of the image viewer's life. */
export const VIEWER_ANIM_TIMING: KeyframeAnimationOptions = {
  duration: VIEWER_ANIM_DURATION_MS,
  easing: VIEWER_CURVE_CSS,
  fill: 'none',
};

/**
 * Backstop for the `finish` event. `Animation.finished` is not usable here: it rejects with `AbortError` on `cancel()`, and every pre-empt, second close and `cleanupAllViewers` cancels — each would surface an unhandled rejection. `onfinish` does not fire on cancel either, which is why the cancel paths tear down explicitly rather than leaning on this timer.
 */
export const VIEWER_ANIM_FALLBACK_MS = VIEWER_ANIM_DURATION_MS + 50;

/**
 * Mobile defers the open measurement until the visual viewport stops moving — the on-screen keyboard, the address bar and a rotation all resize it after the clone mounts, and a rect read mid-flight animates from the wrong place. Each resize re-arms the settle timer; the backstop covers devices that resize once and never again.
 */
export const VIEWER_SETTLE_MS = 100;
export const VIEWER_SETTLE_BACKSTOP_MS = 700;

/** Start state for the open animation, cleared on the frame it starts. */
export const VIEWER_HIDDEN_CLASS = 'dynamic-views-viewer-hidden';
export const VIEWER_MEASURING_CLASS = 'dynamic-views-viewer-measuring';
/** A picture whose file is not yet complete — a navigated one, or the one the open waits on — kept blank until its `load`, since the image viewer never paints a partial picture. */
export const VIEWER_LOADING_CLASS = 'dynamic-views-viewer-loading';
/** The inset box the image sits in — native's `.lightbox-media` and `.media-wrapper` in one. */
export const VIEWER_MEDIA_CLASS = 'dynamic-views-viewer-media';
/** The overlay chrome, styled in styles/_image-viewer.scss. */
export const VIEWER_BACKDROP_CLASS = 'dynamic-views-viewer-backdrop';
export const VIEWER_TITLEBAR_CLASS = 'dynamic-views-viewer-titlebar';
export const VIEWER_TITLEBAR_TEXT_CLASS = 'dynamic-views-viewer-titlebar-text';
export const VIEWER_CLOSE_CLASS = 'dynamic-views-viewer-close';
/** The live image only: a running slide's snapshot sits a level deeper, inside its own wrapper, and must never answer for it. */
export const VIEWER_IMAGE_SELECTOR = `.${VIEWER_MEDIA_CLASS} > img`;

/** The image an embed shows — a card's or its clone's: a multi-image surface's frame on screen, or the embed's only one. A multi-image surface swaps the current/next classes rather than the elements, so DOM order alone can name the hidden one. During a slide that is the frame the step brings in, not the current-role one sliding out: the roles swap only once the slide lands, and an image viewer opened mid-slide opens on the frame the user stepped to. */
export function currentEmbedImage(el: HTMLElement): HTMLImageElement | null {
  const roles = roleElements(el);
  if (!roles) return el.querySelector<HTMLImageElement>('img');
  return isSlidingIn(roles.nextImg) ? roles.nextImg : roles.currImg;
}

/** Where `object-position` puts an object-fitted image along one axis: the offset, in px, of the image's leading edge from its box's, for an image `free` px smaller than the box (negative when it overflows, as under `cover`). A computed component is a percentage of the free space or a length; anything else falls back to centered. That includes every piece of a position holding a `calc()`, whose inner spaces break the split below: `calc(50% - 10px) 50%` yields `calc(50%`, which ends in `%` yet is no percentage, then `-`. */
function objectPositionOffset(
  component: string | undefined,
  free: number
): number {
  const centered = free / 2;
  if (component === undefined || component.includes('(')) return centered;
  const amount = parseFloat(component);
  if (!Number.isFinite(amount)) return centered;
  if (component.endsWith('%')) return (free * amount) / 100;
  if (component.endsWith('px')) return amount;
  return centered;
}

/**
 * The card-side pose of the open/close FLIP: the transform and clip the image viewer's image grows out of, and shrinks back into.
 */
interface ViewerFlipPose {
  transform: string;
  clipPath: string;
}

/**
 * Computes that pose. **Both directions call this, and must keep calling this.**
 *
 * Native's source is an unclipped `<img>` in a note, where element box and rendered-image box are the same rect, so any scale between them is the same number. A card image is `object-fit`-ed, so the two diverge, and a larger scale on open with a smaller one on close would grow the image out of one pose and shrink it into a different, smaller one. One helper, one scale, no drift.
 *
 * Returns null when the geometry is unusable — an undecoded image, a collapsed card — leaving each caller to take its own no-animation path.
 */
export function computeViewerFlipPose(
  embedEl: HTMLElement,
  imgEl: HTMLImageElement,
  win: Window
): ViewerFlipPose | null {
  const cardImg = currentEmbedImage(embedEl);
  if (!cardImg) return null;

  const src = cardImg.getBoundingClientRect();
  if (src.width <= 0 || src.height <= 0) return null;

  // The image viewer's image is `object-fit: contain` inside a padded, `box-sizing: border-box` box, so the box its pixels occupy is neither its own rect nor that rect minus the padding — it is the natural size fitted to the content box. The two coincide whenever the element box already carries the image's aspect ratio, which is the common case; they do not when anything else sizes the element.
  const pad = parseFloat(win.getComputedStyle(imgEl).paddingLeft) || 0;
  const contentWidth = imgEl.offsetWidth - 2 * pad;
  const contentHeight = imgEl.offsetHeight - 2 * pad;
  const { naturalWidth, naturalHeight } = imgEl;
  if (naturalWidth <= 0 || naturalHeight <= 0) return null;
  const fitRatio = Math.min(
    contentWidth / naturalWidth,
    contentHeight / naturalHeight
  );
  if (!Number.isFinite(fitRatio) || fitRatio <= 0) return null;
  const shownWidth = naturalWidth * fitRatio;
  const shownHeight = naturalHeight * fitRatio;

  // The card's own fit decides which way the scale rounds: a cropped card shows the image covering its rect, a contained one shows it fitting inside. Cards crop by default (`.card-thumbnail img` / `.card-cover img` are `object-fit: cover` until the container's `.image-fit-contain` flips them), so `cover` is the common branch, not the exceptional one.
  const cardStyle = win.getComputedStyle(cardImg);
  const cardFit = cardStyle.objectFit;
  const scale =
    cardFit === 'contain'
      ? Math.min(src.width / shownWidth, src.height / shownHeight)
      : Math.max(src.width / shownWidth, src.height / shownHeight);
  if (!Number.isFinite(scale) || scale <= 0) return null;

  // The card image as rendered: its size at `scale`, and where object-position puts it in the card's box — a snippet setting an image type's object-position variable can move it off center
  const renderedWidth = shownWidth * scale;
  const renderedHeight = shownHeight * scale;
  const [positionX, positionY] = cardStyle.objectPosition.split(' ');
  const offsetX = objectPositionOffset(positionX, src.width - renderedWidth);
  const offsetY = objectPositionOffset(positionY, src.height - renderedHeight);

  const targetRect = imgEl.getBoundingClientRect();
  const dx =
    src.left +
    offsetX +
    renderedWidth / 2 -
    (targetRect.left + targetRect.width / 2);
  const dy =
    src.top +
    offsetY +
    renderedHeight / 2 -
    (targetRect.top + targetRect.height / 2);

  // What makes a cropped card land correctly. `clip-path` resolves against the border box and scales with the transform, so an inset written in untransformed pixels paints at `scale` on screen — dividing the card's rect by `scale` gives the window that lands exactly on it. One formula serves both fits: under `contain` it collapses to the padding, which should never show anyway, and under `cover` it is the crop window the card displays. The window sits where the card's `object-position` puts its crop, the same offset the translate aligns by, so a top- or bottom-aligned crop lands on the rows the card shows.
  const windowLeft = (imgEl.offsetWidth - shownWidth) / 2 - offsetX / scale;
  const windowTop = (imgEl.offsetHeight - shownHeight) / 2 - offsetY / scale;
  const insetLeft = Math.max(0, windowLeft);
  const insetTop = Math.max(0, windowTop);
  const insetRight = Math.max(
    0,
    imgEl.offsetWidth - windowLeft - src.width / scale
  );
  const insetBottom = Math.max(
    0,
    imgEl.offsetHeight - windowTop - src.height / scale
  );

  return {
    transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
    clipPath: `inset(${insetTop}px ${insetRight}px ${insetBottom}px ${insetLeft}px)`,
  };
}

/** Image-viewer-side pose: identity transform, no clip. The other end of every FLIP. */
export const VIEWER_FLIP_IDENTITY: ViewerFlipPose = {
  transform: 'translate(0px, 0px) scale(1)',
  clipPath: 'inset(0px)',
};

/**
 * Fades the backdrop and titlebar out for a close, each from where it stands: the backdrop from the opacity a drag-down or a fade-in still running left it at, the titlebar from its own, with no animation when a zoom or a dismiss has already hidden it. A deliberate divergence: native pops the backdrop to its full 0.9 opacity and the titlebar to 1 before fading (Obsidian 1.14.2). The close button is left unanimated, as in native.
 *
 * Returns the backdrop's fade, which a close with no image to animate waits on, or null when the clone has no backdrop.
 */
export function fadeOutViewerChrome(
  cloneEl: HTMLElement,
  win: Window
): Animation | null {
  const backdropEl = cloneEl.querySelector<HTMLElement>(
    `.${VIEWER_BACKDROP_CLASS}`
  );
  // Computed rather than inline: the two agree after a drag-down, which writes the opacity inline, and only the computed value sees the fade-in of an open still waiting on its picture
  const backdropFade =
    backdropEl?.animate(
      [{ opacity: win.getComputedStyle(backdropEl).opacity }, { opacity: 0 }],
      VIEWER_ANIM_TIMING
    ) ?? null;
  const titlebarEl = cloneEl.querySelector<HTMLElement>(
    `.${VIEWER_TITLEBAR_CLASS}`
  );
  if (titlebarEl) {
    const titlebarOpacity = win.getComputedStyle(titlebarEl).opacity;
    if (titlebarOpacity !== '0') {
      titlebarEl.animate(
        [{ opacity: titlebarOpacity }, { opacity: 0 }],
        VIEWER_ANIM_TIMING
      );
    }
  }
  return backdropFade;
}
