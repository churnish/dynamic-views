/**
 * Tests for rebuildStaleCardViews (src/bases/stale-card-views.ts).
 *
 * Fake QueryControllers record call order and the `view` value visible at
 * empty()/update() time, so the swap's ordering guarantee — getEphemeralState,
 * then removeChild, then view nulled, then the container emptied, then
 * update, then setEphemeralState — is verified rather than assumed.
 * Current-module views are built with Object.create(CardViewShared.prototype),
 * the same pattern card-view-shared.test.ts uses; stale views are plain
 * objects carrying only `type` and `queryController`, which is all a previous
 * module's view needs to look like to the walk.
 */

import { describe, it, expect, vi } from 'vitest';
import { App } from 'obsidian';
import { CardViewShared } from '../../src/bases/card-view-shared';
import { GRID_VIEW_TYPE, MASONRY_VIEW_TYPE } from '../../src/constants';
import { rebuildStaleCardViews } from '../../src/bases/stale-card-views';

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

interface CallLog {
  order: string[];
  /** `view` as seen by empty()/update() at call time — proves nulling happened first. */
  viewAtEmptyTime: unknown;
  viewAtUpdateTime: unknown;
}

function freshLog(): CallLog {
  return {
    order: [],
    viewAtEmptyTime: undefined,
    viewAtUpdateTime: undefined,
  };
}

interface ControllerOptions {
  /** Value getEphemeralState hands back on success. */
  ephemeralState?: unknown;
  throwOnGetEphemeralState?: boolean;
  throwOnRemoveChild?: boolean;
  throwOnUpdate?: boolean;
  /** update() leaves `view` null, simulating a fresh view that failed to mount. */
  leaveViewNull?: boolean;
}

/** A fake QueryController. Every member logs to `log.order`; empty() and
 *  update() also record the `view` value they observe, through a closure
 *  over this same object, so a test can confirm nulling happened before
 *  either ran without needing a property accessor trick. */
function makeController(
  view: unknown,
  log: CallLog,
  options: ControllerOptions = {}
) {
  const controller = {
    view,
    viewContainerEl: {
      empty: vi.fn(() => {
        log.order.push('empty');
        log.viewAtEmptyTime = controller.view;
      }),
    },
    removeChild: vi.fn(() => {
      log.order.push('removeChild');
      if (options.throwOnRemoveChild) throw new Error('removeChild failed');
    }),
    update: vi.fn(() => {
      log.order.push('update');
      log.viewAtUpdateTime = controller.view;
      if (options.throwOnUpdate) throw new Error('update failed');
      // Simulate the factory mounting a fresh view, unless the test wants the "construction silently failed" case.
      if (!options.leaveViewNull) controller.view = { rebuilt: true };
    }),
    getEphemeralState: vi.fn(() => {
      log.order.push('getEphemeralState');
      if (options.throwOnGetEphemeralState) {
        throw new Error('getEphemeralState failed');
      }
      return options.ephemeralState;
    }),
    setEphemeralState: vi.fn(() => {
      log.order.push('setEphemeralState');
    }),
  };
  return controller;
}

/** A stale controller: `view` is a plain object carrying only `type` and
 *  `queryController`, matching a previous module's Grid or Masonry view
 *  rather than the current one. */
function buildStaleController(
  type: string,
  log: CallLog,
  ephemeralState?: unknown,
  options: ControllerOptions = {}
) {
  const view: { type: string; queryController?: unknown } = { type };
  const controller = makeController(view, log, { ephemeralState, ...options });
  view.queryController = controller;
  return { controller, view };
}

/** An App whose leaves are exactly the fakes passed in. */
function makeApp(leaves: unknown[]): App {
  const app = new App();
  app.workspace.iterateAllLeaves = vi.fn((callback) => {
    leaves.forEach((leaf) => callback(leaf));
  });
  return app;
}

// ---------------------------------------------------------------------------
// Identifying stale controllers
// ---------------------------------------------------------------------------

describe('rebuildStaleCardViews', () => {
  describe('identifying stale controllers', () => {
    it('rebuilds stale Grid and Masonry controllers found in one leaf tree, in the documented order', () => {
      const gridLog = freshLog();
      const masonryLog = freshLog();
      const { controller: gridController, view: gridOldView } =
        buildStaleController(GRID_VIEW_TYPE, gridLog, { scroll: 'grid-state' });
      const { controller: masonryController, view: masonryOldView } =
        buildStaleController(MASONRY_VIEW_TYPE, masonryLog, {
          scroll: 'masonry-state',
        });
      const root = { _children: [gridController, masonryController] };
      const app = makeApp([{ view: root }]);

      rebuildStaleCardViews(app);

      expect(gridLog.order).toEqual([
        'getEphemeralState',
        'removeChild',
        'empty',
        'update',
        'setEphemeralState',
      ]);
      expect(gridController.removeChild).toHaveBeenCalledWith(gridOldView);
      expect(gridLog.viewAtEmptyTime).toBeNull();
      expect(gridLog.viewAtUpdateTime).toBeNull();
      expect(gridController.setEphemeralState).toHaveBeenCalledWith({
        scroll: 'grid-state',
      });

      expect(masonryLog.order).toEqual([
        'getEphemeralState',
        'removeChild',
        'empty',
        'update',
        'setEphemeralState',
      ]);
      expect(masonryController.removeChild).toHaveBeenCalledWith(
        masonryOldView
      );
      expect(masonryController.setEphemeralState).toHaveBeenCalledWith({
        scroll: 'masonry-state',
      });
    });

    it('leaves a controller whose view is already a CardViewShared instance untouched', () => {
      const log = freshLog();
      const view = Object.assign(Object.create(CardViewShared.prototype), {
        type: GRID_VIEW_TYPE,
      }) as { type: string; queryController?: unknown };
      const controller = makeController(view, log);
      view.queryController = controller;
      const app = makeApp([{ view: { _children: [controller] } }]);

      rebuildStaleCardViews(app);

      expect(controller.getEphemeralState).not.toHaveBeenCalled();
      expect(controller.removeChild).not.toHaveBeenCalled();
      expect(controller.update).not.toHaveBeenCalled();
      expect(controller.viewContainerEl.empty).not.toHaveBeenCalled();
    });

    it('leaves a controller whose view type is not Grid or Masonry untouched', () => {
      const log = freshLog();
      const { controller } = buildStaleController('table', log);
      const app = makeApp([{ view: { _children: [controller] } }]);

      rebuildStaleCardViews(app);

      expect(controller.update).not.toHaveBeenCalled();
    });

    it('leaves a component whose view.queryController points at a different object untouched', () => {
      const log = freshLog();
      const view = { type: GRID_VIEW_TYPE, queryController: {} };
      const controller = makeController(view, log);
      const app = makeApp([{ view: { _children: [controller] } }]);

      rebuildStaleCardViews(app);

      expect(controller.update).not.toHaveBeenCalled();
    });

    it('leaves a controller with an undefined view untouched', () => {
      const log = freshLog();
      const controller = makeController(undefined, log);
      const app = makeApp([{ view: { _children: [controller] } }]);

      rebuildStaleCardViews(app);

      expect(controller.update).not.toHaveBeenCalled();
    });

    it('rebuilds a stale controller reachable only through a canvas node child', () => {
      const log = freshLog();
      const { controller } = buildStaleController(GRID_VIEW_TYPE, log);
      // Canvas nodes sit outside the Component tree, so this is the only path to the controller — see the file header for the measured 0-of-1 miss that motivates walking it separately.
      const canvasView = {
        canvas: { nodes: new Map([['node-1', { child: controller }]]) },
      };
      const app = makeApp([{ view: canvasView }]);

      rebuildStaleCardViews(app);

      expect(controller.update).toHaveBeenCalledTimes(1);
    });

    it('terminates on a cycle in _children and rebuilds the reachable controller once', () => {
      const log = freshLog();
      const { controller } = buildStaleController(GRID_VIEW_TYPE, log);
      const nodeA: { _children: unknown[] } = { _children: [] };
      const nodeB = { _children: [controller, nodeA] };
      nodeA._children.push(nodeB); // nodeA -> nodeB -> nodeA, a genuine cycle
      const app = makeApp([{ view: nodeA }]);

      rebuildStaleCardViews(app);

      expect(controller.update).toHaveBeenCalledTimes(1);
    });
  });

  // -------------------------------------------------------------------------
  // Error isolation during the swap
  // -------------------------------------------------------------------------

  describe('error isolation during the swap', () => {
    it('still rebuilds when getEphemeralState throws, skipping setEphemeralState', () => {
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const log = freshLog();
      const { controller } = buildStaleController(
        GRID_VIEW_TYPE,
        log,
        undefined,
        {
          throwOnGetEphemeralState: true,
        }
      );
      const app = makeApp([{ view: { _children: [controller] } }]);

      rebuildStaleCardViews(app);

      expect(controller.update).toHaveBeenCalledTimes(1);
      expect(controller.setEphemeralState).not.toHaveBeenCalled();
      expect(consoleError).toHaveBeenCalled();
      consoleError.mockRestore();
    });

    it('still rebuilds when removeChild throws', () => {
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const log = freshLog();
      const { controller } = buildStaleController(
        GRID_VIEW_TYPE,
        log,
        undefined,
        {
          throwOnRemoveChild: true,
        }
      );
      const app = makeApp([{ view: { _children: [controller] } }]);

      rebuildStaleCardViews(app);

      expect(log.viewAtEmptyTime).toBeNull();
      expect(log.viewAtUpdateTime).toBeNull();
      expect(controller.update).toHaveBeenCalledTimes(1);
      expect(consoleError).toHaveBeenCalled();
      consoleError.mockRestore();
    });

    it("rebuilds a second controller even when the first one's update throws, logging once", () => {
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const log1 = freshLog();
      const log2 = freshLog();
      const { controller: c1 } = buildStaleController(
        GRID_VIEW_TYPE,
        log1,
        undefined,
        { throwOnUpdate: true }
      );
      const { controller: c2 } = buildStaleController(MASONRY_VIEW_TYPE, log2, {
        scroll: 'ok',
      });
      const root = { _children: [c1, c2] };
      const app = makeApp([{ view: root }]);

      rebuildStaleCardViews(app);

      expect(c1.update).toHaveBeenCalledTimes(1);
      expect(c1.setEphemeralState).not.toHaveBeenCalled();
      expect(c2.update).toHaveBeenCalledTimes(1);
      expect(c2.setEphemeralState).toHaveBeenCalledWith({ scroll: 'ok' });
      expect(consoleError).toHaveBeenCalledTimes(1);
      consoleError.mockRestore();
    });

    it('skips setEphemeralState when update leaves view null', () => {
      const log = freshLog();
      const { controller } = buildStaleController(
        GRID_VIEW_TYPE,
        log,
        { scroll: 'x' },
        { leaveViewNull: true }
      );
      const app = makeApp([{ view: { _children: [controller] } }]);

      rebuildStaleCardViews(app);

      expect(controller.update).toHaveBeenCalledTimes(1);
      expect(controller.setEphemeralState).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Healing controllers stuck on Bases' "Unknown view type" error
  // -------------------------------------------------------------------------

  describe('healing controllers stuck on Unknown view type', () => {
    /** A controller in the broken state a base opened while Dynamic Views was
     *  unregistered leaves behind: `view` null, `error: 'view'`, and
     *  `getViewConfig()` answering with the raw view record — the same lookup
     *  Bases' own update() uses internally to decide what to (re)construct. */
    function buildUnknownViewTypeController(
      type: unknown,
      options: { getViewConfigThrows?: boolean } = {}
    ) {
      const controller = {
        view: null as unknown,
        error: 'view' as string | null,
        clearError: vi.fn(() => {
          controller.error = null;
        }),
        update: vi.fn(),
        getViewConfig: vi.fn(() => {
          if (options.getViewConfigThrows) {
            throw new Error('getViewConfig failed');
          }
          return { type };
        }),
      };
      return controller;
    }

    it('heals a controller whose config names a Dynamic Views type', () => {
      const controller = buildUnknownViewTypeController(GRID_VIEW_TYPE);
      const app = makeApp([{ view: { _children: [controller] } }]);

      rebuildStaleCardViews(app);

      expect(controller.clearError).toHaveBeenCalledTimes(1);
      expect(controller.update).toHaveBeenCalledTimes(1);
      expect(controller.error).toBeNull();
    });

    it('leaves a controller whose config names an unrelated view type untouched', () => {
      const controller = buildUnknownViewTypeController('table');
      const app = makeApp([{ view: { _children: [controller] } }]);

      rebuildStaleCardViews(app);

      expect(controller.clearError).not.toHaveBeenCalled();
      expect(controller.update).not.toHaveBeenCalled();
    });

    it('leaves a controller with a different error code untouched', () => {
      const controller = buildUnknownViewTypeController(GRID_VIEW_TYPE);
      controller.error = 'query';
      const app = makeApp([{ view: { _children: [controller] } }]);

      rebuildStaleCardViews(app);

      expect(controller.clearError).not.toHaveBeenCalled();
    });

    // Mutual exclusivity with the stale-controller path: a controller with a
    // live view is that path's concern, even if error happens to be set too.
    it('leaves a controller with a live view untouched', () => {
      const controller = buildUnknownViewTypeController(GRID_VIEW_TYPE);
      controller.view = { type: GRID_VIEW_TYPE, queryController: controller };
      const app = makeApp([{ view: { _children: [controller] } }]);

      rebuildStaleCardViews(app);

      expect(controller.clearError).not.toHaveBeenCalled();
    });

    it('does not throw and leaves the controller unhealed when getViewConfig itself throws', () => {
      const controller = buildUnknownViewTypeController(GRID_VIEW_TYPE, {
        getViewConfigThrows: true,
      });
      const app = makeApp([{ view: { _children: [controller] } }]);

      expect(() => rebuildStaleCardViews(app)).not.toThrow();
      expect(controller.clearError).not.toHaveBeenCalled();
    });

    it('logs and continues when the heal itself throws', () => {
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const controller = buildUnknownViewTypeController(GRID_VIEW_TYPE);
      controller.update.mockImplementation(() => {
        throw new Error('update failed');
      });
      const app = makeApp([{ view: { _children: [controller] } }]);

      expect(() => rebuildStaleCardViews(app)).not.toThrow();
      expect(consoleError).toHaveBeenCalled();
      consoleError.mockRestore();
    });

    it('heals an unknown-view-type controller in the same pass as rebuilding a stale one', () => {
      const log = freshLog();
      const { controller: staleController } = buildStaleController(
        GRID_VIEW_TYPE,
        log
      );
      const unhealedController =
        buildUnknownViewTypeController(MASONRY_VIEW_TYPE);
      const root = { _children: [staleController, unhealedController] };
      const app = makeApp([{ view: root }]);

      rebuildStaleCardViews(app);

      expect(staleController.update).toHaveBeenCalledTimes(1);
      expect(unhealedController.clearError).toHaveBeenCalledTimes(1);
      expect(unhealedController.update).toHaveBeenCalledTimes(1);
    });
  });
});
