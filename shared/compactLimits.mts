// A chat's own auto-compact limit: where its agent compacts the conversation
// on its own (Claude Code's auto-compact window, Codex's auto compact token
// limit). These are the rules for picking one, shared by the page and the server.

/** The smallest limit a chat can have: Claude Code ignores anything below it. */
export const MIN_COMPACT_LIMIT = 100_000;
/** The largest: no model holds more. */
export const MAX_COMPACT_LIMIT = 10_000_000;

const LADDER = [100_000, 150_000, 200_000, 300_000, 400_000, 600_000, 800_000];

/**
 * The sizes offered to pick from: up to five, each smaller than the model's
 * whole window (one as big as the window is what the agent does anyway).
 * Without a window known, the larger ones.
 */
export function compactPresets(window?: number): number[] {
  return LADDER.filter((size) => !window || size < window).slice(-5);
}

/**
 * A size as typed: "350k", "350000", "350,000", "1.5M", or "350" for 350k
 * (no one means 350 tokens). Undefined when it is not a size, or out of range.
 */
export function parseCompactLimit(text: string): number | undefined {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([km])?\s*(?:tokens?)?\s*$/i.exec(text.replace(/[,_\s](?=\d)/g, ''));
  if (!match) return undefined;
  const number = Number(match[1]);
  const unit = match[2]?.toLowerCase();
  const tokens = Math.round(unit === 'm' ? number * 1_000_000 : unit === 'k' || number < 10_000 ? number * 1_000 : number);
  return tokens >= MIN_COMPACT_LIMIT && tokens <= MAX_COMPACT_LIMIT ? tokens : undefined;
}
