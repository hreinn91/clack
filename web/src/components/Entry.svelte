<script lang="ts">
  import type { Item } from '../../../shared/protocol';
  import { isImagePath, isOutside, splitAttachments } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import { chatFiles } from '../lib/chatFiles.svelte';
  import Markdown from './Markdown.svelte';
  import ToolCard from './ToolCard.svelte';
  import ArtifactCard from './ArtifactCard.svelte';
  import ChildChatsCard from './ChildChatsCard.svelte';
  import ChildReports from './ChildReports.svelte';
  import PictureViewer from './PictureViewer.svelte';
  import { isArtifactTool } from '../lib/artifacts.svelte';
  import { getChat } from '../lib/chatContext';
  /** The chat of the pane this is in: the left one, or the one beside it. */
  const chat = getChat();

  // One thing a sender put in the conversation. Who sent it is shown by the Message around it.
  let { item }: { item: Item } = $props();

  /** Attached pictures that could not be loaded, by path. */
  let missing = $state<Record<string, boolean>>({});

  /** Where an attached file is as the data page knows it: relative to the data directory. */
  function inData(path: string): string {
    return app.uploadDataPath(path) ?? `sessions/${chat.meta?.folder ?? ''}/${path}`;
  }

  /** A folder outside data/sessions is not on the data page: a file then opens on its own. */
  const outside = $derived(isOutside(chat.meta?.folder ?? ''));

  /** What was typed, and the files attached to it. */
  const typed = $derived(item.kind === 'user' ? splitAttachments(item.text) : null);
  /** The attached pictures that show: a click opens one large, over the chat, the others a step away. */
  const pictures = $derived((typed?.paths ?? []).filter((path) => isImagePath(path) && chat.meta && !missing[path]));
  /** The picture open in the viewer, by its place among them. */
  let viewing = $state<number | null>(null);
  const touch = matchMedia('(pointer: coarse)').matches;

  /** A file or folder mentioned with @ (a button in the message's Markdown) opens in the Files view. */
  function openMention(event: MouseEvent) {
    const mention = (event.target as Element | null)?.closest<HTMLElement>('button.mention')?.dataset.mention;
    if (mention) chatFiles.show(mention, undefined, chat.id ?? undefined);
  }
  const fileName = (path: string) => path.split('/').pop() ?? path;
</script>

{#snippet file(path: string)}
  {#if isImagePath(path) && chat.meta && !missing[path]}
    <!-- A picture attached before the chat changed folder is still in the old folder: it is then shown by name. -->
    <img src={chat.attachmentImage(path)} alt={path} loading="lazy" onerror={() => (missing[path] = true)} />
  {:else}
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 1.75h5l3.25 3.25v8.25c0 .55-.45 1-1 1H4c-.55 0-1-.45-1-1v-10.5c0-.55.45-1 1-1z" />
      <path d="M9 1.75V5h3.25" />
    </svg>
    <span>{path.split('/').pop()}</span>
  {/if}
{/snippet}

{#if item.kind === 'user' && typed}
  {#if typed.text}
    <!-- What was typed, as Markdown. Mentions (@path) are buttons to the file in the Files view; a folder opens the view filtered to it.
         The buttons are keyboard buttons of their own: this only hears their clicks. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="typed" onclick={openMention}><Markdown text={typed.text} typed /></div>
  {/if}
  {#if typed.paths.length}
    <ul class="files" aria-label="Attached files">
      {#each typed.paths as path (path)}
        <li>
          {#if pictures.includes(path)}
            <!-- A picture opens large over the chat (see PictureViewer). -->
            <button class="picture" title={`Show ${fileName(path)}`} aria-label={`Show ${fileName(path)}`} onclick={() => (viewing = pictures.indexOf(path))}>
              {@render file(path)}
            </button>
          {:else if outside && !app.uploadDataPath(path)}
            <!-- Other files open on the data page, next to the folder they are in, or on their own. -->
            <a href={isImagePath(path) ? chat.attachmentImage(path) : undefined} target="_blank" rel="noopener" title={path}>
              {@render file(path)}
            </a>
          {:else}
            <a href="#/data" title={`Open ${path} on the data page`} onclick={() => void app.openFile(inData(path))}>
              {@render file(path)}
            </a>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
  {#if viewing !== null && pictures[viewing]}
    {@const path = pictures[viewing]}
    <PictureViewer
      src={chat.attachmentImage(path)}
      label={fileName(path)}
      count={pictures.length}
      index={viewing}
      onstep={(delta) => (viewing = ((viewing ?? 0) + delta + pictures.length) % pictures.length)}
      hint={touch ? 'Press and hold the picture to copy or save it.' : ''}
      onclose={() => (viewing = null)}
    >
      {#snippet actions()}
        <a href={chat.attachmentImage(path)} download={fileName(path)} title={`Download ${fileName(path)}`}>Download</a>
      {/snippet}
    </PictureViewer>
  {/if}
{:else if item.kind === 'text'}
  <!-- data-item: where the Artifacts panel finds a reply's diagrams to show them in the chat. -->
  <div class:sub={item.parent} data-item={item.id}><Markdown text={item.text} /></div>
{:else if item.kind === 'thinking'}
  <details class="thinking" class:sub={item.parent}>
    <summary>Thinking</summary>
    <Markdown text={item.text} />
  </details>
{:else if item.kind === 'tool' && isArtifactTool(item.name)}
  <ArtifactCard {item} />
{:else if item.kind === 'tool' && item.name === 'mcp__clack__start_chats'}
  <ChildChatsCard {item} />
{:else if item.kind === 'tool' && item.name === 'mcp__clack__report_to_parent' && !item.result?.isError}
  <ChildReports {item} />
{:else if item.kind === 'tool'}
  <ToolCard {item} />
{:else if item.kind === 'notice'}
  <p class="notice" class:error={item.level === 'error'} role={item.level === 'error' ? 'alert' : undefined}>
    {item.text}
  </p>
{/if}

<style>
  .typed {
    overflow-wrap: anywhere;
  }

  /* A file or folder mentioned with @: opens it in the Files view. */
  .typed :global(.mention) {
    display: inline;
    padding: 0 4px;
    border: 0;
    border-radius: 4px;
    background: var(--accent-soft);
    color: var(--link);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .typed :global(.mention:hover) {
    text-decoration: underline;
  }

  .files {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .files a,
  .files .picture {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 38px;
    max-width: 100%;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    color: inherit;
    text-decoration: none;
    overflow: hidden;
  }

  .files a:hover,
  .files .picture:hover {
    border-color: var(--border-strong);
  }

  /* A picture is a button that opens it large: no padding of its own, a zoom cursor. */
  .files .picture {
    padding: 0;
    font: inherit;
    cursor: zoom-in;
  }

  .files svg {
    flex: none;
    margin-left: 10px;
    color: var(--muted);
  }

  .files span {
    padding-right: 12px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-weight: 700;
  }

  /* Both limits in fixed sizes, so the box around a picture is as wide as the picture (a percentage here made it wider). */
  .files img {
    display: block;
    width: auto;
    height: auto;
    max-width: min(360px, 70vw);
    max-height: 240px;
  }

  .sub {
    margin-left: 18px;
    padding-left: 12px;
    border-left: 2px solid var(--border);
  }

  .thinking {
    color: var(--muted);
    font-size: 13.5px;
  }

  .thinking summary {
    cursor: pointer;
    width: fit-content;
    font-style: italic;
  }

  .notice {
    margin: 0;
    color: var(--muted);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .notice.error {
    width: fit-content;
    max-width: 100%;
    padding: 6px 12px;
    border-radius: 6px;
    background: var(--danger-soft);
    color: var(--danger);
  }
</style>
