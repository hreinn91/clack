/**
 * A list fetched again from the server, matched against the one already shown:
 * entries that did not change are kept as the very objects they were, so the
 * page leaves their rows alone, and when nothing changed at all the list shown
 * is given back as it is. `key` names an entry (a chat's id, a folder's path).
 */
export function reconcile<T>(shown: readonly T[], fresh: T[], key: (entry: T) => string): T[] {
  const old = new Map(shown.map((entry) => [key(entry), entry]));
  let changed = shown.length !== fresh.length;
  const next = fresh.map((entry, index) => {
    const was = old.get(key(entry));
    if (was !== undefined && sameValue(was, entry)) {
      if (shown[index] !== was) changed = true;
      return was;
    }
    changed = true;
    return entry;
  });
  return changed ? next : (shown as T[]);
}

/** The same JSON-like value: equal numbers, strings and booleans, and objects and arrays holding the same. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((value, index) => sameValue(value, b[index]));
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left).filter((name) => left[name] !== undefined);
  if (keys.length !== Object.keys(right).filter((name) => right[name] !== undefined).length) return false;
  return keys.every((name) => Object.hasOwn(right, name) && sameValue(left[name], right[name]));
}
