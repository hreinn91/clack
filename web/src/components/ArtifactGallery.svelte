<script lang="ts">
  import type { Artifact } from '../../../shared/protocol';
  import { artifacts, TYPE_LABEL } from '../lib/artifacts.svelte';
  import { diagramLabel, type ChatDiagram } from '../lib/chatDiagrams';
  import { fullDate, modelName, when } from '../lib/format';
  import ArtifactIcon from './ArtifactIcon.svelte';
  import ArtifactThumb from './ArtifactThumb.svelte';

  // The overview in the Artifacts panel: everything the chat made, artifacts
  // and the diagrams and charts drawn in its replies, as cards with a live
  // picture of each, newest first. A card opens it in the panel.
  let { list, diagrams, chatId }: { list: Artifact[]; diagrams: ChatDiagram[]; chatId: string } = $props();

  type Card = { key: string; at: number; artifact?: Artifact; diagram?: ChatDiagram };

  const both = $derived(list.length > 0 && diagrams.length > 0);
  // A filter for something the chat no longer has shows everything instead.
  const filter = $derived(both ? artifacts.filter : 'all');

  const cards = $derived.by(() => {
    const out: Card[] = [];
    if (filter !== 'diagrams') for (const artifact of list) out.push({ key: `a:${artifact.id}`, at: artifact.updated, artifact });
    if (filter !== 'artifacts') for (const diagram of diagrams) out.push({ key: `d:${diagram.key}`, at: diagram.ts ?? 0, diagram });
    // Newest first; a reply's diagrams keep their order.
    return out.sort((a, b) => b.at - a.at);
  });

  const filters = $derived([
    { value: 'all', label: 'All', count: list.length + diagrams.length },
    { value: 'artifacts', label: 'Artifacts', count: list.length },
    { value: 'diagrams', label: 'Diagrams', count: diagrams.length },
  ] as const);

  function open(card: Card) {
    if (card.artifact) artifacts.open(chatId, card.artifact.id);
    else if (card.diagram) artifacts.openDiagram(chatId, card.diagram.key);
  }
</script>

<div class="gallery">
  {#if both}
    <div class="filters" role="radiogroup" aria-label="Show">
      {#each filters as option (option.value)}
        <button role="radio" aria-checked={filter === option.value} onclick={() => (artifacts.filter = option.value)}>
          {option.label}<span class="n">{option.count}</span>
        </button>
      {/each}
    </div>
  {/if}

  {#if cards.length}
    <ul class="cards">
      {#each cards as card (card.key)}
        <li>
          {#if card.artifact}
            {@const a = card.artifact}
            <button class="card" title={`Open ${a.title}`} onclick={() => open(card)}>
              <ArtifactThumb artifact={a} url={artifacts.rawUrl(a, a.versions.at(-1)?.n)} />
              <span class="info">
                <span class="name"><ArtifactIcon type={a.type} size={14} /><span class="title">{a.title}</span></span>
                <span class="meta" title={fullDate(a.updated)}>
                  {TYPE_LABEL[a.type]}{a.versions.length > 1 ? ` · v${a.versions.at(-1)?.n}` : ''} · {when(a.updated)}
                </span>
              </span>
            </button>
          {:else if card.diagram}
            {@const d = card.diagram}
            <button class="card" title={`Open ${diagramLabel(d)}`} onclick={() => open(card)}>
              <ArtifactThumb diagram={d} />
              <span class="info">
                <span class="name">
                  <svg class="sign" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
                    <rect x="1.75" y="2" width="5" height="4" rx="1" /><rect x="9.25" y="10" width="5" height="4" rx="1" /><path d="M4.25 6v3.5a1 1 0 0 0 1 1h4" stroke-linecap="round" />
                  </svg>
                  <span class="title">{diagramLabel(d)}</span>
                </span>
                <span class="meta" title={d.ts ? fullDate(d.ts) : undefined}>
                  {d.title ? `${d.kind} · ` : ''}{d.ts ? when(d.ts) : 'In a reply'}{d.model ? ` · ${modelName(d.model)}` : ''}
                </span>
              </span>
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p class="none">Nothing here yet. Ask the agent for a page, a document, a chart or a diagram.</p>
  {/if}
</div>

<style>
  .gallery {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 12px 12px 24px;
  }

  .filters {
    display: flex;
    gap: 6px;
    margin-bottom: 12px;
  }

  .filters button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: none;
    color: var(--muted);
    font-size: 12.5px;
    font-weight: 600;
  }

  .filters button:hover {
    color: var(--text);
    background: var(--hover);
  }

  .filters button[aria-checked='true'] {
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
    background: var(--accent-soft);
    color: var(--text);
  }

  .n {
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    opacity: 0.75;
  }

  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(190px, 100%), 1fr));
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .card {
    display: flex;
    flex-direction: column;
    width: 100%;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    color: inherit;
    text-align: left;
    transition: border-color 0.12s, box-shadow 0.12s, transform 0.12s;
  }

  .card:hover,
  .card:focus-visible {
    border-color: color-mix(in srgb, var(--accent) 60%, var(--border));
    box-shadow: var(--shadow);
    transform: translateY(-1px);
  }

  .info {
    display: grid;
    gap: 2px;
    padding: 8px 10px 9px;
  }

  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .name :global(svg) {
    flex: none;
    color: var(--muted);
  }

  .title {
    min-width: 0;
    overflow: hidden;
    font-size: 13.5px;
    font-weight: 700;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .meta {
    overflow: hidden;
    color: var(--muted);
    font-size: 11.5px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .none {
    margin: 8px 4px;
    color: var(--muted);
  }
</style>
