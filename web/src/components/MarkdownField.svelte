<script lang="ts">
  import { onMount } from 'svelte';
  import type { PasteRange } from '../../../shared/protocol';
  import type { MarkdownEditor } from '../lib/markdownEditor';
  import type { TextField } from '../lib/textField';

  let {
    value,
    pastes,
    markdown,
    placeholder,
    disabled,
    onchange,
    onkeydown,
    onpaste,
    onupdate,
    host = $bindable(),
    field = $bindable(),
  }: {
    value: string;
    pastes: PasteRange[];
    markdown: boolean;
    placeholder: string;
    disabled: boolean;
    onchange: (text: string, pastes: PasteRange[], typed: boolean) => void;
    onkeydown: (event: KeyboardEvent) => void;
    onpaste: (event: ClipboardEvent) => void;
    onupdate: () => void;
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
        markdown,
        placeholder,
        disabled,
        onchange,
        onkeydown,
        onpaste,
        onupdate,
      });
      editor = made;
      field = made.field;
    });
    return () => {
      gone = true;
      made?.destroy();
      field = undefined;
    };
  });

  // Text changed from outside the editor: another chat's draft, an earlier message, a mention picked.
  $effect(() => {
    editor?.setDraft(value, pastes);
  });

  $effect(() => {
    editor?.setMarkdown(markdown);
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
