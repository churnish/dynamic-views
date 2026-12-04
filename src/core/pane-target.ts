/**
 * Pinned-aware pane type resolution for file and URL opens, plus Web viewer routing.
 */

import {
  App,
  Keymap,
  OpenViewState,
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

/** Where a file opened by keyboard navigation should land, and whether the base
 *  keeps focus afterwards. */
export interface NavigateOpenPlan {
  target: FileOpenTarget;
  retainFocus: boolean;
}

/** Opens driven by arrow navigation, which differ from a click: the point is to
 *  keep moving through the grid, so the base holds focus whenever the file can go
 *  somewhere else. It only spills into a counterpart tab group whose own tab is
 *  free to be replaced — a pinned one cannot be, so the file falls back to the
 *  base's group and focus follows it, because a base buried behind the file it
 *  just opened has nothing left to navigate. Delegating to openLinkText is not
 *  enough for that case: with a pinned counterpart Obsidian creates a leaf in the
 *  counterpart group rather than the base's, which is the opposite of the fallback. */
export function resolveNavigateOpenPlan(
  app: App,
  sourceLeaf: WorkspaceLeaf | null
): NavigateOpenPlan {
  if (!sourceLeaf)
    return { target: { kind: 'pane', paneType: false }, retainFocus: false };
  const ownGroup = sourceLeaf.parent;
  // Same window and same root: every popout's root is the one shared floating split, so the root alone would count another popout's tabs, while the container alone would count the sidebars (measured in 1.15.1).
  const root = sourceLeaf.getRoot();
  const container = sourceLeaf.getContainer();
  let counterpart: LeafParent | null = null;
  app.workspace.iterateAllLeaves((leaf) => {
    if (
      counterpart ||
      leaf.getRoot() !== root ||
      leaf.getContainer() !== container
    )
      return;
    const group = leaf.parent as LeafParent;
    if (group && group !== ownGroup) counterpart = group;
  });
  if (!counterpart)
    return { target: { kind: 'sourceGroup' }, retainFocus: false };
  const blocked = (counterpart as LeafParent).children?.every((leaf) =>
    isLeafPinned(leaf)
  );
  return blocked
    ? { target: { kind: 'sourceGroup' }, retainFocus: false }
    : { target: { kind: 'pane', paneType: false }, retainFocus: true };
}

/** Open `filePath` at a resolved target, falling back to openLinkText whenever the
 *  source anchor is unusable. */
export async function openFileAtTarget(
  app: App,
  filePath: string,
  target: FileOpenTarget,
  sourceLeaf: WorkspaceLeaf | null,
  openViewState?: OpenViewState
): Promise<void> {
  const file = app.vault.getAbstractFileByPath(filePath);
  if (target.kind === 'pane' || !sourceLeaf || !(file instanceof TFile)) {
    const paneType = target.kind === 'pane' ? target.paneType : false;
    await app.workspace.openLinkText(filePath, '', paneType, openViewState);
    return;
  }
  if (target.kind === 'sourceLeaf') {
    await sourceLeaf.openFile(file, openViewState);
    return;
  }
  const parent = sourceLeaf.parent as LeafParent;
  const index = (parent.children?.indexOf(sourceLeaf) ?? -1) + 1;
  const leaf = app.workspace.createLeafInParent(parent, index);
  // Native new tabs come to the front only while "Always focus new tabs" (`focusNewTab`) is on. createLeafInParent activates its leaf regardless, so activity goes back to the base before the open; without `focus`, which leaves DOM focus on the card (measured), so keyboard navigation keeps going.
  const focusNewTab =
    openViewState?.active !== false && !!app.vault.getConfig('focusNewTab');
  if (!focusNewTab) app.workspace.setActiveLeaf(sourceLeaf);
  await leaf.openFile(file, openViewState);
  // revealLeaf focuses what it reveals, which would undo a background open.
  if (focusNewTab) await app.workspace.revealLeaf(leaf);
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

/** Web viewer when enabled and set to take external links, honoring paneType through its undocumented `openUrl`; window.open otherwise. Callers gate on isWebUrl. */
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
  // window.open reaches Web viewer too when it takes external links (measured, Obsidian 1.15.1), but as a new tab in the last-used window with modifiers ignored, so it serves only as the fallback; with Web viewer off it ends in the system browser, which has no panes for paneType.
  ownerWindow.open(url, '');
}
