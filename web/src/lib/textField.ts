// The message box is a plain text box, or the Markdown editor when Markdown
// is switched on. The @ list and stepping back through earlier messages work
// the same in either, through this.

export interface TextField {
  /** Where typing, clicks and focus happen, and where the @ list's screen-reader attributes go. */
  element: HTMLElement;
  value(): string;
  /** Where the selection starts and ends (the same place when it is just the cursor). */
  selection(): { start: number; end: number };
  /** Replace the selected range as a single, undoable edit. */
  insert(text: string): void;
  focused(): boolean;
  focus(): void;
  /** Puts the cursor (or a selection) there, and the keyboard in the box. */
  select(start: number, end?: number): void;
}

export function textareaField(area: HTMLTextAreaElement): TextField {
  return {
    element: area,
    value: () => area.value,
    selection: () => ({ start: area.selectionStart, end: area.selectionEnd }),
    insert(text) {
      area.focus();
      if (!document.execCommand?.('insertText', false, text)) {
        area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end');
        area.dispatchEvent(new Event('input', { bubbles: true }));
      }
    },
    focused: () => document.activeElement === area,
    focus: () => area.focus(),
    select(start, end = start) {
      area.focus();
      area.setSelectionRange(start, end);
    },
  };
}
