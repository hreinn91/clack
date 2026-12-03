<script lang="ts">
  import SidebarToggle from './SidebarToggle.svelte';
  import { onMount } from 'svelte';
  import type { DeviceInfo, DeviceVia } from '../../../shared/protocol';
  import { ago } from '../lib/format';
  import { app } from '../lib/state.svelte';

  let { onmenu }: { onmenu: () => void } = $props();

  let now = $state(Date.now());
  let starting = $state(false);
  let svg = $state('');
  let address = $state('');
  /** The device being renamed or asked about, and what is typed for it. */
  let editing = $state<string | null>(null);
  let draftName = $state('');
  let confirming = $state<string | null>(null);
  let busy = $state(false);
  let error = $state('');

  onMount(() => {
    void app.loadDevices();
    const tick = setInterval(() => (now = Date.now()), 1000);
    return () => {
      clearInterval(tick);
      // A code is only worth showing while someone is looking at it.
      app.closePairing();
    };
  });

  function isLoopback(host: string): boolean {
    return /^(localhost|127(\.\d+){3}|\[::1\])$/.test(host) || host.endsWith('.localhost');
  }

  // A page opened at localhost can't be reached from a phone, so that address is never put in a code.
  const loopback = isLoopback(location.hostname);
  const known = $derived([...new Set([...(loopback ? [] : [location.origin]), ...(app.pairing?.urls ?? [])])]);

  /**
   * Typed in when neither this page nor the server knows an address other
   * devices can use: a page at localhost in Docker. Remembered in this browser.
   */
  const TYPED_KEY = 'clack.pairAddress';
  let typed = $state(savedTyped());
  let typing = $state('');
  let typedError = $state('');
  const addresses = $derived(known.length ? known : typed ? [typed] : []);

  function savedTyped(): string {
    try {
      return localStorage.getItem(TYPED_KEY) ?? '';
    } catch {
      return '';
    }
  }

  function useTyped(event: SubmitEvent) {
    event.preventDefault();
    typedError = '';
    const raw = typing.trim();
    let url: URL;
    try {
      url = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
    } catch {
      typedError = 'That is not an address.';
      return;
    }
    if (isLoopback(url.hostname)) {
      typedError = 'That address only works on this computer. Type the one other devices use, such as 192.168.1.20.';
      return;
    }
    // Without a port, the one this page is open on: in Docker, the one the host publishes.
    if (!url.port && location.port) url.port = location.port;
    typed = url.origin;
    typing = '';
    try {
      localStorage.setItem(TYPED_KEY, typed);
    } catch {
      // Used this time, not remembered.
    }
  }

  function forgetTyped() {
    typed = '';
    try {
      localStorage.removeItem(TYPED_KEY);
    } catch {
      // Nothing was remembered.
    }
  }
  const left = $derived(app.pairing ? Math.max(0, Math.ceil((app.pairing.expiresAt - now) / 1000)) : 0);
  const expired = $derived(app.pairing !== null && left === 0);

  $effect(() => {
    if (!addresses.includes(address)) address = addresses[0] ?? '';
  });

  // The QR code is drawn here in the browser: the code inside it never goes anywhere but this screen.
  $effect(() => {
    const pairing = app.pairing;
    const base = address;
    if (!pairing || !base) {
      svg = '';
      return;
    }
    let stale = false;
    void import('qrcode').then(async (QRCode) => {
      const drawn = await QRCode.toString(`${base.replace(/\/+$/, '')}/#pair=${pairing.code}`, {
        type: 'svg',
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#000000', light: '#ffffff' },
      });
      if (!stale) svg = drawn;
    });
    return () => (stale = true);
  });

  async function show() {
    starting = true;
    await app.newPairing();
    starting = false;
  }

  function countdown(seconds: number): string {
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  const VIA: Record<DeviceVia, string> = {
    token: 'with the access token',
    pair: 'with a sign-in code',
    legacy: 'before devices were listed',
  };

  function signedIn(device: DeviceInfo): string {
    const day = new Date(device.created).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    return device.via === 'legacy' ? `Signed in ${VIA.legacy}` : `Signed in ${day}, ${VIA[device.via]}`;
  }

  function active(device: DeviceInfo): string {
    if (device.current) return 'This device';
    const since = ago(device.lastSeen);
    return since === 'now' ? 'Active now' : /^\d/.test(since) ? `Active ${since} ago` : `Active ${since}`;
  }

  function startRename(device: DeviceInfo) {
    editing = device.id;
    confirming = null;
    draftName = device.name;
    error = '';
  }

  async function act(work: () => Promise<void>) {
    busy = true;
    error = '';
    try {
      await work();
      editing = null;
      confirming = null;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }
</script>

<header class="pane-bar">
  <button class="icon-btn menu" aria-label="Open menu" onclick={onmenu}>
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
      <path d="M3 5.5h14M3 10h14M3 14.5h14" />
    </svg>
  </button>
  <SidebarToggle />
  <h1>Devices</h1>
</header>

<div class="scroll">
  <div class="page">
    <section>
      <h2>Sign in another device</h2>
      <p class="hint">
        Scan the code with the other device's camera to sign it in without typing the token. A code signs in one device,
        once, and stops working after two minutes.
      </p>

      {#if app.pairedName}
        <div class="card done" role="status">
          <svg width="22" height="22" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 10.5l4 4 8-9" />
          </svg>
          <p><strong>{app.pairedName}</strong> is signed in.</p>
          <div class="actions">
            <button class="btn" disabled={starting} onclick={show}>Sign in another</button>
            <button class="btn ghost" onclick={() => app.closePairing()}>Done</button>
          </div>
        </div>
      {:else if app.pairing}
        <div class="card pair">
          {#if !addresses.length}
            <form class="side" onsubmit={useTyped}>
              <p class="note">
                This page is open at {location.host}, which other devices can't reach, and the server doesn't know an address
                they can. Type the address other devices open Clack at, or set CLACK_URL on the server.
              </p>
              <label>
                <span>Address other devices use</span>
                <input
                  bind:value={typing}
                  placeholder={`http://192.168.1.20:${location.port || '4317'}`}
                  inputmode="url"
                  autocapitalize="off"
                  autocomplete="off"
                  spellcheck="false"
                  required
                />
              </label>
              {#if typedError}<p class="error" role="alert">{typedError}</p>{/if}
              <div class="actions">
                <button class="btn primary" disabled={!typing.trim()}>Use this address</button>
                <button type="button" class="btn ghost" onclick={() => app.closePairing()}>Close</button>
              </div>
            </form>
          {:else}
            <div class="qr" class:expired aria-label="Sign-in QR code" role="img">
              <!-- Drawn by the qrcode package from the link above; it holds nothing else. -->
              {#if svg}{@html svg}{:else}<span class="spinner"></span>{/if}
            </div>
            <div class="side">
              {#if expired}
                <p><strong>This code has expired.</strong></p>
              {:else}
                <p class="timer"><strong>{countdown(left)}</strong> left · works once</p>
              {/if}
              {#if addresses.length > 1}
                <label>
                  <span>Address in the code</span>
                  <select bind:value={address}>
                    {#each addresses as option (option)}<option value={option}>{option}</option>{/each}
                  </select>
                </label>
                <p class="small">Pick the one the other device can reach, usually the one starting with 192.168.</p>
              {:else}
                <p class="small">
                  Points at {address}
                  {#if address === typed}· <button class="link" onclick={forgetTyped}>Change</button>{/if}
                </p>
              {/if}
              <div class="actions">
                <button class="btn" class:primary={expired} disabled={starting} onclick={show}>New code</button>
                <button class="btn ghost" onclick={() => app.closePairing()}>Done</button>
              </div>
            </div>
          {/if}
        </div>
      {:else}
        <div>
          <button class="btn primary" disabled={starting} onclick={show}>
            {#if starting}<span class="spinner"></span>{/if}
            Show sign-in code
          </button>
        </div>
      {/if}
    </section>

    <section>
      <h2>Signed-in devices</h2>
      <p class="hint">
        Every browser that is signed in to Clack. Signing one out takes effect at once, even if it has Clack open right now.
      </p>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <ul class="devices">
        {#each app.devices as device (device.id)}
          <li class:current={device.current}>
            {#if editing === device.id}
              <form
                class="rename"
                onsubmit={(event) => {
                  event.preventDefault();
                  void act(() => app.renameDevice(device.id, draftName));
                }}
              >
                <!-- svelte-ignore a11y_autofocus -->
                <input bind:value={draftName} maxlength="60" aria-label="Device name" autofocus required />
                <button class="btn primary" disabled={busy || !draftName.trim()}>Save</button>
                <button type="button" class="btn ghost" onclick={() => (editing = null)}>Cancel</button>
              </form>
            {:else}
              <div class="row">
                <span class="icon" aria-hidden="true">
                  {#if /iPhone|Android/.test(device.name)}
                    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">
                      <rect x="5.5" y="2" width="9" height="16" rx="2" />
                      <path d="M9 15.5h2" stroke-linecap="round" />
                    </svg>
                  {:else}
                    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">
                      <rect x="2.5" y="3.5" width="15" height="10" rx="1.5" />
                      <path d="M7 17h6M10 13.5V17" stroke-linecap="round" />
                    </svg>
                  {/if}
                </span>
                <div class="what">
                  <strong>{device.name}</strong>
                  <span class="meta">
                    <span class:here={device.current}>{active(device)}</span>
                    <span>{signedIn(device)}</span>
                  </span>
                </div>
                {#if confirming !== device.id}
                  <div class="actions">
                    <button class="btn ghost" onclick={() => startRename(device)}>Rename</button>
                    <button
                      class="btn"
                      onclick={() => {
                        confirming = device.id;
                        editing = null;
                        error = '';
                      }}>Sign out</button
                    >
                  </div>
                {/if}
              </div>
              {#if confirming === device.id}
                <div class="confirm">
                  <span>
                    {device.current ? 'Sign this device out? You will need the token or a sign-in code to get back in.' : `Sign ${device.name} out?`}
                  </span>
                  <div class="actions">
                    <button class="btn danger" disabled={busy} onclick={() => act(() => app.signOutDevice(device.id))}>Sign out</button>
                    <button class="btn ghost" onclick={() => (confirming = null)}>Cancel</button>
                  </div>
                </div>
              {/if}
            {/if}
          </li>
        {:else}
          <li class="empty"><span class="spinner"></span> Loading…</li>
        {/each}
      </ul>
      <p class="small">
        Changing the access token signs every device out at once. Every sign-in, sign-out and refused attempt is recorded
        in <a href="#/debug/log">Logs</a>.
      </p>
    </section>
  </div>
</div>

<style>
  .scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 24px 20px calc(32px + env(safe-area-inset-bottom));
  }

  .page {
    display: grid;
    gap: 32px;
    max-width: 720px;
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

  p {
    margin: 0;
  }

  .hint,
  .note,
  .small {
    color: var(--muted);
  }

  .small {
    font-size: 13px;
  }

  .error {
    color: var(--danger);
  }

  .card {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 16px 20px;
    padding: 16px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
  }

  .done svg {
    flex: none;
    color: var(--presence);
  }

  .done p {
    flex: 1;
  }

  .qr {
    display: grid;
    place-items: center;
    width: 200px;
    height: 200px;
    flex: none;
    overflow: hidden;
    border-radius: 8px;
    /* White whatever the theme: scanners need dark squares on light. */
    background: #fff;
  }

  .qr :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
  }

  .qr.expired {
    opacity: 0.15;
    filter: blur(3px);
  }

  .pair .side {
    display: grid;
    gap: 10px;
    flex: 1;
    min-width: 200px;
  }

  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--link);
    font: inherit;
    text-decoration: underline;
  }

  .timer strong {
    font-variant-numeric: tabular-nums;
  }

  label {
    display: grid;
    gap: 4px;
    font-size: 13px;
    font-weight: 700;
  }

  select,
  .pair input,
  .rename input {
    min-height: 36px;
    padding: 6px 10px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    font-size: 15px;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .devices {
    display: grid;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .devices li {
    display: grid;
    gap: 10px;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
  }

  .devices li.current {
    border-color: var(--border-strong);
  }

  .devices li.empty {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--muted);
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
  }

  .icon {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    flex: none;
    border-radius: 8px;
    background: var(--sunken);
    color: var(--muted);
  }

  .what {
    display: grid;
    gap: 2px;
    flex: 1;
    min-width: 160px;
  }

  .what strong {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-weight: 900;
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0 12px;
    color: var(--muted);
    font-size: 13px;
  }

  .here {
    color: var(--presence);
    font-weight: 700;
  }

  .rename {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .rename input {
    flex: 1;
    min-width: 160px;
  }

  .confirm {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }

  .btn.danger {
    border-color: var(--danger);
    background: var(--danger);
    color: #fff;
  }

  @media (max-width: 820px) {
    .scroll {
      padding-left: 14px;
      padding-right: 14px;
    }
  }
</style>
