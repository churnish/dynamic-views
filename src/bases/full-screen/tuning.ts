/**
 * The numbers phone full screen runs on. Those marked measured follow Obsidian's own full screen as observed at runtime (timings on Obsidian 1.15.1, Pixel 8a; the navbar's moved property re-measured on 1.16.0); the rest are the plugin's own choices.
 */

/** The plugin's own: a run of steps in one direction toggles the bars, a step within the cooldown of a toggle drops the run, and on iOS a direction must hold before it toggles, which drops the brief reversals at a fling's end. */
export const SCROLL_RULES = {
  hideAfterPx: 30,
  showAfterPx: 20,
  holdMs: 80,
  cooldownMs: 300,
  topZonePx: 50,
} as const;

/** A tap in the band over the status bar and header reveals after a short wait a further step can cancel, and is refused right after a fling step: a touch stops a fling, so the wait would see no movement. measured: a Read view step of about an eighth of a line toggles native's bars (2.5px at 21px lines). */
export const BAND_TAP = {
  revealDelayMs: 100,
  flingStepPx: 3,
  flingRecentMs: 200,
} as const;

/** The plugin's own: how long the list must be still before a toggle's cleanup runs. Android's waits past the slide, so a settle never cuts a running animation; its top resolve waits only to confirm the list rests at the top. */
export const SETTLE = {
  iosIdleMs: 2000,
  androidIdleMs: 500,
  androidTopResolveMs: 50,
} as const;

/** The plugin's own: steps are judged again this long after a resize, and the bars measured again then and once more later, since the safe area can still change after the first pass. */
export const RESIZE = { settleMs: 500, recheckMs: 2000 } as const;

/** measured: `.view-header` transitions opacity over 0.2s ease-in-out and transform over 0.3s ease-in-out; `.mobile-navbar` opacity over 0.2s ease-in-out and `translate` (Obsidian 1.16; `transform` before) over 0.3s ease-out. */
export const BAR_MOTION = {
  slideMs: 300,
  fadeMs: 200,
  headerCurve: 'ease-in-out',
  navbarCurve: 'ease-out',
  fadeCurve: 'ease-in-out',
} as const;

/** measured: hidden, `.view-header` sits at `translateY(-56px)`, its `--view-header-height` 44px plus `--view-header-top-offset` 12px. Written as this expression it resolves live as a WAAPI keyframe, as a first keyframe read back from an inline style and as an important inline transform, following the safe area the status bar changes. */
export const HEADER_TRAVEL =
  'calc(var(--view-header-height, 44px) + var(--view-header-top-offset, 0px))';

/** measured: hidden, Obsidian 1.16 moves `.mobile-navbar` by `translate: 0 calc(var(--navbar-height) + var(--navbar-bottom-offset))`, 76px with the default variables (Native interface on Android sets `--navbar-height` 64px); it resolves live as HEADER_TRAVEL does. */
export const NAVBAR_TRAVEL =
  'calc(var(--navbar-height, 52px) + var(--navbar-bottom-offset, 0px))';

/** measured: Read view pads half the pane below a note's end (`.markdown-preview-sizer` `padding-bottom` 206px at a 411px pane). */
export const SCROLL_PAST_END_FRACTION = 0.5;
