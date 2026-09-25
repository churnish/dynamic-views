import { App, MenuItem, TFile, TFolder } from 'obsidian';
import type { ResolvedSettings } from '../types';

/**
 * Notebook Navigator API interface (v2.0.0)
 * Minimal type definition for the methods we use.
 * Navigation methods ready the view but do NOT expand a collapsed sidebar — see revealNotebookNavigatorLeaf.
 */
interface NotebookNavigatorAPI {
  navigation: {
    reveal(file: TFile): Promise<boolean>;
    navigateToFolder(folder: TFolder): Promise<boolean>;
    navigateToTag(tag: string): Promise<boolean>;
  };
  menus: {
    registerFolderMenu(
      callback: (context: {
        addItem: (cb: (item: MenuItem) => void) => void;
        folder: TFolder;
      }) => void
    ): () => void;
  };
}

export function getNotebookNavigatorAPI(app: App): NotebookNavigatorAPI | null {
  const plugin = app.plugins?.plugins?.['notebook-navigator'];
  const api = (plugin as unknown as { api?: NotebookNavigatorAPI } | undefined)
    ?.api;
  return api ?? null;
}

/**
 * Get current revealInNotebookNavigator setting from plugin
 * Reads dynamically so setting changes take effect immediately
 */
function getCurrentSetting(
  app: App
): ResolvedSettings['revealInNotebookNavigator'] | null {
  const plugin = app.plugins?.plugins?.['dynamic-views'] as
    | { persistenceManager?: { getPluginSettings(): ResolvedSettings } }
    | undefined;
  return (
    plugin?.persistenceManager?.getPluginSettings()
      ?.revealInNotebookNavigator ?? null
  );
}

/**
 * Check if NN should handle based on setting and element type
 * Reads setting dynamically so changes take effect immediately
 */
export function shouldUseNotebookNavigator(
  app: App,
  type: 'file' | 'folder' | 'tag'
): boolean {
  const setting = getCurrentSetting(app);
  if (!setting || setting === 'disable') return false;
  if (setting === 'all') return true;
  if (setting === 'files-folders' && (type === 'file' || type === 'folder')) {
    return true;
  }
  if (setting === 'tags' && type === 'tag') return true;
  return false;
}

const NOTEBOOK_NAVIGATOR_VIEW_TYPE = 'notebook-navigator';

/** Expand the sidebar holding Notebook Navigator, then run the navigation.
 *  The API readies its view but leaves a collapsed sidebar collapsed, so a tag or path
 *  press navigated a pane nobody could see and read as a dead click (#447). Revealing
 *  first also loads the view when Obsidian has left it deferred. */
async function revealThenNavigate(
  app: App,
  navigate: () => Promise<boolean>
): Promise<void> {
  const leaf = app.workspace.getLeavesOfType(NOTEBOOK_NAVIGATOR_VIEW_TYPE)[0];
  if (leaf) await app.workspace.revealLeaf(leaf);
  await navigate();
}

export function revealFileInNotebookNavigator(app: App, file: TFile): boolean {
  const api = getNotebookNavigatorAPI(app);
  if (!api) return false;
  void revealThenNavigate(app, () => api.navigation.reveal(file));
  return true;
}

export function navigateToFolderInNotebookNavigator(
  app: App,
  folder: TFolder
): boolean {
  const api = getNotebookNavigatorAPI(app);
  if (!api) return false;
  void revealThenNavigate(app, () => api.navigation.navigateToFolder(folder));
  return true;
}

export function navigateToTagInNotebookNavigator(
  app: App,
  tag: string
): boolean {
  const api = getNotebookNavigatorAPI(app);
  if (!api) return false;
  void revealThenNavigate(app, () => api.navigation.navigateToTag(tag));
  return true;
}

/** Open a tag the way every tag press does: in Notebook Navigator when the setting routes tags there and the plugin answers, otherwise as a `tag:` global search. */
export function openTagSearch(app: App, tag: string): void {
  if (
    shouldUseNotebookNavigator(app, 'tag') &&
    navigateToTagInNotebookNavigator(app, tag)
  ) {
    return;
  }
  const searchPlugin = app.internalPlugins.plugins['global-search'];
  if (searchPlugin?.instance?.openGlobalSearch) {
    searchPlugin.instance.openGlobalSearch('tag:' + tag);
  }
}
