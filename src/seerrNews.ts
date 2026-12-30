// « … est disponible »: which films and series requested through Seerr have just arrived on Jellyfin.
// Seerr's list of requests (api.seerrRequestList: the 20 most recently changed) gives, for each request, the state of its
// media — 2 requested, 3 being prepared, 4 partly there, 5 available. That state is not a change: Seerr touches old
// requests again when it scans Jellyfin, which brings them back among the 20 although they have been there for long, and
// several requests can name the same film. So a film or a series is announced only when it was seen on its way at one
// round and available at a later one, and once at most. A request first seen already available is never announced.
// What has been seen is kept in Steam's browser storage, so that it outlives a reload of the plugin or a restart of Steam;
// the oldest go past KEEP media (forgetting one never announces it: unknown and available says nothing). Without a
// storage, the memory of this session alone. Nothing here imports Steam, Decky or React: Node runs this file in the tests.

export const KEY = 'mediadeck-seerr-seen';
/** Media remembered at most (the 20 of each round are a small part of it). */
export const KEEP = 400;
/** Seerr's media state for « available ». */
export const AVAILABLE = 5;
/** On its way: requested, being prepared, partly there. Unknown, blocked or deleted is not « on its way ». */
const ON_ITS_WAY = new Set([2, 3, 4]);

/** `w`: seen on its way, not yet available; `d`: seen available (announced or not) — never announced again. */
type Mark = 'w' | 'd';
type Store = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
export type Seen = { key: string; status: number };

let session: Map<string, Mark> | null = null;   // the memory when there is no storage (and the last one read)

const storeOf = (store?: Store | null): Store | null => {
  if (store !== undefined) return store;
  try { return (globalThis as any).localStorage ?? null; } catch { return null; }
};

function read(store: Store | null): Map<string, Mark> {
  if (store) {
    try {
      const v = JSON.parse(store.getItem(KEY) || 'null');
      if (v && Array.isArray(v.media)) {
        return new Map((v.media as unknown[]).filter((x): x is [string, Mark] => Array.isArray(x) && typeof x[0] === 'string' && (x[1] === 'w' || x[1] === 'd')));
      }
    } catch { /* a broken entry: as if nothing had been seen, which announces nothing */ }
  }
  return new Map(session ?? []);
}

function write(store: Store | null, seen: Map<string, Mark>) {
  while (seen.size > KEEP) seen.delete(seen.keys().next().value as string);
  session = new Map(seen);
  if (!store) return;
  try { store.setItem(KEY, JSON.stringify({ v: 1, media: Array.from(seen.entries()) })); } catch { /* the session's memory still holds it */ }
}

/** One round: the requests as Seerr lists them now. Gives the media keys (« movie:603 », « tv:1399 ») to announce: those
 * seen on their way before and available now, each once. */
export function seerrRound(list: Seen[], store?: Store | null): string[] {
  const st = storeOf(store);
  const seen = read(st), out: string[] = [];
  for (const q of list) {
    const key = String(q?.key || '');
    if (!key) continue;
    const was = seen.get(key), status = Number(q.status || 0);
    let now: Mark | undefined = was;
    if (status === AVAILABLE) {
      if (was === 'w') out.push(key);
      now = 'd';
    } else if (ON_ITS_WAY.has(status) && was !== 'd') now = 'w';
    if (now) { seen.delete(key); seen.set(key, now); }   // the latest seen last: the oldest go first
  }
  write(st, seen);
  return out;
}

/** An arrival that could not be told (its title did not load): on its way again, so that the next round announces it. */
export function seerrAgain(key: string, store?: Store | null) {
  const st = storeOf(store), seen = read(st);
  seen.delete(key); seen.set(key, 'w');
  write(st, seen);
}

/** For the tests: the session's memory forgotten, as after a reload of the plugin. */
export function forgetSession() { session = null; }
