// An address for what a notification of MediaDeck is about: `/mediadeck/open/<its key>`. The notification's own action lives
// in Steam's window and goes with it; the line kept in the console's history has the key, and opens the film, the channel or
// the video by this address after a restart too. Nothing here imports Steam, Decky or React: Node runs it in the tests.
export const OPEN_ROUTE = '/mediadeck/open/:key';

/** The view of a notification's key (notify.tsx): « tw:<login> », « kick:<slug> », « yt:<video> », « seerr:movie:603 ».
 * null for anything else: MediaDeck then opens on its home. The sheet reads its own title. */
export function viewOfKey(key: unknown): { kind: 'twitch' | 'kick' | 'video' | 'seerr'; id: string; title: string } | null {
  let k = String(key ?? '');
  try { k = decodeURIComponent(k); } catch { /* already plain */ }
  const m = /^(?:(tw):([a-z0-9_]{1,40})|(kick):([\w-]{1,60})|(yt):([\w-]{6,20})|(seerr):((?:movie|tv):\d{1,12}))$/i.exec(k);
  if (!m) return null;
  if (m[1]) return { kind: 'twitch', id: m[2], title: '' };
  if (m[3]) return { kind: 'kick', id: m[4], title: '' };
  if (m[5]) return { kind: 'video', id: m[6], title: '' };
  return { kind: 'seerr', id: m[8], title: '' };
}
