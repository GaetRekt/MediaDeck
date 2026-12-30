// The « à la une » mosaic at the top of each service's home — one large card (two columns, two rows) and four
// small ones beside it. What fills it, and where each direction of the controller goes from each card. The cards are
// taken from the rows the home loads anyway (page.tsx): the mosaic asks no service for anything of its own.
// Nothing here imports Steam, Decky or the rest of MediaDeck: this file runs as it is in the tests (node).

/** What the mosaic reads of a card (api.Card has all of it). */
export type Tile = { kind: string; id: string; title: string; thumb?: string; wide?: string; sub?: string; by?: string; at?: number; added?: number;
  live?: boolean; viewers?: number; progress?: number };

/** One large card and four small ones. */
export const MOSAIC_SIZE = 5;
/** A subscription's video older than this is not « recent »: the mosaic takes it no more (the row below still shows it). */
export const RECENT_MS = 7 * 24 * 3600 * 1000;

export type Picked<T> = { cards: T[]; from: 'primary' | 'fallback' | 'both' | 'none'; ready: boolean };

const picture = (c: Tile) => !!(c.wide || c.thumb);
function usable<T extends Tile>(list: T[], skip: Set<string> = new Set()): T[] {
  const out: T[] = [];
  for (const c of list || []) {
    if (!c || !c.id || !picture(c)) continue;
    const key = c.kind + ':' + c.id;
    if (skip.has(key)) continue;
    skip.add(key); out.push(c);
  }
  return out;
}

/**
 * The mosaic's cards: the first choice of the service (`primary`), completed by the second (`fallback`) when the first
 * has fewer than five, or the second alone when the first has none. `undefined` is « still loading », `[]` « nothing »
 * (none followed, a failure). The mosaic waits for the first choice rather than show the second and switch.
 * Only cards with a picture are taken, each once.
 */
export function pickMosaic<T extends Tile>(primary: T[] | undefined, fallback: T[] | undefined, size = MOSAIC_SIZE): Picked<T> {
  if (primary === undefined) return { cards: [], from: 'none', ready: false };
  const seen = new Set<string>();
  const first = usable(primary, seen).slice(0, size);
  if (first.length >= size) return { cards: first, from: 'primary', ready: true };
  if (fallback === undefined) return { cards: [], from: 'none', ready: false };
  const cards = [...first, ...usable(fallback, seen)].slice(0, size);
  const from = !cards.length ? 'none' : !first.length ? 'fallback' : cards.length > first.length ? 'both' : 'primary';
  return { cards, from, ready: true };
}

/** Live streams only (a followed channel offline is not « à la une »). */
export const liveOnly = <T extends Tile>(cards: T[]): T[] => (cards || []).filter((c) => !!c.live);

/** Videos posted within `maxAge` (a video whose date is unknown is kept). */
export function recent<T extends Tile>(cards: T[], now: number, maxAge = RECENT_MS): T[] {
  return (cards || []).filter((c) => !c.at || now - c.at <= maxAge);
}

/** The followed channels among a list of live streams (Kick: the popular list the home loads anyway), by their slug. */
export function followedIn<T extends Tile>(live: T[], slugs: string[]): T[] {
  const want = new Set((slugs || []).map((x) => String(x).toLowerCase()));
  return (live || []).filter((c) => c.live && want.has(String(c.id).toLowerCase()));
}

/** Several lists merged, the latest added first (Jellyfin: each library's latest additions, into one). */
export function newestFirst<T extends Tile>(lists: T[][]): T[] {
  const all = (lists || []).flat().map((c, i) => ({ c, i }));
  all.sort((a, b) => (b.c.added || 0) - (a.c.added || 0) || a.i - b.i);
  return all.map((x) => x.c);
}

/**
 * The first of several rows, in their order, that has cards with a picture — once every row before it is known (a row
 * still loading is waited for, an empty or failed one is passed). YouTube's last choice: its thematic rows (the general
 * chart, then gaming, live…), never a personal row (history, watch later). `label` is the title of the row taken, so the
 * mosaic says where its cards come from; undefined while it waits, `{ cards: [], label: '' }` when every row is empty.
 */
export function firstFilled<T extends Tile>(lists: (T[] | undefined)[], titles: string[]): { cards: T[]; label: string } | undefined {
  for (let i = 0; i < lists.length; i++) {
    const l = lists[i];
    if (l === undefined) return undefined;
    const cards = usable(l);
    if (cards.length) return { cards, label: titles[i] || '' };
  }
  return { cards: [], label: '' };
}

/** What the small line under a title says: the source (a channel, a season), then when, or « live » and how many watch. */
export type Meta = { source: string; live: boolean; viewers?: number; at?: number };
export function metaOf(c: Tile): Meta {
  const source = (c.by || (c.sub || '').split(' · ')[0] || '').trim();
  if (c.live) return { source, live: true, viewers: c.viewers && c.viewers > 0 ? c.viewers : undefined };
  return { source, live: false, at: c.at || c.added || undefined };
}

/**
 * Where a direction goes from a card of the mosaic. 0 is the large card; 1 2 / 3 4 the small ones, read as a page is.
 * → walks the reading order: the large card, the small ones, then the first row below (`'row'`). ← ↑ ↓ go where the eye
 * goes (← from 1 or 3: the large card). `'stay'`: nothing there, the press is kept; `null`: Steam's own way (↑ to the
 * search field above).
 */
export type Dir = 'up' | 'down' | 'left' | 'right';
export function mosaicMove(at: number, dir: Dir, count: number): number | 'row' | 'stay' | null {
  const has = (i: number) => i >= 0 && i < count;
  if (!has(at)) return null;
  if (dir === 'right') return has(at + 1) ? at + 1 : 'row';
  if (dir === 'left') return at === 0 ? 'stay' : at === 1 || at === 3 ? 0 : at - 1;
  if (dir === 'up') return at === 3 || at === 4 ? at - 2 : null;
  // down
  if (at === 1 || at === 2) return has(at + 2) ? at + 2 : 'row';
  return 'row';
}
/** The order the focus takes with → from the large card: what the tests check, and the legend's promise. */
export function readingOrder(count: number): (number | 'row')[] {
  const out: (number | 'row')[] = [0];
  for (let at = 0, guard = 0; guard < 10; guard++) {
    const next = mosaicMove(at, 'right', count);
    if (next === 'row') { out.push('row'); break; }
    if (typeof next !== 'number') break;
    out.push(next); at = next;
  }
  return out;
}
