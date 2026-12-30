// An update installed while a video is open (even paused in a corner) puts the plugin's reload off (ui/updates.tsx
// reloadSoon: never over what plays); it was then done at the end of the next game only. Here, once a playback is over, the
// backend is asked whether a version waits: it is loaded then (reloadSoon still waits for a game that runs).
import { cxUpdatesRegistry, reloadSoon } from './ui/updates';

/** Between two videos nothing is reloaded: that long without a playback. */
export const FREE_MS = 3000;
type Status = { current?: string; pending?: { version?: string } | null };

/** Follows the playbacks; what it gives back stops it. */
export function reloadAfterPlayback(deps: { onSession: (f: (now: unknown) => void) => () => void; status?: () => Promise<Status>; reload?: () => void }): () => void {
  const status = deps.status || (async () => (await cxUpdatesRegistry().get('MediaDeck')?.getStatus()) as Status);
  const reload = deps.reload || reloadSoon;
  let wait: ReturnType<typeof setTimeout> | null = null, busy = false, off = false;
  const unsub = deps.onSession((now) => {
    const was = busy;
    busy = !!now;
    if (wait) { clearTimeout(wait); wait = null; }
    if (busy || !was) return;
    wait = setTimeout(() => {
      wait = null;
      status().then((s) => { if (!off && !busy && s?.pending?.version && s.pending.version !== s.current) reload(); }).catch(() => undefined);
    }, FREE_MS);
  });
  return () => { off = true; if (wait) clearTimeout(wait); unsub(); };
}
