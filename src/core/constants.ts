/**
 * Shared constants used across Grid and Masonry views
 */

/** Scroll position tolerance in pixels */
export const SCROLL_TOLERANCE = 1;

/** Absorbs sub-pixel rounding between a card's rendered height and its layout height. */
export const CARD_HEIGHT_DRIFT_TOLERANCE_PX = 1;

/** Pane height multiplier for infinite scroll trigger threshold */
export const PANE_MULTIPLIER = 3;

/** Content-hidden zone multiplier — cards between 1× and this × paneHeight get
 *  content-visibility: hidden instead of full unmount (desktop only, both views). */
export const HIDDEN_BUFFER_MULTIPLIER = 2;

/** Unmount zone multiplier on mobile, where there is no content-hidden buffer to
 *  act as a cushion. The 0.25×paneHeight gap past the mount zone is hysteresis
 *  against direction-reversal thrash: a card that just left the mount zone is
 *  not destroyed before a flick-back can re-enter it. Mount zone and per-frame
 *  mount budget are untouched. */
export const MOBILE_UNMOUNT_MARGIN = 1.25;

/** Scroll event throttle in milliseconds */
export const SCROLL_THROTTLE_MS = 100;

/** Scroll-idle debounce (ms) with two consumers: Grid's scroll-idle fallback
 * sync (velocity gate suppresses budgetExhausted reschedule during fast scroll —
 * this timeout guarantees a final sync after scroll stops) and Masonry's WebKit
 * momentum flush of deferred image relayouts. Must exceed SCROLL_THROTTLE_MS
 * so the idle fires after the last throttled check. */
export const SCROLL_IDLE_SYNC_MS = 150;

/** Rows per column for batch size calculation */
export const ROWS_PER_COLUMN = 10;

/** Maximum batch size cap */
export const MAX_BATCH_SIZE = 70;

/** Fallback height for virtual items that have never been DOM-measured.
 *  Used to prevent 0-height compression in layout calculations.
 *  Conservative estimate — corrected when the item mounts and gets measured. */
export const UNMEASURED_CARD_HEIGHT = 200;

/** Card count above which back/forward restore, a full re-render of a view that already shows cards, and a group expansion all take the deferred-mount path: items are built unmounted and only the window around the pane mounts. */
export const DEFERRED_MOUNT_THRESHOLD = 200;

/** Fallback pane height (px) when the scroll container reports 0 (hidden or not yet laid out). */
export const FALLBACK_PANE_HEIGHT = 1000;

/** Overfetch multiplier for ephemeral scroll restore — covers estimate error when sizing the restore batch. */
export const EPHEMERAL_OVERFETCH = 1.2;

/** Masonry correction delay and transition duration in ms (JS-only timing marker; no CSS counterpart) */
export const MASONRY_CORRECTION_MS = 200;

/** Throttle interval for scroll-concurrent CLS correction.
 *  During post-resize scroll, corrections run at most once per this interval. */
export const SCROLL_CORRECTION_INTERVAL_MS = 1000;

/** Safety-net window (ms) that clears postResizeScrollActive when the user never scrolls after a resize. */
export const POST_RESIZE_IDLE_MS = 2000;

/** Floor (ms) between re-arms of the POST_RESIZE_IDLE_MS safety net. Scroll
 *  re-arms it every frame, which is ~60x more timer churn than the 2s window
 *  can distinguish; the slack this adds is bounded by the floor. */
export const POST_RESIZE_IDLE_REARM_MS = 250;

/** Throttle interval for post-mount remeasure during scroll. */
export const MOUNT_REMEASURE_MS = 200;

/** How long a settled delete's focus record survives without a render to consume
 *  it. Generous on purpose: the record is cheap, and expiring it early would cost
 *  the successor focus the feature exists to provide. */
export const PENDING_DELETE_FOCUS_TTL_MS = 2000;

/** Masonry mount budget fallback before first layout (card width unknown).
 * After layout, Masonry derives its budget from GRID_ROW_BUDGET × columns. */
export const SCROLL_MOUNT_BUDGET = 3;

/** Mount budget multiplier: GRID_ROW_BUDGET × columns cards per frame. Grid
 * mounts complete rows; Masonry mounts the equivalent card count for parity.
 * Two row-equivalents balance pane fill speed against per-frame layout. */
export const GRID_ROW_BUDGET = 2;

/** Max WebKit momentum duration — height-lock releases and scrollTop writes
 *  are suppressed for this long after touchend to preserve compositor-driven
 *  deceleration (which is killed by any programmatic scrollTop write). */
export const MOMENTUM_GUARD_MS = 3000;

/** Max wait (ms) for uncached batch images before layout proceeds — stalled requests must not strand batch flags; partial heights self-correct via the batch-settle remeasure. 2s, not 3s: measured for 30 fresh remote images, a whole batch lands in 1.0-2.0s unthrottled and on Fast 4G, so this cap never bites there, while on Slow 4G the batch takes 6s+ and the third second loaded only ~5 more of 30 images for a longer blank wait. */
export const BATCH_IMAGE_WAIT_MS = 2000;

/** How long (ms) an element waits on one YouTube thumbnail rung before taking it as a network failure. An unreachable host takes 42–141s to fire `error` (measured), all that time an empty, hidden picture area. */
export const YOUTUBE_RUNG_TIMEOUT_MS = 5000;

/** Delay for safety net remeasure after initial render.
 * Catches slow async height changes that the double-rAF deferred remeasure misses. */
export const INITIAL_REMEASURE_MS = 500;

/** Duration in milliseconds of the frame step animation the Slide navigator and the Scrub swipe share (must match CSS) */
export const FRAME_STEP_ANIMATION_MS = 300;

/** Cap on images per multi-image card — shared by cover navigation and thumbnail scrubbing. */
export const MAX_MULTI_IMAGES = 10;

/** Minimum movement in pixels to lock touch scrub gesture direction (tighter than the Slide swipe's SWIPE_DETECT_THRESHOLD in multi-image/slide.ts, for snappier response) */
export const SCRUB_DIRECTION_THRESHOLD = 10;

/** How long (ms) a touch swipe's click suppressor waits for the click the lift synthesizes. A swipe does not always produce one on WebKit, and a suppressor left armed would eat the next deliberate tap. */
export const SWIPE_CLICK_SUPPRESS_MS = 300;

/** Delay in ms after gesture ends before allowing click events */
export const GESTURE_TIMEOUT_MS = 50;

/** How long a dismissed image viewer keeps suppressing touch-press interact on its source card, so the dismiss tap is not read as a press on the card underneath. */
export const VIEWER_DISMISS_SUPPRESS_MS = 300;

/** Touch tap threshold (ms) — presses longer than this suppress file-open on lift. */
export const TOUCH_TAP_THRESHOLD_MS = 200;

/** Delay (ms) before touch press feedback appears. A press, a scroll and an image swipe are indistinguishable at pointerdown, so the press waits long enough for the other two to declare themselves by moving: short enough to feel immediate on a real press, long enough that a scroll or swipe never flashes the highlight, since one clears SCRUB_DIRECTION_THRESHOLD or is canceled well inside it. Measured on iPad Grid: a highlight switched on at pointerdown and off as a flick's finger lifted stopped the flick's momentum within 60–150ms. */
export const TOUCH_PRESS_DEFER_MS = 120;

/** Minimum time (ms) the press highlight stays visible once it has appeared. Measured from activation, not from pointerdown, so it adds to TOUCH_PRESS_DEFER_MS instead of overlapping it: the defer decides whether the highlight appears at all, this floor only decides how long it lingers once it has. */
export const TOUCH_PRESS_MIN_VISIBLE_MS = 100;

/** Context menu click suppression window (ms) — clicks within this window after a context menu event are dropped. */
export const CONTEXT_MENU_SUPPRESS_MS = 500;

/** Leads every marker string `resolveBasesProperty` builds, so a note's plain text shaped like a marker (from a clipper or an import) never renders as HTML, a picture or a list. NUL alone cannot be trusted: a frontmatter string can hold it (measured: YAML `"\0abc"` parses to a string starting with char 0), so `resolveBasesProperty` strips it from every plain string too. */
export const MARKER_SENTINEL = '\u0000';

/** Prefix of checkbox property markers */
export const CHECKBOX_MARKER_PREFIX = MARKER_SENTINEL + '{"type":"checkbox"';

/** Prefix of list property markers */
export const INLINE_LIST_MARKER_PREFIX =
  MARKER_SENTINEL + '{"type":"array","items":[';

/** Prefix of `image()` property value markers (`inline-value-marker.ts`) */
export const INLINE_IMAGE_MARKER_PREFIX = MARKER_SENTINEL + '{"type":"image"';

/** Prefix of `icon()` property value markers (`inline-value-marker.ts`) */
export const INLINE_ICON_MARKER_PREFIX = MARKER_SENTINEL + '{"type":"icon"';

/** Prefix of `html()` property value markers (`inline-value-marker.ts`) */
export const INLINE_HTML_MARKER_PREFIX = MARKER_SENTINEL + '{"type":"html"';

/** What an empty property value, and an empty title, shows. */
export const EMPTY_VALUE_MARKER = '—';

/** Phone card gap is fixed — a phone pane has no room to benefit from a wider gap. */
export const PHONE_CARD_GAP = 6;

/** Card width (px) below which a card enters compact mode and its side-by-side properties stack vertically. */
export const COMPACT_BREAKPOINT = 390;

/** Thumbnail stacking threshold multiplier (card stacks when width < thumbnail * this) */
export const THUMBNAIL_STACK_MULTIPLIER = 3;

/** Fixed hover growth per side in px. Scale = 1 + (2 * HOVER_GROWTH_PX) / height. */
export const HOVER_GROWTH_PX = 4;

export const MAX_HOVER_SCALE = 1.04;

/** Selector for visible body children — used by shared-renderer. */
export const VISIBLE_BODY_SELECTOR =
  '.card-properties-top, .card-properties-bottom, .card-previews:not(.thumbnail-placeholder-only)';

/** Selector for the URL button anchor, a child of `.card` pinned to its top-right corner — used by shared-renderer. */
export const URL_ICON_SELECTOR = '.card-url-button';

/** Size-adaptive hover scale for a card — consistent gap consumption regardless of height.
    Returns empty string for invalid heights (removes property, falls back to CSS default). */
export function computeHoverScale(height: number): string {
  if (height <= 0) return '';
  return String(Math.min(1 + (HOVER_GROWTH_PX * 2) / height, MAX_HOVER_SCALE));
}

/** Accumulated scroll delta (px) before committing to a new direction. Filters trackpad micro-reversals (19-39px) during deceleration. */
export const DIRECTION_ACCUM_THRESHOLD = 50;

/** Scroll velocity (px/s) above which row commits are suppressed to avoid transient positions during scrollbar drags and trackpad flicks. */
export const HIGH_VELOCITY_THRESHOLD = 4000;

/** How long after an edge key (Home/End, ⌘↑/⌘↓) a landing still counts as an edge jump: an edge key's smooth scroll lands within about 5 frames, and Grid's scroll-idle sync runs SCROLL_IDLE_SYNC_MS after that. A counted landing then holds until the pane leaves the edge — see CardViewShared.isEdgeJump. */
export const EDGE_KEY_FILL_MS = 1000;

/** How long before a scroll session's first scroll an input still counts as starting it: a wheel, touch or scrollbar press comes within a frame or two, while a status-bar tap right after a fling's momentum ends is at least a second clear of the fling's last touch. */
export const SCROLL_INPUT_LEAD_MS = 500;

/** Longest a keyboard smooth scroll is taken to run when no scrollend closes it: measured in Chromium, Home, End and Page Up/Down take 140–200 ms (16–18 scroll events at 120 Hz), and a key that scrolls nothing fires no scrollend. */
export const KEY_SCROLL_MAX_MS = 1000;

/** Accumulated downward scroll (px) to trigger full screen hide */
export const FULL_SCREEN_HIDE_DEAD_ZONE = 30;
/** Accumulated upward scroll (px) to trigger full screen show */
export const FULL_SCREEN_SHOW_DEAD_ZONE = 20;

/** Minimum sustained upward scroll duration (ms) before triggering show */
export const FULL_SCREEN_SHOW_SUSTAIN_MS = 80;
/** scrollTop threshold — always show bars when near top */
export const FULL_SCREEN_TOP_ZONE = 50;
/** Minimum ms between hide/show transitions */
export const FULL_SCREEN_TOGGLE_COOLDOWN_MS = 300;
/** Deferred reveal delay (ms) for header-tap during scroll. If downward
 *  scroll events exceed REVEAL_CANCEL_DELTA within this window, the
 *  reveal is canceled. Matches native behavior: fast momentum
 *  suppresses reveal, slow/dying momentum allows it. */
export const FULL_SCREEN_REVEAL_DEFER_MS = 100;
/** Minimum positive scroll delta (px) per event to cancel a pending
 *  header-tap reveal. Below this threshold, momentum is considered
 *  dying and the reveal proceeds. */
export const FULL_SCREEN_REVEAL_CANCEL_DELTA = 3;
/** Recency window (ms) for pre-tap momentum detection. If the last fast scroll event (delta > REVEAL_CANCEL_DELTA) occurred within this window when onHeaderTap fires, the reveal is suppressed. Needed because mobile browsers kill fling momentum on touch contact, so the deferred timer's scroll-delta check sees ~0 delta and can't detect the fling. */
export const FULL_SCREEN_REVEAL_RECENCY_MS = 200;
/** iOS scroll-idle debounce before the settle after a reveal (`settleAfterShow()`, which only clears the inline mask). */
export const FULL_SCREEN_SCROLL_IDLE_MS = 2000;
/** Android settle debounce — must exceed FULL_SCREEN_ANIM_MS (300ms) so
 *  WAAPI show animations complete before idle cleanup cancels them.
 *  Canceling mid-animation snaps header opacity from ~50% to 100%, causing
 *  a white flash. 500ms = 300ms animation + 200ms buffer. */
export const FULL_SCREEN_SCROLL_IDLE_ANDROID_MS = 500;
/** Bar hide/show animation duration (ms) — independent of TOGGLE_COOLDOWN_MS */
export const FULL_SCREEN_ANIM_MS = 300;
/** Bar opacity fade duration (ms) — matches native header/navbar opacity transition */
export const FULL_SCREEN_FADE_MS = 200;

/** Delay (ms) before Android resolves the show spacer once the list sits at scrollTop 0 — short, just enough to confirm idle, since Android has no elastic bounce. */
export const FULL_SCREEN_SPACER_RESOLVE_DELAY_MS = 50;

/** Max vertical movement (px) for a touch to count as a tap on the header. */
export const FULL_SCREEN_TAP_MAX_DISTANCE = 10;
/** Max duration (ms) for a touch to count as a tap on the header. */
export const FULL_SCREEN_TAP_MAX_DURATION_MS = 300;
