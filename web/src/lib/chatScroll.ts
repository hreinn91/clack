// A chat follows the end of its conversation (new output stays in sight)
// until the person moves away from it. Only the person: the browser moves the
// view by itself too, while a chat opens or its replies render, and that must
// not count as leaving the end (see Chat.svelte). Code that moves the
// conversation on the person's behalf (to a match found in it, to a diagram)
// says so here, so the chat stops following and leaves the view where it was put.

/** The event a conversation's scroller receives when code moves it on purpose. */
export const JUMP_EVENT = 'clack-jump';

/** Find and direct jumps need the entire history in this pane immediately. */
export const HISTORY_EVENT = 'clack-show-history';

/** The conversation `inside` is in is being moved on purpose: it stops following its end. */
export function jumped(inside: Element | null | undefined): void {
  inside?.closest('[data-conversation]')?.dispatchEvent(new CustomEvent(JUMP_EVENT));
}
