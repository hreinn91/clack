<script lang="ts">
  import type { CacheSplit } from '../../../shared/protocol';
  import { providerName, tokens } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import ProviderMark from './ProviderMark.svelte';
  import { getChat } from '../lib/chatContext';
  /** The chat of the pane this is in: the left one, or the one beside it. */
  const chat = getChat();

  // Beside the usage ring: whether the prompt cache is still warm, so the next
  // message reads the conversation cheaply, and what the cache did lately.
  // Worked out from the figures the agent reports with every reply (and the
  // time since the last one): nothing is sent to find out.

  let open = $state(false);
  let root = $state<HTMLElement>();
  let now = $state(Date.now());

  /** The open chat's cache, while it is on the agent the chat runs on now. */
  const cache = $derived(chat.meta?.cache && chat.meta.cache.provider === chat.provider ? chat.meta.cache : undefined);

  // Another chat has a cache of its own: the card closes.
  $effect(() => {
    void chat.id;
    open = false;
  });

  // The time left counts down: every second while the card is open, now and then otherwise.
  $effect(() => {
    if (!cache) return;
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), open ? 1000 : 10_000);
    return () => clearInterval(timer);
  });

  /** OpenAI may keep a cached prompt up to an hour when it is quiet. */
  const MAYBE = 60 * 60_000;
  const left = $derived(cache ? cache.lastAt + cache.ttl - now : 0);
  const warmth = $derived<'warm' | 'maybe' | 'cold'>(
    cache?.provider === 'antigravity' ? 'cold' :
    !cache || left <= 0 ? (cache && !cache.ttlKnown && now - cache.lastAt < MAYBE ? 'maybe' : 'cold') : 'warm',
  );
  /** How much of the cache's time is left, for the ring. */
  const fraction = $derived(cache?.provider === 'antigravity' ? share(cache.last) / 100 : cache && left > 0 ? Math.min(1, left / cache.ttl) : 0);
  const label = $derived(
    cache?.provider === 'antigravity' ? 'Cache usage' : warmth === 'warm' ? (cache?.ttlKnown ? 'Warm' : 'Probably warm') : warmth === 'maybe' ? 'May still be warm' : cache?.ttlKnown === false ? 'Probably cold' : 'Cold',
  );

  /** "47 min", "3 min", "40 s". */
  function span(ms: number): string {
    const seconds = Math.max(0, Math.round(ms / 1000));
    if (seconds < 60) return `${seconds} s`;
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  }

  /** How much of a prompt came from the cache, in percent. */
  function share(split: CacheSplit): number {
    const all = split.read + split.write + split.uncached;
    // Rounded down: 100% only when all of it came from the cache.
    return all ? Math.floor((100 * split.read) / all) : 0;
  }

  const lifetime = $derived(cache ? (cache.ttl >= 3_600_000 ? 'an hour' : span(cache.ttl).replace(' min', ' minutes')) : '');
  /** About how big the prompt is: what the next message reads, from the cache or anew. */
  const size = $derived(cache ? cache.last.read + cache.last.write + cache.last.uncached : 0);
  const agent = $derived(providerName(chat.provider));

  const summary = $derived(
    !cache
      ? ''
      : cache.provider === 'antigravity' ? `Prompt cache · ${share(cache.last)}% of last turn read from cache`
      : warmth === 'warm'
        ? `Prompt cache: ${label.toLowerCase()}${cache.ttlKnown ? `, for ${span(left)} more` : ''}`
        : `Prompt cache: ${label.toLowerCase()}. Last request ${span(now - cache.lastAt)} ago.`,
  );

  // The ring: a full circle is the whole lifetime; orange while warm, amber near the end, grey once cold.
  const radius = 7;
  const around = 2 * Math.PI * radius;
  const tone = $derived(cache?.provider === 'antigravity' ? 'var(--provider-antigravity)' : warmth === 'cold' ? 'var(--muted)' : warmth === 'maybe' || fraction < 0.15 ? 'hsl(40 90% 50%)' : 'hsl(24 92% 55%)');
</script>

<svelte:window
  onpointerdown={(event) => {
    if (open && !root?.contains(event.target as Node)) open = false;
  }}
  onkeydown={(event) => {
    if (open && event.key === 'Escape') open = false;
  }}
/>

{#snippet icon(size: number)}
  <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true">
    <circle class="track" cx="9" cy="9" r={radius} />
    {#if fraction > 0}
      <circle class="fill" cx="9" cy="9" r={radius} stroke={tone} stroke-dasharray={`${around * fraction} ${around}`} transform="rotate(-90 9 9)" />
    {:else if warmth === 'maybe'}
      <circle class="fill" cx="9" cy="9" r={radius} stroke={tone} stroke-dasharray="2 3" />
    {/if}
    <path class="bolt" d="M9.9 4.4 6.6 9.7h2.3l-.7 3.9 3.4-5.4H9.3z" fill={tone} />
  </svg>
{/snippet}

{#if cache}
  <span class="meter" bind:this={root}>
    <button class:open aria-label={summary} title={summary} aria-haspopup="dialog" aria-expanded={open} onclick={() => (open = !open)}>
      {@render icon(18)}
    </button>
    {#if open}
      <div class="card" role="dialog" aria-label={`${agent}'s prompt cache`}>
        <p class="who">
          <ProviderMark provider={chat.provider} size={13} />
          Prompt cache · {agent}
        </p>
        <div class="line">
          {@render icon(16)}
          <span class="label">{label}</span>
          {#if warmth === 'warm' && cache.ttlKnown}<strong>{span(left)}</strong>{/if}
        </div>
        {#if cache.provider === 'antigravity'}
          <p class="sub">Antigravity reports cached tokens per turn. Cache lifetime is unknown.</p>
        {:else if warmth === 'cold' || warmth === 'maybe'}
          <p class="sub">
            Last request {span(now - cache.lastAt)} ago. {warmth === 'cold' ? 'The next message writes' : 'If it has gone, the next message writes'} about
            {tokens(size)} tokens to the cache again.
          </p>
        {:else if cache.ttlKnown}
          <p class="sub">Kept {lifetime} after each request; every request renews it.</p>
        {:else}
          <p class="sub">OpenAI keeps it about 5–10 minutes after the last request, up to an hour when it is quiet.</p>
        {/if}

        <div class="line apart">
          <span class="dot" aria-hidden="true"></span>
          <span class="label">{cache.provider === 'antigravity' ? 'Last turn' : 'Last request'}</span>
          <strong>{share(cache.last)}%</strong>
        </div>
        <p class="sub">
          from the cache: {tokens(cache.last.read)} read{#if cache.last.write}, {tokens(cache.last.write)} written{/if}, {tokens(cache.last.uncached)} new
        </p>
        <div class="line">
          <span class="dot" aria-hidden="true"></span>
          <span class="label">This chat</span>
          <strong>{share(cache.total)}%</strong>
        </div>
        <p class="sub">from the cache, over {cache.total.requests.toLocaleString()} {cache.provider === 'antigravity' ? (cache.total.requests === 1 ? 'turn' : 'turns') : (cache.total.requests === 1 ? 'request' : 'requests')}</p>

        <p class="note">
          From what {agent} reports with each reply: checking costs nothing. Another model, or a switch of agent, starts a new cache.
        </p>
      </div>
    {/if}
  </span>
{/if}

<style>
  .meter {
    position: relative;
    display: inline-flex;
    flex: none;
  }

  button {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: none;
  }

  button:hover,
  button.open {
    background: var(--hover);
  }

  svg {
    flex: none;
    display: block;
  }

  circle {
    fill: none;
    stroke-width: 2.2;
  }

  .track {
    stroke: var(--border-strong);
    opacity: 0.45;
  }

  .fill {
    stroke-linecap: round;
    transition:
      stroke-dasharray 0.4s ease,
      stroke 0.4s ease;
  }

  .bolt {
    transition: fill 0.4s ease;
  }

  .card {
    position: absolute;
    right: 0;
    bottom: calc(100% + 8px);
    z-index: 30;
    width: 270px;
    padding: 12px 14px 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow);
    font-size: 13.5px;
  }

  .who {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0 0 4px;
    color: var(--muted);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.03em;
    text-transform: uppercase;
  }

  .line {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .sub + .line {
    margin-top: 8px;
  }

  .line.apart {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }

  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  /* Lines up the figures' names with the status's, past the icon's width. */
  .dot {
    flex: none;
    width: 16px;
  }

  strong {
    font-weight: 900;
    font-variant-numeric: tabular-nums;
  }

  .sub {
    margin: 1px 0 0 24px;
    color: var(--muted);
    font-size: 12.5px;
  }

  .note {
    margin: 10px 0 0;
    padding-top: 8px;
    border-top: 1px solid var(--border);
    color: var(--muted);
    font-size: 12px;
  }

  @media (prefers-reduced-motion: reduce) {
    .fill,
    .bolt {
      transition: none;
    }
  }
</style>
