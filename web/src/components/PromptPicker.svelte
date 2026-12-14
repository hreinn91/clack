<script lang="ts">
  import { tick } from 'svelte';
  import type { NoteContent, NoteNode } from '../../../shared/protocol';
  import { flatten, parentOf, prompts } from '../lib/notes.svelte';
  import Modal from './Modal.svelte';
  import PlanBrowser from './PlanBrowser.svelte';

  let { chatId, initialTab, onclose, oninsert }: {
    chatId: string;
    initialTab: 'prompts' | 'plans';
    onclose: () => void;
    oninsert: (body: string, plan?: boolean) => string | undefined;
  } = $props();
  let plans = $derived(initialTab === 'plans');

  let query = $state('');
  let selected = $state<NoteNode | null>(null);
  let preview = $state<NoteContent | null>(null);
  let error = $state('');
  let search = $state<HTMLInputElement>();
  let results = $state<HTMLDivElement>();
  let insertButton = $state<HTMLButtonElement>();
  let backButton = $state<HTMLButtonElement>();
  let request = 0;

  const entries = $derived(flatten(prompts.tree));
  const matches = $derived.by(() => {
    const words = query.toLowerCase().trim().split(/\s+/);
    return entries.filter(({ node }) => words.every((word) => node.path.toLowerCase().includes(word)));
  });

  $effect(() => { if (!plans) void prompts.load(); });

  async function choose(node: NoteNode) {
    const seq = ++request;
    selected = node;
    preview = null;
    error = '';
    await tick();
    backButton?.focus();
    try {
      await prompts.flush();
      const content = await prompts.read(node.path);
      if (seq !== request) return;
      preview = content;
      await tick();
      if (document.activeElement === backButton && content.text.trim()) insertButton?.focus();
    } catch (err) {
      if (seq === request) error = err instanceof Error ? err.message : 'The prompt could not be opened.';
    }
  }

  async function back() {
    const path = selected?.path;
    request++;
    selected = null;
    preview = null;
    error = '';
    await tick();
    const previous = results?.querySelector<HTMLButtonElement>(`[data-path="${CSS.escape(path ?? '')}"]`);
    (previous ?? search)?.focus();
  }

  function resultKeys(event: KeyboardEvent) {
    if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'Enter' && event.target === search && matches[0]) {
      event.preventDefault();
      void choose(matches[0].node);
      return;
    }
    const rows = [...(results?.querySelectorAll('button') ?? [])];
    if (!rows.length || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const index = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next = index < 0 && event.key === 'ArrowUp' ? rows.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0) search?.focus();
    else rows[Math.min(next, rows.length - 1)]?.focus();
  }
</script>

<Modal title="Insert a prompt or plan" {onclose} width={580}>
  <header>
    {#if selected}
      <button aria-label="Back to prompts" title="Back to prompts" bind:this={backButton} onclick={back}>
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 4-6 6 6 6M4 10h13"/></svg>
      </button>
    {/if}
    <h2>{selected?.title ?? 'Insert into message'}</h2>
    <button aria-label="Close prompt and plan picker" title="Close" onclick={onclose}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8"/></svg>
    </button>
  </header>

  {#if !selected}
    <div class="tabs">
      <button aria-pressed={!plans} onclick={() => { plans = false; tick().then(() => search?.focus()); }}>Prompts</button>
      <button aria-pressed={plans} onclick={() => plans = true}>Plans</button>
    </div>
  {/if}
  {#if plans}
    <PlanBrowser {chatId} oninsert={(text) => oninsert(text, true)} />
  {:else if selected}
    <div class="location">{['Prompt library', ...selected.path.split('/').slice(0, -1)].join(' / ')}</div>
    {#if preview?.text.trim()}
      <pre class="preview">{preview.text}</pre>
    {:else if preview}
      <p class="notice">This prompt is empty. <a href={prompts.href(selected.path)} onclick={onclose}>Write a prompt</a></p>
    {:else if !error}
      <p class="notice" role="status">Loading prompt…</p>
    {/if}
    {#if error}
      <p class="notice" role="alert">{error}
        {#if !preview}<button class="btn" onclick={() => selected && choose(selected)}>Retry</button>{/if}
      </p>
    {/if}
    <footer>
      <span>You can edit this copy in your message.</span>
      <button class="btn primary" bind:this={insertButton} disabled={!preview?.text.trim()}
        onclick={() => { if (preview) error = oninsert(preview.text) ?? ''; }}>Insert prompt</button>
    </footer>
  {:else}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="browser" onkeydown={resultKeys}>
      <label class="search">
        <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5"/><path d="m13 13 4 4"/></svg>
        <input bind:this={search} bind:value={query} type="search" aria-label="Find a prompt" placeholder="Search by title or parent…" autocomplete="off" />
      </label>
      <div class="results" bind:this={results}>
        {#if prompts.loadError}
          <p class="notice" role="alert">{prompts.loadError} <button class="btn" onclick={() => void prompts.load()}>Retry</button></p>
        {:else if !prompts.loaded}
          <p class="notice" role="status">Loading prompts…</p>
        {:else if !entries.length}
          <p class="notice">Your prompt library is empty. Save instructions you use often, then insert them into any chat.</p>
        {:else if !matches.length}
          <p class="notice" role="status">No prompts match “{query}”.</p>
        {:else}
          {#each matches as { node } (node.path)}
            <button class="result" data-path={node.path} onclick={() => choose(node)}>
              <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 3.5h12a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H9l-4.5 3v-3H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z"/><path d="M6.5 7h7m-7 3h4"/></svg>
              <span><strong>{node.title}</strong>{#if parentOf(node.path)}<small>{parentOf(node.path).split('/').join(' / ')}</small>{/if}</span>
              <span class="arrow" aria-hidden="true">›</span>
            </button>
          {/each}
        {/if}
      </div>
    </div>
    <footer><a href={prompts.href()} onclick={onclose}>Open prompt library</a></footer>
  {/if}
</Modal>

<style>
  .tabs { display: flex; gap: 4px; padding: 0 16px 12px; }
  .tabs button { background: transparent; padding: 5px 12px; border: 0; border-radius: 6px; color: var(--muted); font-weight: 600; }
  .tabs button:hover { background: var(--hover); }
  .tabs button[aria-pressed=true] { color: var(--text); background: var(--accent-soft); }
  header, footer, .result, .search { display: flex; align-items: center; gap: 10px; }
  header { padding: 14px 16px 10px; }
  h2 { flex: 1; margin: 0; min-width: 0; font-size: 19px; line-height: 1.3; overflow-wrap: anywhere; }
  header button { display: grid; place-items: center; flex: none; width: 30px; height: 30px; padding: 0; border: 0; border-radius: 6px; background: none; color: var(--muted); }
  header button:hover { background: var(--hover); color: var(--text); }
  .browser { display: flex; flex-direction: column; min-height: 0; }
  .search { margin: 0 16px 8px; padding: 7px 10px; border: 1px solid var(--border-strong); border-radius: 7px; color: var(--muted); background: var(--sunken); }
  .search:focus-within { border-color: var(--accent); }
  .search input { flex: 1; min-width: 0; padding: 0; border: 0; outline: none; background: transparent; color: var(--text); font: inherit; }
  .results { max-height: min(45dvh, 360px); min-height: 0; overflow-y: auto; padding: 0 8px 8px; }
  .result { width: 100%; padding: 9px 10px; border: 0; border-radius: 6px; background: none; color: var(--text); text-align: left; }
  .result:hover, .result:focus-visible { background: var(--accent-soft); }
  .result svg, .arrow { flex: none; color: var(--muted); }
  .result > span:first-of-type { flex: 1; overflow-wrap: anywhere; }
  .result small { display: block; color: var(--muted); }
  .arrow { font-size: 20px; }
  .location, .notice, footer { color: var(--muted); font-size: 13px; }
  .location { padding: 0 16px 8px; overflow-wrap: anywhere; }
  .preview { margin: 4px 16px 16px; padding: 12px; min-height: 0; max-height: min(45dvh, 360px); overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; border-radius: 6px; background: var(--sunken); font: inherit; }
  .notice { margin: 0; padding: 12px 16px; }
  footer { justify-content: space-between; flex-wrap: wrap; padding: 10px 16px; border-top: 1px solid var(--border); }
  a { color: var(--link); }
  @media (max-width: 520px) { .search input { font-size: 16px; } }
</style>
