// Jellyfin's « Continuer » in « Reprendre », so that a video left under way elsewhere is resumed here: with Jellyfin
// signed in, recent.ts offers what the server says was left
// under way (on this console or any other device) when it is the latest. Here only the wiring: how to ask the server
// (api.jellyfinContinue, a read), asked again when the account changes and a moment after a playback ends (the server has
// kept the position by then); recent.ts asks it too when « Reprendre » is read and the last answer is stale. Never on a timer.
import * as api from './api';
import * as session from './session';
import { askJellyfinWith, refreshJellyfin } from './recent';

/** A playback ended: Jellyfin is asked again this long after, once it has kept the position. */
export const JF_AFTER_END_MS = 4000;
/** The account a setting signs in with ('' when Jellyfin is not signed in). */
export const jellyfinAccount = (s: Pick<api.Settings, 'jellyfin'> | null | undefined) => (s?.jellyfin?.token ? `${s.jellyfin.server}|${s.jellyfin.user_id}` : '');

/** Follows the account and the end of each playback; what it gives back stops it (at unload). */
export function followJellyfinContinue(deps: { settings: () => Promise<api.Settings>; onSettings: (f: (s: api.Settings) => void) => (() => void) | void;
  ask: () => ReturnType<typeof api.jellyfinContinue>; onSession: (f: (now: unknown) => void) => () => void } =
  { settings: api.settings, onSettings: api.onSettings, ask: api.jellyfinContinue, onSession: session.on as any }): () => void {
  let account = '', ended: ReturnType<typeof setTimeout> | null = null, gone = false;
  const follow = (s: api.Settings) => {
    if (gone) return;
    const now = jellyfinAccount(s);
    if (now === account) return;
    account = now;
    askJellyfinWith(account ? deps.ask : null);
    if (account) void refreshJellyfin();
  };
  deps.settings().then(follow).catch(() => undefined);
  const unfollow = deps.onSettings(follow);
  const unsession = deps.onSession((now) => {
    if (now || !account) return;
    if (ended) clearTimeout(ended);
    ended = setTimeout(() => { ended = null; if (account && !gone) void refreshJellyfin(); }, JF_AFTER_END_MS);
  });
  return () => { gone = true; if (ended) clearTimeout(ended); askJellyfinWith(null); try { unfollow?.(); } catch { /* gone */ } unsession(); };
}
