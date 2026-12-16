<script module lang="ts">
  import type { Provider } from '../../../shared/protocol';
  import { avatarInfo } from '../../../shared/names.mts';
  import claude from '../assets/avatars/claude-lead.webp';
  import claudeSidekicks from '../assets/avatars/claude-sidekick.webp';
  import chatgpt from '../assets/avatars/codex-lead.webp';
  import chatgptSidekicks from '../assets/avatars/codex-sidekick.webp';
  import gemini from '../assets/avatars/gemini-lead.webp';
  import geminiSidekicks from '../assets/avatars/gemini-sidekick.webp';

  const sheets = {
    claude: { label: 'Claude', color: '#bd511e', lead: claude, sidekick: claudeSidekicks },
    codex: { label: 'ChatGPT (Codex)', color: '#097953', lead: chatgpt, sidekick: chatgptSidekicks },
    antigravity: { label: 'Gemini (Antigravity)', color: '#604cca', lead: gemini, sidekick: geminiSidekicks },
  };
</script>

<script lang="ts">
  import { colorFor, distinctColors, initials } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import ProviderMark from './ProviderMark.svelte';

  // A reply keeps its own avatar even if the chat has since switched models.
  // Unsigned replies and unknown portrait IDs fall back to the provider mark.
  let {
    kind,
    label,
    size = 36,
    provider = 'claude',
    portrait,
  }: { kind: 'person' | 'folder' | 'model' | 'system'; label: string; size?: number; provider?: Provider; portrait?: number } = $props();

  const avatar = $derived(kind === 'model' && portrait !== undefined ? avatarInfo(portrait) : undefined);
  const dimension = $derived(!avatar ? `${size}px` : `var(--portrait-size, ${size}px)`);

  /** The person's own picture, when they have one. Initials show again if it cannot be loaded. */
  let broken = $state<number | undefined>();
  const picture = $derived(kind === 'person' && app.avatar !== undefined && broken !== app.avatar ? `/api/me/avatar?v=${app.avatar}` : '');

  const color = $derived.by(() => {
    if (kind === 'system') return '';
    if (kind !== 'model') return colorFor(label);
    if (avatar) return '';
    // Even an unsigned reply uses its family's palette. Darken the mark
    // when the person's initials already use a similar hue.
    const tint = sheets[provider].color;
    return distinctColors(tint, colorFor(app.userName)) ? tint : `color-mix(in srgb, ${tint} 68%, black)`;
  });
</script>

<span
  class="avatar"
  class:system={kind === 'system'}
  style:width={dimension}
  style:height={dimension}
  style:font-size={`${Math.round(size * 0.42)}px`}
  style:border-radius={avatar ? undefined : `${size > 24 ? 6 : 4}px`}
  style:background={color || undefined}
  aria-hidden={avatar ? undefined : 'true'}
>
  {#if avatar && portrait !== undefined}
    {@const family = sheets[avatar.provider]}
    {@const description = `${family.label} ${avatar.role === 'sidekick' ? 'sidekick' : 'avatar'}`}
    <span class="portrait" role="img" aria-label={description} title={`${avatar.name} · ${description}`}
      style:background-image={`url(${family[avatar.role]})`}
      style:background-position={`${(portrait % 4) * 100 / 3}% ${(Math.floor(portrait / 4) % 4) * 100 / 3}%`}></span>
  {:else if picture}
    <img src={picture} alt="" onerror={() => (broken = app.avatar)} />
  {:else if kind === 'model'}
    <ProviderMark {provider} size={Math.round(size * 0.6)} />
  {:else if kind === 'system'}
    <svg viewBox="0 0 24 24" width="58%" height="58%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5M12 7.6v.1" />
    </svg>
  {:else}
    {initials(label).slice(0, kind === 'folder' ? 1 : 2)}
  {/if}
</span>

<style>
  .avatar {
    display: inline-grid;
    place-items: center;
    flex: none;
    color: #fff;
    font-weight: 900;
    line-height: 1;
    user-select: none;
    overflow: hidden;
  }

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .portrait {
    width: 100%;
    height: 100%;
    background-size: 400% 400%;
  }

  .avatar.system {
    background: var(--border);
    color: var(--muted);
  }
</style>
