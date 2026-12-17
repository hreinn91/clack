// The commit graph beside the Git history: a lane per line of work, a dot per
// commit, and the lines between them, as IDEs draw `git log --graph`. Commits
// come newest first, each after every commit made on it (git log
// --date-order). This works out where everything goes, row by row; the panel
// only draws it.

export type GraphLine = {
  /** The top half of the row (into the dot) or the bottom half (out of it). */
  half: 'top' | 'bottom';
  /** Lane at the half's start and end. */
  from: number;
  to: number;
  /** Index into the panel's colours. */
  color: number;
};

export type GraphRow = {
  /** The lane the commit's dot is in. */
  lane: number;
  color: number;
  lines: GraphLine[];
  /** Lanes in use on this row, to size it. */
  width: number;
};

type Lane = { sha: string; color: number } | null;

/** Lanes drawn at most; lines past them are left out, and the dot stays in the last one. */
export const MAX_LANES = 12;

export function layoutGraph(commits: readonly { sha: string; parents?: readonly string[] }[]): GraphRow[] {
  const lanes: Lane[] = [];
  let colors = 0;
  const free = () => {
    const at = lanes.indexOf(null);
    return at === -1 ? lanes.length : at;
  };
  const rows: GraphRow[] = [];
  for (const commit of commits) {
    let lane = lanes.findIndex((l) => l?.sha === commit.sha);
    // Not expected by any commit above: the tip of a branch, starting a lane of its own.
    const color = lane === -1 ? colors++ : lanes[lane]!.color;
    if (lane === -1) lane = free();
    const lines: GraphLine[] = [];
    const before = lanes.slice();
    // Into the dot, in the leftmost lane waiting for it: every lane waiting for it (a branch and
    // the one it started from) ends here.
    before.forEach((l, i) => {
      if (l) lines.push({ half: 'top', from: i, to: l.sha === commit.sha ? lane : i, color: l.color });
    });
    before.forEach((l, i) => {
      if (l?.sha === commit.sha) lanes[i] = null;
    });
    // The lanes that just go past carry on.
    before.forEach((l, i) => {
      if (l && l.sha !== commit.sha) lines.push({ half: 'bottom', from: i, to: i, color: l.color });
    });
    // Out of the dot, to each parent. The first carries on in this lane and colour, even when
    // another lane waits for it too: the lanes meet at that commit, so a line of work stays
    // straight. A merge's others join a lane already waiting for them, or start one.
    (commit.parents ?? []).forEach((parent, k) => {
      if (k === 0) {
        lanes[lane] = { sha: parent, color };
        lines.push({ half: 'bottom', from: lane, to: lane, color });
        return;
      }
      const waiting = lanes.findIndex((l) => l?.sha === parent);
      if (waiting !== -1) {
        lines.push({ half: 'bottom', from: lane, to: waiting, color: lanes[waiting]!.color });
        return;
      }
      const at = free();
      const own = colors++;
      lanes[at] = { sha: parent, color: own };
      lines.push({ half: 'bottom', from: lane, to: at, color: own });
    });
    while (lanes.length && lanes.at(-1) === null) lanes.pop();
    const width = Math.max(before.length, lanes.length, lane + 1);
    rows.push({ lane, color, lines, width });
  }
  return rows;
}
