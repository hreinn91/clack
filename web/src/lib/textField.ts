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
