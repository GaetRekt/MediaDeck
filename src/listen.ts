// Something to start from the quick access menu during a game: the last video of the history, or a followed
// channel live now. Nothing here runs by itself: each function is called when its button is pressed.
import * as api from './api';
import type { Source } from './player';
import { tr } from './i18n';
import * as session from './session';

/** A YouTube video as the player takes it; `audio`: its sound alone when the source has a file of sound only. */
export async function ytSource(id: string, audio = false): Promise<Source> {
  const [st, segments] = await Promise.all([api.ytStream(id, audio), api.sponsorSegments(id)]);
  return { manifest: st.manifest, dash: st.dash, progressive: st.progressive, audioOnly: st.audioOnly, title: st.title, sub: st.uploader, live: st.live,
    service: 'youtube', channel: st.uploader || '', resumeKey: 'yt:' + id, segments, chapters: st.chapters, thumb: st.thumb };
}

/** A followed Twitch or Kick channel live now, as the player takes it. */
export async function liveSource(card: api.Card): Promise<Source> {
  const l = await api.liveManifest(card);
  return { manifest: l.manifest, title: card.title, sub: card.sub, live: true, h264Only: true, thumb: card.thumb,
    service: card.kind === 'kick' ? 'kick' : 'twitch', channel: (card.sub || '').split(' · ')[0], sheet: (card.kind === 'kick' ? 'kick:' : 'tw:') + card.id };
}

/** The followed channels live now (Twitch, then Kick), asked once when the button is pressed. */
export async function followedLive(): Promise<api.Card[]> {
  const s = await api.settings();
  const out: api.Card[] = [];
  const logins = Array.from(new Set([...s.twitch_follows.map((x) => x.id),
    ...(s.twitch.account ? (await api.twitchFollowed().catch(() => [])).map((c) => c.id) : [])])).slice(0, 100);
  if (logins.length) {
    const d = await api.gql('query($l: [String!]) { users(logins: $l) { login displayName stream { title game { displayName } } } }', { l: logins }).catch(() => ({ users: [] }));
    for (const u of (d.users || []).filter((x: any) => x?.stream)) {
      out.push({ kind: 'live', id: u.login, title: u.stream.title || u.displayName, sub: [u.displayName, u.stream.game?.displayName].filter(Boolean).join(' · '), live: true });
    }
  }
  for (const f of s.kick_follows.slice(0, 20)) {
    const p = await api.kickProfile(f.id).catch(() => null);
    if (p?.live) out.push({ kind: 'kick', id: f.id, title: p.live.title || p.name, sub: [p.name, p.live.category].filter(Boolean).join(' · '), live: true });
  }
  return out;
}

export const nothingLive = () => tr('Aucune chaîne suivie n’est en direct.', 'No followed channel is live.');

/** Starts what `make` gives from the quick access menu, as what plays is (picture over the game, sound alone, mini-player)
 * or as Settings › Lecture › « Pendant un jeu » says: '' when it starts, else what to say. `make` gets whether the sound
 * alone is wanted. */
export async function startHere(make: (audio: boolean) => Promise<Source | null>, inGame: boolean): Promise<string> {
  const pref = await api.settings().then((x) => x.in_game || 'pip').catch(() => 'pip');
  if (inGame && pref === 'stop') return tr('« Pendant un jeu » est sur « Arrêter » : rien ne se lit pendant un jeu.', '“While a game runs” is set to “Stop”: nothing plays during a game.');
  const now = session.get();
  const audio = inGame && (now ? !!now.audio : pref === 'audio');
  const src = await make(audio);
  if (!src) return tr('Rien à lire.', 'Nothing to play.');
  if (now) session.switchTo(src);
  else if (!inGame) session.play(src);
  else if (pref === 'pip' && !src.dash && !src.audioOnly) session.watch(src);
  else session.listen(src);
  return '';
}
