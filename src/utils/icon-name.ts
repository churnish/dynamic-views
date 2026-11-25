/**
 * Lucide icon name validation for the per-card Icon property.
 *
 * `setIcon` appends nothing for a name it cannot resolve, leaving an empty span
 * that still carries its margin — a phantom gap before the title. Every call
 * site therefore builds the span only for a name this module validates.
 */

import { getIcon, getIconIds } from 'obsidian';

const LUCIDE_PREFIX = 'lucide-';

/**
 * Shape of an icon id, used only to decide whether a miss is worth asking
 * `getIcon` about.
 *
 * Not every registered id matches it (plugins register ids such as `BratIcon`), but those are found in the id set first, so no real icon is turned away.
 * Its job is the opposite: keep the alias cache below from accumulating an entry
 * per distinct image path, colour or sentence a vault happens to hold, since the
 * image property funnels all of those through this resolver too.
 */
const ICON_ID_SHAPE = /^[a-z0-9-]{1,40}$/;

/**
 * Names `getIcon` accepted, and names it refused, resolved at most once each.
 *
 * `getIcon` builds and clones an SVG on every call, so it is far too expensive
 * to run per card — but the answer never changes within a session, for the same
 * reason the id set below is built once.
 */
const aliasResults = new Map<string, boolean>();

/**
 * Whether Obsidian can draw `name`, asked of `getIcon` rather than of the id
 * list.
 *
 * `getIconIds()` reports the Lucide keys, the plugin-registered ids and the
 * built-ins, and nothing else. `getIcon` tries all three and then falls back to
 * Obsidian's legacy alias map — `gear`, `trash`, `pencil`, `magnifying-glass`
 * and around forty more — so a name in that map renders perfectly while being
 * absent from every list. This is the only route to it that does not mean
 * hardcoding Obsidian's internals.
 */
function isDrawableIconName(name: string): boolean {
  const cached = aliasResults.get(name);
  if (cached !== undefined) return cached;
  const drawable = getIcon(name) !== null;
  aliasResults.set(name, drawable);
  return drawable;
}

/**
 * Every registered icon id, built once.
 *
 * Never invalidated: a plugin enabled mid-session registers icons this resolver
 * will not see until reload. Accepted rather than worth a cache-busting hook —
 * the alternative is rebuilding the set on every card of every render.
 */
let registeredIconIds: Set<string> | null = null;

function getRegisteredIconIds(): Set<string> {
  registeredIconIds ??= new Set(getIconIds());
  return registeredIconIds;
}

/**
 * The registered icon id `value` names, or null.
 *
 * `getIconIds()` returns Lucide names prefixed (`lucide-mails`) and
 * plugin-registered ones bare, so both the raw value and its prefixed form are
 * tested and the id is returned in whichever form matched — `setIcon` resolves
 * either. Exactly one prefix is ever added, so `lucide-lucide-mails` fails
 * rather than collapsing to `lucide-mails`.
 *
 * A legacy alias is returned as written. `setIcon` resolves it through the same
 * map `getIcon` does, so no translation to the underlying Lucide id is needed —
 * and doing one would mean reading Obsidian's internals rather than asking it.
 */
export function resolveLucideIconName(value: unknown): string | null {
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  const ids = getRegisteredIconIds();
  // Raw first: a plugin-registered id is stored bare, and prefixing it would
  // miss.
  if (ids.has(trimmed)) return trimmed;

  const prefixed = `${LUCIDE_PREFIX}${trimmed}`;
  if (ids.has(prefixed)) return prefixed;

  // Set lookups cover everything the id list knows; only an alias can still be
  // drawable at this point, and only a name shaped like an id can be an alias.
  return ICON_ID_SHAPE.test(trimmed) && isDrawableIconName(trimmed)
    ? trimmed
    : null;
}
