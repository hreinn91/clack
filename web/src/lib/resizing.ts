/**
 * While something that changes a chat's width is being dragged (the sidebar's
 * edge, the divider between two chats, the window itself), messages out of
 * sight are not laid out again at every step (see Message.svelte): a long
 * chat then resizes as smoothly as a short one. Browsers that skip them all
 * the time (Chromium) lose nothing. WebKit, which only skips them now, is not
 * being scrolled during a drag, so the view stays put, and it lays them out
 * once when the drag ends. Each message keeps its last size meanwhile.
 */
let holds = 0;

/** Marks the page as being resized until the returned function is called. */
export function holdResizing(): () => void {
  if (holds++ === 0) document.documentElement.classList.add('resizing');
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--holds === 0) document.documentElement.classList.remove('resizing');
  };
}

/** The window being resized counts too, until it has been still for a moment. */
export function installWindowResizing(): void {
  let release: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener('resize', () => {
    release ??= holdResizing();
    clearTimeout(timer);
    timer = setTimeout(() => {
      release?.();
      release = null;
    }, 250);
  });
}
