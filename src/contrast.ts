// The chat of a live stream, readable from the sofa: each name keeps the colour its viewer chose
// on Twitch or Kick, made light enough for WCAG's 4.5:1 against the console's ink. The ink is the charter's (`cx.ink`,
// « var(--cx-ink, <fallback>) »): its fallback colour is the one checked — a console theme's ink is darker, so a name that
// reads on the fallback reads on the theme too. Nothing here imports Steam, Decky or React: Node runs this file as it is in the
// tests.

export const MIN_CONTRAST = 4.5;
/** The colour inside a charter token (« var(--cx-ink, …) »), or null. */
export const inkOf = (token: string): string | null => /#[0-9a-f]{6}\b/i.exec(String(token || ''))?.[0] ?? null;

type Rgb = [number, number, number];
const hex = (c: string): Rgb | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(c || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
const lin = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
/** WCAG's relative luminance of a colour. */
export const luminance = ([r, g, b]: Rgb) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
/** WCAG's contrast ratio of two colours (1 to 21). */
export function contrast(a: string, b: string): number {
  const x = hex(a), y = hex(b);
  if (!x || !y) return 1;
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}
const toHex = ([r, g, b]: Rgb) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/** A name's colour on the ink `ground`: its own when it reads at 4.5:1, else the same hue mixed with white just enough;
 * `fallback` (the console's accent) without a colour of its own. An ink that cannot be read gives white names. */
export function readable(color: string, fallback: string, ground: string): string {
  const c = hex(color);
  if (!c) return fallback;
  if (contrast(toHex(c), ground) >= MIN_CONTRAST) return toHex(c);
  for (let k = 0.05; k <= 1.0001; k += 0.05) {
    const mixed: Rgb = [c[0] + (255 - c[0]) * k, c[1] + (255 - c[1]) * k, c[2] + (255 - c[2]) * k];
    if (contrast(toHex(mixed), ground) >= MIN_CONTRAST) return toHex(mixed);
  }
  return toHex([255, 255, 255]);
}

/** The three sizes of the chat panel (never under the charter's 16 px; « Grand » by default): text, emotes, width. */
export const CHAT_LOOK = { small: { font: 16, emote: 26, width: 380 }, medium: { font: 18, emote: 30, width: 440 }, large: { font: 21, emote: 34, width: 500 } } as const;
export type ChatSize = keyof typeof CHAT_LOOK;
export const CHAT_DEFAULT: ChatSize = 'large';

/** `color` drawn at `opacity` over `ground`: what the eye gets. */
export function over(color: string, ground: string, opacity: number): string {
  const c = hex(color), g = hex(ground);
  if (!c || !g) return color;
  return toHex([0, 1, 2].map((i) => g[i] + (c[i] - g[i]) * opacity) as Rgb);
}

/** The history shown when the chat opens (before joining), set apart without fading the whole
 * line — an opacity of .78 on it brought the names to 3.25–3.6:1. Its names stay as they are (`readable` above, never
 * faded); its words take the charter's dim colour (its own contrast on the ink); only its emotes, pictures, fade a little. */
export const chatLine = (old: boolean) => ({ words: old ? 'dim' : 'text', emotes: old ? 0.7 : 1, names: 1 } as const);
