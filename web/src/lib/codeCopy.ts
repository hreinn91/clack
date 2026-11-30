import { copyText } from './clipboard';

/**
 * The copy buttons on code blocks in rendered markdown (see markdown.ts).
 * One listener for the whole page, so replies that are still streaming in,
 * notes and artifacts all work the same without each wiring up their own.
 *
 * With a mouse the button shows while the pointer is over the block. A touch
 * screen has no hover, so a tap on the block shows it, and a tap anywhere
 * else puts it away again; the button itself copies. A tap on the block never
 * copies by itself, so scrolling or selecting the code is safe.
 */
const SHOWN = 'shown';
const SETTLE_MS = 1600;
const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** The code in a block, without the newline every fenced block ends with. */
function codeOf(box: Element): string {
  return (box.querySelector('pre > code')?.textContent ?? '').replace(/\n$/, '');
}

async function copy(button: HTMLButtonElement): Promise<void> {
  const box = button.closest('.code-block');
  if (!box) return;
  let ok = true;
  try {
    await copyText(codeOf(box));
  } catch {
    ok = false;
  }
  button.classList.remove('ok', 'failed');
  // Read the layout once, so the same animation can play again on a second copy.
  void button.offsetWidth;
  button.classList.add(ok ? 'ok' : 'failed');
  const label = ok ? 'Copied' : 'Copy failed';
  button.title = label;
  button.setAttribute('aria-label', label);
  clearTimeout(timers.get(button));
  timers.set(
    button,
    setTimeout(() => {
      button.classList.remove('ok', 'failed');
      button.title = 'Copy code';
      button.setAttribute('aria-label', 'Copy code');
    }, SETTLE_MS),
  );
}

function onClick(event: MouseEvent): void {
  const target = event.target instanceof Element ? event.target : null;
  const button = target?.closest<HTMLButtonElement>('button.code-copy');
  if (button) {
    event.preventDefault();
    void copy(button);
    return;
  }
  const box = target?.closest('.code-block') ?? null;
  for (const shown of document.querySelectorAll(`.code-block.${SHOWN}`)) if (shown !== box) shown.classList.remove(SHOWN);
  box?.classList.add(SHOWN);
}

let installed = false;

export function installCodeCopy(): void {
  if (installed) return;
  installed = true;
  document.addEventListener('click', onClick);
}
