<script lang="ts">
  import type { VoiceStatus } from '../../../shared/protocol';
  import { api } from '../lib/api';
  import { fileSize } from '../lib/format';
  import { voice } from '../lib/voice.svelte';
  import Modal from './Modal.svelte';

  // Voice input's settings: whether whisper.cpp is on the server (and how to
  // install it if not), the speech models to download and pick from, and the
  // language spoken. Opened from the microphone when voice input is not set
  // up yet, and from the message box's options.

  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const keys = mac ? '⌘⇧Space' : 'Ctrl+Shift+Space';

  const LANGUAGES: [string, string][] = [
    ['auto', 'Tell by itself'],
    ['en', 'English'],
    ['is', 'Icelandic'],
    ['da', 'Danish'],
    ['nl', 'Dutch'],
    ['fi', 'Finnish'],
    ['fr', 'French'],
    ['de', 'German'],
    ['it', 'Italian'],
    ['ja', 'Japanese'],
    ['zh', 'Chinese'],
    ['no', 'Norwegian'],
    ['pl', 'Polish'],
    ['pt', 'Portuguese'],
    ['es', 'Spanish'],
    ['sv', 'Swedish'],
  ];

  let error = $state('');
  let busy = $state(false);

  const status = $derived(voice.status);
  const downloading = $derived(status?.models.find((model) => model.downloading !== undefined));
  const englishOnly = $derived(!!status?.model && !!status.models.find((model) => model.id === status.model)?.english);
  const languages = $derived(status && !LANGUAGES.some(([code]) => code === status.language) ? [...LANGUAGES, [status.language, status.language] as [string, string]] : LANGUAGES);

  $effect(() => void voice.load());

  // While a model downloads, its progress is read again every second.
  $effect(() => {
    if (!downloading) return;
    const timer = setInterval(() => void voice.load(), 1000);
    return () => clearInterval(timer);
  });

  async function act(run: () => Promise<VoiceStatus>) {
    busy = true;
    error = '';
    try {
      voice.status = await run();
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  const download = (id: string) => act(() => api<VoiceStatus>(`/api/voice/models/${id}`, {}));
  const remove = (id: string) => act(() => api<VoiceStatus>(`/api/voice/models/${id}`, undefined, 'DELETE'));
  const choose = (body: { model?: string; language?: string }) => act(() => api<VoiceStatus>('/api/voice', body, 'PUT'));

  function close() {
    voice.setupOpen = false;
  }
</script>

{#snippet withCode(text: string)}
  {#each text.split('`') as part, i (i)}{#if i % 2}<code>{part}</code>{:else}{part}{/if}{/each}
{/snippet}

<Modal title="Voice input" onclose={close} width={520}>
  <div class="setup">
    <h2>Voice input</h2>
    <p>
      Speak a message instead of typing it: click the microphone in the message box, or press <kbd>{keys}</kbd> (hold it to talk,
      or tap it to start and again to stop). The words go into the message box, to read over before you send them. It works the
      same with Claude and Codex.
    </p>
    <p class="quiet">The audio goes to your Clack server, is transcribed there by whisper.cpp, and is not kept.</p>

    {#if !status}
      <p class="quiet">Loading…</p>
    {:else if !status.enabled}
      <p class="note">{status.reason}</p>
    {:else}
      <section>
        <h3>whisper.cpp</h3>
        {#if status.command}
          <p class="ok"><span aria-hidden="true">✓</span> Installed</p>
          <p class="quiet path"><code>{status.command}</code></p>
        {:else}
          <p class="note">Voice input is not enabled: whisper.cpp is not installed on the server. {@render withCode(status.install)}</p>
          <button type="button" class="btn" disabled={busy} onclick={() => void voice.load()}>Check again</button>
        {/if}
      </section>

      <section>
        <h3>Speech model</h3>
        {#if status.customModel}
          <p class="quiet">
            CLACK_WHISPER_MODEL picks the model: <code>{status.customModel}</code>{status.model ? '' : ', which is not there'}.
          </p>
        {:else}
          <p class="quiet">Downloaded once, from whisper.cpp's models on Hugging Face, into <code>data/whisper</code>.</p>
          <ul class="models">
            {#each status.models as model (model.id)}
              {@const inUse = status.model === model.id}
              <li class:inUse>
                <div class="what">
                  <strong>{model.label}</strong>
                  <span class="quiet">{model.note} About {fileSize(model.size)}.</span>
                  {#if model.downloading !== undefined}
                    <progress max={model.size} value={model.downloading} aria-label={`Downloading ${model.label}`}></progress>
                  {/if}
                </div>
                <div class="do">
                  {#if model.downloading !== undefined}
                    <span class="quiet">{Math.min(99, Math.floor((model.downloading / model.size) * 100))}%</span>
                  {:else if !model.installed}
                    <button type="button" class="btn" disabled={busy || !!downloading} onclick={() => void download(model.id)}>Download</button>
                  {:else}
                    {#if inUse}<span class="badge">In use</span>{:else}<button type="button" class="btn" disabled={busy} onclick={() => void choose({ model: model.id })}>Use</button>{/if}
                    <button type="button" class="btn ghost" disabled={busy} aria-label={`Delete ${model.label}`} title="Delete this model" onclick={() => void remove(model.id)}>Delete</button>
                  {/if}
                </div>
              </li>
            {/each}
          </ul>
        {/if}
        {#if status.downloadError}<p class="error" role="alert">{status.downloadError}</p>{/if}
      </section>

      <section>
        <h3><label for="voice-language">Language</label></h3>
        <select id="voice-language" value={englishOnly ? 'en' : status.language} disabled={busy || englishOnly} onchange={(event) => void choose({ language: event.currentTarget.value })}>
          {#each languages as [code, name] (code)}<option value={code}>{name}</option>{/each}
        </select>
        {#if englishOnly}<p class="quiet">The model in use understands English only.</p>{/if}
      </section>

      {#if status.available}<p class="ok"><span aria-hidden="true">✓</span> Voice input is ready.</p>{/if}
    {/if}

    {#if error}<p class="error" role="alert">{error}</p>{/if}

    <div class="actions">
      <button type="button" class="btn primary" data-autofocus onclick={close}>Done</button>
    </div>
  </div>
</Modal>

<style>
  .setup {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    padding: 18px 20px;
    overflow-y: auto;
    font-size: 14px;
  }

  h2 {
    margin: 0;
    font-size: 17px;
  }

  h3 {
    margin: 0 0 6px;
    color: var(--muted);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.03em;
    text-transform: uppercase;
  }

  p {
    margin: 0;
    line-height: 1.45;
  }

  section {
    display: grid;
    gap: 6px;
    justify-items: start;
  }

  .quiet {
    color: var(--muted);
    font-size: 13px;
  }

  .path {
    margin-top: -4px;
    overflow-wrap: anywhere;
  }

  section > * {
    max-width: 100%;
  }

  .ok {
    color: var(--presence);
    font-weight: 600;
  }

  .note {
    padding: 8px 12px;
    border-left: 3px solid var(--attention);
    border-radius: 4px;
    background: color-mix(in srgb, var(--attention) 12%, transparent);
  }

  .error {
    color: var(--danger);
  }

  kbd {
    padding: 0 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--sunken);
    font: inherit;
    font-size: 12.5px;
  }

  .models {
    display: grid;
    gap: 6px;
    width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .models li {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
  }

  .models li.inUse {
    border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
    background: var(--accent-soft);
  }

  .what {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 2px;
  }

  progress {
    width: 100%;
    height: 6px;
    accent-color: var(--accent);
  }

  .do {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
  }

  .badge {
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-ink);
    font-size: 12px;
    font-weight: 700;
  }

  select {
    min-width: 200px;
    padding: 5px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--text);
    font: inherit;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
  }
</style>
