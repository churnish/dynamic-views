/**
 * Pinned-aware pane type resolution for file and URL opens, plus Web viewer routing.
 */

import {
  App,
  Keymap,
  PaneType,
  TFile,
  WorkspaceLeaf,
  WorkspaceSplit,
} from 'obsidian';

/**
 * Calculate pane type based on modifier keys and setting.
 * - split/window modifiers take precedence
 * - cmd/ctrl alone inverts the setting
 * - no modifier uses the setting as-is
 */
export function getPaneType(
  event: MouseEvent | KeyboardEvent | null,
  defaultInNewTab: boolean
): PaneType | boolean {
  const modEvent = Keymap.isModEvent(event);
  return modEvent === 'split' || modEvent === 'window'
    ? modEvent
    : modEvent
      ? !defaultInNewTab
      : defaultInNewTab;
}

/** The leaf whose view contains `el`. getLeaf() would create a new leaf when the
 *  current one is pinned, and activeLeaf is deprecated, so match by container. */
export function getOwningLeaf(app: App, el: HTMLElement): WorkspaceLeaf | null {
  let owner: WorkspaceLeaf | null = null;
  app.workspace.iterateAllLeaves((leaf) => {
    if (!owner && leaf.view?.containerEl?.contains(el)) {
      owner = leaf;
    }
  });
  return owner;
}

/** ViewState.pinned is omitted rather than false when a tab is unpinned. */
export function isLeafPinned(leaf: WorkspaceLeaf | null): boolean {
  return leaf?.getViewState().pinned === true;
}

/** Where a file opened from a base should land.
 *  `pane` hands the decision to openLinkText; the other two anchor to the source
 *  base rather than to wherever focus happens to be. */
export type FileOpenTarget =
  | { kind: 'pane'; paneType: PaneType | boolean }
  | { kind: 'sourceGroup' }
  | { kind: 'sourceLeaf' };

/** File opens from a base.
 *
 *  A plain open belongs to the base's own pane, not to the focused one — the
 *  trigger is a ribbon button that never moved focus, so `getLeaf` would target
 *  whichever group the user last touched. Only a pinned source spills into the
 *  counterpart pane, because a pinned tab can be neither replaced nor stacked on
 *  without burying the base. Explicit split/window modifiers always win. */
export function resolveFileOpenTarget(
  event: MouseEvent | KeyboardEvent | null,
  defaultInNewTab: boolean,
  sourceLeaf: WorkspaceLeaf | null
): FileOpenTarget {
  const paneType = getPaneType(event, defaultInNewTab);
  if (paneType === 'split' || paneType === 'window')
    return { kind: 'pane', paneType };
  if (isLeafPinned(sourceLeaf)) return { kind: 'pane', paneType: false };
  // No source to anchor to — let Obsidian resolve it the ordinary way.
  if (!sourceLeaf) return { kind: 'pane', paneType };
  return paneType === true ? { kind: 'sourceGroup' } : { kind: 'sourceLeaf' };
}

/** A leaf's tab group. `children` is absent from the public WorkspaceParent, and
 *  createLeafInParent types its parameter as WorkspaceSplit though a leaf's
 *  parent is a WorkspaceTabs — both are runtime-accurate, types notwithstanding. */
type LeafParent = WorkspaceSplit & { children?: WorkspaceLeaf[] };

/** Open `filePath` at a resolved target, falling back to openLinkText whenever the
 *  source anchor is unusable. */
export async function openFileAtTarget(
  app: App,
  filePath: string,
  target: FileOpenTarget,
  sourceLeaf: WorkspaceLeaf | null
): Promise<void> {
  const file = app.vault.getAbstractFileByPath(filePath);
  if (target.kind === 'pane' || !sourceLeaf || !(file instanceof TFile)) {
    const paneType = target.kind === 'pane' ? target.paneType : false;
    await app.workspace.openLinkText(filePath, '', paneType);
    return;
  }
  if (target.kind === 'sourceLeaf') {
    await sourceLeaf.openFile(file);
    return;
  }
  const parent = sourceLeaf.parent as LeafParent;
  const index = (parent.children?.indexOf(sourceLeaf) ?? -1) + 1;
  const leaf = app.workspace.createLeafInParent(parent, index);
  await leaf.openFile(file);
  await app.workspace.revealLeaf(leaf);
}

/** URL opens: native's isModEvent mapping, with the same pinned downgrade on the
 *  no-modifier case only. */
export function resolveUrlPaneType(
  event: MouseEvent | KeyboardEvent | null,
  sourceLeaf: WorkspaceLeaf | null
): PaneType | boolean {
  const mod = Keymap.isModEvent(event);
  if (mod) return mod === 'split' || mod === 'window' ? mod : 'tab';
  return isLeafPinned(sourceLeaf) ? false : 'tab';
}

/** Web viewer when enabled and set to take external links, system browser
 *  otherwise. Callers gate on isWebUrl. */
export function openUrlInPane(
  app: App,
  url: string,
  paneType: PaneType | boolean,
  ownerWindow: Window
): void {
  const webViewer = app.internalPlugins.getEnabledPluginById('webviewer');
  if (
    webViewer?.options?.openExternalURLs &&
    typeof webViewer.openUrl === 'function'
  ) {
    webViewer.openUrl(url, paneType);
    return;
  }
  // Obsidian's own window.open path ends at shell.openExternal. A system browser
  // has no panes, so paneType is dropped rather than translated.
  ownerWindow.open(url, '');
}
