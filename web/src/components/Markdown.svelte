<script lang="ts">
  import { flushSync, untrack } from 'svelte';
  import { renderMarkdown } from '../lib/markdown';
  import { mountDiagrams } from '../lib/mountDiagrams';

  // `streaming`: a reply still arriving, so diagrams wait until it is whole.
  // `arriving`: the text is still growing (a plan being written), and drawn as `streaming` is.
  // `typed`: a message someone sent: HTML in it shows as typed, and @mentions are buttons (lib/markdown.ts).
  let { text, streaming = false, arriving = false, typed = false }: { text: string; streaming?: boolean; arriving?: boolean; typed?: boolean } = $props();

  /**
   * While the text is still arriving it is drawn about 30 times a second, with
   * the latest text, rather than once for every piece. Each drawing renders the
   * whole text and the page around it, so when that gets slow the drawings
   * spread out further (up to 150 ms apart), leaving the page time for
   * everything else. Any other text is drawn straight away.
   */
  const throttled = $derived(streaming || arriving);
  const GAP = 33;
  let shown = $state(untrack(() => text));
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** When the last drawing was, and how long it took, in milliseconds. */
  let last = 0;
  let cost = 0;

  function draw() {
    frame = 0;
    const start = performance.now();
    shown = text;
    flushSync();
    last = performance.now();
    cost = last - start;
  }

  $effect(() => {
    const next = text;
    if (next === untrack(() => shown)) return;
    // Drawn straight from `text`; kept in step, so drawing starts from the latest if it starts arriving.
    if (!throttled) {
      shown = next;
      return;
    }
    if (frame || timer) return;
    const wait = last + Math.max(GAP, Math.min(150, cost * 3)) - performance.now();
    if (wait <= 0) {
      frame = requestAnimationFrame(draw);
      return;
    }
    timer = setTimeout(() => {
      timer = undefined;
      frame = requestAnimationFrame(draw);
    }, wait);
  });

  $effect(() => () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  });

  /** Only the first text drawn is remembered: later ones are a text still changing, whose versions are not shown again. */
  let drawn = false;
  const html = $derived.by(() => {
    const source = throttled ? shown : text;
    const remember = !drawn && !throttled;
    drawn = true;
    return renderMarkdown(source, { remember, typed });
  });
  let body = $state<HTMLElement>();

  // ```mermaid blocks become diagrams.
  $effect(() => {
    void html;
    if (body && html.includes('language-mermaid')) return mountDiagrams(body, streaming);
  });
</script>

<!-- Sanitized in renderMarkdown before it reaches the page. -->
<div class="md" bind:this={body}>{@html html}</div>

<style>
  .md {
    overflow-wrap: anywhere;
  }

  .md :global(> :first-child) {
    margin-top: 0;
  }

  .md :global(> :last-child) {
    margin-bottom: 0;
  }

  .md :global(p),
  .md :global(ul),
  .md :global(ol),
  .md :global(pre),
  .md :global(table),
  /* A ```mermaid block, which holds a drawn diagram instead of code. */
  .md :global(pre.diagram-host) {
    padding: 0;
    border: 0;
    background: none;
    overflow: visible;
  }

  .md :global(blockquote) {
    margin: 0 0 0.75em;
  }

  .md :global(h1),
  .md :global(h2),
  .md :global(h3),
  .md :global(h4) {
    margin: 1.1em 0 0.4em;
    font-size: 1.05em;
    font-weight: 900;
    line-height: 1.3;
  }

  .md :global(h1) {
    font-size: 1.25em;
  }

  .md :global(h2) {
    font-size: 1.15em;
  }

  .md :global(ul),
  .md :global(ol) {
    padding-left: 1.4em;
  }

  .md :global(li + li) {
    margin-top: 0.2em;
  }

  .md :global(a) {
    color: var(--link);
    text-decoration: none;
  }

  .md :global(a:hover) {
    text-decoration: underline;
  }

  .md :global(strong) {
    font-weight: 700;
  }

  .md :global(code) {
    padding: 0.1em 0.3em;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--sunken);
    color: var(--code);
    font: 0.8em var(--mono);
  }

  .md :global(pre) {
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--sunken);
    overflow-x: auto;
  }

  .md :global(pre code) {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font-size: 12.5px;
    line-height: 1.5;
  }

  .md :global(blockquote) {
    padding-left: 12px;
    border-left: 3px solid var(--border);
    color: var(--muted);
  }

  .md :global(table) {
    display: block;
    max-width: 100%;
    overflow-x: auto;
    border-collapse: collapse;
    font-size: 0.93em;
  }

  .md :global(th),
  .md :global(td) {
    padding: 5px 10px;
    border: 1px solid var(--border);
    text-align: left;
  }

  .md :global(hr) {
    border: 0;
    border-top: 1px solid var(--border);
    margin: 1em 0;
  }
</style>
