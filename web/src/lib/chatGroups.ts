/** What a chat's message group needs for it to be compared: see `reuseGroups`. */
export type GroupLike = {
  id: string;
  kind: string;
  name: string;
  provider: string;
  model?: string;
  persona?: unknown;
  ts?: number;
  day?: string;
  items: readonly unknown[];
};

/**
 * A chat's messages are grouped again whenever something is added to it. A
 * group that comes out showing the same as before (the same items, name,
 * agent, persona and day) is given back as the very object it was, so the
 * page leaves that message alone and only the changed ones (usually the
 * last) are drawn again.
 */
export function reuseGroups<G extends GroupLike>(before: readonly G[], after: G[]): G[] {
  if (!before.length) return after;
  const old = new Map(before.map((group) => [group.id, group]));
  return after.map((group) => {
    const was = old.get(group.id);
    return was && sameGroup(was, group) ? was : group;
  });
}

function sameGroup(a: GroupLike, b: GroupLike): boolean {
  return (
    a.kind === b.kind &&
    a.name === b.name &&
    a.provider === b.provider &&
    a.model === b.model &&
    a.persona === b.persona &&
    a.ts === b.ts &&
    a.day === b.day &&
    a.items.length === b.items.length &&
    a.items.every((item, index) => item === b.items[index])
  );
}
