/** Text from the same paragraph or code block can span several inline nodes.
 * A folded tool result has just one origin, the label it will open beneath. */
export type TextBlock<T> = { text: string; origins: { node: T; at: number }[] };

function position<T>(block: TextBlock<T>, index: number, end: boolean) {
  let low = 0;
  let high = block.origins.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    const at = block.origins[mid]!.at;
    if (end ? at < index : at <= index) low = mid;
    else high = mid - 1;
  }
  const { node, at } = block.origins[low]!;
  return { node, offset: index - at };
}

/** Search in reading order without concatenating every tool result into one
 * large string on each keystroke. A match never crosses a block boundary. */
export function* matchBlocks<T>(blocks: Iterable<TextBlock<T>>, query: string, caseSensitive: boolean) {
  if (!query.trim()) return;
  const source = query.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  const regex = new RegExp(source, caseSensitive ? 'gu' : 'giu');
  for (const block of blocks) {
    const text = block.text;
    for (let found = regex.exec(text); found; found = regex.exec(text)) {
      const start = found.index;
      const end = start + found[0].length;
      yield {
        from: position(block, start, false),
        to: position(block, end, true),
        before: text.slice(Math.max(0, start - 48), start).replace(/\s+/g, ' ').trimStart(),
        text: found[0].replace(/\s+/g, ' '),
        after: text.slice(end, end + 72).replace(/\s+/g, ' ').trimEnd(),
      };
    }
  }
}
