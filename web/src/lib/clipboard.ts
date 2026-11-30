/**
 * Puts text on the clipboard. Throws when that did not work.
 *
 * Over plain HTTP on the local network the Clipboard API is not there, so the
 * old way is used instead: a hidden text field, selected and copied.
 */
export async function copyText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  // Selecting the hidden field takes the focus; it goes back where it was.
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const field = document.createElement('textarea');
  field.value = value;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;left:-9999px;top:0';
  document.body.append(field);
  try {
    field.select();
    if (!document.execCommand('copy')) throw new Error('Copy unavailable');
  } finally {
    field.remove();
    focused?.focus({ preventScroll: true });
  }
}
