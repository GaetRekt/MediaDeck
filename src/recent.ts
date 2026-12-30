// What was watched last and can be resumed, for NovaHome's « Reprendre » card on the console's
// home (MediaDeckNowPlaying.recent(), nowplaying.ts). Only what has a place to go back to: a YouTube video or a Jellyfin
// film or episode left after its first 10 s and before its last 30 s (resume.ts); never a live stream. Kept in Steam's
// browser storage (one entry, the latest), so that it outlives a restart of Steam; a broken or absent storage keeps
// nothing and breaks nothing. Nothing here imports Steam, Decky or React: Node runs this file as it is in the tests.
// With Jellyfin signed in, the server's « Continuer » is offered too when it is the latest (jellyfinEntry, below).
// A Twitch or Kick channel watched live is kept too (« live:twitch:<login> », « live:kick:<slug> »), for 12 hours:
// its « Reprendre » opens the channel (live or not by then). « Historique : masqué » (Settings) hides the entry from the
// other plugins (it is still kept), « Vider l'historique » takes it away.
import { END_GAP, MIN_AT } from './resume';
import { SAMPLES } from './trial';
import * as gate from './userGate';
import type { Recent } from './nowplaying';

export const KEY = 'mediadeck-recent';
/** After a month, a video left half-watched is no longer offered on the home. */
export const KEEP_MS = 30 * 24 * 3600 * 1000;
/** A channel watched live is offered for 12 hours: past that, its stream is over. */
export const KEEP_LIVE_MS = 12 * 3600 * 1000;

type Store = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void; removeItem: (k: string) => void };
const storeOf = (store?: Store | null): Store | null => {
  if (store) return store;
  try { return (globalThis as any).localStorage ?? null; } catch { return null; }
};
const listeners = new Set<() => void>();
export function onRecent(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }
const told = () => listeners.forEach((f) => { try { f(); } catch { /* a reader's fault stays its own */ } });

// « Historique » shown or hidden (setting `history_shown`, followed by index.tsx): hidden, nothing is offered outside.
let shown = true;
export const historyShown = () => shown;
export function setHistoryShown(on: boolean) { if (on !== shown) { shown = on; told(); } }
/** « Vider l'historique »: the entry goes. */
export function clear(store?: Store | null) {
  if (!gate.allows('recent')) return;                          // Never during a trial (userGate.ts)
  const s = storeOf(store);
  try { s?.removeItem(KEY); } catch { /* nothing kept anyway */ }
  kept = null;                                                 // The History goes with it (settings.tsx empties both)
  told();
}

export type Left = { resumeKey?: string; sheet?: string; service?: string; live?: boolean; title?: string; channel?: string; sub?: string; thumb?: string; trial?: boolean };

/** The entry of what was left at `position` of `duration` (seconds), or null when it has no place to go back to. */
export function entryOf(src: Left | null | undefined, position: number, duration: number, at: number): (Recent & { key: string }) | null {
  if (!src) return null;
  if (src.live) {
    // a followed channel watched live: its sheet says it (« tw:<login> », « kick:<slug> »); a stream started elsewhere has none
    const m = /^(tw|kick):(.+)$/.exec(src.sheet || '');
    if (!m) return null;
    const service = m[1] === 'tw' ? 'twitch' : 'kick';
    const name = String(src.channel ?? String(src.sub || '').split(' · ')[0] ?? '').slice(0, 120) || m[2];
    return { key: `live:${service}:${m[2].slice(0, 120)}`, title: name, channel: name, service, thumb: String(src.thumb || '').slice(0, 500),
      position: 0, duration: 0, at, live: true };
  }
  const key = src.sheet || src.resumeKey || '';
  const service = key.startsWith('yt:') ? 'youtube' : key.startsWith('jf:') ? 'jellyfin' : '';
  if (!service || !(duration > 60) || !(position >= MIN_AT) || position > duration - END_GAP) return null;
  const channel = src.channel ?? String(src.sub || '').split(' · ')[0];
  return { key, title: String(src.title || '').slice(0, 200), channel: String(channel || '').slice(0, 120), service, thumb: String(src.thumb || '').slice(0, 500),
    position: Math.floor(position), duration: Math.floor(duration), at };
}

/** Kept when the player leaves it (and every 15 s while it plays); something watched to its end takes its entry away. */
// A trial (trial.ts) writes nothing and takes nothing away. the barrier says it (userGate.ts), for `src`,
// the playback it belongs to: the session's answer when it gave one, else the test mark now.
export function note(src: Left | null | undefined, position: number, duration: number, at = Date.now(), store?: Store | null) {
  const s = storeOf(store);
  if (!s || !src || !gate.allows('recent', src)) return;
  const e = entryOf(src, position, duration, at);
  if (src.live && !e) return;          // a live stream without a channel to go back to takes nothing away
  const key = src.sheet || src.resumeKey || '';
  try {
    if (e) s.setItem(KEY, JSON.stringify(e));
    // finished, or gone back to its start: nothing to resume — said by a mark, so that the History's older video is
    // not offered in its stead (read() rebuilds from the History only when nothing at all is kept)
    else if (key && read(at, s)?.key === key) s.setItem(KEY, JSON.stringify({ key, gone: true, at }));
    else return;
  } catch { return; }
  told();
}

// « Reprendre » must not stay empty on the home while the History's first video has its
// place kept: the entry of Steam's storage may be gone (written over, or Steam's storage emptied). When no entry is there at all, the History's latest video is offered from where its
// place is kept (settings `history` and `resume`, followed by index.tsx): what the user watched last, at their place.
// Something watched to its end leaves a mark (`gone`) instead of nothing, so that an older video is never offered in its
// stead; a trial's clip is never offered; a History entry older than a month (`at`) neither.
type Kept = { id?: string; title?: string; thumb?: string; author?: string; duration?: number; at?: number };
let kept: { history?: Kept[]; resume?: Record<string, number> } | null = null;
/** The settings' History and kept places (index.tsx hands them in at load and on each change); the readers are told when
 * what would be offered changes. */
export function followHistory(s: { history?: Kept[]; resume?: Record<string, number> } | null | undefined) {
  const was = JSON.stringify(fromHistory(Date.now(), null, true));
  kept = s ? { history: Array.isArray(s.history) ? s.history : [], resume: s.resume && typeof s.resume === 'object' ? s.resume : {} } : null;
  if (JSON.stringify(fromHistory(Date.now(), null, true)) !== was) told();
}
// « Reprendre » rebuilt from an older entry of the History, kept with neither its length
// (« reste 12 min » could not be said on the home) nor its date (`at = 0` slipped past the month). Its length is now asked
// once of YouTube (lengthOf, handed in by index.tsx: a read, nothing written), the readers told when it comes; its date is
// the first time it was offered on this console (kept in Steam's storage under its own key, never in the user's History
// nor in `KEY`): a bound, so that it is offered a month at most, as any other.
export const SEEN_KEY = 'mediadeck-recent-seen';
let lengthOf: ((id: string) => Promise<number>) | null = null;
const lengths = new Map<string, number>();
const asking = new Set<string>();
/** How to ask a YouTube video's length (seconds), when the History did not keep it. */
export function askLengthWith(f: ((id: string) => Promise<number>) | null) { lengthOf = f; }
function lengthFor(key: string, id: string, peek: boolean): number {
  if (lengths.has(key)) return lengths.get(key) || 0;
  if (!peek && lengthOf && !asking.has(key)) {
    asking.add(key);
    lengthOf(id).then((n) => { lengths.set(key, Math.floor(Number(n) || 0)); if (Number(n) > 0) told(); })
      .catch(() => { lengths.set(key, 0); });
  }
  return 0;
}
function firstSeen(key: string, now: number, store: Store | null | undefined, peek: boolean): number {
  const s = storeOf(store);
  if (!s) return 0;
  try {
    const v = JSON.parse(s.getItem(SEEN_KEY) || 'null');
    if (v && v.key === key && Number(v.at) > 0) return Number(v.at);
    if (peek) return 0;                                  // only looked at: undated, the same at each look
    s.setItem(SEEN_KEY, JSON.stringify({ key, at: now }));
    return now;
  } catch { return 0; }
}

/** The entry rebuilt from the History's latest video and its kept place; null when it has no place to go back to.
 * `peek`: only looked at (followHistory, at each change of the settings) — nothing asked of YouTube, no date kept. */
export function fromHistory(now = Date.now(), store?: Store | null, peek = false): (Recent & { key: string }) | null {
  const k = kept?.history?.[0];
  if (!k?.id) return null;
  const key = 'yt:' + String(k.id).slice(0, 64);
  if (SAMPLES.has(key)) return null;
  const position = Math.floor(Number(kept?.resume?.[key]) || 0);
  if (!(position >= MIN_AT)) return null;
  const duration = Math.floor(Number(k.duration) || 0) || lengthFor(key, String(k.id), peek);
  if (duration && (duration <= 60 || position > duration - END_GAP)) return null;   // its length known: the same rule as note()
  const at = Number(k.at) || firstSeen(key, now, store, peek);
  if (at && now - at > KEEP_MS) return null;
  return { key, title: String(k.title || '').slice(0, 200), channel: String(k.author || '').slice(0, 120), service: 'youtube' as const,
    thumb: String(k.thumb || '').slice(0, 500), position, duration, at };
}

// Jellyfin's « Continuer », so that a video left under way on another device is resumed here too: with Jellyfin
// signed in, what the server says was left under way — on this console or
// any other device — is offered too, the latest of the two winning. Asked of the server (askJellyfinWith, handed in by
// index.tsx: a read, nothing written) when « Reprendre » is read and the last answer is older than JF_FRESH_MS, and again a
// moment after a playback ends; never on a timer. The readers are told when what would be offered changes.
export type Continue = { id: string; title: string; channel: string; thumb: string; position: number; duration: number; at: number };
export const JF_FRESH_MS = 10 * 60 * 1000;
let jfAsk: (() => Promise<Continue | null>) | null = null;
let jfLatest: Continue | null = null, jfAskedAt = 0, jfAsking = false;
/** How to ask the server what was left under way (null: Jellyfin is not signed in, nothing is asked). */
export function askJellyfinWith(f: (() => Promise<Continue | null>) | null) {
  jfAsk = f; jfAskedAt = 0;
  if (!f && jfLatest) { jfLatest = null; told(); }
}
/** Asks the server again now (a playback ended, the account changed). */
export function refreshJellyfin(now = Date.now()): Promise<void> {
  if (!jfAsk || jfAsking) return Promise.resolve();
  jfAsking = true; jfAskedAt = now;
  return jfAsk().then((c) => {
    const was = JSON.stringify(jfLatest);
    jfLatest = c && typeof c.id === 'string' && c.id ? c : null;
    if (JSON.stringify(jfLatest) !== was) told();
  }).catch(() => undefined).finally(() => { jfAsking = false; });
}
/** The server's « Continuer » as an entry, by the same rule as note(): after its first 10 s, before its last 30 s, younger
 * than a month. `peek`: only looked at, nothing asked. */
export function jellyfinEntry(now = Date.now(), peek = false): (Recent & { key: string }) | null {
  if (!peek && jfAsk && !jfAsking && now - jfAskedAt > JF_FRESH_MS) void refreshJellyfin(now);
  const c = jfLatest;
  if (!c) return null;
  const position = Math.floor(Number(c.position) || 0), duration = Math.floor(Number(c.duration) || 0), at = Number(c.at) || 0;
  if (!(duration > 60) || !(position >= MIN_AT) || position > duration - END_GAP) return null;
  if (!(at > 0) || now - at > KEEP_MS) return null;
  return { key: 'jf:' + String(c.id).slice(0, 64), title: String(c.title || '').slice(0, 200), channel: String(c.channel || '').slice(0, 120), service: 'jellyfin',
    thumb: String(c.thumb || '').slice(0, 500), position, duration, at };
}

/** What this console kept (Steam's storage, else the History), and the mark of something finished or gone back to its start. */
function readLocal(now: number, s: Store): { entry: (Recent & { key: string }) | null; gone: { key: string; at: number } | null } {
  const raw = s.getItem(KEY);
  if (raw === null) return { entry: fromHistory(now, s), gone: null };          // Nothing kept at all: the History's latest
  const v = JSON.parse(raw || 'null');
  if (!v || typeof v !== 'object' || typeof v.key !== 'string') return { entry: null, gone: null };
  if (v.gone) return { entry: null, gone: { key: v.key, at: Number(v.at) || 0 } };
  // A trial's clip left by an older MediaDeck (a sample clip on the home): taken away, the user's entries never
  if (SAMPLES.has(v.key)) { s.removeItem(KEY); return { entry: fromHistory(now, s), gone: null }; }
  const live = /^live:(twitch|kick):(.+)$/.exec(v.key);
  if (!live && !/^(yt|jf):/.test(v.key)) return { entry: null, gone: null };
  if (!(Number(v.at) > 0) || now - Number(v.at) > (live ? KEEP_LIVE_MS : KEEP_MS)) return { entry: null, gone: null };
  if (live) return { entry: { key: v.key, title: String(v.title || live[2]), channel: String(v.channel || ''), service: live[1] as 'twitch' | 'kick', thumb: String(v.thumb || ''),
    position: 0, duration: 0, at: Number(v.at), live: true }, gone: null };
  return { entry: { key: v.key, title: String(v.title || ''), channel: String(v.channel || ''), service: v.key.startsWith('jf:') ? 'jellyfin' : 'youtube',
    thumb: String(v.thumb || ''), position: Number(v.position) || 0, duration: Number(v.duration) || 0, at: Number(v.at) }, gone: null };
}

/** Where this console left a Jellyfin item, for its sheet and the player when the server has no place for it: the server
 * forgets one under 5 % of the length (its own setting), « Reprendre » does not — both now start from the same second.
 * The server's place, when it has one, is always the one; played elsewhere since (`LastPlayedDate`, the two clocks within
 * JF_CLOCKS_MS), this console's is over. */
export const JF_CLOCKS_MS = 2 * 60 * 1000;
export function jellyfinPlace(id: string, data: { PlaybackPositionTicks?: number; LastPlayedDate?: string } | null | undefined, now = Date.now(), store?: Store | null): number {
  const server = (Number(data?.PlaybackPositionTicks) || 0) / 1e7;
  const s = storeOf(store);
  if (server >= MIN_AT || !s) return server;
  try {
    const e = readLocal(now, s).entry;
    return e && e.key === 'jf:' + id && e.at + JF_CLOCKS_MS >= (Date.parse(data?.LastPlayedDate || '') || 0) ? e.position : server;
  } catch { return server; }
}
/** An item marked as watched, or not, by hand: its place is over for « Reprendre » as it is for the server. */
export function forget(key: string, at = Date.now(), store?: Store | null) {
  const s = storeOf(store);
  if (!s || !gate.allows('recent')) return;
  try {
    if (readLocal(at, s).entry?.key !== key) return;
    s.setItem(KEY, JSON.stringify({ key, gone: true, at }));
  } catch { return; }
  told();
}

/** What to resume: the latest of what this console kept and of Jellyfin's « Continuer », younger than a month; null
 * otherwise. A Jellyfin item this console saw finished after the server's date is not offered again. */
export function read(now = Date.now(), store?: Store | null): (Recent & { key: string }) | null {
  const s = storeOf(store);
  if (!s || !shown) return null;
  let local: ReturnType<typeof readLocal> = { entry: null, gone: null };
  try { local = readLocal(now, s); } catch { local = { entry: null, gone: null }; }
  const jf = jellyfinEntry(now);
  if (!jf) return local.entry;
  if (local.gone && local.gone.key === jf.key && local.gone.at >= jf.at) return local.entry;
  return !local.entry || jf.at > local.entry.at ? jf : local.entry;
}

/** The sheet to open for an entry: a YouTube video or a Jellyfin item, by its id; a Twitch or Kick channel. */
export function viewOf(r: { key: string; title: string }): { kind: 'video' | 'jfitem' | 'twitch' | 'kick'; id: string; title: string } | null {
  const l = /^live:(twitch|kick):(.+)$/.exec(r.key || '');
  if (l) return { kind: l[1] as 'twitch' | 'kick', id: l[2], title: r.title };
  const m = /^(yt|jf):(.+)$/.exec(r.key || '');
  return m ? { kind: m[1] === 'yt' ? 'video' : 'jfitem', id: m[2], title: r.title } : null;
}
