// Cast — the rules of what a receiver asks (py_modules/mediadeck/cast/): the request's form, its place in
// the play queue, what a command does to what plays, and what is told back while a cast plays (at most every 2 s, only on
// a change, a jump or a heartbeat). Nothing here imports Steam, Decky or React: Node runs this file as it is in the tests.

export type CastRequest = { service: 'youtube' | 'twitch' | 'kick' | 'jellyfin' | 'url'; kind: string; id: string; start?: number; list?: string;
  decided?: boolean; title?: string; label?: string; origin?: string; castId?: string; manifest?: string; channel?: string };
export type CastMode = 'now' | 'next' | 'queue';
export type CastCommand = { do: string; value?: number; header?: string; text?: string; timeout?: number };
export type CastState = { status: 'Playing' | 'Paused' | 'Stopped'; position: number; length: number; ended: boolean; volume: number };
type RemoteLike = { now: number; duration: number; paused: boolean; live: boolean; volume: number; failed?: boolean };

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
export const EVERY = 2000, HEARTBEAT = 20000, DRIFT = 3;

/** The queue's id of a request: a YouTube video keeps its own id (as everywhere in MediaDeck), anything else is
 * `cast:<service>:<kind>:<id>` (the backend's links.queue_id writes the same). */
export function queueId(r: CastRequest): string {
  return r.service === 'youtube' && r.kind === 'video' ? r.id : `cast:${r.service}:${r.kind}:${r.id}`;
}
export function fromQueueId(id: string): CastRequest | null {
  const p = String(id || '').split(':');
  if (p.length >= 4 && p[0] === 'cast' && ['youtube', 'twitch', 'kick', 'jellyfin'].includes(p[1])) return { service: p[1] as CastRequest['service'], kind: p[2], id: p.slice(3).join(':'), start: 0 };
  return YT_ID.test(String(id || '')) ? { service: 'youtube', kind: 'video', id, start: 0 } : null;
}

/** What a command of a receiver does to the player that is shown (its Remote's state `r`); `muted`: the volume kept by a
 * « mute », to give back. */
export type Action = { do: 'toggle' | 'seek' | 'next' | 'previous' | 'stop' | 'volume' | 'message' | 'none'; value?: number; keep?: number | null };
export function control(c: CastCommand, r: RemoteLike | null, muted: number | null): Action {
  const n = Number(c?.value);
  if (!c || typeof c.do !== 'string') return { do: 'none' };
  if (c.do === 'message') return { do: 'message' };
  if (!r) return { do: c.do === 'stop' ? 'stop' : 'none' };
  switch (c.do) {
    case 'toggle': return { do: 'toggle' };
    case 'play': return { do: r.paused ? 'toggle' : 'none' };
    case 'pause': return { do: r.paused ? 'none' : 'toggle' };
    case 'stop': case 'next': case 'previous': return { do: c.do };
    case 'seek': return !r.live && Number.isFinite(n) && n !== 0 ? { do: 'seek', value: n } : { do: 'none' };
    case 'seek_to': {
      if (r.live || !Number.isFinite(n) || n < 0) return { do: 'none' };
      const to = r.duration > 1 ? Math.min(n, r.duration - 1) : n;
      return { do: 'seek', value: to - r.now };
    }
    case 'volume': return Number.isFinite(n) ? { do: 'volume', value: Math.round(Math.max(0, Math.min(100, n))), keep: n > 0 ? null : muted } : { do: 'none' };
    case 'volume_step': return Number.isFinite(n) ? { do: 'volume', value: Math.round(Math.max(0, Math.min(100, (muted ?? r.volume) + n))), keep: null } : { do: 'none' };
    case 'mute': return r.volume > 0 ? { do: 'volume', value: 0, keep: r.volume } : { do: 'none' };
    case 'unmute': return r.volume === 0 ? { do: 'volume', value: muted ?? 100, keep: null } : { do: 'none' };
    case 'toggle_mute': return r.volume > 0 ? { do: 'volume', value: 0, keep: r.volume } : { do: 'volume', value: muted ?? 100, keep: null };
    default: return { do: 'none' };
  }
}

/** What is told back about a cast that plays (its player's Remote state), or null when nothing does. */
export function castState(r: RemoteLike | null, playing: boolean, ended = false): CastState | null {
  if (!r) return null;
  const length = !r.live && Number.isFinite(r.duration) && r.duration > 0 ? r.duration : 0;
  return { status: r.failed || ended ? 'Stopped' : playing ? 'Playing' : 'Paused', position: Math.max(0, Number(r.now) || 0), length, ended: !!ended,
    volume: Math.max(0, Math.min(1, (r.volume ?? 100) / 100)) };
}

/** Whether to tell `next` now, later (at `at`), or not at all, given what was told last (`last` at `lastAt` ms). */
export function due(last: CastState | null, lastAt: number, next: CastState | null, now: number): { send: 'now' | 'later' | 'no'; at: number } {
  if (!next) return { send: last ? 'now' : 'no', at: now };
  let changed = !last || last.status !== next.status || last.length !== next.length || last.volume !== next.volume || last.ended !== next.ended;
  if (!changed && last) {
    const expected = last.position + (last.status === 'Playing' ? (now - lastAt) / 1000 : 0);
    changed = Math.abs(next.position - expected) > DRIFT || (next.status === 'Playing' && now - lastAt >= HEARTBEAT);
  }
  if (!changed) return { send: 'no', at: now };
  return !last || now - lastAt >= EVERY ? { send: 'now', at: now } : { send: 'later', at: lastAt + EVERY };
}

/** Where a request starts: a position chosen by the remote (`decided`, or a start time in the link), else as MediaDeck does
 * (the resume offer). */
export function startOf(r: CastRequest): { startAt?: number; decided?: boolean } {
  const at = Math.max(0, Math.floor(Number(r.start) || 0));
  if (at > 0) return { startAt: at, decided: true };
  return r.decided ? { startAt: 0, decided: true } : {};
}
