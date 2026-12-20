<script lang="ts">
  import { tick } from 'svelte';

  // The ⋮ beside the model and effort menus: how replies are shown, and
  // whether the message box formats Markdown as it is typed. Both are kept in
  // this browser. With voice input turned on, its settings open from here too.

  type Choice<T extends string> = { value: T; label: string; description: string };

  let {
    view,
    views,
    onview,
    markdown,
    onmarkdown,
    onvoice,
  }: {
    view: string;
    views: Choice<string>[];
    onview: (view: string) => void;
    markdown: boolean;
    onmarkdown: (on: boolean) => void;
    /** Opens voice input's settings; the entry is there only when voice input is turned on. */
    onvoice?: () => void;
  } = $props();
  const voiceKeys = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘⇧Space' : 'Ctrl+Shift+Space';

  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? '⌘' : 'Ctrl+';
  const boxes: Choice<'plain' | 'markdown'>[] = [
    { value: 'plain', label: 'Plain text', description: 'What you type shows just as typed.' },
    {
      value: 'markdown',
      label: 'Markdown',
      description: `Headings, bold, lists and code show formatted as you type, without the Markdown signs. ${mod}${mac ? '⇧E' : 'Shift+E'} switches.`,
    },
  ];

  let open = $state(false);
  let root = $state<HTMLElement>();
  let trigger = $state<HTMLButtonElement>();
  let menu = $state<HTMLElement>();
  /** Opened near the right edge of a narrow screen, the menu lines up with the button's right edge instead. */
  let flip = $state(false);

  async function toggle() {
    open = !open;
    if (!open) return;
    flip = false;
    await tick();
    if (menu && trigger) flip = trigger.getBoundingClientRect().left + menu.offsetWidth > innerWidth - 8;
    (menu?.querySelector<HTMLElement>('[aria-checked="true"]') ?? menu?.querySelector<HTMLElement>('button'))?.focus();
  }

  function close() {
    open = false;
    trigger?.focus();
  }

  function onkeydown(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const items = [...(menu?.querySelectorAll<HTMLElement>('button') ?? [])];
      const at = items.indexOf(document.activeElement as HTMLElement);
      items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (event.key === 'Tab') {
      open = false;
    }
  }
</script>

<svelte:window
  onpointerdown={(event) => {
    if (open && !root?.contains(event.target as Node)) open = false;
  }}
  onresize={() => (open = false)}
/>

{#snippet item(label: string, description: string, checked: boolean, pick: () => void)}
  <button type="button" role="menuitemradio" aria-checked={checked} onclick={pick}>
    <svg class="check" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {#if checked}<path d="M3 7.5 6 10.5l5-6.5" />{/if}
    </svg>
    <span class="text">
      <strong>{label}</strong>
      <span>{description}</span>
    </span>
  </button>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<span class="options" bind:this={root} {onkeydown}>
  <button
    type="button"
    class="trigger"
    class:open
    bind:this={trigger}
    aria-label="More options"
    title="How replies are shown, and Markdown in the message box"
    aria-haspopup="menu"
    aria-expanded={open}
    onclick={() => void toggle()}
  >
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <circle cx="8" cy="3" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="8" cy="13" r="1.4" />
    </svg>
  </button>
  {#if open}
    <div class="menu" class:flip role="menu" aria-label="More options" bind:this={menu}>
      <div class="group" role="presentation">Replies</div>
      <div role="group" aria-label="How replies are shown">
        {#each views as choice (choice.value)}
          {@render item(choice.label, choice.description, choice.value === view, () => {
            onview(choice.value);
            close();
          })}
        {/each}
      </div>
      <div class="group" role="presentation">Message box</div>
      <div role="group" aria-label="The message box">
        {#each boxes as choice (choice.value)}
          {@render item(choice.label, choice.description, (choice.value === 'markdown') === markdown, () => {
            onmarkdown(choice.value === 'markdown');
            open = false;
          })}
        {/each}
      </div>
      {#if onvoice}
        <div class="group" role="presentation">Voice input</div>
        <button
          type="button"
          role="menuitem"
          onclick={() => {
            open = false;
            onvoice();
          }}
        >
          <svg class="check" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="5.5" y="1.75" width="5" height="8" rx="2.5" /><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2" />
          </svg>
          <span class="text">
            <strong>Voice input…</strong>
            <span>The speech model and the language. Speak with {voiceKeys}, or hold it to talk.</span>
          </span>
        </button>
      {/if}
    </div>
  {/if}
</span>

<style>
  .options {
    position: relative;
    display: inline-flex;
  }

  .trigger {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: none;
    color: inherit;
  }

  .trigger:hover,
  .trigger.open {
    background: var(--picker-hover, var(--hover));
    color: var(--picker-hover-text, var(--text));
  }

  .menu {
    position: absolute;
    left: 0;
    bottom: calc(100% + 6px);
    z-index: 30;
    display: grid;
    width: max-content;
    min-width: 220px;
    max-width: min(340px, calc(100vw - 24px));
    max-height: calc(100dvh - 90px);
    overflow-y: auto;
    padding: 6px 0;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow);
  }

  .menu.flip {
    left: auto;
    right: 0;
  }

  .menu [role='group'] {
    display: grid;
  }

  .menu button {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 6px 16px 6px 10px;
    border: 0;
    background: none;
    color: inherit;
    font: 14px/1.35 var(--font);
    text-align: left;
  }

  .menu button:hover,
  .menu button:focus-visible {
    outline: none;
    background: var(--accent);
    color: var(--accent-ink);
  }

  .group {
    padding: 8px 12px 4px;
    color: var(--muted);
    font: 700 11.5px var(--font);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .group:not(:first-child) {
    margin-top: 4px;
    border-top: 1px solid var(--border);
    padding-top: 10px;
  }

  .check {
    flex: none;
    margin-top: 2px;
  }

  .text {
    display: grid;
    gap: 1px;
    min-width: 0;
  }

  .text strong {
    font-weight: 700;
  }

  .text span {
    font-size: 12.5px;
    opacity: 0.75;
  }
</style>
