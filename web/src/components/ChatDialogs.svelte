<script lang="ts">
  import { folderPlace, modelName, providerMaker, providerName, within as inside } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import { artifacts } from '../lib/artifacts.svelte';
  import FolderFinder from './FolderFinder.svelte';
  import Modal from './Modal.svelte';

  // The questions asked about one chat: what to call it, which folder it
  // should work in, and whether it should really be deleted.
  const dialog = $derived(app.dialog);

  let value = $state('');
  let busy = $state(false);
  let error = $state('');
  /** What happens to a deleted chat's artifacts: kept, unless chosen otherwise. */
  let artifactChoice = $state<'keep' | 'delete'>('keep');
  const chatArtifacts = $derived(dialog?.kind === 'delete' ? artifacts.forChat(dialog.session.sessionId) : []);
  /** The chats it started: deleted or archived with it, or left as chats of their own. */
  const chatChildren = $derived(dialog && (dialog.kind === 'delete' || dialog.kind === 'archive') ? app.childrenOf(dialog.session.sessionId) : []);
  let childChoice = $state<'keep' | 'too'>('too');

  // Each time a dialog opens it starts from the chat as it is now.
  $effect(() => {
    if (!dialog) return;
    value = dialog.kind === 'rename' ? dialog.session.title : '';
    error = '';
    busy = false;
    artifactChoice = 'keep';
    // Archiving puts its children away with it unless chosen otherwise; deleting keeps them unless chosen otherwise.
    childChoice = dialog.kind === 'archive' ? 'too' : 'keep';
  });

  // The folder list may be stale (folders made or deleted elsewhere): read it again when the dialog opens.
  $effect(() => {
    if (dialog?.kind === 'move') void app.loadFolders();
  });

  function close() {
    if (!busy) app.dialog = null;
  }

  async function run(action: () => Promise<void>) {
    busy = true;
    error = '';
    try {
      await action();
      app.dialog = null;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  // ---- deleting a folder from the chat tree ----

  const folder = $derived(app.deletingFolder);
  const within = (path: string) => folder !== null && inside(path, folder);
  /** The chats that work in the folder, or in one inside it. They stay, but lose their folder. */
  const folderChats = $derived(app.sessions.filter((chat) => !chat.missing && within(chat.folder)));
  const subfolders = $derived(app.folders.filter((entry) => entry.name !== folder && within(entry.name)).length);
  const busyChat = $derived(folderChats.some((chat) => chat.running));

  $effect(() => {
    if (folder === null) return;
    error = '';
    busy = false;
  });

  function closeFolder() {
    if (!busy) app.deletingFolder = null;
  }

  async function removeFolder(event: SubmitEvent) {
    event.preventDefault();
    if (folder === null || busy) return;
    busy = true;
    error = '';
    try {
      await app.deleteFolder(folder);
      app.deletingFolder = null;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  // ---- taking an added outside folder off the list ----

  const root = $derived(app.removingRoot);
  const rootChats = $derived(root ? app.sessions.filter((chat) => inside(chat.folder, root.path)).length : 0);

  $effect(() => {
    if (root === null) return;
    error = '';
    busy = false;
  });

  function closeRoot() {
    if (!busy) app.removingRoot = null;
  }

  async function forget(event: SubmitEvent) {
    event.preventDefault();
    if (root === null || busy) return;
    busy = true;
    error = '';
    try {
      await app.removeRoot(root.path);
      app.removingRoot = null;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  // ---- moving the open chat to the other agent ----

  const switching = $derived(app.switching);
  const target = $derived(switching ? app.usages[switching.provider] : undefined);
  /** The target agent's most-used limit, so it is clear what the switch will cost. */
  const tightest = $derived(
    target?.available ? target.windows.reduce<(typeof target.windows)[number] | undefined>((worst, w) => (!worst || w.used > worst.used ? w : worst), undefined) : undefined,
  );

  function closeSwitch() {
    app.switching = null;
  }

  function confirmSwitch(event: SubmitEvent) {
    event.preventDefault();
    if (!switching) return;
    // The chat it was asked in, whichever side it is on.
    app.chatFor(switching.chatId)?.configure(switching.model, switching.effort, switching.provider);
    app.switching = null;
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!dialog) return;
    const { kind, session } = dialog;
    if (kind === 'rename') void run(() => app.renameChat(session.sessionId, value));
    else if (kind === 'delete' && session.imported) void run(() => app.archiveChat(session.sessionId, true));
    else if (kind === 'delete') void run(() => app.deleteChat(session.sessionId, artifactChoice === 'delete', childChoice === 'too'));
    else if (kind === 'archive') void run(() => app.archiveChat(session.sessionId, true, childChoice === 'too'));
    // Moving happens when a folder is picked in the finder.
  }
</script>

{#if dialog}
  {@const session = dialog.session}
  <Modal title={dialog.kind === 'rename' ? 'Rename chat' : dialog.kind === 'move' ? 'Change folder' : dialog.kind === 'archive' ? 'Archive chat' : dialog.session.imported ? 'Remove from Clack' : 'Delete chat'} onclose={close} top={dialog.kind === 'move'} width={dialog.kind === 'move' ? 640 : undefined}>
    <form onsubmit={submit}>
      {#if dialog.kind === 'rename'}
        <h2>Rename chat</h2>
        <input type="text" aria-label="Chat name" maxlength="120" bind:value />
      {:else if dialog.kind === 'move'}
        <h2>Change folder</h2>
        <p>
          <strong>{session.title}</strong> works in <code>{folderPlace(session.folder, app.home)}</code>. Find another folder, or type a new name
          to create one. {providerName(app.provider)} works there from the next message; no files are moved.
        </p>
        <FolderFinder
          current={session.folder}
          {busy}
          action="Move here"
          placeholder="Find a folder, or name a new one"
          onpick={(path) => void run(() => app.moveChat(session.sessionId, path))}
        />
      {:else if dialog.kind === 'archive'}
        <h2>Archive this chat?</h2>
        <p>
          <strong>{session.title}</strong> started {chatChildren.length === 1 ? 'a sub session' : `${chatChildren.length} sub sessions`}.
          Archived chats are kept, out of the main list, until they are taken out or written in again.
        </p>
        <fieldset class="choice">
          <legend>Its {chatChildren.length === 1 ? 'sub session' : 'sub sessions'}</legend>
          <label><input type="radio" bind:group={childChoice} value="too" /> Archive {chatChildren.length === 1 ? 'it' : 'them'} too</label>
          <label><input type="radio" bind:group={childChoice} value="keep" /> Leave {chatChildren.length === 1 ? 'it' : 'them'} in the list</label>
        </fieldset>
      {:else if session.imported}
        <h2>Remove this chat from Clack?</h2>
        <p>“{session.title}” will move to Archived. You can restore it there at any time.</p>
        <p class="reassurance"><strong>The original Antigravity conversation and all files stay intact.</strong></p>
      {:else}
        <h2>Delete this chat?</h2>
        <p>
          <strong>{session.title}</strong> will be removed for good, and cannot be brought back. The files in
          <code>{session.folder}</code> stay where they are. Saved plans remain in <strong>Plans</strong> until you delete them there.
        </p>
        {#if chatArtifacts.length}
          <fieldset class="choice">
            <legend>Its {chatArtifacts.length === 1 ? 'artifact' : `${chatArtifacts.length} artifacts`}</legend>
            <label><input type="radio" bind:group={artifactChoice} value="keep" /> Keep {chatArtifacts.length === 1 ? 'it' : 'them'} on the Artifacts page</label>
            <label><input type="radio" bind:group={artifactChoice} value="delete" /> Delete {chatArtifacts.length === 1 ? 'it' : 'them'} too</label>
          </fieldset>
        {/if}
        {#if chatChildren.length}
          <fieldset class="choice">
            <legend>{chatChildren.length === 1 ? 'Its sub session' : `Its ${chatChildren.length} sub sessions`}</legend>
            <label><input type="radio" bind:group={childChoice} value="keep" /> Keep {chatChildren.length === 1 ? 'it' : 'them'}, as {chatChildren.length === 1 ? 'a chat' : 'chats'} of {chatChildren.length === 1 ? 'its' : 'their'} own</label>
            <label><input type="radio" bind:group={childChoice} value="too" /> Delete {chatChildren.length === 1 ? 'it' : 'them'} too</label>
          </fieldset>
        {/if}
      {/if}

      {#if error}<p class="error" role="alert">{error}</p>{/if}

      <div class="actions">
        <!-- For a deletion the keyboard starts on Cancel, so a stray Enter deletes nothing. -->
        <button type="button" class="btn" data-autofocus={dialog.kind === 'delete' ? '' : undefined} onclick={close} disabled={busy}>Cancel</button>
        {#if dialog.kind === 'rename'}
          <button class="btn primary" disabled={busy || !value.trim() || value.trim() === session.title}>Save</button>
        {:else if dialog.kind === 'delete'}
          <button class="btn" class:delete={!session.imported} disabled={busy}>{session.imported ? 'Remove from Clack' : 'Delete'}</button>
        {:else if dialog.kind === 'archive'}
          <button class="btn primary" disabled={busy}>Archive</button>
        {/if}
      </div>
    </form>
  </Modal>
{/if}

{#if folder !== null}
  <Modal title="Delete folder" onclose={closeFolder}>
    <form onsubmit={removeFolder}>
      <h2>Delete this folder?</h2>
      <p>
        <code>{folderPlace(folder, app.home)}</code> and everything in it{subfolders
          ? `, including ${subfolders} folder${subfolders === 1 ? '' : 's'} inside it,`
          : ''} will be deleted for good. The files cannot be brought back.
      </p>
      {#if folderChats.length}
        <p>
          {folderChats.length === 1 ? '1 chat works' : `${folderChats.length} chats work`} in it. The
          {folderChats.length === 1 ? 'chat is' : 'chats are'} kept and move to the Archived list, where the folder can be
          recreated empty or another one picked.
        </p>
      {/if}
      {#if busyChat}<p class="error">A chat in this folder is still working. Stop it or wait for it to finish first.</p>{/if}

      {#if error}<p class="error" role="alert">{error}</p>{/if}

      <div class="actions">
        <!-- The keyboard starts on Cancel, so a stray Enter deletes nothing. -->
        <button type="button" class="btn" data-autofocus="" onclick={closeFolder} disabled={busy}>Cancel</button>
        <button class="btn delete" disabled={busy || busyChat}>Delete folder</button>
      </div>
    </form>
  </Modal>
{/if}

{#if root !== null}
  <Modal title="Remove folder" onclose={closeRoot}>
    <form onsubmit={forget}>
      <h2>Remove this folder from clack?</h2>
      <p>
        <code>{root.label}</code> leaves the sidebar, and new chats can no longer work in it.
      </p>
      <p class="reassurance"><strong>Nothing in the folder is deleted or changed.</strong></p>
      {#if rootChats}
        <p>
          {rootChats === 1 ? 'Its 1 chat leaves' : `Its ${rootChats} chats leave`} the sidebar too. Add the folder again
          to get {rootChats === 1 ? 'it' : 'them'} back.
        </p>
      {/if}

      {#if error}<p class="error" role="alert">{error}</p>{/if}

      <div class="actions">
        <button type="button" class="btn" data-autofocus="" onclick={closeRoot} disabled={busy}>Cancel</button>
        <button class="btn primary" disabled={busy}>Remove</button>
      </div>
    </form>
  </Modal>
{/if}

{#if switching}
  {@const to = providerName(switching.provider)}
  {@const from = providerName(app.chatFor(switching.chatId)?.provider ?? app.provider)}
  <Modal title={`Switch to ${to}`} onclose={closeSwitch}>
    <form onsubmit={confirmSwitch}>
      <h2>Carry on with {to}?</h2>
      <p>
        This chat moves from {from} to <strong>{to}{switching.model ? ` · ${modelName(switching.model)}` : ''}</strong>
        ({providerMaker(switching.provider)}). {to} starts fresh: with your next message it is handed the conversation so far as text,
        with older parts shortened. What {from} changed in the folder stays on disk; what it read or ran is not in {to}'s memory.
      </p>
      {#if switching.provider === 'antigravity'}
        <p>Antigravity starts in <strong>{app.chatFor(switching.chatId)?.meta?.mode === 'plan' ? 'Plan only' : 'Ask before changes'}</strong>.</p>
      {/if}
      <p>
        Usage from then on counts against your {switching.provider === 'codex' ? 'ChatGPT' : to} plan{tightest
          ? ` (${tightest.label.toLowerCase()}: ${tightest.used}% used)`
          : ''}. You can switch back later; the chat keeps both parts.
      </p>
      <div class="actions">
        <button type="button" class="btn" data-autofocus="" onclick={closeSwitch}>Cancel</button>
        <button class="btn primary">Switch to {to}</button>
      </div>
    </form>
  </Modal>
{/if}

<style>
  form {
    display: grid;
    gap: 12px;
    padding: 20px 24px;
    min-height: 0;
    overflow-y: auto;
  }

  h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 900;
  }

  p {
    margin: 0;
  }

  code {
    padding: 0.1em 0.3em;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--sunken);
    font: 0.85em var(--mono);
  }

  input {
    min-height: 40px;
    padding: 6px 12px;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    background: var(--bg);
    font-size: 16px;
  }

  .reassurance {
    padding: 8px 12px;
    border-left: 3px solid var(--accent);
    border-radius: 4px;
    background: var(--accent-soft);
  }

  .error {
    color: var(--danger);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
  }

  .delete {
    border-color: var(--danger);
    background: var(--danger);
    color: #fff;
  }

  .delete:hover:not(:disabled) {
    background: var(--danger);
    filter: brightness(1.1);
  }

  .choice {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
  }

  .choice legend {
    padding: 0 4px;
    color: var(--muted);
    font-size: 13px;
    font-weight: 700;
  }

  .choice label {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .choice input {
    min-height: 0;
    accent-color: var(--accent);
  }
</style>
