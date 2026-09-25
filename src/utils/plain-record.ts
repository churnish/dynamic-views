/**
 * Whether `value` is a plain object whose keys can be read and deleted. Stored data — data.json, localStorage — is not ours to trust: a string or array where an object belongs must not reach `Object.keys()` or `delete`, since deleting an index of a string primitive throws in strict mode.
 */
export function isPlainRecord(
  value: unknown
): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
