/**
 * Rendering context a Bases view records against its config, for readers that
 * see only that config: the settings schema, handed a view type and a config
 * and nothing else, and the next view's repairConfig(), which reads the layout
 * the view last rendered as to carry minimumColumns across a layout switch.
 */

import type { ViewKind } from '../types';

/**
 * Whether the view a config belongs to last rendered inside an embed.
 *
 * `getBasesViewOptions` is handed only a view type and a config — no element,
 * leaf or container — so it cannot see for itself whether the view being
 * configured is embedded. The render can, and leaves the answer here for it.
 *
 * Keyed on the config object, which is unique per view AND per rendering context:
 * an embed parses its own query rather than sharing the standalone one, so the
 * same base open in a note and in a tab yields two distinct config objects.
 * Verified live — the embedded view's config was not identical to the standalone
 * view's. That is what makes this a per-context answer rather than a race.
 *
 * WeakMap so a closed view's config does not pin the entry.
 */
const embeddedByConfig = new WeakMap<object, boolean>();

/** Record where a view rendered. Called from the render path, which knows. */
export function recordConfigEmbedded(
  config: object | null | undefined,
  isEmbedded: boolean
): void {
  if (config) embeddedByConfig.set(config, isEmbedded);
}

/** Whether this config's view last rendered in an embed. False when unseen — a setting hides only on positive evidence. */
export function isConfigEmbedded(config: object | null | undefined): boolean {
  return !!config && embeddedByConfig.get(config) === true;
}

/**
 * Which Dynamic Views layout (Grid or Masonry) a config's view last rendered as.
 *
 * Bases swaps a view's `type` in place on a layout switch and keeps the same config object, so this is the only way to tell, after the swap, what the view was showing a moment ago — read by `getBasesViewOptions` (the settings menu redraws before the new view exists) and by the new view's own `repairConfig()` (to carry over `minimumColumns`).
 *
 * WeakMap so a closed view's config does not pin the entry.
 */
const kindByConfig = new WeakMap<object, ViewKind>();

/** Record which layout a config's view just rendered as. Called from repairConfig(), after its patch is applied. */
export function recordConfigKind(
  config: object | null | undefined,
  kind: ViewKind
): void {
  if (config) kindByConfig.set(config, kind);
}

/** The layout this config's view last rendered as, or undefined when unseen. */
export function lastRenderedKind(
  config: object | null | undefined
): ViewKind | undefined {
  return config ? kindByConfig.get(config) : undefined;
}
