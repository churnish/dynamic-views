/**
 * Per-device persistence for card view group folds.
 *
 * Mirrors native Bases, which stores `bases-group-fold-<basePath>` in localStorage
 * and keys the view name inside: folds survive reopen and restart, and never sync.
 * The prefix is the plugin's own, so a Dynamic Views view and a native view can
 * never read or overwrite each other's record.
 *
 * Renaming a view drops its folds, and renaming back restores them. This is NOT a
 * bug to fix. Keying on the view name is what native does, and native loses them
 * the same way — driven and measured on a native table view: the record held
 * `{"NativeA":["String:md"]}` before the rename and still held it after, orphaned
 * under the old name, while the renamed view reported no folds and rendered
 * expanded. Renaming back finds the orphan, which is why folds reappear.
 *
 * Carrying folds across a rename would need a stable per-view key. The plugin
 * once minted one (`{hash} {viewName}` ids, with rename detection and state
 * migration behind them); it was retired in favour of matching native.
 * Reintroducing an id to save a fold trades that whole mechanism back for a
 * divergence from native — deliberately declined.
 */

import type { App } from 'obsidian';
import { sanitizeString } from '../utils/sanitize';

const KEY_PREFIX = 'dynamic-views-group-fold-';

/**
 * Drop fold records whose `.base` file no longer exists.
 *
 * Matches native, which sweeps its own `bases-group-fold-` keys on
 * `onLayoutReady` and removes each one whose path fails `getFileByPath`. Keys
 * are path-scoped, so a deleted or renamed base leaves one behind forever
 * otherwise.
 *
 * A startup sweep rather than a `delete` listener on purpose: a sync client
 * delivers a rename as delete-then-create, so a delete event cannot be trusted
 * to mean the file is gone. Asking whether the path resolves right now needs no
 * such trust.
 *
 * Reads `localStorage` directly because the documented `loadLocalStorage` pair
 * addresses one key at a time and cannot enumerate.
 */
export function pruneGroupFolds(app: App): void {
  const prefix = `${app.appId}-${KEY_PREFIX}`;
  // Reached through `window` rather than the bare global: the App pair addresses one key at a time and cannot enumerate, which is what a sweep needs. The keys stay vault-scoped — the prefix is built from `app.appId` exactly as `loadLocalStorage` builds it, and native Bases sweeps its own records the same way.
  const store = window.localStorage;
  try {
    for (const key of Object.keys(store)) {
      if (!key.startsWith(prefix)) continue;
      const path = key.slice(prefix.length);
      if (!app.vault.getFileByPath(path)) store.removeItem(key);
    }
  } catch {
    // Storage unavailable — a stale record costs nothing until the next launch
  }
}

/** One record per `.base` file: view name → collapsed group keys. Values stay `unknown` because localStorage content is not ours to trust. */
type GroupFoldRecord = Record<string, unknown>;

/** The file's record, or null when absent or not a plain object. */
function readRecord(app: App, basePath: string): GroupFoldRecord | null {
  // loadLocalStorage is typed `any` — narrow at the boundary before touching it
  const raw = app.loadLocalStorage(KEY_PREFIX + basePath) as unknown;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return null;
  return raw as GroupFoldRecord;
}

/**
 * Collapsed group keys stored for one view, or `[]` when there are none.
 *
 * `basePath` is absent for a ```base code block, which has no `.base` file to key
 * by — native skips fold persistence there too, so the read is a no-op.
 */
export function loadGroupFolds(
  app: App,
  basePath: string | undefined,
  viewName: string | undefined
): string[] {
  if (!basePath || !viewName) return [];
  const folds = readRecord(app, basePath)?.[viewName];
  if (!Array.isArray(folds)) return [];
  return folds.filter((item): item is string => typeof item === 'string');
}

/** Replace one view's collapsed group keys, leaving the file's other views alone. */
export function saveGroupFolds(
  app: App,
  basePath: string | undefined,
  viewName: string | undefined,
  folds: string[]
): void {
  if (!basePath || !viewName) return;
  const key = KEY_PREFIX + basePath;
  const record = readRecord(app, basePath) ?? {};

  if (folds.length === 0) {
    delete record[viewName];
  } else {
    // Control characters survive a group key but corrupt the localStorage round trip
    record[viewName] = folds.map((fold) => sanitizeString(fold));
  }

  // Passing null removes the key, so a file whose every view is unfolded leaves nothing behind
  app.saveLocalStorage(key, Object.keys(record).length > 0 ? record : null);
}
