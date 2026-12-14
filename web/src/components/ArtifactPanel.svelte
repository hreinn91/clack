<script lang="ts">
  import { tick } from 'svelte';
  import { artifacts, TYPE_LABEL } from '../lib/artifacts.svelte';
  import { diagramLabel, diagramsIn, showInChat } from '../lib/chatDiagrams';
  import { fullDate, modelName, when } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import ArtifactGallery from './ArtifactGallery.svelte';
  import ArtifactIcon from './ArtifactIcon.svelte';
  import ArtifactToolbar from './ArtifactToolbar.svelte';
  import ArtifactView from './ArtifactView.svelte';
  import Diagram from './Diagram.svelte';

  // The open chat's artifacts and the diagrams and charts drawn in its
  // replies, on the left where the sidebar is (one or the other, never both):
  // an overview of them all as cards, or one of them, with a way back.

  // The chat it was opened for, on whichever side that chat is.
  const chat = $derived(app.chatFor(artifacts.panelChat) ?? app.left);
  const chatId = $derived(chat.id ?? '');
  const list = $derived(artifacts.forChat(chatId));
  const diagrams = $derived(diagramsIn(chat.items));
  const total = $derived(list.length + diagrams.length);
  const artifact = $derived(
    artifacts.current && artifacts.current.chatId === chatId.toLowerCase() ? artifacts.find(artifacts.current.chatId, artifacts.current.id) : undefined,
  );
  const diagram = $derived(artifacts.diagram ? diagrams.find((d) => d.key === artifacts.diagram) : undefined);
  /** What the panel shows; the overview whenever what was picked is gone. */
  const showing = $derived(artifacts.overview ? 'overview' : diagram ? 'diagram' : artifact ? 'artifact' : 'overview');
  const heading = $derived(list.length && diagrams.length ? 'Artifacts and diagrams' : diagrams.length ? 'Diagrams' : 'Artifacts');

  /** Shows the diagram in the conversation. On a phone the panel covers the chat, so it closes first. */
  async function toChat() {
    if (!diagram) return;
    const target = diagram;
    if (matchMedia('(max-width: 820px)').matches) {
      artifacts.closePanel();
      await tick();
    }
    showInChat(target, chatId);
  }
</script>

<aside class="panel" aria-label={heading}>
  <header>
    {#if showing === 'overview'}
      <h2 class="heading">{heading}{#if total}<span class="count">{total}</span>{/if}</h2>
    {:else}
      <button class="back" title={`Back to all of this chat's ${heading.toLowerCase()}`} onclick={() => artifacts.showOverview(chatId)}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">
          <rect x="2" y="2" width="5" height="5" rx="1" /><rect x="9" y="2" width="5" height="5" rx="1" /><rect x="2" y="9" width="5" height="5" rx="1" /><rect x="9" y="9" width="5" height="5" rx="1" />
        </svg>
        All<span class="count">{total}</span>
      </button>
      <span class="current">
        {#if showing === 'diagram' && diagram}
          <span class="title">{diagramLabel(diagram)}</span>
          <span class="kind">{diagram.title ? diagram.kind : 'In a reply'}</span>
        {:else if artifact}
          <ArtifactIcon type={artifact.type} size={16} />
          <span class="title">{artifact.title}</span>
          <span class="kind">{TYPE_LABEL[artifact.type]}</span>
        {/if}
      </span>
    {/if}
    <button class="icon-btn" aria-label="Close the artifacts and show the chats" title="Show the chats instead" onclick={() => artifacts.closePanel()}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" />
      </svg>
    </button>
  </header>

  {#if showing === 'overview'}
    <ArtifactGallery {list} {diagrams} {chatId} />
  {:else if showing === 'diagram' && diagram}
    <div class="bar">
      <span class="about" title={diagram.ts ? fullDate(diagram.ts) : undefined}>
        Drawn in a reply{diagram.ts ? `, ${when(diagram.ts)}` : ''}{diagram.model ? ` · ${modelName(diagram.model)}` : ''}
      </span>
      <button class="btn ghost" title="Scroll the chat to this diagram" onclick={toChat}>Show in chat</button>
    </div>
    <div class="drawing">
      <!-- The same diagram as in the chat, with its tools: click to zoom, Code, Copy image, PNG and SVG. -->
      {#key diagram.source}<Diagram source={diagram.source} />{/key}
    </div>
  {:else if artifact}
    <!-- The version picked is kept with the artifact being shown; none means the latest, which follows the agent's changes. -->
    <ArtifactToolbar
      {artifact}
      bind:version={() => artifacts.current?.version ?? null, (v) => artifacts.current && (artifacts.current.version = v)}
    />
    <ArtifactView {artifact} version={artifacts.current?.version ?? null} mode={artifacts.mode} />
  {/if}
</aside>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--bg);
    color: var(--text);
  }

  header {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 50px;
    padding: 6px 8px 6px 12px;
    padding-top: calc(6px + env(safe-area-inset-top));
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }

  .heading {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-width: 0;
    margin: 0;
    font-size: 15px;
    font-weight: 800;
  }

  .back {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: none;
    color: inherit;
    font-size: 13px;
    font-weight: 600;
  }

  .back:hover {
    background: var(--hover);
  }

  .current {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .title {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    font-weight: 800;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .kind {
    flex: none;
    color: var(--muted);
    font-size: 12px;
  }

  .count {
    flex: none;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--sunken);
    font-size: 11.5px;
    font-weight: 700;
    line-height: 17px;
  }

  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px 6px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }

  .about {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--muted);
    font-size: 12.5px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .drawing {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 16px;
  }
</style>
