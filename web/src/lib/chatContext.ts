import { getContext, setContext } from 'svelte';
import type { ChatSession } from './chat.svelte';
import { app } from './state.svelte';

// Which chat a component belongs to. A page can show two chats side by side,
// so a chat's header, conversation and message box read the chat of the pane
// they are in, which Chat.svelte provides. Anywhere else (a page with no pane,
// the Edit-mode chat), it is the chat on the left.

const KEY = Symbol('chat');

export function setChat(chat: ChatSession): void {
  setContext(KEY, chat);
}

export function getChat(): ChatSession {
  return getContext<ChatSession | undefined>(KEY) ?? app.left;
}
