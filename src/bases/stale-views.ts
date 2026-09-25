/** Rebuild card views left over from a plugin reload. An in-place reload (plugin update, settings toggle, Hot Reload, CLI `plugin:reload`, Restricted mode) swaps this module out for a fresh one, but `registerBasesView`/`deregisterView` only edit Bases' own registrations map — unlike an ordinary plugin view, which the workspace rebuilds on its own `view-registered` event, nothing rebuilds an already-open Grid or Masonry view. Left alone, a view open across the reload keeps running the unloaded module until the user reopens it by hand. */

import type { App } from 'obsidian';
import { CardViewShared } from './card-view-shared';
import { isCardViewType } from '../constants';

/** The undocumented Bases QueryController members rebuildStaleController drives — each one isStaleCardViewController checks for. */
interface StaleCardViewController {
  view: object | null;
  viewContainerEl: { empty(): void };
  removeChild(child: unknown): void;
  update(): void;
}

/** The undocumented Bases QueryController members healUnknownViewTypeController drives — each one isUnknownViewTypeController checks for. */
interface UnknownViewTypeController {
  /** Clears the error state and shows the view container again; does not
   *  retry construction on its own — pair with update(). */
  clearError(): void;
  update(): void;
}

/** Undocumented Canvas view shape — a `.base` embedded on a canvas node hangs its embed off the node's own `child`, never inside the CanvasView's own Component children */
interface CanvasViewInternals {
  canvas?: { nodes?: Map<unknown, { child?: unknown }> };
}

/** Undocumented Component internal the walk descends through */
interface ComponentInternals {
  _children?: unknown[];
}

/** Whether `value` is a QueryController still driving a view from a previous module load rather than the one just registered. `queryController` is stamped onto the view by Obsidian's own `BasesView` constructor, so the back-reference — not just the view's type — is what identifies which controller owns which view. */
function isStaleCardViewController(
  value: unknown
): value is StaleCardViewController {
  const view = (value as { view?: unknown } | null | undefined)?.view;
  if (!view || typeof view !== 'object') return false;
  const { type, queryController } = view as {
    type?: unknown;
    queryController?: unknown;
  };
  if (queryController !== value) return false;
  if (typeof type !== 'string' || !isCardViewType(type)) return false;
  if (view instanceof CardViewShared) return false;
  // Checked so the guard is honest about what it narrows to. The walk does not rely on them: rebuildStaleController wraps each step in its own try/catch, so a malformed match cannot strand the controllers after it.
  const controller = value as {
    viewContainerEl?: { empty?: unknown } | null;
    removeChild?: unknown;
    update?: unknown;
  };
  return (
    typeof controller.viewContainerEl?.empty === 'function' &&
    typeof controller.removeChild === 'function' &&
    typeof controller.update === 'function'
  );
}

/**
 * Whether `value` is a QueryController stuck on Bases' "Unknown view type"
 * error because Dynamic Views was unregistered when its config was last
 * read — e.g. a base opened while the plugin was disabled, or mid-Lazy-Plugins
 * delay. `view` is null in this state (construction never ran, or was torn
 * down right before the factory lookup failed), so isStaleCardViewController's
 * own `view` narrowing cannot see it — this reads the controller's raw view
 * config instead, the same lookup Bases' own update() uses internally.
 */
function isUnknownViewTypeController(
  value: unknown
): value is UnknownViewTypeController {
  if (!value || typeof value !== 'object') return false;
  const controller = value as {
    /** Set by displayError()/cleared by clearError() — 'view' covers both a
     *  missing view name and an unregistered view type. */
    error?: unknown;
    view?: unknown;
    /** The raw view record ({ type, name, ... }) this controller is currently
     *  configured for — the same lookup update() uses internally, with no view
     *  name falling back to the query's first view. */
    getViewConfig?: () => { type?: unknown } | null | undefined;
    clearError?: unknown;
    update?: unknown;
  };
  if (controller.error !== 'view' || controller.view) return false;
  // Checked so the guard is honest about what it narrows to: the heal calls both
  if (
    typeof controller.clearError !== 'function' ||
    typeof controller.update !== 'function'
  )
    return false;
  if (typeof controller.getViewConfig !== 'function') return false;
  try {
    const type = controller.getViewConfig()?.type;
    return typeof type === 'string' && isCardViewType(type);
  } catch {
    return false;
  }
}

/** Swap one stale controller's view for one built by the current module. The replacement starts at the top, with no scroll state handed over: the stale view's scroll drifts while the plugin stylesheet is gone, and Obsidian detaches that stylesheet before any of a plugin's own unload code runs, so a position read at unload or here would restore the drift (measured 1400px → 3669px → 1836px). Keeping the user's place was judged not worth a pre-disable snapshot. */
function rebuildStaleController(controller: StaleCardViewController): void {
  try {
    // removeChild belongs to the UNLOADED module, so it can throw for reasons that have nothing to do with this swap — guarded independently so the rest of the rebuild still runs.
    // Runs the stale view's own unload, detaching its observers and listeners: Component.removeChild splices the child out before calling unload(), and unload() runs registered cleanups and children before its own onunload(), so the child ends up detached even if unload() itself throws.
    controller.removeChild(controller.view);
  } catch (error) {
    console.error(
      'Dynamic Views: stale view rebuild failed removing the old view',
      error
    );
  }

  try {
    // update() only builds a new view when the live one's type differs from the config, so nulling view here is what forces the rebuild — same order as Obsidian's own selectView. Guarded like every other step: a detached or foreign viewContainerEl could otherwise throw here and strand every controller still waiting in the walk.
    controller.view = null;
    controller.viewContainerEl.empty();
  } catch (error) {
    console.error(
      'Dynamic Views: stale view rebuild failed clearing the view container',
      error
    );
  }

  try {
    // Re-runs the fresh view's normal first render, including its own .base cleanup pass — a no-op like any reopened view's, since both adapters' process() return early on identical content (measured: 0 writes across 10 rebuilds).
    controller.update();
  } catch (error) {
    // Guarded together with update() so one controller's failure can never block the next controller's rebuild.
    console.error(
      'Dynamic Views: stale view rebuild failed building the new view',
      error
    );
  }
}

/** Clear a controller's "Unknown view type" error and re-run its normal
 *  update(), which now finds Dynamic Views registered and constructs the
 *  view. Measured fix (Obsidian 1.14.2): `controller.clearError();
 *  controller.update();`. */
function healUnknownViewTypeController(
  controller: UnknownViewTypeController
): void {
  try {
    controller.clearError();
    controller.update();
  } catch (error) {
    console.error('Dynamic Views: unknown-view-type heal failed', error);
  }
}

/** Replace every open Grid or Masonry view still running a previous module load with one built by the current module, and heal every controller stuck on Bases' "Unknown view type" error for one of Dynamic Views' own types. See the file header for why the first is necessary at all; the second covers a base opened while the plugin was unregistered — disabled, or mid-Lazy-Plugins delay — which leaves the controller with `error: 'view'` and `view` undefined even after this module registers. */
export function rebuildStaleCardViews(app: App): void {
  // Collected before any swap or heal runs — mutating mid-walk would mount a
  // replacement's own children and push them onto a walk already in progress.
  const stale: StaleCardViewController[] = [];
  const unhealed: UnknownViewTypeController[] = [];
  const seen = new Set<unknown>();
  const stack: unknown[] = [];

  app.workspace.iterateAllLeaves((leaf) => {
    stack.push(leaf.view);
    // Canvas embeds are not in the leaf's component tree — measured: walking leaf.view alone found 0 of 1 known bases-on-canvas controllers.
    const nodes = (leaf.view as unknown as CanvasViewInternals).canvas?.nodes;
    if (nodes) {
      for (const node of nodes.values()) {
        if (node.child) stack.push(node.child);
      }
    }
  });

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || typeof current !== 'object' || seen.has(current)) continue;
    seen.add(current);

    // Hidden and disconnected controllers count too: Bases feeds a hidden view no data until it's revealed, so one sitting behind Reading view is just as stale.
    if (isStaleCardViewController(current)) stale.push(current);
    // Mutually exclusive with the above: a stale controller's view is a live
    // object; an unknown-view-type controller's view is null.
    else if (isUnknownViewTypeController(current)) unhealed.push(current);

    const children = (current as ComponentInternals)._children;
    if (Array.isArray(children)) {
      for (const child of children) stack.push(child);
    }
  }

  for (const controller of stale) rebuildStaleController(controller);
  for (const controller of unhealed) healUnknownViewTypeController(controller);
}
