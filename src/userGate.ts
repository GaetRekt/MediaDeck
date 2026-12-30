// The one barrier of the user's data. Guarding each way a trial could write, one gesture at a time, always leaves one more
// way in (a test playback that reaches its end could start the user's queue and empty it). So every write of what is the
// user's goes through here, whoever writes it:
//  - the History, the places kept (settings `history`, `resume`), « Plus tard » (`later`), the followed channels
//    (`subscriptions`, `twitch_follows`, `kick_follows`, and a YouTube instance's own subscriptions), the queue — its order,
//    what is taken from it, its save (`queue`, `queue_shuffle`, playQueue.ts) —: api.saveSettings and playQueue's one setter;
//  - NovaHome's « Reprendre » (recent.ts, Steam's browser storage);
//  - « Oublier tous les comptes » (settings.tsx);
//  - what Jellyfin is told (start, progress, stop of a playback; favourites and « Vu »).
// A write is refused while the playback it belongs to is a trial. `who` says which playback: a source the session answered
// for (session.ts begin writes `trial` true or false), whose answer is the one that counts; a source the session never saw
// is read with the test mark now (trial.ts isTrial). A write that belongs to no playback (a sheet's « Plus tard », the
// quick access menu's queue, the settings' « Vider l'historique ») is refused while the session that plays is a trial, or
// while the test mark is set. Refused means nothing written and nothing taken: the queue keeps its items, its place,
// its order. Every refusal is counted (`refusals`, for the tests and the diagnostics).
// Nothing here imports Steam, Decky, React or the plugin's other modules (the session hands its getter in, `follow`):
// Node runs this file as it is in the tests, and no import cycle can bring a module in before the barrier.
import { isTrial } from './trial';

export type Kind = 'history' | 'resume' | 'recent' | 'later' | 'subscriptions' | 'follows' | 'queue' | 'jellyfin' | 'accounts';
/** The settings that are the user's data, and what each is. */
export const USER_KEYS: Readonly<Record<string, Kind>> = Object.freeze({
  history: 'history', resume: 'resume', later: 'later', subscriptions: 'subscriptions', twitch_follows: 'follows',
  kick_follows: 'follows', queue: 'queue', queue_shuffle: 'queue',
});
/** Whose write it is: the playback it belongs to. */
export type Who = { trial?: boolean; resumeKey?: string; sheet?: string } | null | undefined;

const NO_MARK = {};
let live: () => Who = () => null;
/** The session hands in what plays now (session.ts), read at each write that belongs to no playback. */
export function follow(get: () => Who) { live = get; }

const refused: Partial<Record<Kind, number>> = {};
/** How many writes of each kind were refused since the plugin loaded. */
export const refusals = (): Partial<Record<Kind, number>> => ({ ...refused });

/** Whether playback `who` is a trial: the session's answer when it gave one (a sample clip stays one); a source the session
 * never answered for is read as a write of nobody's (what plays now, the mark now), and as itself (a sample clip). */
function trialOf(who: NonNullable<Who>): boolean {
  if (typeof who.trial === 'boolean') return who.trial || isTrial(who, NO_MARK);
  return isTrial(who) || liveTrial();
}
function liveTrial(): boolean {
  let now: Who = null;
  try { now = live(); } catch { return true; }      // what plays cannot be read: refused rather than guessed
  return !!now && (typeof now.trial === 'boolean' ? now.trial || isTrial(now, NO_MARK) : isTrial(now));
}

/** Whether a write of `kind` for `who` may be done now — the same answer as `allows`, without counting a refusal. */
export function permits(_kind: Kind, who?: Who): boolean {
  if (who) return !trialOf(who);
  return !liveTrial() && !isTrial(null);
}
/** THE barrier: whether a write of `kind` for `who` may be done; a refusal is counted. */
export function allows(kind: Kind, who?: Who): boolean {
  const ok = permits(kind, who);
  if (!ok) refused[kind] = (refused[kind] || 0) + 1;
  return ok;
}

/** A patch of the settings with what of the user's data is refused taken out; null when nothing is left to write. */
export function filter<T extends Record<string, any>>(patch: T, who?: Who): Partial<T> | null {
  const out: Partial<T> = {};
  const asked = new Set<Kind>();
  let any = false;
  for (const [k, v] of Object.entries(patch || {})) {
    const kind = USER_KEYS[k];
    if (kind) {
      if (!permits(kind, who)) { if (!asked.has(kind)) { asked.add(kind); allows(kind, who); } continue; }
    }
    (out as any)[k] = v; any = true;
  }
  return any ? out : null;
}

/** What a player tells Jellyfin (player.tsx Report). */
export type Report = { start: (pos: number) => void; progress: (pos: number, paused: boolean) => void; stop: (pos: number) => void; end?: () => void };
const RAW = Symbol.for('MediaDeck.userGate.raw');
/** A report whose start, progress and stop go through the barrier for `who` (its playback): refused, a stop only ends the
 * transcode on the server (`end`), nothing of the position is told. Given a report already made here, it is bound again
 * to `who` (the player binds the one Jellyfin's source made to its own playback). */
export function report(r: Report, who?: Who): Report {
  const raw: Report = (r as any)[RAW] || r;
  const g: Report = {
    start: (pos) => { if (allows('jellyfin', who)) raw.start(pos); },
    progress: (pos, paused) => { if (allows('jellyfin', who)) raw.progress(pos, paused); },
    stop: (pos) => { if (allows('jellyfin', who)) raw.stop(pos); else raw.end?.(); },
    end: raw.end,
  };
  Object.defineProperty(g, RAW, { value: raw });
  return g;
}
