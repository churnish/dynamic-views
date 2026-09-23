/**
 * Rendering context a Bases view records for the settings schema, which sees only
 * a view type and a config.
 */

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
