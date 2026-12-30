// The rules of MediaDeck's MPRIS2 player (mpris.ts puts them to work, the backend's mpris.py is on
// the bus): what is told about what plays, when it is told (at most every 2 s while it plays, nothing otherwise), and what
// a command of the bus does. Nothing here imports Steam, Decky or React: Node runs this file as it is in the tests.

export const EVERY = 2000;       // ms: never more often than this
export const HEARTBEAT = 20000;  // ms: said again while it plays even when nothing changed (the backend lets go after a minute)
export const DRIFT = 1.5;        // s: a position this far from the one counted on is told again
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export type MprisState = { status: 'Playing' | 'Paused' | 'Stopped'; id: string; title: string; artist: string; art: string; service: string;
  length: number; position: number; live: boolean; rate: number; volume: number; canNext: boolean; canPrevious: boolean; canSeek: boolean };
type SourceLike = { title?: string; sub?: string; channel?: string; thumb?: string; live?: boolean; service?: string; resumeKey?: string; queueId?: string; manifest?: string };
type RemoteLike = { now: number; duration: number; paused: boolean; live: boolean; speed: number; volume: number; hasNext: boolean; failed?: boolean };

/** What the bus is told, from what plays (session.ts) and what its player says (its Remote); null: nothing plays. */
export function snapshot(src: SourceLike | null | undefined, remote: RemoteLike | null | undefined, playing: boolean, canPrevious: boolean,
  clean: (t: string) => string = (t) => t): MprisState | null {
  if (!src) return null;
  const live = !!(src.live || remote?.live);
  const length = !live && remote && Number.isFinite(remote.duration) && remote.duration > 0 ? remote.duration : 0;
  const artist = src.channel ?? String(src.sub || '').split(' · ')[0];
  return {
    status: remote?.failed ? 'Stopped' : playing ? 'Playing' : 'Paused',
    id: String(src.resumeKey || src.queueId || src.manifest || src.title || ''), title: clean(String(src.title || '')), artist: clean(String(artist || '')),
    art: /^https?:\/\//.test(src.thumb || '') ? src.thumb! : '', service: String(src.service || ''),
    length, position: Math.max(0, Number(remote?.now) || 0), live, rate: live ? 1 : Number(remote?.speed) || 1,
    volume: Math.max(0, Math.min(1, (remote?.volume ?? 100) / 100)), canNext: !!remote?.hasNext, canPrevious, canSeek: !live && length > 0,
  };
}

const sameButPosition = (a: MprisState, b: MprisState) =>
  (Object.keys(a) as (keyof MprisState)[]).every((k) => k === 'position' || a[k] === b[k]);

/** Whether to tell `next` now, later (at `at`), or not at all, given what was told last (`last`, at `lastAt` ms). */
export function due(last: MprisState | null, lastAt: number, next: MprisState | null, now: number): { send: 'now' | 'later' | 'no'; at: number } {
  if (!next) return { send: last ? 'now' : 'no', at: now };                       // it stopped: said at once, once
  let changed = !last || !sameButPosition(last, next);
  if (!changed && last) {
    const expected = last.position + (last.status === 'Playing' ? ((now - lastAt) / 1000) * last.rate : 0);
    changed = Math.abs(next.position - expected) > DRIFT || (next.status === 'Playing' && now - lastAt >= HEARTBEAT);
  }
  if (!changed) return { send: 'no', at: now };
  return now - lastAt >= EVERY || !last ? { send: 'now', at: now } : { send: 'later', at: lastAt + EVERY };
}

export type Action = { do: 'toggle' | 'seek' | 'next' | 'previous' | 'stop' | 'raise' | 'volume' | 'speed' | 'none'; value?: number };
/** What a command of the bus does to the player that is shown (its Remote state `r`). */
export function plan(name: string, value: unknown, r: { now: number; duration: number; paused: boolean; live: boolean } | null): Action {
  const n = Number(value);
  if (!r) return { do: name === 'stop' ? 'stop' : 'none' };
  switch (name) {
    case 'toggle': return { do: 'toggle' };
    case 'play': return { do: r.paused ? 'toggle' : 'none' };
    case 'pause': return { do: r.paused ? 'none' : 'toggle' };
    case 'stop': case 'next': case 'previous': case 'raise': return { do: name };
    case 'seek': return !r.live && Number.isFinite(n) && n !== 0 ? { do: 'seek', value: n } : { do: 'none' };
    case 'position': return !r.live && Number.isFinite(n) && n >= 0 ? { do: 'seek', value: Math.min(n, Math.max(0, r.duration - 1)) - r.now } : { do: 'none' };
    case 'volume': return Number.isFinite(n) ? { do: 'volume', value: Math.round(Math.max(0, Math.min(1, n)) * 100) } : { do: 'none' };
    case 'rate': {
      if (r.live || !Number.isFinite(n) || n <= 0) return { do: 'none' };
      const near = SPEEDS.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a), 1);
      return { do: 'speed', value: near };
    }
    default: return { do: 'none' };
  }
}
