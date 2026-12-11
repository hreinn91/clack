<script lang="ts">
  import { onMount } from 'svelte';
  import { voice } from '../lib/voice.svelte';

  // The microphone in the message box: speak instead of typing. A click (or
  // the shortcut) starts recording, another stops it, and the words go into
  // the box at the cursor. While it records it shows how loud it hears you and
  // for how long; Esc or × drops the recording. When voice input is turned on
  // but not set up (whisper.cpp or a model missing), it says so and opens the
  // settings. See lib/voice.svelte.ts.

  let { chatId, disabled = false }: { chatId: string | null; disabled?: boolean } = $props();

  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const keys = mac ? '⌘⇧Space' : 'Ctrl+Shift+Space';

  onMount(() => void voice.load());

  const recording = $derived(voice.phase === 'recording' && voice.chatId === chatId);
  const starting = $derived(voice.phase === 'starting' && voice.chatId === chatId);
  const transcribing = $derived(voice.phase === 'transcribing' && voice.chatId === chatId);
  /** Busy with another chat's recording. */
  const elsewhere = $derived(voice.busy && voice.chatId !== chatId);
  const ready = $derived(!!voice.status?.available && !voice.blocked);

  const title = $derived(
    voice.blocked ||
      (voice.status && !voice.status.available
        ? `${voice.status.reason} Click to set it up.`
        : `Speak instead of typing (${keys}; hold to talk)`),
  );

  /** "0:07", "1:42". */
  function clock(seconds: number): string {
    const whole = Math.floor(seconds);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  }

  function click() {
    if (!chatId) return;
    if (!recording && !starting && voice.status && !voice.status.available) {
      voice.setupOpen = true;
      return;
    }
    voice.toggle(chatId);
  }
</script>

<svelte:window
  onkeydowncapture={(event) => {
    // Esc drops the recording, and does nothing else meanwhile.
    if (event.key === 'Escape' && (recording || starting)) {
      event.preventDefault();
      event.stopPropagation();
      voice.cancel();
    }
  }}
/>

{#if recording || starting}
  <span class="live" role="group" aria-label="Recording">
    <button
      type="button"
      class="mic on"
      style:--level={voice.level}
      aria-label="Stop recording and put the words in the message"
      title={`Stop, and put the words in the message (${keys})`}
      onclick={() => void voice.stop()}
    >
      <span class="dot" aria-hidden="true"></span>
      <span class="time" aria-live="off">{starting ? 'Starting…' : clock(voice.elapsed)}</span>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect width="10" height="10" rx="2" fill="currentColor" /></svg>
    </button>
    <button type="button" class="drop" aria-label="Drop the recording" title="Drop the recording (Esc)" onclick={() => voice.cancel()}>
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" />
      </svg>
    </button>
  </span>
{:else if transcribing}
  <span class="mic working" role="status" title="Transcribing what you said">
    <span class="spinner" aria-hidden="true"></span>
    <span class="time">Transcribing…</span>
  </span>
{:else}
  <button
    type="button"
    class="mic"
    class:unset={!ready}
    aria-label={ready ? 'Speak instead of typing' : 'Voice input is not enabled'}
    {title}
    disabled={disabled || elsewhere || !chatId}
    onclick={click}
  >
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="5.5" y="1.75" width="5" height="8" rx="2.5" />
      <path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2" />
      {#if !ready}<path d="M2.5 2.5l11 11" />{/if}
    </svg>
  </button>
{/if}

<style>
  .mic {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    min-width: 30px;
    justify-content: center;
    padding: 0 7px;
    border: 1px solid transparent;
    border-radius: 7px;
    background: none;
    color: var(--muted);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }

  .mic:hover:not(:disabled) {
    background: var(--hover);
    color: var(--text);
  }

  .mic.unset {
    opacity: 0.75;
  }

  .mic:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .live {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  /* Recording: red, with a ring that swells with your voice. */
  .mic.on {
    --level: 0;
    border-color: color-mix(in srgb, var(--danger) 55%, transparent);
    background: var(--danger-soft);
    color: var(--danger);
    font-weight: 700;
    box-shadow: 0 0 0 calc(var(--level) * 5px) color-mix(in srgb, var(--danger) 22%, transparent);
    transition: box-shadow 0.08s linear;
  }

  .mic.on:hover {
    background: color-mix(in srgb, var(--danger) 20%, transparent);
    color: var(--danger);
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: currentColor;
    animation: pulse 1.1s ease-in-out infinite;
  }

  @keyframes pulse {
    50% {
      opacity: 0.35;
    }
  }

  .drop {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--muted);
  }

  .drop:hover {
    background: var(--hover);
    color: var(--text);
  }

  .mic.working {
    color: var(--text);
  }

  .spinner {
    width: 12px;
    height: 12px;
    border: 2px solid color-mix(in srgb, currentColor 25%, transparent);
    border-top-color: currentColor;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .dot,
    .spinner {
      animation: none;
    }

    .mic.on {
      transition: none;
    }
  }
</style>
