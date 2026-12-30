// MediaDeck's own look, set in Settings › Appearance. The size of the text — 100, 115 or 130 % — is one CSS variable, --md-scale, set on
// the page and on the player; every text of the cards, the banners and the player is written with fs(n), « n px at
// 100 % » (16 px at least). The picture in its corner (the mini-player) goes to the corner and
// size chosen. The defaults are what MediaDeck did before: 100 %, top right, 416 × 234.
// The size and the motion follow the console's when ConsoleDeck runs, MediaDeck's own choice without it
// (textScale.ts); 16 px at least, the pills excepted.
import type { CSSProperties } from 'react';
import { CX_LOOK_KEY, cx, cxConsoleLook, cxLookSave, cxLookWatch, cxMix, cxOwnLook } from './ui/console';
import { cxLookColours, cxLookMigrate } from './ui/palettes';
import { novaHost } from './ui/novaNotify';
import { lease } from './steamIdle';
import { scaleVar as varOf } from './textScale';
import { CORNERS, type Corner } from './background';
export { SCALES, chipFs, dur, fs } from './textScale';

export type { Corner } from './background';
export type MiniSize = 's' | 'm' | 'l';
export { CORNERS };
export const MINI_SIZES: Record<MiniSize, [number, number]> = { s: [320, 180], m: [416, 234], l: [544, 306] };

/** ConsoleDeck rules « Taille du texte » and « Animations réduites » for the whole console: it runs (its queue of
 * notifications or its lease on Steam's screen saver is there). Asked at each render: it may load after MediaDeck. */
export const consoleRules = () => !!novaHost() || !!lease();
/** The variable to put on a root: { '--md-scale': 1.15 } without ConsoleDeck, nothing with it. */
export const scaleVar = (pct?: number): CSSProperties => varOf(pct, consoleRules()) as CSSProperties;

/** Where the mini-player sits: 28 px from the side, under Steam's top bar (132 px) or above its legend (96 px). */
export function miniStyle(corner: Corner = 'top-right', size: MiniSize = 'm'): CSSProperties {
  const [width, height] = MINI_SIZES[size] || MINI_SIZES.m;
  const c: Corner = CORNERS.includes(corner) ? corner : 'top-right';
  return { position: 'fixed', width, height, zIndex: 7000, background: cx.shade, borderRadius: 14, overflow: 'hidden', pointerEvents: 'none',
    boxShadow: `0 18px 50px ${cxMix(cx.shade, 65)}, 0 0 0 2px ${cxMix(cx.accent, 60)}`,
    ...(c.startsWith('top') ? { top: 132 } : { bottom: 96 }), ...(c.endsWith('right') ? { right: 28 } : { left: 28 }) };
}

/** MediaDeck's name in the console's shared look (ui/console.tsx: `cx.look.v1.MediaDeck` when set apart). */
export const LOOK_ID = 'MediaDeck';
/** Once: MediaDeck's own « Taille du texte » of before the shared look (115 or 130 %, chosen without ConsoleDeck) becomes the
 * console's look, when nothing is set there yet. With ConsoleDeck, the console's own size is taken over by ConsoleDeck. */
export const LOOK_TAKEN_KEY = `${CX_LOOK_KEY}.taken.${LOOK_ID}`;
export function takeOverOwnTextSize(textScale: unknown, withConsole: boolean, store: Storage | null = (globalThis as any).localStorage ?? null): boolean {
  try {
    if (!store || store.getItem(LOOK_TAKEN_KEY)) return false;
    store.setItem(LOOK_TAKEN_KEY, '1');
    if (withConsole || store.getItem(CX_LOOK_KEY)) return false;
    const look = cxLookMigrate({ textPct: Number(textScale) || 0 });
    if (!look.text) return false;
    cxLookSave(LOOK_ID, look);
    return true;
  } catch { return false; }
}

/** The colours MediaDeck's pages for the phone wear (py_modules/mediadeck/phone_look.py): those of the look MediaDeck draws
 * with — its own setting, else the console's — in the place of the videos. */
export const PHONE_LOOK_KEYS = ['ink', 'raised', 'text', 'dim', 'line', 'accent', 'onAccent', 'ok', 'error', 'surfaceSolid'] as const;
export function phoneLook(): Record<string, string> {
  const c = cxLookColours(cxOwnLook(LOOK_ID) || cxConsoleLook(), 'media') as unknown as Record<string, string>;
  return Object.fromEntries(PHONE_LOOK_KEYS.map((k) => [k, c[k]]));
}
/** Tells the backend at once, then at each saved change (a card or a hue only shown under the focus is never sent); what it
 * gives back stops it. Called after cxLookJoin (the registry it listens to). */
export function followPhoneLook(send: (colours: Record<string, string>) => Promise<unknown>): () => void {
  let last = '';
  const push = () => {
    const colours = phoneLook(), key = JSON.stringify(colours);
    if (key === last) return;
    last = key;
    void Promise.resolve().then(() => send(colours)).catch(() => { last = ''; });
  };
  push();
  return cxLookWatch(push);
}
