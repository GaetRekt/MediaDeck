// Test mode: a trial playback leaves nothing behind. Automated checks of MediaDeck on a console play a sample video now
// and then (Big Buck Bunny, the Blender Foundation's short film); without this, it would show up in NovaHome's « Reprendre »
// and in the History. A trial never writes what to resume (recent.ts), the place kept on the console (settings `resume`,
// resume.ts) nor the History.
// A trial is: a playback started while `globalThis.MediaDeckTrial` is set (set by the test before it plays, taken away
// after), a source marked `trial: true`, or one of the sample clips (SAMPLES, by « yt:<id> »).
// What decides it is read when the playback starts: the mark taken away before the player is left keeps it a trial.
// Nothing here imports Steam, Decky or React: Node runs this file as it is in the tests.

export const FLAG = 'MediaDeckTrial';
/** The clips the trials play: Big Buck Bunny (60 fps 4K, and the Blender Foundation's first upload). */
export const SAMPLES: ReadonlySet<string> = new Set(['yt:aqz-KE-bpKQ', 'yt:YE7VzlLtp-4']);

export type Marked = { trial?: boolean; resumeKey?: string; sheet?: string } | null | undefined;

// The mark lasts a bounded time and goes by itself: a forgotten mark would make every playback a trial until the plugin
// loaded again, and the user's History, place and « Reprendre » would never be written. The mark counts for MARK_MS (30 min) at most from when MediaDeck first saw it set (or from when it
// changed); a number in the future (ms since the epoch, `Date.now() + 10 * 60e3`) ends it sooner. Once over, the mark is
// taken away from the scope and said in the log (index.tsx watches it every WATCH_MS). A test that lasts longer
// sets a new number (a new value counts from then). A session already started keeps its own answer (session.ts).
export const MARK_MS = 30 * 60 * 1000;
export const WATCH_MS = 10 * 1000;
const seen = new WeakMap<object, { value: unknown; at: number }>();
export type MarkState = 'off' | 'on' | 'expired';
/** The test mark in `scope` now: absent ('off'), counting ('on'), or past its time ('expired': taken away just now). */
export function markState(scope: any = globalThis, now = Date.now()): MarkState {
  let v: unknown;
  try { v = scope?.[FLAG]; } catch { return 'off'; }             // a scope that cannot be read marks nothing
  if (!scope || typeof scope !== 'object' && typeof scope !== 'function') return 'off';
  if (!v) { seen.delete(scope); return 'off'; }
  let s = seen.get(scope);
  if (!s || s.value !== v) { s = { value: v, at: now }; seen.set(scope, s); }
  const asked = typeof v === 'number' && v > 1e12 ? v : Infinity;  // an expiry given in ms since the epoch
  if (now < Math.min(s.at + MARK_MS, asked)) return 'on';
  seen.delete(scope);
  try { delete scope[FLAG]; } catch { /* a scope that refuses: still counted as over */ }
  return 'expired';
}
/** Watches the mark (every WATCH_MS) so that it goes on time even when nothing plays; `over` is told each time one expires. */
export function watchMark(over: () => void, scope: any = globalThis, every = WATCH_MS): () => void {
  const look = () => { if (markState(scope) === 'expired') { try { over(); } catch { /* the log's fault stays its own */ } } };
  look();
  const id = setInterval(look, every);
  return () => clearInterval(id);
}

/** Whether the playback of `src` is a trial (`scope`: where the test mark is read, Steam's JS context by default). */
export function isTrial(src: Marked, scope: any = globalThis): boolean {
  if (markState(scope) === 'on') return true;
  if (!src) return false;
  if (src.trial) return true;
  return SAMPLES.has(String(src.resumeKey || '')) || SAMPLES.has(String(src.sheet || ''));
}

/** When the plugin loads, a mark left set (a test playback that never ended) is taken away: every playback asked for
 * afterwards would be a trial (session.ts). True when one was there, to be said in the log. */
export function clearLeftMark(scope: any = globalThis): boolean {
  try {
    if (!scope || !(FLAG in scope)) return false;
    const was = !!scope[FLAG];
    delete scope[FLAG];
    seen.delete(scope);
    return was;
  } catch { return false; }
}

/** What a trial's clip may have left in the settings of an older version (an entry of the History, a place kept), as the patch that takes
 * only that away; null when nothing of a trial is there. The user's own entries stay as they are, in their order. */
export function tidyTrials(s: { history?: { id: string }[]; resume?: Record<string, number> } | null | undefined): { history?: any[]; resume?: Record<string, number> } | null {
  if (!s) return null;
  const out: { history?: any[]; resume?: Record<string, number> } = {};
  const history = Array.isArray(s.history) ? s.history : [];
  if (history.some((k) => SAMPLES.has('yt:' + k?.id))) out.history = history.filter((k) => !SAMPLES.has('yt:' + k?.id));
  const resume = s.resume && typeof s.resume === 'object' ? s.resume : {};
  if (Object.keys(resume).some((k) => SAMPLES.has(k))) out.resume = Object.fromEntries(Object.entries(resume).filter(([k]) => !SAMPLES.has(k)));
  return out.history || out.resume ? out : null;
}
