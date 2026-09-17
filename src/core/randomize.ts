import { App, Notice, View, BasesEntry, WorkspaceLeaf } from 'obsidian';
import type { TFile } from 'obsidian';
import type { DynamicViewsGridView } from '../bases/grid-view';
import type { DynamicViewsMasonryView } from '../bases/masonry-view';
import { getTopmostVisibleGroupIndex } from '../bases/utils';
import { getLeafProps } from './scroll-preservation';
import { openFileAtTarget, resolveFileOpenTarget } from './pane-target';

type BasesCardView = DynamicViewsGridView | DynamicViewsMasonryView;

const NO_VISIBLE_BASE = 'No visible base';

// Internal Obsidian base-view structure
interface BasesViewWrapper extends View {
  controller?: {
    view?: BasesViewWrapper['basesView'];
  };
  basesView?: {
    type: string;
    data?: {
      data: BasesEntry[];
    };
    onDataUpdated?: () => void;
    isShuffled?: boolean;
    shuffledOrder?: TFile[];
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

/** The base to act on. getMostRecentLeaf() only ever returns a focused leaf, and
 *  the ribbon button does not move focus, so fall back to the first visible base
 *  in workspace order — leftmost in a side-by-side split. */
function findSourceBasesLeaf(app: App): WorkspaceLeaf | null {
  const recent = app.workspace.getMostRecentLeaf();
  if (recent?.view?.getViewType() === 'bases') return recent;

  let visible: WorkspaceLeaf | null = null;
  app.workspace.iterateAllLeaves((leaf) => {
    if (
      !visible &&
      leaf.view?.getViewType() === 'bases' &&
      getLeafProps(leaf).isVisible?.() !== false
    ) {
      visible = leaf;
    }
  });
  return visible;
}

function getBasesViewFromLeaf(
  leaf: WorkspaceLeaf | null
): BasesViewWrapper['basesView'] | null {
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
      if (
        viewInstanceType === 'dynamic-views-grid' ||
        viewInstanceType === 'dynamic-views-masonry'
      ) {
        return wrapper.controller.view;
      }

      // For standard Bases views, construct a wrapper object
      return {
        type: viewInstanceType,
        data: wrapper.controller.view.data,
        onDataUpdated: wrapper.controller.view.onDataUpdated?.bind(
          wrapper.controller.view
        ),
        isShuffled: wrapper.controller.view.isShuffled,
        shuffledOrder: wrapper.controller.view.shuffledOrder,
      };
    }

    // Try basesView property (for dynamic-views plugin custom views)
    if (wrapper.basesView) {
      return wrapper.basesView;
    }
  }

  return null;
}

/**
 * Get the source Bases view — the focused leaf, else the first visible base
 * (works with all Bases views, not just dynamic-views).
 */
export function getActiveBasesView(
  app: App
): BasesViewWrapper['basesView'] | null {
  return getBasesViewFromLeaf(findSourceBasesLeaf(app));
}

/**
 * Get the active Bases view if it's a dynamic-views view (Grid or Masonry)
 */
export function getActiveDynamicViewsBase(app: App): BasesCardView | null {
  const basesView = getActiveBasesView(app);

  if (
    basesView?.type === 'dynamic-views-grid' ||
    basesView?.type === 'dynamic-views-masonry'
  ) {
    return basesView as BasesCardView;
  }

  return null;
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
  const isDynamicView =
    basesView.type === 'dynamic-views-grid' ||
    basesView.type === 'dynamic-views-masonry';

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
