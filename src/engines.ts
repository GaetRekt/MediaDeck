// The stream engines (players.ts → dist/players.js) loaded once, at the first playback or preview, the way
// NovaHome loads Matrix (matrix/load.ts); the promise is kept, and the first card that takes the focus starts it early
// (cards.tsx) so that A on it does not wait for them. A load that failed is tried again at the next playback.
import type HlsType from 'hls.js';

export type Engines = { Hls: typeof HlsType; shaka: any };
const BUNDLE = 'http://127.0.0.1:1337/plugins/MediaDeck/dist/players.js';
let mod: Promise<Engines> | null = null;
export const engines = (): Promise<Engines> =>
  (mod ||= (import(/* @vite-ignore */ BUNDLE as string) as Promise<Engines>).catch((e) => { mod = null; throw e; }));
/** Started early (the first card in focus): nothing waits on it, an error is met again at the playback. */
export const preloadEngines = () => { engines().catch(() => undefined); };
