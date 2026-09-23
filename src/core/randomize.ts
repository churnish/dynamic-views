import { App, Notice, View, BasesEntry, WorkspaceLeaf } from 'obsidian';
import type { DynamicViewsGridView } from '../bases/grid-view';
import type { DynamicViewsMasonryView } from '../bases/masonry-view';
import { getTopmostVisibleGroupIndex } from '../bases/utils';
import { getLeafProps } from './scroll-preservation';
import { openFileAtTarget, resolveFileOpenTarget } from './pane-target';
import { isCardViewType } from '../constants';

type BasesCardView = DynamicViewsGridView | DynamicViewsMasonryView;

const NO_VISIBLE_BASE = 'No visible base';

/** What the commands read off a Bases view instance, core's and this plugin's alike. */
interface BasesViewInstance {
  type: string;
  data?: {
    data: BasesEntry[];
  };
  onDataUpdated?: () => void;
}

// Internal Obsidian base-view structure
interface BasesViewWrapper extends View {
  controller?: {
    view?: BasesViewInstance;
  };
}

/**
 * Fisher-Yates shuffle algorithm
 * Shuffles array in place and returns it
 */
export function shuffleArray<T>(array: T[]): T[] {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

/** The file openRandomFile last sent somewhere. A base's query can return `.base`
 *  files, and opening one turns the receiving pane into a Bases leaf — usually the
 *  focused one, since the counterpart pane is where the user was already working.
 *  findSourceBasesLeaf would then pick the command's own output as the base to act
 *  on, and the next press would silently sample a query the user never chose.
 *  Matching on the path rather than the leaf because the receiving leaf is resolved
 *  inside Obsidian's openLinkText and never handed back. */
let lastOpenedPath: string | null = null;

/** Whether this leaf is showing the file the command itself just opened. */
function isOwnOutput(leaf: WorkspaceLeaf): boolean {
  // Structural read rather than a FileView instanceof: a Bases leaf carries the
  // `.base` path on `view.file` without the base View type declaring it.
  const view = leaf.view as View & { file?: { path?: string } };
  return lastOpenedPath !== null && view?.file?.path === lastOpenedPath;
}

/** The base to act on. getMostRecentLeaf() only ever returns a focused leaf, and
 *  the ribbon button does not move focus, so fall back to the first visible base
 *  in workspace order — leftmost in a side-by-side split. A base the command itself
 *  put there is skipped in both passes, but only while another candidate exists:
 *  with nothing else to act on it is still a perfectly good base, and refusing it
 *  would raise "No visible base" over a view sitting in plain sight. */
function findSourceBasesLeaf(app: App): WorkspaceLeaf | null {
  const recent = app.workspace.getMostRecentLeaf();
  if (recent?.view?.getViewType() === 'bases' && !isOwnOutput(recent))
    return recent;

  let visible: WorkspaceLeaf | null = null;
  let ownOutput: WorkspaceLeaf | null = null;
  app.workspace.iterateAllLeaves((leaf) => {
    if (
      visible ||
      leaf.view?.getViewType() !== 'bases' ||
      getLeafProps(leaf).isVisible?.() === false
    )
      return;
    if (isOwnOutput(leaf)) {
      ownOutput ??= leaf;
      return;
    }
    visible = leaf;
  });
  return visible ?? ownOutput;
}

function getBasesViewFromLeaf(
  leaf: WorkspaceLeaf | null
): BasesViewInstance | null {
  if (!leaf) return null;

  const view = leaf.view;
  const viewType = view.getViewType();

  if (viewType === 'bases') {
    const wrapper = view as BasesViewWrapper;

    // Check controller.view.data.data (standard Bases views)
    if (
      wrapper.controller?.view?.data?.data &&
      Array.isArray(wrapper.controller.view.data.data)
    ) {
      const viewInstanceType = wrapper.controller.view.type || 'unknown';

      // For dynamic-views custom views, return the actual view instance
      // This ensures property modifications (isShuffled, shuffledOrder) persist
      if (isCardViewType(viewInstanceType)) {
        return wrapper.controller.view;
      }

      // For standard Bases views, construct a wrapper object
      return {
        type: viewInstanceType,
        data: wrapper.controller.view.data,
        onDataUpdated: wrapper.controller.view.onDataUpdated?.bind(
          wrapper.controller.view
        ),
      };
    }
  }

  return null;
}

/**
 * Get the source Bases view — the focused leaf, else the first visible base
 * (works with all Bases views, not just dynamic-views).
 */
export function getActiveBasesView(app: App): BasesViewInstance | null {
  return getBasesViewFromLeaf(findSourceBasesLeaf(app));
}

/**
 * Open a random file from the source Bases view's query result — the focused
 * leaf, else the first visible base.
 */
export async function openRandomFile(
  app: App,
  event: MouseEvent | null,
  defaultInNewTab: boolean
): Promise<void> {
  const sourceLeaf = findSourceBasesLeaf(app);
  const basesView = getBasesViewFromLeaf(sourceLeaf);

  if (!basesView) {
    new Notice(NO_VISIBLE_BASE);
    return;
  }

  const entries = basesView.data?.data;

  if (!entries || entries.length === 0) {
    return;
  }

  const randomIndex = Math.floor(Math.random() * entries.length);
  const randomEntry = entries[randomIndex];

  if (!randomEntry.file) {
    return;
  }

  const filePath = randomEntry.file.path;
  const target = resolveFileOpenTarget(event, defaultInNewTab, sourceLeaf);
  lastOpenedPath = filePath;
  await openFileAtTarget(app, filePath, target, sourceLeaf);
}

/**
 * Toggle shuffle state on the active Bases view
 */
export function toggleShuffleActiveView(app: App): void {
  const basesView = getActiveBasesView(app);

  if (!basesView) {
    new Notice(NO_VISIBLE_BASE);
    return;
  }

  // Check if this is a dynamic-views Bases view (which supports persistent shuffle state)
  const isDynamicView = isCardViewType(basesView.type);

  if (isDynamicView) {
    // Always reshuffle — original sort restores on view reopen
    const dynamicView = basesView as BasesCardView;
    const entries = basesView.data?.data;
    if (entries && entries.length > 0) {
      // Files, not paths: Obsidian mutates TFile.path in place on rename, so a
      // path list would drop the renamed card to the end of the shuffle and
      // hand its slot to whatever different file takes the vacated path.
      const files = entries.map((e) => e.file);
      dynamicView.isShuffled = true;
      dynamicView.shuffledOrder = shuffleArray([...files]);

      // Capture the scroll target before the re-render wipes the DOM. Group index
      // survives a shuffle — processGroups reorders only within each group.
      const scrollEl = dynamicView.viewScrollEl;
      const container = scrollEl?.querySelector<HTMLElement>('.dynamic-views');
      dynamicView.pendingShuffleScroll = {
        groupIndex:
          scrollEl && container
            ? getTopmostVisibleGroupIndex(scrollEl, container)
            : null,
      };
    }

    // Skip cover image fade-in during shuffle (not a fresh load).
    // The view's scrollEl lives in the correct document (main or popout).
    // Target workspace-leaf-content which survives re-render (inner DOM is destroyed).
    // The view removes this class at render completion (see grid-view/masonry-view).
    const leafContent = dynamicView.viewScrollEl?.closest(
      '.workspace-leaf-content'
    );
    leafContent?.classList.add('skip-cover-fade');

    if (dynamicView.onDataUpdated) {
      dynamicView.onDataUpdated();
    }
  } else {
    // For other Bases views, shuffle the data array once
    const entries = basesView.data?.data;
    if (entries && entries.length > 0) {
      shuffleArray(entries);

      // Trigger re-render if method exists
      if (basesView.onDataUpdated) {
        basesView.onDataUpdated();
      }
    }
  }
}
