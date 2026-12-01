/**
 * The record of one open image viewer, the per-view host that holds them, and the one unwind every teardown runs.
 *
 * See docs/arch/image-viewer.md.
 */

import type { ViewerGestureControls } from './image-viewer-gestures';

/** One open image viewer: its clone, the card embed it opened from, and every piece of state its teardown must reach. */
export interface ViewerSession {
  host: ViewerHost;
  clone: HTMLElement;
  original: HTMLElement;
  /** Stage-1 teardown members, run in order by every close and by disposeSession; each is idempotent, and a close may run them twice. */
  cleanups: Array<() => void>;
  gestures: ViewerGestureControls | null;
  historyRelease: (() => void) | null;
  /** The open animation while it runs — presence means an open is still running, which the close reads to decide whether it may animate out. */
  openAnimation: Animation | null;
  /** Latch: lives on the record, not in a close's closure, so a superseded close's fallback timer cannot run a second teardown — restoring hover intent onto a card the pointer has long left. */
  torndown: boolean;
}

/** One view's open image viewers, by card embed. */
export interface ViewerHost {
  sessions: Map<HTMLElement, ViewerSession>;
}

/** The elements buildViewerClone makes. */
export interface ViewerElements {
  cloneEl: HTMLElement;
  imgEl: HTMLImageElement;
  mediaEl: HTMLElement;
  backdropEl: HTMLElement;
  titlebarEl: HTMLElement;
  titlebarTextEl: HTMLElement;
  closeEl: HTMLElement;
}

/** What the open, navigation and input pieces share. The clone and the card embed are read through `session` (`session.clone`, `session.original`). */
export interface ViewerContext extends Omit<ViewerElements, 'cloneEl'> {
  session: ViewerSession;
  cloneWin: Window;
  /** `session.gestures`, typed non-null: the context is built only after setupImageViewerGestures has returned. */
  gestures: ViewerGestureControls;
}

export function createViewerHost(): ViewerHost {
  return { sessions: new Map() };
}

/** Every registered session in every view and window, by clone — what closeAllViewers and hasOpenViewer read, for callers outside a view (a ribbon action, a command) that hold no host. */
export const openSessions = new Map<HTMLElement, ViewerSession>();

/** A record for a clone about to mount. Not registered: registerSession runs only once setup has succeeded. */
export function createSession(
  host: ViewerHost,
  clone: HTMLElement,
  original: HTMLElement
): ViewerSession {
  return {
    host,
    clone,
    original,
    cleanups: [],
    gestures: null,
    historyRelease: null,
    openAnimation: null,
    torndown: false,
  };
}

export function registerSession(session: ViewerSession): void {
  session.host.sessions.set(session.original, session);
  openSessions.set(session.clone, session);
}

export function runSessionCleanups(session: ViewerSession): void {
  for (const cleanup of session.cleanups) cleanup();
}

/** The unwind every teardown shares: stage-1 members, clone removal, history release, deregistration. Latched: a second call does nothing. */
export function disposeSession(session: ViewerSession): void {
  if (session.torndown) return;
  session.torndown = true;
  runSessionCleanups(session);
  session.clone.remove();
  // Released here, at stage 3 of a close, never stage 1: native keeps its history entry until the close animation ends, so a second back during the animation is swallowed rather than navigating the pane behind or collapsing a sidebar
  session.historyRelease?.();
  // Pruned per session, never cleared: the registry is shared by every view in every window, so clearing it from one view's teardown would drop another view's open image viewer from closeAllViewers and hasOpenViewer while its clone stays mounted and live
  openSessions.delete(session.clone);
  // Only while this session is still the registered one — a pre-empting image viewer may already have claimed the entry for its own clone
  if (session.host.sessions.get(session.original) === session) {
    session.host.sessions.delete(session.original);
  }
}
