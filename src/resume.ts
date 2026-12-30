// Where a video starts again. YouTube's positions are kept on the console (settings `resume`, the
// 200 latest, by « yt:<id> »); Jellyfin keeps its own on the server (PlaybackPositionTicks, told by the reports), which
// is used as it is and never copied here; when it has none, the place « Reprendre » kept (recent.ts jellyfinPlace).
// When a video already started is played again and nothing chose yet where it
// starts (the sheets ask with their two buttons, a reconnection or a move between the screen and a game keep the place),
// the player offers « Reprendre à 12:34 » or « Depuis le début » (setting `resume_mode`: 'ask', by default; 'resume' goes
// on without asking, as MediaDeck did before; 'start' always starts at the beginning).
// Nothing here imports Steam, Decky or React: Node runs this file as it is in the tests.

export const MAX_KEPT = 200;   // the same bound as the backend (settings.py MAX_RESUME)
export const MIN_AT = 10;      // under 10 s, a video counts as not started
export const END_GAP = 30;     // within the last 30 s, as watched to the end: nothing kept
export type ResumeMode = 'ask' | 'resume' | 'start';
export type Startable = { live?: boolean; service?: string; resumeKey?: string; startAt?: number; decided?: boolean; fromStart?: boolean };

/** Where a video starts, and whether the player asks first. */
export function startingPoint(src: Startable, kept: Record<string, number> | null | undefined, mode: ResumeMode | string | undefined): { at: number; ask: boolean } {
  if (!src || src.live || src.fromStart) return { at: 0, ask: false };   // « Depuis le début » chosen on a sheet
  const server = Number(src.startAt) || 0;
  const local = src.service !== 'jellyfin' && src.resumeKey ? Number(kept?.[src.resumeKey]) || 0 : 0;
  // Jellyfin: the server's position only. Elsewhere `startAt` is a place kept by the player itself (a game that started)
  const at = src.service === 'jellyfin' ? server : server || local;
  if (!(at >= MIN_AT)) return { at: 0, ask: false };
  if (src.decided || mode === 'resume') return { at, ask: false };
  if (mode === 'start') return { at: 0, ask: false };
  return { at, ask: true };
}

/** The kept positions after leaving a video at `pos` of `duration`: its entry moved to the end (the latest), or removed
 * when it was hardly started or watched to its end; the 200 latest only. */
export function keep(kept: Record<string, number> | null | undefined, key: string, pos: number, duration: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(kept || {})) if (k !== key && Number.isFinite(v)) out[k] = v;
  if (key && duration > 60 && pos >= MIN_AT && pos <= duration - END_GAP) out[key] = Math.floor(pos);
  const keys = Object.keys(out);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_KEPT))) delete out[k];
  return out;
}

/** How far a video went (0–1) for its card's bar: the kept place over its length; undefined when nothing is kept (not
 * started, or watched to its end: keep() then removed it) or the length is unknown. */
export function progressOf(at: number | undefined, duration: number | undefined): number | undefined {
  const a = Number(at) || 0, d = Number(duration) || 0;
  return a >= MIN_AT && d > 0 ? Math.min(1, a / d) : undefined;
}

/** « 12:34 », « 1:02:03 ». */
export function clockOf(seconds: number): string {
  const t = Math.max(0, Math.floor(Number(seconds) || 0)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
