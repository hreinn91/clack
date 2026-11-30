/** A saved theme is a snapshot, including the terminal palette of the original preset. */
export const colorKeys = [
  'chrome', 'side', 'chromeText', 'active', 'activeText', 'bg', 'surface', 'text',
  'muted', 'border', 'accent', 'link', 'code', 'danger', 'ok', 'termBg', 'termFg',
] as const;
export type Colors = Record<(typeof colorKeys)[number], string>;
export type Preset = Colors & { id: string; name: string; dark: boolean; ansi: string[] };
/** How much of a background picture shows through the theme's own colour laid over it. */
export const STRENGTHS = ['faint', 'soft', 'clear'] as const;
export type Strength = (typeof STRENGTHS)[number];
export type Background = { image: string; sidebar: boolean; strength?: Strength };
export type NamedTheme = Preset & { font: string; codeFont: string; size: string; background: Background | null };
export const MAX_BACKGROUND_BYTES = 8 * 1024 * 1024;

export function isBackground(value: unknown): value is Background {
  if (!value || typeof value !== 'object') return false;
  const bg = value as Partial<Background>;
  return typeof bg.image === 'string' && /^[a-f0-9]{64}\.(png|jpg|webp)$/.test(bg.image) && typeof bg.sidebar === 'boolean'
    && (bg.strength === undefined || STRENGTHS.includes(bg.strength));
}

export function isHex(value: unknown): value is string {
  return typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value);
}

/** A saved theme's id: from its name, so one name is one theme. */
export const SAVED_ID = /^saved-[a-f0-9]{64}$/;

/** Also used when restoring a saved theme from disk or the browser's local storage. */
export function parseTheme(value: unknown, id: string): NamedTheme | null {
  if (!value || typeof value !== 'object' || !SAVED_ID.test(id)) return null;
  const v = value as Partial<NamedTheme>;
  const name = typeof v.name === 'string' ? v.name.trim().normalize('NFC') : '';
  if (!name || name.length > 64 || typeof v.dark !== 'boolean') return null;
  if (!Array.isArray(v.ansi) || v.ansi.length !== 16 || !v.ansi.every(isHex)) return null;
  if (typeof v.font !== 'string' || typeof v.codeFont !== 'string' || ![v.font, v.codeFont].every(f => /^[a-z0-9-]{1,40}$/.test(f))) return null;
  if (typeof v.size !== 'string' || !['14','15','16','17'].includes(v.size)) return null;
  if (v.background !== null && !isBackground(v.background)) return null;
  const colors = {} as Colors;
  for (const key of colorKeys) {
    const color = v[key];
    if (!isHex(color)) return null;
    colors[key] = color;
  }
  return { ...colors, id, name, dark: v.dark, ansi: v.ansi, font: v.font, codeFont: v.codeFont, size: v.size,
    background: v.background && { image: v.background.image, sidebar: v.background.sidebar, ...(v.background.strength ? { strength: v.background.strength } : {}) } };
}
