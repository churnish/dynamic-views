/**
 * Preloading for every multi-image cover and thumbnail, in Slide and Scrub mode alike: the one-card-at-a-time preload slot and its workers, the display paths a frame the user navigated to is shown through, and the external image status probe a failed worker load falls back on, whose state plugin load and unload reset.
 */

import { requestUrl } from 'obsidian';
import { isExternalUrl } from '../image';
import { subscribeCardHoverIntent } from '../hover-and-touch';
import {
  brokenImageUrls,
  markImageBroken,
  type ReserveRefill,
} from '../image-loader';
import {
  isThumbnailKnownDead,
  isYouTubeThumbnailUrl,
  startThumbnailUrl,
} from '../youtube-preview';
import { armRungTimeout, watchThumbnailStepDown } from '../youtube-step-down';
import {
  assignFrame,
  awaitingFrame,
  awaitsFrame,
  heldFrame,
  roleElements,
} from './frame-state';
import type { OwnerWindow } from '../../utils/owner-window';

// Status probe for the external frames whose native load failed. The preload workers load every frame through an Image built on the card's own window, and only after that fails ask the host for the frame's HTTP status through requestUrl.
//
// The probe answers what a native error cannot: whether the image is dead (an HTTP error status) or the failure lies elsewhere — a dropped connection, or a host that answers requestUrl yet refuses browser image requests, which send Sec-Fetch-Dest: image and Sec-Fetch-Site: cross-site where requestUrl sends Sec-Fetch-Dest: empty (measured). Only a dead frame is spliced out of a card's set.
//
// It never shows a frame: a picture that will not load natively is not shown, as in Obsidian's own embeds. Serving the fetched bytes back as a blob: URL rescued no real image across 20 hosts measured on desktop and Android.
/** What a status probe found. `broken` means the host answered with an HTTP error status, so the image itself is gone and is never retried; `transient` covers everything else — a 2xx or 3xx answer for an image the engine still would not load, a network failure with no status, or a probe cut short by unload — so the frame stays and the next claim retries it natively. Every answer that carried a status is remembered for the plugin session, so the host is asked about a URL once; a network failure is not, since the same request may succeed later. */
export type ExternalImageStatus = { kind: 'broken' } | { kind: 'transient' };
// Deduplicate concurrent probes of the same URL
const pendingProbes = new Map<string, Promise<ExternalImageStatus>>();
// URLs a probe found dead, kept for the plugin session: an HTTP error status is the host's answer about the image itself, so asking again would only repeat it
const brokenStatusUrls = new Set<string>();
// URLs whose host answered a probe with a status below 400, kept for the plugin session like the dead ones: the host's answer about the image is that it exists, so asking again after the next native failure would only repeat it
const transientStatusUrls = new Set<string>();
// Set on unload, so a worker still running in the unloaded module sends no further request and a probe in flight records nothing
let isCleanedUp = false;
// The statuses a host that does not support HEAD answers it with. Neither says anything about the image, so the probe asks once more with GET.
const HEAD_UNSUPPORTED_STATUSES: ReadonlySet<number> = new Set([405, 501]);

/**
 * Create the onBroken callback for a PreloadState: gives the broken URL's slot in the live set to the next picture the note holds (`refill`), or splices it out when none is left, calls onReduced once one frame or none is left, and marks the card no-valid-images once none is.
 *
 * Every multi-image entry leaves the set here — scrub's frame recovery through `spliceBroken` and the preload workers' `reportBroken`, for Slide and scrub covers alike — so this is the one place a slot is refilled.
 *
 * A frame can be marked broken and still sit in the set: the Slide navigator marks the frames it shows without splicing them, as do another card sharing a frame and the image viewer. Most often it is the first frame, whose failure only its element reports — no worker loads a frame an element was given raw. So the last frame left is checked against the broken set too — unless `surface`'s frame on screen holds it loaded: the broken set is every card's, and another card's failure of a shared picture says nothing about the copy this card already shows.
 */
export function createPreloadBrokenHandler(
  urls: string[],
  cardEl: HTMLElement,
  onReduced: () => void,
  refill?: ReserveRefill,
  surface?: ParentNode
): (url: string) => void {
  // In place, so the picture that takes the slot keeps the set's order, and a splice only when the reserve has nothing left
  const removeAt = (index: number): void => {
    const replacement = refill?.(urls) ?? null;
    if (replacement === null) urls.splice(index, 1);
    else urls[index] = replacement;
  };
  // Whether the surface's element on screen shows `url` with its pixels: it holds the frame, and its load ended with some
  const showsLoaded = (url: string): boolean => {
    const shownEl = surface ? roleElements(surface)?.currImg : undefined;
    return (
      !!shownEl &&
      heldFrame(shownEl) === url &&
      shownEl.complete &&
      shownEl.naturalWidth > 0
    );
  };
  return (url) => {
    const idx = urls.indexOf(url);
    if (idx !== -1) removeAt(idx);
    // Marked broken without a splice — most often the first frame, which only its element reports
    if (
      urls.length === 1 &&
      brokenImageUrls.has(urls[0]) &&
      !showsLoaded(urls[0])
    ) {
      removeAt(0);
    }
    if (urls.length <= 1) onReduced();
    if (urls.length === 0) cardEl.classList.add('no-valid-images');
  };
}

/** Ready the status probe for a fresh plugin load: clear its cleanup flag. Call on plugin load. */
export function initStatusProbe(): void {
  isCleanedUp = false;
}

/**
 * Tear down the status probe: drop its in-flight records and remembered answers. Call on plugin unload.
 *
 * Sets the cleanup flag first, so a probe still in flight records nothing once it answers.
 */
export function cleanupStatusProbe(): void {
  isCleanedUp = true;
  pendingProbes.clear();
  brokenStatusUrls.clear();
  transientStatusUrls.clear();
}

/** The HTTP status the host answers `url` with: HEAD first, so the image itself is not downloaded, and GET once, its body unread, when the host does not support HEAD. Rejects on a network failure. */
async function requestImageStatus(url: string): Promise<number> {
  const head = await requestUrl({ url, method: 'HEAD', throw: false });
  if (!HEAD_UNSUPPORTED_STATUSES.has(head.status)) return head.status;
  const get = await requestUrl({ url, method: 'GET', throw: false });
  return get.status;
}

/** Ask the host whether an external image whose native load failed is dead: `broken` for an HTTP error status, `transient` for anything else. Deduplicates concurrent probes of one URL, and answers a URL the host already gave a status for — below 400 or not — without a request. A network failure with no status records nothing, so the next probe of that URL asks again. */
export async function probeExternalImageStatus(
  url: string
): Promise<ExternalImageStatus> {
  if (isCleanedUp) return { kind: 'transient' };
  // Only web frames are probed: a vault frame's native error is already final, and its worker reports it broken itself
  if (!isExternalUrl(url)) return { kind: 'transient' };
  if (brokenStatusUrls.has(url)) return { kind: 'broken' };
  if (transientStatusUrls.has(url)) return { kind: 'transient' };

  const pending = pendingProbes.get(url);
  if (pending) return pending;

  const probe = (async (): Promise<ExternalImageStatus> => {
    let status: unknown;
    try {
      status = await requestImageStatus(url);
    } catch (e) {
      // Obsidian's requestUrl throws an Error carrying a numeric `status` for every HTTP status >= 400 unless `throw: false` hands that status back on the response, as here (its message reads "Request failed, status …"), while a network failure — timeout, dropped connection, DNS — rejects without one (desktop rejects with a bare string). Only a status means the image itself is unusable.
      status = (e as { status?: unknown })?.status;
    } finally {
      pendingProbes.delete(url);
    }
    if (isCleanedUp) return { kind: 'transient' };
    // No status: the request never reached an answer, which a later one may
    if (typeof status !== 'number') return { kind: 'transient' };
    if (status < 400) {
      transientStatusUrls.add(url);
      return { kind: 'transient' };
    }
    brokenStatusUrls.add(url);
    return { kind: 'broken' };
  })();

  pendingProbes.set(url, probe);
  return probe;
}

/**
 * How many preloads may be in flight at once.
 *
 * Starting the whole set together buys nothing on a phone: the frame the user is about to reach competes with every other frame for the same radio. Measured on an iPhone against an 8-image card — the preload started on touch, yet the swipe landed before index 1 had arrived, and showed the placeholder instead of the image. A narrow window keeps the near frames first while still overlapping a little.
 */
const PRELOAD_CONCURRENCY = 2;

/**
 * How long one preload may hold its slot without a result.
 *
 * A load from a server that accepts the connection and never answers does not settle: a desktop `requestUrl` to one was measured still pending after 165s, and a raw `<img>` fetch of the same URL hangs the same way. With no limit it would pin both slots, and the frame on screen with them, since a frame the user navigated to waits for a free one. On iOS such a `requestUrl` fails on its own after about 60s.
 *
 * A popout closing mid-prefetch leaves `loadNatively` unsettled too, with neither `load` nor `error` (measured). The stall frees that slot, while the card's `signal` aborts with the leaf.
 *
 * Only the slot is released: the load is never canceled, so it keeps running and a late result is still used. Accepted outcome: a load that never settles leaves its frame stalled — and, when that is the frame on screen, its element, which streams that same download, blank until the card re-renders.
 */
const PRELOAD_STALL_MS = 30_000;

/** One mounted card's preload handle, created once per card by `createPreloadState` and reused across every claim — hover, navigation and scrub — so a preempted card resumes instead of starting over. The worker bookkeeping behind it is private to this module. */
export interface PreloadState {
  /** The card's live image set — spliced in place as frames prove broken, never replaced. */
  readonly imageUrls: string[];
  /** The card's render lifetime. Aborting it stops the workers and releases the slot. */
  readonly signal: AbortSignal;
}

/** A frame the user navigated to that is waiting on a worker. `promise` settles `native` the moment a worker starts loading the frame, or with the status probe's outcome for a demand that arrived while that probe ran. */
interface FrameDemand {
  promise: Promise<FrameResult>;
  resolve: (result: FrameResult) => void;
}

/** The worker bookkeeping behind one preload handle. */
interface PreloadWork {
  onBroken?: (url: string) => void;
  /** The card's own window, whose `Image` every worker load is built on: a download is shared between clients of one document only, never across windows (measured), so a load built on another window would be a second download of the frame the card's element streams. */
  win: OwnerWindow;
  /** Local frames whose load succeeded. External ones stay warm through `nativeLoads` alone. */
  loaded: Set<string>;
  /** Each external frame's worker `Image`, in flight or done, while this card holds the slot. Holding one keeps a finished frame in the document's memory cache, so a swap reads it complete at once, `no-store` hosts included (measured through forced GCs). The next claim by another card drops the complete ones, an entry still in flight goes as it settles, and abort drops them all — at most `MAX_MULTI_IMAGES - 1` encoded frames of one card, with no byte bound. */
  nativeLoads: Map<string, HTMLImageElement>;
  /** Frames a worker of this state has taken and neither settled nor stalled on. */
  inFlight: Set<string>;
  /** Frames cold when the latest claim began, not yet taken — consumed front-first. */
  pending: string[];
  running: number;
  /** The frame the user last navigated to, and whether that navigation wraps at the ends. The claim orders `pending` outward from it; null orders from index 0. */
  focus: { url: string; wraps: boolean } | null;
  /** Frames an element was given the raw URL of. The element fetches those itself, or streams a worker's load of one, so no worker picks them, and a worker load of one that fails is left to the element, whose own `error` reports it. Seeded with the first frame, which every card renders that way. */
  native: Set<string>;
  /** Frames whose load outlived `PRELOAD_STALL_MS`. Their slot is free, but the load still runs, so they are not picked again until it settles. */
  stalled: Set<string>;
  /** Preload frames whose native load failed while an element held them, or whose status probe found no HTTP error. Held back until the next claim that starts an engagement, which retries them after its other frames, so one host that timed out cannot hold the nearest slots; a frame the user navigates to leaves it at once, as the card's demand. */
  deferred: Set<string>;
  /** Display requests waiting for a worker to take their frame, keyed by frame. */
  demands: Map<string, FrameDemand>;
  /** The waiting frame on screen. The next free slot takes it ahead of anything in `pending`. */
  demandUrl: string | null;
}

/** Keyed by handle so nothing outside this module can reach the bookkeeping; a handle `createPreloadState` did not build has none and never preloads. */
const preloadWork = new WeakMap<PreloadState, PreloadWork>();

/** The one card currently allowed to start new preload downloads. */
let activePreload: PreloadState | null = null;

/** Build a card's preload handle. `win` is the window the card's elements live in, which every worker load is built on — never defaulted, since a load built on another window is a second download of every frame. */
export function createPreloadState(
  imageUrls: string[],
  signal: AbortSignal,
  onBroken: (url: string) => void,
  win: OwnerWindow
): PreloadState {
  const state: PreloadState = { imageUrls, signal };
  const work: PreloadWork = {
    onBroken,
    win,
    loaded: new Set(),
    nativeLoads: new Map(),
    inFlight: new Set(),
    pending: [],
    running: 0,
    focus: null,
    native: new Set(imageUrls.slice(0, 1)),
    stalled: new Set(),
    deferred: new Set(),
    demands: new Map(),
    demandUrl: null,
  };
  preloadWork.set(state, work);
  signal.addEventListener(
    'abort',
    () => {
      // Drops this state from the slot and its onBroken on teardown. Either keeps a torn-down card's DOM reachable through onBroken's cardEl closure: the slot from module scope until another card claims, and onBroken from anything that still holds this state — a fetch in flight, or an image viewer still open on the card, which outlives a re-render.
      if (activePreload === state) activePreload = null;
      work.onBroken = undefined;
      // No worker will fetch for this card again, so nothing may be left waiting on one
      for (const demand of work.demands.values()) {
        demand.resolve({ kind: 'transient' });
      }
      work.demands.clear();
      work.demandUrl = null;
      // No worker loads for this card again, and held loads would pin its frames in memory for as long as anything still holds this state
      work.nativeLoads.clear();
    },
    { once: true }
  );
  return state;
}

/**
 * The indices to preload around `focusIndex`, nearest first: right then left at each distance, so from 5 it runs 6, 4, 7, 3. With `wraps`, indices are taken modulo `length`, matching navigation that wraps at the ends; without it, those past either end are skipped, matching the hover scrub, which clamps.
 *
 * Excludes `focusIndex` itself and lists each index once, so it holds at most `length - 1` entries.
 */
export function outwardOrder(
  focusIndex: number,
  length: number,
  wraps: boolean
): number[] {
  const order: number[] = [];
  const seen = new Set([focusIndex]);
  for (let distance = 1; distance < length; distance++) {
    for (const candidate of [focusIndex + distance, focusIndex - distance]) {
      if (!wraps && (candidate < 0 || candidate >= length)) continue;
      const index = wraps
        ? ((candidate % length) + length) % length
        : candidate;
      if (seen.has(index)) continue;
      seen.add(index);
      order.push(index);
    }
  }
  return order;
}

/** Whether a frame is still worth a worker's time: not already claimed by an in-flight load of this state, not marked broken, not shown from its raw URL, not held as this card's own native load, not stalled or held back, and — for a local frame — not previously loaded. */
function isPreloadPickable(url: string, work: PreloadWork): boolean {
  if (work.inFlight.has(url)) return false;
  if (brokenImageUrls.has(url)) return false;
  if (
    work.native.has(url) ||
    work.nativeLoads.has(url) ||
    work.stalled.has(url) ||
    work.deferred.has(url)
  )
    return false;
  // Only local frames are ever in `loaded`; an external one is warm exactly while `nativeLoads` holds it, checked above
  return !work.loaded.has(url);
}

/** The next URL a worker should fetch: the waiting frame on screen first, whether or not this card still holds the slot, then — only while it does — the next fetchable entry of the claim's snapshot. A snapshot entry may have warmed, broken, stalled or been taken by another worker since it was built, so this skips forward rather than trusting the front entry blindly. */
function pickPreloadUrl(
  state: PreloadState,
  work: PreloadWork
): string | undefined {
  if (work.demandUrl !== null && isPreloadPickable(work.demandUrl, work)) {
    return work.demandUrl;
  }
  if (activePreload !== state) return undefined;
  while (work.pending.length > 0) {
    const url = work.pending.shift()!;
    if (isPreloadPickable(url, work)) return url;
  }
  return undefined;
}

/** The frames cold right now, nearest the focus first, then — when `retryDeferred` — the ones held back by a transient failure, drained from `deferred`. The focus frame itself is never among them: it is either ready, or the demand fetches it. */
function collectPendingFrames(
  state: PreloadState,
  work: PreloadWork,
  retryDeferred: boolean
): string[] {
  const { imageUrls } = state;
  const focusIndex = work.focus ? imageUrls.indexOf(work.focus.url) : -1;
  // No focus, or one the set no longer holds, orders from index 0 without wrapping — plain index order
  const anchorIndex = Math.max(focusIndex, 0);
  const wraps = focusIndex !== -1 && !!work.focus?.wraps;
  const pending = outwardOrder(anchorIndex, imageUrls.length, wraps)
    .map((index) => imageUrls[index])
    .filter((url) => isPreloadPickable(url, work));
  if (!retryDeferred) return pending;
  const heldBack = [...work.deferred];
  work.deferred.clear();
  for (const url of heldBack) {
    if (url !== imageUrls[anchorIndex] && isPreloadPickable(url, work)) {
      pending.push(url);
    }
  }
  return pending;
}

/** Drop a card's complete worker loads as another card takes the slot: loaded, failed, or orphaned by a closed popout, which leaves an `Image` complete with no pixels and no event (measured). One still loading, stalled ones included, is dropped as it settles. */
function releaseNativeLoads(state: PreloadState): void {
  const work = preloadWork.get(state);
  if (!work) return;
  for (const [url, img] of work.nativeLoads) {
    if (img.complete) work.nativeLoads.delete(url);
  }
}

/** Claim the single preload slot for this card's state and spawn workers for whatever is left to fetch. `focus`, when given, is the frame the user just navigated to, which the order runs outward from until another focus replaces it. Unconditional: the most recently interacted card takes the slot even with nothing left to fetch — a drained card, or a slide cover already down to one image, still stops the previous holder, because the user has moved on from it. Returns whether this call started new work. */
export function claimPreload(
  state: PreloadState,
  focus?: { url: string; wraps: boolean }
): boolean {
  const work = preloadWork.get(state);
  if (!work || state.signal.aborted) {
    return false;
  }
  // A claim that takes the slot from another holder, or carries no focus — the hover session's — starts an engagement with the card. Only those retry the frames `deferred` held back: a focus move by the card already holding the slot, which every hover scrub frame change is, keeps them held, or each change would request every one of them again.
  const engages = activePreload !== state || !focus;
  if (focus) work.focus = focus;
  // A snapshot, not a live scan: it carries the frames `deferred` held back when the claim engages, drained here so each gets one retry per engagement after the rest while this one's own transient failures wait for the next, and it keeps the outward order taken at the claim, which a live scan would re-anchor after a splice. Revisiting is not its job: while this card holds the slot, every frame its loads settle stays unpickable — loaded, held in `nativeLoads`, deferred or broken.
  work.pending = collectPendingFrames(state, work, engages);
  // Only the card holding the slot keeps its loads once they finish, so the finished frames pinned in memory are never more than one card's
  if (activePreload !== null && activePreload !== state) {
    releaseNativeLoads(activePreload);
  }
  activePreload = state;
  // The demand counts as work: on a two-image card it can be the only fetchable frame
  const demandWaiting =
    work.demandUrl !== null && isPreloadPickable(work.demandUrl, work);
  const toSpawn = Math.min(
    PRELOAD_CONCURRENCY - work.running,
    work.pending.length + (demandWaiting ? 1 : 0)
  );
  for (let i = 0; i < toSpawn; i++) {
    // Incremented before the worker starts, so a claim arriving while a preempted worker is still mid-fetch counts it toward the cap and spawns only the difference.
    work.running++;
    void runWorker(state, work);
  }
  return toSpawn > 0;
}

// Order matters more than raw throughput — the frame on screen, then the ones nearest it, are what the gesture is racing. Workers pull from the front, so they are always taken first.
// The slot check sits between dequeues, never mid-load: a load in flight runs to its end, since its result is still used. Each claim snapshots the frames cold at that moment and fetches each once; a frame whose native load fails while an element holds it, or whose status probe finds no HTTP error, waits for the next claim that engages the card.
async function runWorker(
  state: PreloadState,
  work: PreloadWork
): Promise<void> {
  try {
    for (;;) {
      if (state.signal.aborted) return;
      const url = pickPreloadUrl(state, work);
      if (!url) return;
      work.inFlight.add(url);
      try {
        await loadWithinStallLimit(url, state, work);
      } finally {
        work.inFlight.delete(url);
      }
    }
  } finally {
    work.running--;
  }
}

/** Load one frame, giving up the worker's slot — never the request — once it has run for `PRELOAD_STALL_MS`. */
async function loadWithinStallLimit(
  url: string,
  state: PreloadState,
  work: PreloadWork
): Promise<void> {
  const load = loadPreloadUrl(url, state, work);
  let stallTimer: number | undefined;
  const stall = new Promise<'stalled'>((resolve) => {
    stallTimer = window.setTimeout(() => resolve('stalled'), PRELOAD_STALL_MS);
  });
  const outcome = await Promise.race([
    load.then(() => 'settled' as const),
    stall,
  ]);
  window.clearTimeout(stallTimer);
  if (outcome === 'settled') return;
  work.stalled.add(url);
  void load.then(() => work.stalled.delete(url));
}

/** Resolve and drop the display request waiting on `url`, if one is, and stop taking `url` ahead of the queue. */
function settleDemand(
  work: PreloadWork,
  url: string,
  result: FrameResult
): void {
  if (work.demandUrl === url) work.demandUrl = null;
  const demand = work.demands.get(url);
  if (!demand) return;
  work.demands.delete(url);
  demand.resolve(result);
}

/** Mark a frame broken for every card, and tell this card's broken handler while its render is live. */
function reportBroken(
  state: PreloadState,
  work: PreloadWork,
  url: string
): void {
  markImageBroken(url);
  if (!state.signal.aborted) work.onBroken?.(url);
}

/** Start loading `url` through an `Image` built on `win`: `loaded` settles true on its `load` and false on its `error`. A YouTube entry loads from the first rung not known missing, the one `assignFrame` gives the element shown it later, so the two ask for the same URL; the step-down then resolves the load true on a real rung, and false on the last rung's stand-in or a rung unanswered past its time limit. */
function loadNatively(
  url: string,
  win: OwnerWindow
): { img: HTMLImageElement; loaded: Promise<boolean> } {
  const img = new win.Image();
  const loaded = new Promise<boolean>((resolve) => {
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
  });
  const shown = startThumbnailUrl(url);
  const ladder = isYouTubeThumbnailUrl(shown);
  // Only for a ladder URL: no worker load records the rung it steps to, and the step-down's listener would be the only one on every other load
  if (ladder) watchThumbnailStepDown(img, () => {});
  // Last, so neither outcome can land before its handler is attached
  img.src = shown;
  // A rung unanswered at the limit settles false with no rung recorded missing, so loadPreloadUrl takes it as a network failure and defers it, and the worker outlives no draw waiting on an unreachable host
  if (ladder) armRungTimeout(img);
  return { img, loaded };
}

/** One worker load. A frame loads natively on the card's own window, so an element shown it shares that one download; an external one has its HTTP status probed only after a native failure no element will report. */
async function loadPreloadUrl(
  url: string,
  state: PreloadState,
  work: PreloadWork
): Promise<void> {
  if (!isExternalUrl(url)) {
    const { loaded } = loadNatively(url, work.win);
    if (await loaded) {
      work.loaded.add(url);
    } else {
      reportBroken(state, work, url);
    }
    return;
  }
  const { img, loaded } = loadNatively(url, work.win);
  work.nativeLoads.set(url, img);
  // The element waiting on this frame takes its raw URL now and joins this download, rather than waiting for it to finish
  settleDemand(work, url, { kind: 'native' });
  if (await loaded) {
    // The card lost the slot while the frame loaded, and the claim that took it released only the loads already complete
    if (activePreload !== state) work.nativeLoads.delete(url);
    return;
  }
  work.nativeLoads.delete(url);
  if (work.native.has(url)) {
    // An element holds or held the raw URL, so the failure is its to report: one that reported it put the frame in brokenImageUrls, which pick and ready check first, and one that moved on leaves it to a background retry on the next claim that engages the card — whichever error event fired first
    work.native.delete(url);
    work.deferred.add(url);
    return;
  }
  // A YouTube rung's status says nothing about the video: the set entry's own rung answers 404 for a video lacking it, which the probe would record as a dead picture for the session (brokenStatusUrls). The missing-rung memo answers instead: a video without mqdefault has no rung of the ladder (measured, one that exists but has no thumbnail at all included), so it is dead and reported ahead of the user as any dead external picture is; any other failure is the network's, and deferred.
  const result: ExternalImageStatus = isYouTubeThumbnailUrl(url)
    ? { kind: isThumbnailKnownDead(url) ? 'broken' : 'transient' }
    : await probeExternalImageStatus(url);
  if (result.kind === 'broken') {
    reportBroken(state, work, url);
  } else {
    work.deferred.add(url);
  }
  // A demand only waits here when the user reached the frame while its probe ran
  settleDemand(work, url, result);
}

/** Whether a frame can be shown right now without waiting on a worker: a vault image, one an element was already given, or one a worker of this card is loading or has loaded natively — the element given its raw URL then fetches it itself, or shares that load's download in the same document. Never a broken frame. */
export function isFrameReady(state: PreloadState, url: string): boolean {
  if (brokenImageUrls.has(url)) return false;
  // isExternalUrl, not an http prefix: Android serves vault files from http://localhost/_capacitor_file_/, and a local frame never waits on a download
  if (!isExternalUrl(url)) return true;
  const work = preloadWork.get(state);
  return !!work && (work.native.has(url) || work.nativeLoads.has(url));
}

/** How the wait of a frame the user navigated to ended: `native` once a worker has started loading it, so its element takes the raw URL and joins that download, or else the status probe's outcome — `transient` too for a card torn down first. */
export type FrameResult = ExternalImageStatus | { kind: 'native' };

/** What to show for a frame the user navigated to: its raw URL now, or once the worker load it waits on has an outcome. */
export type FrameRequest = { ready: true } | { pending: Promise<FrameResult> };

/**
 * The single entry point for a frame change the user asked for — hover scrub, touch swipe, Slide navigation. Claims the preload slot with the frame as its focus, so the rest of the set warms outward from it.
 *
 * A frame not ready becomes the card's demand, which the next free slot takes ahead of every other frame, settling it `native` the moment its load starts; both slots busy, it waits for the first to finish, and nothing is aborted. An external frame answered ready is recorded as shown natively, since the caller gives its raw URL to an element. Automatic moves — recovery, resets — never come through here: they must not take the slot from the card the user is working.
 */
export function focusFrame(
  state: PreloadState,
  url: string,
  wraps: boolean
): FrameRequest {
  if (state.signal.aborted) {
    return { pending: Promise.resolve({ kind: 'transient' }) };
  }
  const ready = isFrameReady(state, url);
  const broken = brokenImageUrls.has(url);
  const work = preloadWork.get(state);
  let demand: FrameDemand | undefined;
  if (work) {
    if (!ready && !broken) {
      // Registered before the claim, so the workers it spawns take the demand first
      demand = work.demands.get(url);
      if (!demand) {
        let resolve!: (result: FrameResult) => void;
        const promise = new Promise<FrameResult>((res) => {
          resolve = res;
        });
        demand = { promise, resolve };
        work.demands.set(url, demand);
      }
      work.demandUrl = url;
      // A frame held back by a transient failure is unpickable, and a claim by the slot holder no longer drains the held-back frames, so the demand takes it out itself
      work.deferred.delete(url);
    } else {
      // The frame on screen needs no download, so an earlier frame the user has left must not keep jumping the outward order
      work.demandUrl = null;
    }
  }
  claimPreload(state, { url, wraps });
  if (ready) {
    // Every caller gives the raw URL to an element, which from then on fetches the frame itself or streams the worker's load of it
    markExternalShown(state, url);
    return { ready: true };
  }
  if (demand) return { pending: demand.promise };
  return {
    pending: Promise.resolve(
      broken ? { kind: 'broken' as const } : { kind: 'transient' as const }
    ),
  };
}

/** Record that an element was given this frame's raw URL. The element fetches it itself from then on, or streams a worker's load of it, so no preload downloads it a second time, and a failure of that load is the element's to report. */
export function markShownNatively(state: PreloadState, url: string): void {
  preloadWork.get(state)?.native.add(url);
}

/** Record that an element is about to be given an external frame's raw URL (`markShownNatively`), whether or not a worker of this card holds a load of it. Vault frames stay unrecorded. */
function markExternalShown(state: PreloadState, raw: string): void {
  if (isExternalUrl(raw)) markShownNatively(state, raw);
}

/** Show a frame the user did not ask for — recovery and resets — without claiming the preload slot. */
export function showFrameUnclaimed(
  state: PreloadState,
  el: HTMLImageElement,
  raw: string
): void {
  markExternalShown(state, raw);
  assignFrame(el, raw);
}

/** Hand an element an external frame's raw URL to stream. */
function streamFrame(el: HTMLImageElement, raw: string): void {
  // An element holding a picture keeps painting it until the new one is complete (Blink and WebKit, measured); emptied first, it paints the new frame's own rows from the first bytes and never the previous picture, and a memory-cached frame still reads complete at once
  // The blank until the first rows is the intended look: holding the previous picture until the new one loads was rejected (docs/arch/image-navigation.md, Streaming into an emptied element)
  // A src write outside frame-state.ts's writers — listed in that module's header — followed at once by assignFrame, which records the frame
  el.removeAttribute('src');
  assignFrame(el, raw);
}

/** Give an element a frame's raw URL by kind: an external one streams into the emptied element, a vault one is assigned as it is. */
function showRawFrame(el: HTMLImageElement, raw: string): void {
  if (isExternalUrl(raw)) streamFrame(el, raw);
  else assignFrame(el, raw);
}

/**
 * Show what `focusFrame` answered for a frame the user navigated to: its raw URL at once when it was ready, otherwise the loading placeholder until a worker takes the frame — then the frame, or `onBroken` for one that proved broken.
 *
 * An external frame — ready, or given its raw URL after a worker's load starts or a transient failure — streams into the emptied element with no placeholder. A late outcome applies only while the element still waits on this frame: any later assignment, reset or clear has moved its record on.
 */
export function showRequestedFrame(
  state: PreloadState,
  el: HTMLImageElement,
  raw: string,
  request: FrameRequest,
  onBroken: (raw: string, el: HTMLImageElement) => void
): void {
  if ('ready' in request) {
    showRawFrame(el, raw);
    return;
  }
  awaitingFrame(el, raw);
  void request.pending.then((result) => {
    if (state.signal.aborted) return;
    if (!awaitsFrame(el, raw)) return;
    if (result.kind === 'broken') {
      onBroken(raw, el);
      return;
    }
    markExternalShown(state, raw);
    showRawFrame(el, raw);
  });
}

/** Forget the frame the user navigated to, returning the preload order to index 0. For resets, which put a card back on its first frame without the user asking, and so must neither claim nor leave the order anchored on a frame no longer on screen. */
export function releaseFocus(state: PreloadState): void {
  const work = preloadWork.get(state);
  if (!work) return;
  work.focus = null;
  work.demandUrl = null;
}

/**
 * Claim the preload slot on hover intent, subscribed to the card's own (`setupCardHoverIntent`). Every frame loads through an `Image` built on the card's window; an external one has its HTTP status probed only after a native failure.
 *
 * `hoverCapable` is `canHoverInput()` for the card, which the renderer reads once per render rather than per card.
 */
export function setupImagePreload(
  cardEl: HTMLElement,
  preloadState: PreloadState,
  hoverCapable: boolean
): void {
  // Where no hover-capable input exists the card's intent is not wired, so a subscription would never run
  if (!hoverCapable) return;
  subscribeCardHoverIntent(cardEl, {
    onActivate: () => {
      claimPreload(preloadState);
    },
  });
}
