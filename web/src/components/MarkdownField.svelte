<script lang="ts">
  import { onMount } from 'svelte';
  import type { MarkdownEditor } from '../lib/markdownEditor';
  import type { TextField } from '../lib/textField';

  // The message box with Markdown switched on (see lib/markdownEditor). The
  // editor is fetched the first time it is needed; until it is there, the
  // box keeps its place.

  let {
    value,
    placeholder,
    disabled,
    onchange,
    onkeydown,
    onpaste,
    onupdate,
    focusAt = null,
    host = $bindable(),
    field = $bindable(),
  }: {
    value: string;
    placeholder: string;
    disabled: boolean;
    onchange: (text: string, typed: boolean) => void;
    onkeydown: (event: KeyboardEvent) => void;
    onpaste: (event: ClipboardEvent) => void;
    onupdate: () => void;
    /** Where to put the cursor once the editor is there, with the keyboard in it; null leaves it be. */
    focusAt?: number | null;
    /** The element the editor is in, which the message box sizes. */
    host?: HTMLElement;
    field?: TextField;
  } = $props();

  let editor = $state.raw<MarkdownEditor>();

  onMount(() => {
    let gone = false;
    let made: MarkdownEditor | undefined;
    void import('../lib/markdownEditor').then(({ createMarkdownEditor }) => {
      if (gone || !host) return;
      made = createMarkdownEditor(host, {
        text: value,
        placeholder,
        disabled,
        onchange,
        onkeydown,
        onpaste,
        onupdate,
      });
      editor = made;
      field = made.field;
      if (focusAt !== null) made.field.select(focusAt);
    });
    return () => {
      gone = true;
      made?.destroy();
      field = undefined;
    };
  });

  // Text changed from outside the editor: another chat's draft, an earlier message, a mention picked.
  $effect(() => {
    const next = value;
    if (editor && next !== editor.text()) editor.setText(next);
  });

  $effect(() => {
    editor?.setPlaceholder(placeholder);
  });

  $effect(() => {
    editor?.setDisabled(disabled);
  });
</script>

<div class="host" bind:this={host}></div>

<style>
  /* As tall as the text, from two lines up to the limit the message box sets; then it scrolls. */
  .host {
    display: flex;
    flex-direction: column;
    min-height: calc(2 * 1.45em + 6px);
    max-height: 240px;
    font-size: 16px;
    line-height: 1.45;
  }

  .host :global(.cm-editor) {
    flex: 1 1 auto;
    min-height: 0;
  }

  /* On a phone screen, one line leaves more of the conversation in view. */
  @media (max-width: 520px) {
    .host {
      min-height: calc(1.45em + 6px);
    }
  }
</style>
