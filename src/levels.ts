// The importance of each notification of MediaDeck, which decides its sound (ui/charter.ts cxSoundOf). Nothing
// here imports Steam, Decky or React: Node runs this file as it is in the tests.
//
// - a followed channel going live, a new video of a subscription: nobody asked for it now → `info`, in silence;
// - a film or a series the player requested through Seerr, now on Jellyfin: what was asked for is done → `action`;
// - a playback the player started that fails where the player cannot see it (in a game, the picture hidden) → `error`;
// - the summary of those held (« Et aussi ») takes the highest of what it names.
export type Level = 'info' | 'action' | 'error' | 'call';
const RANK: Record<Level, number> = { info: 0, action: 1, error: 2, call: 3 };

/** The level of a notice by its key: « seerr:<film or series> » a request arrived, « fail:… » a failure, the rest information. */
export function levelOf(key: string | undefined): Level {
  const k = String(key || '');
  if (k.startsWith('seerr:')) return 'action';
  if (k.startsWith('fail:')) return 'error';
  return 'info';
}
/** The highest level of a list (info when empty). */
export function highest(levels: (Level | undefined)[]): Level {
  return levels.reduce<Level>((a, b) => (b && RANK[b] > RANK[a] ? b : a), 'info');
}
