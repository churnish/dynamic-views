/**
 * Per-device persistence for card view group folds.
 *
 * Mirrors native Bases, which stores `bases-group-fold-<basePath>` in localStorage
 * and keys the view name inside: folds survive reopen and restart, and never sync.
 * The prefix is the plugin's own, so a Dynamic Views view and a native view can
 * never read or overwrite each other's record.
 */

import type { App } from 'obsidian';
import { sanitizeString } from '../utils/sanitize';

const KEY_PREFIX = 'dynamic-views-group-fold-';

/** One record per `.base` file: view name → collapsed group keys. Values stay `unknown` because localStorage content is not ours to trust. */
type GroupFoldRecord = Record<string, unknown>;

/** The file's record, or null when absent or not a plain object. */
function readRecord(app: App, basePath: string): GroupFoldRecord | null {
  // loadLocalStorage is typed `any` — narrow at the boundary before touching it
  const raw = app.loadLocalStorage(KEY_PREFIX + basePath) as unknown;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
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
