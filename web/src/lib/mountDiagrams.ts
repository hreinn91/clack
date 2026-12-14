import { mount, unmount } from 'svelte';
import Diagram from '../components/Diagram.svelte';

/**
 * Turns each ```mermaid block rendered inside `root` into a drawn diagram.
 * The block's <pre> stays where it is (the page's own markup still owns it)
 * and the diagram goes inside it. Returns what takes them down again.
 */
export function mountDiagrams(root: HTMLElement, streaming = false): () => void {
  const cleanups: (() => void)[] = [];
  for (const code of root.querySelectorAll<HTMLElement>('pre > code.language-mermaid')) {
    const pre = code.parentElement!;
    const source = code.textContent ?? '';
    pre.classList.add('diagram-host');
    pre.replaceChildren();
    const diagram = mount(Diagram, { target: pre, props: { source, streaming } });
    cleanups.push(() => {
      void unmount(diagram);
      // When only the streaming flag changes, Svelte keeps the same Markdown DOM.
      // Leave the code block available to the next mount.
      if (root.contains(pre)) {
        pre.classList.remove('diagram-host');
        pre.replaceChildren(code);
      }
    });
  }
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}
