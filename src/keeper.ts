// What a playback leaves behind — its place kept, « Reprendre », what Jellyfin is told — whoever plays it: the player
// (player.tsx) or the picture over a game (pipView.tsx). The two hand the same playback to each other (session.ts goesOn):
// the one that leaves then says where it is, never that it stopped, and the server goes on with the same transcode.
// Every write goes through the barrier of the user's data (userGate.ts) for that playback.
import { keepPlace } from './api';
import { note } from './recent';
import * as gate from './userGate';
import type { Source } from './player';

export const PLACE_EVERY_MS = 15000, REPORT_EVERY_MS = 10000;
type Report = NonNullable<Source['report']>;

/** Keeps where `src` is, for `who` (the playback). `leaving`: it ends here. Nothing known of its length yet (it never
 * loaded): nothing is written — neither its place nor « Reprendre » is taken away by a video that did not start. */
export function savePlace(src: Source, who: Source, pos: number, duration: number, leaving = false) {
  if (src.live || duration > 0) note(who, pos, duration);
  if (src.resumeKey && !src.live && duration > 60) void keepPlace(src.resumeKey, pos, duration, who, leaving).catch(() => undefined);
}

// The reports the server was told a start of, and no stop since (by the report the source carries, whoever wraps it).
const begun = new WeakSet<object>();
export const hasBegun = (r?: Report) => !!r && begun.has(r);
/** The report `r` of a source, through the barrier for `who`, its start and its end remembered. */
export function telling(r: Report | undefined, who: Source): Report | undefined {
  if (!r) return r;
  const g = gate.report(r, who);
  return { start: (pos) => { begun.add(r); g.start(pos); }, progress: g.progress, stop: (pos) => { begun.delete(r); g.stop(pos); },
    end: g.end && (() => { begun.delete(r); g.end!(); }) };
}
