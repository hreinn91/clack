<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { PlanCard, PlanItem } from '../../../shared/protocol';
  import { api } from '../lib/api';
  import { authorName, dayLabel, fullDate } from '../lib/format';
  import { planText } from '../lib/planText';
  import { app } from '../lib/state.svelte';
  import ChatPlan from './ChatPlan.svelte';
  import Modal from './Modal.svelte';
  import ProviderMark from './ProviderMark.svelte';

  // Both views allow naming a plan. Deletion is confined to the sidebar.
  let { chatId, oninsert, onclose }: {
    chatId: string;
    oninsert: (body: string) => string | undefined;
    onclose?: () => void;
  } = $props();

  let cards = $state.raw<PlanCard[]>();
  let query = $state('');
  let written = $state(true);
  let local = $state(false);
  let selected = $state('');
  const current = $derived(cards?.find(card => card.id === selected));
  let preview = $state.raw<PlanItem>();
  let renaming = $state('');
  let name = $state('');
  let nameInput = $state<HTMLInputElement>();
  let saving = $state(false);
  let renameError = $state('');
  let removing = $state<PlanCard>();
  let deleting = $state(false);
  let deleteError = $state('');
  let loadError = $state('');
  let error = $state('');
  let retry = $state(0);
  let search = $state<HTMLInputElement>();
  let results = $state<HTMLDivElement>();
  let backButton = $state<HTMLButtonElement>();
  let insertButton = $state<HTMLButtonElement>();

  const author = (card: PlanCard) => authorName(card.model, undefined, card.provider);
  const destination = $derived(app.chatFor(chatId)?.meta?.title);
  const scope = $derived((cards ?? []).filter(card => !local || card.chatId === chatId));
  const proposals = $derived(scope.filter(card => card.written).length);
  const matches = $derived.by(() => {
    const words = query.toLowerCase().trim().split(/\s+/);
    return scope.filter(card => {
      if (card.written !== written) return false;
      const text = [card.title, card.excerpt, card.folder, card.chatTitle, card.provider, author(card)].join(' ').toLowerCase();
      return words.every(word => text.includes(word));
    });
  });

  // Changing a filter can hide the card and its inline form.
  $effect(() => {
    if (renaming && !selected && !matches.some(card => card.id === renaming)) renaming = '';
  });

  // Observe only while visible. Late responses cannot overwrite newer cards.
  $effect(() => {
    app.plansRevision;
    retry;
    let cancelled = false;
    api<PlanCard[]>('/api/plans').then(list => {
      if (cancelled) return;
      cards = list;
      loadError = '';
      if (renaming && !list.some(card => card.id === renaming)) {
        renaming = '';
        error = 'This plan was deleted.';
      }
      if (selected && !list.some(card => card.id === selected)) {
        selected = '';
        error = 'This plan was deleted.';
      }
    }).catch(err => { if (!cancelled) loadError = err.message; });
    return () => { cancelled = true; };
  });

  const version = $derived(current?.updated);
  $effect(() => {
    const id = selected;
    version;
    preview = undefined;
    if (!id) return;
    let cancelled = false;
    error = '';
    api<PlanItem>(`/api/plans/${id}`).then(async plan => {
      if (cancelled) return;
      preview = plan;
      await tick();
      if (document.activeElement === backButton) insertButton?.focus({ preventScroll: true });
    }).catch(err => { if (!cancelled) error = err.message; });
    return () => { cancelled = true; };
  });

  onMount(() => {
    if (matchMedia('(pointer: fine)').matches) search?.focus();
  });

  async function choose(card: PlanCard) {
    renaming = '';
    selected = card.id;
    await tick();
    backButton?.focus();
  }

  async function back() {
    const id = selected;
    selected = '';
    error = '';
    await tick();
    (results?.querySelector<HTMLButtonElement>(`[data-card="${id}"]`) ?? search)?.focus();
  }

  function keys(event: KeyboardEvent) {
    if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'Escape' && renaming) {
      event.preventDefault();
      event.stopPropagation();
      if (!saving) void finishRename();
      return;
    }
    if (event.key === 'F2' && !renaming) {
      const card = current ?? matches.find(item => item.id === (event.target as HTMLElement).dataset.card);
      if (card) {
        event.preventDefault();
        void startRename(card);
      }
      return;
    }
    if (event.key === 'Escape' && (selected || onclose)) {
      event.stopPropagation();
      if (selected) void back();
      else onclose?.();
      return;
    }
    if (event.key === 'Enter' && event.target === search && matches[0]) {
      event.preventDefault();
      void choose(matches[0]);
      return;
    }
    if (!['ArrowUp', 'ArrowDown'].includes(event.key) || !results) return;
    const rows = [...results.querySelectorAll<HTMLButtonElement>('[data-card]')];
    const index = rows.indexOf(event.target as HTMLButtonElement);
    if (index < 0 && event.target !== search) return;
    event.preventDefault();
    const next = index < 0 && event.key === 'ArrowUp' ? rows.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1);
    (rows[Math.min(next, rows.length - 1)] ?? search)?.focus();
  }

  async function startRename(card: PlanCard) {
    renaming = card.id;
    name = card.title;
    renameError = '';
    await tick();
    nameInput?.focus();
    nameInput?.select();
  }

  async function finishRename() {
    const id = renaming;
    renaming = '';
    await tick();
    (backButton ?? results?.querySelector<HTMLButtonElement>(`[data-card="${id}"]`) ?? search)?.focus();
  }

  async function rename(event: SubmitEvent) {
    event.preventDefault();
    if (!name.trim() || saving || !renaming) return;
    const id = renaming;
    saving = true;
    renameError = '';
    try {
      const saved = await api<PlanCard>(`/api/plans/${id}`, { title: name.trim() }, 'PATCH');
      // Progress may have changed while the name was being saved.
      cards = cards?.map(card => card.id === id ? { ...card, title: saved.title, renamed: true } : card);
      if (renaming === id) await finishRename();
    } catch (err) {
      renameError = err instanceof Error ? err.message : 'Could not rename the plan.';
    } finally {
      saving = false;
    }
  }

  async function remove(card: PlanCard) {
    deleting = true;
    try {
      await api(`/api/plans/${card.id}`, undefined, 'DELETE');
      cards = cards?.filter(item => item.id !== card.id);
      selected = '';
      error = '';
      removing = undefined;
      await tick();
      search?.focus();
    } catch (err) {
      deleteError = err instanceof Error ? err.message : 'Could not delete the plan.';
    } finally {
      deleting = false;
    }
  }
</script>

{#snippet actions(card: PlanCard)}
  <div class="actions">
    <button class="icon-btn" aria-label={`Rename ${card.title}`} title="Rename plan (F2)" disabled={saving} onclick={() => startRename(card)}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M10.5 2.5l3 3-7.5 7.5H3v-3zM9 4l3 3" />
      </svg>
    </button>
    {#if onclose}
      <button class="icon-btn trash" aria-label={`Delete ${card.title}`} title="Delete from Plans"
        onclick={() => { deleteError = ''; removing = card; }}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 5h14M7 5V3h6v2M5 5l1 12h8l1-12M8.5 8v6m3-6v6" />
        </svg>
      </button>
    {/if}
  </div>
{/snippet}

{#snippet nameForm()}
  <form class="card rename" onsubmit={rename}>
    <label>
      <input bind:this={nameInput} bind:value={name} maxlength="120" aria-label="Plan name" placeholder="Plan name" autocomplete="off" disabled={saving} />
    </label>
    <small>Changes the name in Plans for everyone. The original text stays the same.</small>
    {#if renameError}<small role="alert">{renameError}</small>{/if}
    <div>
      <button type="button" class="btn ghost" disabled={saving} onclick={finishRename}>Cancel</button>
      <button type="submit" class="btn primary" disabled={saving || !name.trim()}>{saving ? 'Saving…' : 'Save name'}</button>
    </div>
  </form>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (keyboard navigation for the controls inside) -->
<section class="library" class:panel={!!onclose} aria-label="Saved plans" onkeydown={keys}>
  {#if onclose}
    <header>
      <h2>Plans</h2>
      <button class="icon-btn" aria-label="Close plans" title="Close plans" onclick={onclose}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="m3 3 10 10M13 3 3 13"/></svg>
      </button>
    </header>
  {/if}
  {#if loadError}
    <p class="notice" role="alert">{loadError} <button class="btn" onclick={() => retry++}>Retry</button></p>
  {/if}
  {#if current}
    {#if renaming === current.id}
      {@render nameForm()}
    {:else}
      {@const label = current.renamed ? current.title : current.chatTitle ?? current.folder ?? author(current)}
      <div class="detail">
        <button class="back" bind:this={backButton} onclick={back}>← All plans</button>
        <span class="source" title={label}>{label}</span>
        {@render actions(current)}
      </div>
    {/if}
    <div class="preview">
      <div class="meta">
        <ProviderMark provider={current.provider} /> {author(current)} · {fullDate(current.updated)}
        {#if current.folder}<span>{current.folder}</span>{/if}
      </div>
      {#if preview}
        <ChatPlan plan={preview} saved />
      {:else if !error}
        <p role="status">Loading plan…</p>
      {/if}
    </div>
    {#if error}<p class="notice" role="alert">{error}</p>{/if}
    <footer>
      <span>{#if destination && onclose}<strong>Into {destination}</strong>{/if}Edit the copy and add instructions before sending.</span>
      <button class="btn primary" bind:this={insertButton} disabled={!preview || !!renaming}
        onclick={() => { if (preview) error = oninsert(planText(preview)) ?? ''; }}>Insert plan</button>
    </footer>
  {:else}
    <div class="filters">
      <label>
        <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5"/><path d="m13 13 4 4"/></svg>
        <input bind:this={search} bind:value={query} type="search" aria-label="Find a plan" placeholder="Search plans, chats, folders or models…" autocomplete="off" />
      </label>
      <div class="choices">
        <button aria-pressed={written} onclick={() => written = true}>Written <small>{proposals}</small></button>
        <button aria-pressed={!written} onclick={() => written = false}>Checklists <small>{scope.length - proposals}</small></button>
        <select aria-label="Filter by chat" bind:value={local}>
          <option value={false}>All chats</option>
          <option value={true}>This chat</option>
        </select>
      </div>
    </div>
    {#if error}<p class="notice" role="status">{error}</p>{/if}
    <div class="cards" bind:this={results}>
      {#if !cards}
        {#if !loadError}<p class="notice" role="status">Loading plans…</p>{/if}
      {:else if !matches.length}
        <p class="notice" role="status">
          {#if query.trim()}No matches in {written ? 'written plans' : 'checklists'}.
          {:else if local && !scope.length}No plans in this chat yet. Choose All chats to see other plans.
          {:else if written}No written plans yet. Choose <strong>Plan only</strong> in a chat and ask the model to propose a plan.
          {:else}When a model shares a progress checklist, it will appear here.{/if}
        </p>
      {/if}
      {#each matches as card (card.id)}
        <article>
          {#if renaming === card.id}
            {@render nameForm()}
          {:else}
            <button class="card" data-card={card.id} onclick={() => choose(card)}>
              <span class="top">
                <span class="model"><ProviderMark provider={card.provider} /> {author(card)}</span>
                <span title={fullDate(card.updated)}>{dayLabel(card.updated)}</span>
              </span>
              <strong>{card.title}</strong>
              {#if card.excerpt}<span class="excerpt">{card.excerpt}</span>{/if}
              <span class="bottom">
                <span class="source" title={[card.folder, card.chatTitle].filter(Boolean).join(' / ')}>
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M2 2.5h12v9H7l-4 3v-3H2z"/></svg>
                  {card.chatId === chatId ? 'This chat' : card.chatTitle ?? card.folder ?? 'Earlier chat'}
                </span>
                {#if card.total}<span class="count">{card.completed}/{card.total} done</span>{/if}
              </span>
            </button>
            {@render actions(card)}
          {/if}
        </article>
      {/each}
    </div>
  {/if}
</section>

{#if removing}
  <Modal title="Delete plan" onclose={() => { if (!deleting) removing = undefined; }}>
    <div class="confirm">
      <h2>Delete “{removing.title}” from Plans?</h2>
      <p>This removes the saved plan for everyone on this server. The original conversation and copies in messages stay intact.</p>
      {#if deleteError}<p role="alert">{deleteError}</p>{/if}
      <div>
        <button class="btn" data-autofocus disabled={deleting} onclick={() => removing = undefined}>Cancel</button>
        <button class="btn delete" disabled={deleting} onclick={() => removing && remove(removing)}>Delete plan</button>
      </div>
    </div>
  </Modal>
{/if}

<style>
  .library {
    display: flex; flex-direction: column; min-height: 0; min-width: 0;
    height: min(60dvh, 550px); color: var(--text);
  }
  .panel { height: auto; background: var(--bg); }
  header, .choices, label, .detail, .top, .bottom, footer, .confirm div {
    display: flex; align-items: center; gap: 8px;
  }
  header {
    justify-content: space-between; min-height: 50px; background: var(--surface);
    padding: calc(6px + env(safe-area-inset-top)) 8px 6px 16px; border-bottom: 1px solid var(--border);
  }
  h2 { font-size: 16px; margin: 0; }
  .filters { padding: 0 16px 10px; }
  .panel .filters { padding: 14px 12px 10px; }
  label { padding: 7px 10px; border: 1px solid var(--border-strong); border-radius: 7px; color: var(--muted); background: var(--sunken); }
  label:focus-within { border-color: var(--accent); }
  input { flex: 1; min-width: 0; padding: 0; border: 0; outline: none; background: transparent; color: var(--text); font: inherit; }
  .choices { margin-top: 10px; gap: 4px; flex-wrap: wrap; }
  .choices button, .back, select { font-size: 13px; font-weight: 600; padding: 5px 7px; color: var(--muted); border: 0; background: none; border-radius: 6px; }
  .choices button:hover, .back:hover, select:hover { background: var(--hover); }
  .choices button[aria-pressed=true] { color: var(--text); background: var(--accent-soft); }
  small { font-variant-numeric: tabular-nums; margin-left: 2px; font-size: 12px; }
  select { margin-left: auto; padding: 5px 2px; cursor: pointer; color: var(--text); }
  option { background: var(--surface); }
  .cards, .preview { flex: 1; min-height: 0; padding: 2px 16px 16px; overflow: auto; overscroll-behavior: contain; }
  .panel .cards { padding: 2px 12px 16px; display: grid; align-content: start; grid-template-columns: repeat(auto-fill, minmax(min(258px, 100%), 1fr)); gap: 10px; }
  article { position: relative; min-width: 0; }
  .library:not(.panel) article + article { margin-top: 8px; }
  .card {
    display: flex; flex-direction: column; align-items: stretch; gap: 6px; width: 100%; height: 100%;
    padding: 13px; text-align: left; background: var(--surface); border-radius: 10px;
    color: var(--text); border: 1px solid var(--border); overflow-wrap: anywhere;
  }
  .card:hover, .card:focus-visible { border-color: var(--accent); box-shadow: 0 2px 6px var(--accent-soft); }
  .top, .bottom, .meta { color: var(--muted); font-size: 12px; }
  .top { gap: 10px; padding-right: 26px; flex-wrap: wrap; }
  .panel .top { padding-right: 56px; }
  .model { display: inline-flex; gap: 4px; align-items: center; font-weight: 700; color: var(--text); }
  .model :global(svg), .meta :global(svg) { color: var(--accent); }
  .source svg, .meta :global(svg) { vertical-align: -2px; margin-right: 2px; }
  .card strong, .excerpt { display: -webkit-box; -webkit-box-orient: vertical; line-clamp: 2; -webkit-line-clamp: 2; overflow: hidden; }
  .card strong { font-size: 16px; line-height: 1.3; }
  .excerpt { font-size: 13px; line-height: 1.45; color: var(--muted); }
  .bottom { justify-content: space-between; margin-top: auto; padding-top: 5px; }
  .source { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .count { flex: none; font-variant-numeric: tabular-nums; }
  .actions { display: flex; flex: none; }
  .actions button { color: var(--muted); width: 30px; height: 30px; }
  article .actions { position: absolute; right: 6px; top: 6px; }
  .actions button:hover { color: var(--text); }
  .actions .trash:hover { color: var(--danger); background: var(--danger-soft); }
  .rename { height: auto; gap: 10px; border-color: var(--accent); }
  .rename small { line-height: 1.4; color: var(--muted); }
  .rename [role=alert] { color: var(--danger); }
  .rename div { display: flex; gap: 6px; justify-content: flex-end; }
  .library > .rename { margin: 0 12px 8px; width: auto; }
  .detail { padding: 0 12px 8px 9px; color: var(--muted); font-size: 13px; }
  .panel .detail { padding-top: 8px; }
  .detail .source { flex: 1; text-align: right; }
  .back { flex: none; color: var(--text); }
  .meta { margin-bottom: 14px; line-height: 1.6; overflow-wrap: anywhere; }
  .meta span { display: block; font-family: var(--mono); }
  .notice { margin: 0; padding: 16px; color: var(--muted); font-size: 14px; line-height: 1.5; overflow-wrap: anywhere; }
  [role=alert] { color: var(--danger); }
  footer { padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); border-top: 1px solid var(--border); }
  footer span { flex: 1; min-width: 0; color: var(--muted); font-size: 13px; line-height: 1.4; }
  footer strong { display: block; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .confirm { padding: 20px; overflow-wrap: anywhere; }
  .confirm div { justify-content: flex-end; }
  .confirm p { font-size: 14px; line-height: 1.5; }
  .delete, .delete:hover:not(:disabled) { background: var(--danger-soft); color: var(--danger); border-color: var(--danger); }
  @media (max-width: 520px) { input { font-size: 16px; } }
</style>
