<script lang="ts">
  import SidebarToggle from './SidebarToggle.svelte';
  import { onMount } from 'svelte';
  import { MAX_BACKGROUND_BYTES, type Background, type NamedTheme, type Strength } from '../../../shared/themes.mts';
  import Modal from './Modal.svelte';
  import { api } from '../lib/api';
  import { AUTO, CODE_FONTS, COLOR_FIELDS, FONTS, PRESETS, SIZES, previewVariables, theme } from '../lib/theme.svelte';
  import type { Colors, Preset } from '../lib/theme.svelte';

  let { onmenu }: { onmenu: () => void } = $props();

  const light = PRESETS.find((p) => p.id === 'aubergine')!;
  const dark = PRESETS.find((p) => p.id === 'aubergine-dark')!;

  const groups = [...new Set(COLOR_FIELDS.map((field) => field.group))];

  /** Which themes are shown: all, or only the dark or the light ones. */
  let show = $state<'all' | 'dark' | 'light'>('all');
  const shown = $derived(PRESETS.filter((p) => show === 'all' || (show === 'dark') === p.dark));
  const FILTERS = [
    { value: 'all', label: 'All', count: PRESETS.length },
    { value: 'dark', label: 'Dark', count: PRESETS.filter((p) => p.dark).length },
    { value: 'light', label: 'Light', count: PRESETS.filter((p) => !p.dark).length },
  ] as const;

  let library = $state.raw<NamedTheme[]>([]);
  let fetching = $state(true);
  let libraryError = $state('');
  let busy = $state(false);
  let name = $state('');
  let error = $state('');
  let notice = $state('');
  let uploadInput: HTMLInputElement;
  let revision = 0;
  let mounted = false;

  async function loadLibrary() {
    const current = ++revision;
    fetching = true;
    libraryError = '';
    try {
      const result = await api<NamedTheme[]>('/api/themes');
      if (current === revision) library = result;
    } catch (err) {
      if (current === revision) libraryError = err instanceof Error ? err.message : 'Could not load saved themes.';
    } finally {
      if (current === revision) fetching = false;
    }
  }

  onMount(() => {
    mounted = true;
    void loadLibrary();
    return () => { mounted = false; revision++; };
  });

  function select(preset: string | NamedTheme) {
    theme.choose(preset);
    notice = '';
    error = '';
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    busy = true;
    error = notice = '';
    try {
      const saved = await api<NamedTheme>('/api/themes', theme.snapshot(name.trim()));
      if (!mounted) return;
      select(saved);
      name = '';
      notice = `Saved ${saved.name}.`;
      await loadLibrary();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Could not save this theme.';
    } finally {
      busy = false;
    }
  }

  /** A saved theme is on and was changed: the changes go into it, under its own name. */
  async function saveChanges() {
    const current = theme.named;
    if (busy || !current) return;
    busy = true;
    error = notice = '';
    try {
      const saved = await api<NamedTheme>(`/api/themes/${current.id}`, theme.snapshot(current.name), 'PUT');
      if (!mounted) return;
      select(saved);
      notice = `Saved the changes to ${saved.name}.`;
      await loadLibrary();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Could not save the changes.';
    } finally {
      busy = false;
    }
  }

  /** The saved theme waiting for its deletion to be confirmed. */
  let removing = $state<NamedTheme | null>(null);

  async function remove() {
    const doomed = removing;
    if (!doomed) return;
    removing = null;
    error = notice = '';
    try {
      await api(`/api/themes/${doomed.id}`, undefined, 'DELETE');
      notice = `Deleted ${doomed.name}.`;
      await loadLibrary();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Could not delete the theme.';
    }
  }

  /** How much of a background picture shows through. */
  const STRENGTH_CHOICES: { value: Strength; label: string }[] = [
    { value: 'faint', label: 'Faint' },
    { value: 'soft', label: 'Soft' },
    { value: 'clear', label: 'Clear' },
  ];

  async function upload(file?: File) {
    if (!file || busy) return;
    busy = true;
    error = notice = '';
    try {
      if (file.size > MAX_BACKGROUND_BYTES) throw new Error('Choose a picture of 8 MB or less.');
      const url = URL.createObjectURL(file);
      try {
        const image = new Image();
        image.src = url;
        await image.decode().catch(() => { throw new Error('This picture could not be opened.'); });
      } finally {
        URL.revokeObjectURL(url);
      }
      const response = await fetch('/api/themes/images', {
        method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not upload this picture.');
      if (mounted) theme.setBackground({ image: result.image, sidebar: theme.background?.sidebar ?? false, ...(theme.background?.strength ? { strength: theme.background.strength } : {}) });
    } catch (err) {
      error = err instanceof Error ? err.message : 'Could not upload this picture.';
    } finally {
      busy = false;
    }
  }

  function style(preset: Preset, background: Background | null): string {
    return Object.entries(previewVariables(preset, background))
      .map(([name, value]) => `${name}:${value}`)
      .join(';');
  }

  function typed(key: keyof Colors, value: string) {
    const hex = value.trim().startsWith('#') ? value.trim() : `#${value.trim()}`;
    theme.setColor(key, hex);
  }
</script>

<!-- A small picture of the app in a theme's colours. -->
{#snippet picture(preset: Preset, background: Background | null = null)}
  <span class="picture" class:spanning={!!background?.sidebar} style={style(preset, background)} aria-hidden="true">
    <span class="p-rail"><i></i><i></i><i></i></span>
    <span class="p-span">
      <span class="p-side"><i></i><i class="on"></i><i></i><i></i></span>
      <span class="p-page">
        <i class="who"></i>
        <i class="line"></i>
        <i class="line short"></i>
        <span class="p-row"><i class="chip c-link"></i><i class="chip c-code"></i><i class="chip c-ok"></i></span>
        <span class="p-box"><i class="send"></i></span>
      </span>
    </span>
  </span>
{/snippet}

<svelte:window onfocus={() => { if (mounted && !busy) void loadLibrary(); }} />

<header class="pane-bar">
  <button class="icon-btn menu" aria-label="Open menu" onclick={onmenu}>
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
      <path d="M3 5.5h14M3 10h14M3 14.5h14" />
    </svg>
  </button>
  <SidebarToggle />
  <h1>Theme</h1>
</header>

<div class="scroll">
  {#if busy}<p class="hint" role="status">Saving…</p>{/if}
  <div class="page" inert={busy} aria-busy={busy}>
    <section class="editor" aria-label="Current theme">
      <div class="current-preview">
        {@render picture({ ...theme.base, ...theme.colors }, theme.background)}
        <strong>{theme.base.name}</strong>
      </div>
      <div class="editor-controls">
        <h2>Background picture</h2>
        <div class="buttons">
          <input hidden type="file" accept="image/png,image/jpeg,image/webp" bind:this={uploadInput}
            onchange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              void upload(file);
            }} />
          <button class="btn" onclick={() => uploadInput.click()}>{theme.background ? 'Replace picture' : 'Upload picture'}</button>
          {#if theme.background}
            <button class="btn" onclick={() => theme.setBackground(null)}>Remove picture</button>
          {/if}
        </div>
        {#if theme.background}
          <label><input type="checkbox" checked={theme.background.sidebar}
            onchange={(event) => theme.setBackground({ ...theme.background!, sidebar: event.currentTarget.checked })} />
            Also show in the sidebar</label>
          <div class="strength" role="radiogroup" aria-label="How much of the picture shows">
            <span class="hint">Picture</span>
            {#each STRENGTH_CHOICES as choice (choice.value)}
              <button class="filter" role="radio" aria-checked={(theme.background.strength ?? 'soft') === choice.value}
                onclick={() => theme.setBackground({ ...theme.background!, strength: choice.value })}>{choice.label}</button>
            {/each}
          </div>
        {:else}
          <small class="hint">PNG, JPEG or WebP, up to 8 MB. The picture is shown behind every page: chats, Notes, Stats and the rest.</small>
        {/if}
        {#if theme.named && theme.unsaved}
          <div class="buttons">
            <button class="btn primary" onclick={saveChanges}>Save changes to {theme.named.name}</button>
          </div>
        {/if}
        <form class="save-form" onsubmit={save}>
          <label for="theme-name">Save as a new theme</label>
          <div class="buttons">
            <input id="theme-name" placeholder="Theme name" maxlength="64" required bind:value={name} />
            <button class="btn primary" disabled={!name.trim()}>Save theme</button>
          </div>
        </form>
        {#if error}<p class="feedback" role="alert">{error}</p>{/if}
        {#if notice}<p class="hint" role="status">{notice}</p>{/if}
      </div>
    </section>

    <details>
      <summary>Customise colours</summary>
      <div class="title-row">
        <button class="btn" disabled={!theme.customized} onclick={() => theme.reset()}>Back to {theme.base.name}</button>
      </div>
      <p class="hint">
        Change any colour of the chosen theme. The rest of the app, such as hover shades and soft backgrounds, is worked out
        from these. Picking another theme starts over from its colours.
      </p>
      <div class="colours">
        {#each groups as group (group)}
          <fieldset>
            <legend>{group}</legend>
            {#each COLOR_FIELDS.filter((field) => field.group === group) as field (field.key)}
              {@const value = theme.colors[field.key]}
              <label class:changed={field.key in theme.custom}>
                <input type="color" {value} aria-label={`${group}: ${field.label}`} oninput={(event) => theme.setColor(field.key, event.currentTarget.value)} />
                <span class="what">{field.label}</span>
                <input
                  type="text"
                  class="hex"
                  {value}
                  maxlength="7"
                  spellcheck="false"
                  aria-label={`${group}: ${field.label}, as a hex code`}
                  onchange={(event) => typed(field.key, event.currentTarget.value)}
                />
              </label>
            {/each}
          </fieldset>
        {/each}
      </div>
    </details>

    <details>
      <summary>Fonts and text size</summary>
      <div class="text">
        <fieldset>
          <legend>Font</legend>
          <div class="choices">
            {#each FONTS as font (font.value)}
              <button class="choice" aria-pressed={theme.font === font.value} style:font-family={font.css} onclick={() => theme.setFont(font.value)}>
                {font.label}
              </button>
            {/each}
          </div>
        </fieldset>
        <fieldset>
          <legend>Code font</legend>
          <div class="choices">
            {#each CODE_FONTS as font (font.value)}
              <button class="choice" aria-pressed={theme.codeFont === font.value} style:font-family={font.css} onclick={() => theme.setCodeFont(font.value)}>
                {font.label}
              </button>
            {/each}
          </div>
        </fieldset>
        <fieldset>
          <legend>Size</legend>
          <div class="choices">
            {#each SIZES as size (size.value)}
              <button class="choice" aria-pressed={theme.size === size.value} onclick={() => theme.setSize(size.value)}>{size.label}</button>
            {/each}
          </div>
        </fieldset>
      </div>
      <p class="sample">
        The quick brown fox jumps over the lazy dog. A <a href="#/theme">link</a>, some <code>inline code</code>, and
        <strong>bold text</strong> look like this.
      </p>
      <pre class="sample code-sample">const greet = (name: string) =&gt; `hello, ${'{'}name{'}'}!`; // 0O 1lI {'{}'} [] =&gt; != &lt;=
for (let i = 0; i &lt; 3; i++) console.log(greet('unixporn'));</pre>
      <p class="hint">The code font is also the terminal's on the Data page.</p>
    </details>

    <section aria-label="Saved themes">
      <h2>Saved themes</h2>
      <p class="hint">Available on every device signed in to this Clack server. Each browser chooses its own theme.</p>
      {#if libraryError}
        <p role="alert">{libraryError} <button class="btn" onclick={loadLibrary}>Retry</button></p>
      {:else if !library.length}
        <p class="hint">{fetching ? 'Loading saved themes…' : 'Your saved themes will appear here.'}</p>
      {/if}
      {#if library.length}
        <div class="grid" role="radiogroup" aria-label="Saved theme">
          {#each library as saved (saved.id)}
            <div class="saved">
              <button class="card" role="radio" aria-checked={theme.preset === saved.id} onclick={() => select(saved)}>
                {@render picture(saved, saved.background)}
                <span class="name">{saved.name}</span><span class="note">{saved.dark ? 'Dark' : 'Light'}{saved.background ? ' · with a picture' : ''}</span>
              </button>
              <button class="delete" aria-label={`Delete ${saved.name}`} title={`Delete ${saved.name}`} onclick={() => (removing = saved)}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.5h6.6L12 4" /></svg>
              </button>
            </div>
          {/each}
        </div>
      {/if}
    </section>
    <section>
      <h2>Built-in themes</h2>
      <p class="hint">
        Pick a look. Many are the colour schemes people share on r/unixporn for their desktops and editors, with the
        terminal's colours to match. It is remembered by this browser, so another device can have its own.
      </p>
      <div class="filters" role="radiogroup" aria-label="Show themes">
        {#each FILTERS as filter (filter.value)}
          <button class="filter" role="radio" aria-checked={show === filter.value} onclick={() => (show = filter.value)}>
            {filter.label} <span>{filter.count}</span>
          </button>
        {/each}
      </div>
      <div class="grid" role="radiogroup" aria-label="Theme">
        {#if show === 'all'}
          <button class="card" role="radio" aria-checked={theme.preset === AUTO} onclick={() => select(AUTO)}>
            <span class="split">
              {@render picture(light)}
              {@render picture(dark)}
            </span>
            <span class="name">Aubergine, automatic</span>
            <span class="note">Light or dark, as the device is set</span>
          </button>
        {/if}
        {#each shown as preset (preset.id)}
          <button class="card" role="radio" aria-checked={theme.preset === preset.id} onclick={() => select(preset.id)}>
            {@render picture(preset)}
            <span class="name">{preset.name}</span>
            <span class="note">{preset.dark ? 'Dark' : 'Light'}</span>
          </button>
        {/each}
      </div>
    </section>

  </div>
</div>

{#if removing}
  <Modal title="Delete theme" onclose={() => (removing = null)}>
    <p>Delete <strong>{removing.name}</strong>? It goes for every device. A browser using it now keeps it until another theme is chosen there.</p>
    <div class="modal-actions">
      <button class="btn" data-autofocus onclick={() => (removing = null)}>Cancel</button>
      <button class="btn delete-confirm" onclick={remove}>Delete</button>
    </div>
  </Modal>
{/if}

<style>
  .editor { grid-template-columns: minmax(150px, 1fr) 2fr; align-items: start; gap: 24px; }
  .current-preview { display: grid; gap: 8px; overflow-wrap: anywhere; }
  .current-preview .picture { height: 145px; }
  .editor-controls, .save-form { display: grid; gap: 8px; min-width: 0; }
  .save-form { margin-top: 8px; }
  .save-form label, summary { font-weight: 700; }
  .buttons { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  #theme-name { min-width: 0; max-width: 100%; padding: 6px 9px; color: var(--text); background: var(--bg); border: 1px solid var(--border-strong); border-radius: 6px; }
  .feedback { color: var(--danger); margin: 0; }
  summary { cursor: pointer; font-size: 17px; }
  details { border-top: 1px solid var(--border); padding-top: 14px; }
  details[open] > summary { margin-bottom: 12px; }
  .card { min-width: 0; overflow-wrap: anywhere; }
  @media (max-width: 600px) {
    .editor { grid-template-columns: minmax(0, 1fr); gap: 14px; }
  }
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 24px 20px calc(32px + env(safe-area-inset-bottom));
  }

  .page {
    display: grid;
    gap: 36px;
    max-width: 980px;
  }

  section {
    display: grid;
    gap: 10px;
  }

  h2 {
    margin: 0;
    font-size: 18px;
    font-weight: 900;
  }

  .hint {
    margin: 0;
    max-width: 640px;
    color: var(--muted);
  }

  .title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
    gap: 14px;
    margin-top: 4px;
  }

  .card {
    display: grid;
    gap: 2px;
    padding: 8px 8px 10px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    color: inherit;
    text-align: left;
  }

  .card:hover {
    border-color: var(--border-strong);
  }

  .card[aria-checked='true'] {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent);
  }

  .name {
    margin-top: 8px;
    padding: 0 2px;
    font-weight: 700;
  }

  .note {
    padding: 0 2px;
    color: var(--muted);
    font-size: 12.5px;
  }

  /* The little picture. Its colours come from the theme it shows, set as variables on the element. */
  .picture {
    display: grid;
    grid-template-columns: 12% 1fr;
    height: 104px;
    border-radius: 6px;
    background: var(--chrome);
    overflow: hidden;
  }

  .split {
    display: grid;
    grid-template-columns: 1fr 1fr;
    border-radius: 6px;
    overflow: hidden;
  }

  .split .picture {
    border-radius: 0;
    grid-template-columns: 16% 30% 1fr;
  }

  .picture i {
    display: block;
    border-radius: 2px;
  }

  .p-rail {
    display: grid;
    align-content: start;
    justify-items: center;
    gap: 5px;
    padding-top: 8px;
  }

  .p-rail i {
    width: 55%;
    aspect-ratio: 1;
    background: var(--chrome-tile);
  }

  /* The sidebar and the page, side by side: with the picture across both, it is on this. */
  .p-span {
    display: grid;
    grid-template-columns: 30% 1fr;
    margin-top: 6px;
    border-top-left-radius: 5px;
    overflow: hidden;
  }

  .spanning .p-span {
    background-image: var(--photo-url);
    background-position: center;
    background-size: cover;
  }

  .p-side {
    display: grid;
    align-content: start;
    gap: 5px;
    padding: 9px 5px;
    background: var(--side);
  }

  .spanning .p-side {
    background: var(--side-veil);
  }

  .p-side i {
    height: 5px;
    width: 80%;
    background: var(--chrome-muted);
    opacity: 0.7;
  }

  .p-side i.on {
    width: 100%;
    height: 9px;
    background: var(--chrome-selected);
    box-shadow: inset 2px 0 0 var(--chrome-selected-bar);
    opacity: 1;
  }

  .p-page {
    display: grid;
    align-content: start;
    gap: 5px;
    padding: 9px 7px 6px;
    background-color: var(--bg);
    background-image: var(--page-photo);
    background-position: center;
    background-size: cover;
  }

  .spanning .p-page {
    background: var(--page-veil);
  }

  .p-page .who {
    width: 34%;
    height: 6px;
    background: var(--text);
  }

  .p-page .line {
    height: 4px;
    background: var(--muted);
    opacity: 0.75;
  }

  .p-page .short {
    width: 62%;
  }

  .p-row {
    display: flex;
    gap: 4px;
  }

  .chip {
    width: 16px;
    height: 6px;
  }

  .chip.c-link {
    background: var(--link);
  }

  .chip.c-code {
    background: var(--code);
  }

  .chip.c-ok {
    background: var(--presence);
  }

  .p-box {
    display: flex;
    justify-content: flex-end;
    align-self: end;
    margin-top: 6px;
    padding: 3px;
    border: 1px solid var(--border-strong);
    border-radius: 3px;
    background: var(--surface);
  }

  .send {
    width: 12px;
    height: 7px;
    background: var(--accent);
  }

  /* Colour fields. */
  .colours {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(270px, 1fr));
    gap: 20px 28px;
    margin-top: 4px;
  }

  fieldset {
    display: grid;
    align-content: start;
    gap: 6px;
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
  }

  legend {
    margin-bottom: 6px;
    padding: 0;
    color: var(--muted);
    font-size: 13px;
    font-weight: 700;
  }

  label {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  input[type='color'] {
    flex: none;
    width: 34px;
    height: 28px;
    padding: 0;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    background: none;
    cursor: pointer;
  }

  input[type='color']::-webkit-color-swatch-wrapper {
    padding: 2px;
  }

  input[type='color']::-webkit-color-swatch {
    border: 0;
    border-radius: 3px;
  }

  .what {
    flex: 1;
    min-width: 0;
  }

  .changed .what::after {
    content: ' •';
    color: var(--accent);
  }

  .hex {
    width: 86px;
    height: 28px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    font: 12.5px var(--mono);
  }

  .text {
    display: grid;
    gap: 20px;
  }

  .filters {
    display: flex;
    gap: 6px;
  }

  .filter {
    padding: 4px 12px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface);
    color: inherit;
    font-size: 13.5px;
  }

  .filter span {
    color: var(--muted);
    font-size: 12px;
  }

  .filter[aria-checked='true'] {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .code-sample {
    margin-top: 0;
    overflow-x: auto;
    font: 13.5px/1.55 var(--mono);
    white-space: pre;
  }

  .choices {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .choice {
    min-height: 34px;
    padding: 4px 14px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: inherit;
  }

  .choice:hover {
    border-color: var(--border-strong);
  }

  .choice[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--accent-soft);
    font-weight: 700;
  }

  .sample {
    max-width: 640px;
    margin: 6px 0 0;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
  }

  .sample a {
    color: var(--link);
  }

  .sample code {
    padding: 0.1em 0.3em;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--sunken);
    color: var(--code);
    font: 0.8em var(--mono);
  }

  @media (max-width: 820px) {
    .scroll {
      padding-left: 14px;
      padding-right: 14px;
    }
  }

  .strength {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .strength .hint {
    margin: 0 4px 0 0;
  }

  /* A saved theme's card, with its delete button in the corner. */
  .saved {
    position: relative;
    display: grid;
  }

  .delete {
    position: absolute;
    top: 14px;
    right: 14px;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--muted);
    opacity: 0;
    transition: opacity 0.15s;
  }

  .saved:hover .delete,
  .delete:focus-visible {
    opacity: 1;
  }

  .delete:hover {
    border-color: var(--danger);
    color: var(--danger);
  }

  @media (hover: none) {
    .delete {
      opacity: 1;
    }
  }

  /* As in the other delete dialogs. */
  .delete-confirm {
    border-color: var(--danger);
    background: var(--danger);
    color: #fff;
  }

  .delete-confirm:hover {
    filter: brightness(1.08);
  }

  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 16px;
  }
</style>
