<script lang="ts" module>
  /** Diagrams already drawn small, by theme and code, so going back to the overview is instant. */
  const drawn = new Map<string, string>();
  /** Text already fetched, by the version's address (which never changes). */
  const texts = new Map<string, string>();
</script>

<script lang="ts">
  import type { Artifact } from '../../../shared/protocol';
  import type { ChatDiagram } from '../lib/chatDiagrams';
  import { diagramTheme, drawDiagram } from '../lib/diagrams';
  import { renderMarkdown } from '../lib/markdown';
  import ArtifactIcon from './ArtifactIcon.svelte';

  // The small live picture on a card in the Artifacts panel's overview: the
  // diagram drawn small, the page itself scaled down, a document's or code's
  // first lines. Made only once the card scrolls into sight.
  let { artifact, diagram, url = '' }: { artifact?: Artifact; diagram?: ChatDiagram; url?: string } = $props();

  const PICTURES = ['png', 'jpg', 'jpeg', 'gif', 'webp'];
  const type = $derived(artifact?.type ?? 'mermaid');
  const picture = $derived(artifact?.type === 'file' && PICTURES.includes(artifact.ext.toLowerCase()));
  /** Read as text to be shown: a document, code, Mermaid, or a file that is text. */
  const wantsText = $derived(
    !!artifact &&
      (type === 'markdown' || type === 'code' || type === 'mermaid' || (type === 'file' && !picture && /^text\/|json|xml|yaml|csv/.test(artifact.mime))),
  );

  let box = $state<HTMLElement>();
  let seen = $state(false);
  let text = $state<string | null>(null);
  let svg = $state('');
  let failed = $state(false);

  $effect(() => {
    if (!box || seen) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        seen = true;
        observer.disconnect();
      }
    }, { rootMargin: '300px' });
    observer.observe(box);
    return () => observer.disconnect();
  });

  $effect(() => {
    if (!seen || !wantsText || !url) return;
    const known = texts.get(url);
    if (known !== undefined) {
      text = known;
      return;
    }
    let stale = false;
    fetch(url)
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error(String(res.status)))))
      .then((body) => {
        texts.set(url, body);
        if (!stale) text = body;
      })
      .catch(() => {
        if (!stale) failed = true;
      });
    return () => (stale = true);
  });

  /** The Mermaid code to draw: a reply's diagram, or a Mermaid artifact once read. */
  const source = $derived(diagram ? diagram.source : type === 'mermaid' ? text : null);

  $effect(() => {
    const code = source;
    const key = `${diagramTheme()}\n${code}`;
    if (!seen || !code) return;
    const known = drawn.get(key);
    if (known) {
      svg = known;
      return;
    }
    let stale = false;
    drawDiagram(code).then(
      (made) => {
        if (drawn.size > 200) drawn.clear();
        drawn.set(key, made);
        if (!stale) svg = made;
      },
      () => {
        if (!stale) failed = true;
      },
    );
    return () => (stale = true);
  });
</script>

<div class="thumb" class:light={type === 'html'} bind:this={box} aria-hidden="true">
  {#if !seen}
    <!-- Made once it is in sight. -->
  {:else if diagram || type === 'mermaid'}
    {#if svg}
      <!-- Drawn by Mermaid in strict mode and sanitized in drawDiagram, as in the chat. -->
      <div class="drawing">{@html svg}</div>
    {:else if failed}
      <span class="note">Could not be drawn</span>
    {:else}
      <span class="spinner"></span>
    {/if}
  {:else if type === 'html'}
    <!-- The page itself, four times the card's size and scaled down; sandboxed as in the panel, and not to be clicked. -->
    <iframe title="" tabindex="-1" src={url} sandbox="allow-scripts" referrerpolicy="no-referrer" loading="lazy"></iframe>
  {:else if type === 'svg' || picture}
    <img src={url} alt="" loading="lazy" />
  {:else if type === 'markdown' && text !== null}
    <!-- Sanitized by renderMarkdown, as everywhere else. -->
    <div class="doc">{@html renderMarkdown(text.slice(0, 3000))}</div>
  {:else if text !== null}
    <pre>{text.slice(0, 2500)}</pre>
  {:else if wantsText && !failed}
    <span class="spinner"></span>
  {:else}
    <span class="sign"><ArtifactIcon {type} size={34} /></span>
  {/if}
</div>

<style>
  /* The 4:3 box is never stretched by what is in it: everything inside is laid over it. */
  .thumb {
    position: relative;
    display: grid;
    place-items: center;
    aspect-ratio: 4 / 3;
    min-height: 0;
    overflow: hidden;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
    color: var(--muted);
  }

  .thumb.light {
    background: #fff;
  }

  .drawing {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    padding: 10px;
  }

  /* Fitted into the card, whatever size Mermaid drew it at. */
  .drawing :global(svg) {
    width: 100% !important;
    height: 100% !important;
    max-width: 100% !important;
  }

  iframe {
    position: absolute;
    top: 0;
    left: 0;
    width: 400%;
    height: 400%;
    border: 0;
    transform: scale(0.25);
    transform-origin: 0 0;
    pointer-events: none;
  }

  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    padding: 8px;
    object-fit: contain;
  }

  .doc {
    position: absolute;
    top: 0;
    left: 0;
    width: 200%;
    padding: 18px 22px;
    color: var(--text);
    font-size: 14px;
    transform: scale(0.5);
    transform-origin: 0 0;
    pointer-events: none;
  }

  pre {
    position: absolute;
    inset: 0;
    margin: 0;
    padding: 10px;
    overflow: hidden;
    color: var(--text);
    font: 9.5px/1.4 var(--mono);
    white-space: pre;
    opacity: 0.85;
  }

  .note {
    font-size: 12px;
  }

  .sign {
    opacity: 0.7;
  }
</style>
