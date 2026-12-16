<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ModelAvatar, Provider } from '../../../shared/protocol';
  import { clock, fullDate } from '../lib/format';
  import Avatar from './Avatar.svelte';
  import CopyButton from './CopyButton.svelte';

  // One sender's turn: a picture, the name and time, then everything they sent.
  let {
    kind,
    name,
    ts,
    provider = 'claude',
    persona,
    children,
    copyText = '',
  }: { kind: 'person' | 'model' | 'system'; name: string; ts?: number; provider?: Provider; persona?: ModelAvatar; children: Snippet; copyText?: string } = $props();
  /** How the last copy went: the button stays in sight while it says so. */
  let result = $state<'' | 'ok' | 'failed'>('');
</script>

<article class="message">
  <div class="gutter">
    <Avatar {kind} label={name} {provider} portrait={persona?.portrait} />
    {#if copyText}
      <span class="copy" class:shown={result !== ''}>
        <CopyButton text={copyText} label={kind === 'person' ? 'Copy prompt' : 'Copy response'} bind:result />
      </span>
    {/if}
  </div>
  <div class="main">
    <header>
      <!-- The model and effort lead; the avatar name is a quieter note beside them. -->
      <span class="name">{name}</span>
      {#if persona?.name}<span class="avatar-name">{persona.name}</span>{/if}
      {#if ts}<time datetime={new Date(ts).toISOString()} title={fullDate(ts)}>{clock(ts)}</time>{/if}
      {#if result === 'failed'}<span class="failed" aria-hidden="true">Copy failed</span>{/if}
    </header>
    <div class="body">{@render children()}</div>
  </div>
</article>

<style>
  .message {
    --gutter-width: 56px;
    display: grid;
    grid-template-columns: var(--gutter-width) minmax(0, 1fr);
    gap: 10px;
    padding: 8px 20px 8px 10px;
  }

  /* Out of sight, a message is not laid out or painted, so a long chat costs
     about as much as the part on screen: while a reply streams in, when it
     scrolls, and when the window or a split view is resized. Chromium skips
     them all the time; WebKit only while something is resized (it moves the
     view when they come back as it scrolls; see lib/resizing.ts). A message
     skipped keeps the size it last had, which every message remembers, or an
     estimate until it has been shown. (Pictures and diagrams open in viewers
     moved out of the message, onto the page.) */
  .message {
    contain-intrinsic-size: auto 300px;
  }

  :global(.skip-offscreen) .message,
  :global(.resizing) .message {
    content-visibility: auto;
  }

  .gutter {
    --portrait-size: var(--gutter-width);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
  }

  header {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0 8px;
    /* Lines the name up with the top of the picture. */
    margin-top: -3px;
  }

  /* Out of sight until the message is pointed at, and kept in view while a long one scrolls by. */
  .copy {
    position: sticky;
    top: 6px;
    display: flex;
    opacity: 0;
    transition: opacity 0.15s;
  }

  .message:hover .copy,
  .message:focus-within .copy,
  .copy.shown {
    opacity: 1;
  }

  @media (hover: none) {
    .copy {
      opacity: 1;
    }
  }

  .failed {
    padding: 0 7px;
    border-radius: 999px;
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12px;
    font-weight: 700;
  }

  @media (prefers-reduced-motion: reduce) {
    .copy {
      transition: none;
    }
  }

  .name {
    font-weight: 900;
  }

  .avatar-name, time {
    color: var(--muted);
    font-size: 12px;
    white-space: nowrap;
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  @media (max-width: 820px) {
    .message {
      --gutter-width: 44px;
      padding-left: 6px;
      padding-right: 14px;
    }
  }
</style>
