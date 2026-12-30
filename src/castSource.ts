// Cast — a request of a receiver (castRules.ts) as the player takes it, built by MediaDeck's own playback:
// YouTube through the source set in Settings (yt-dlp on the console, Piped or Invidious), Twitch and Kick through the local
// relay, Jellyfin through PlaybackInfo as its apps do, and a DLNA media address through the relay too.
import { callable } from '@decky/api';
import * as api from './api';
import * as jellyfin from './jellyfin';
import type { Source } from './player';
import { liveSource, ytSource } from './listen';
import { tr } from './i18n';
import { startOf, type CastRequest } from './castRules';

const kickVideoRpc = callable<[string], { ok: boolean; manifest?: string; title?: string; channel?: string; thumb?: string; error?: string }>('kick_video');
const castNextRpc = callable<[string], { ok: boolean; request: CastRequest | null }>('cast_next');

/** A short title for a request that waits in the queue (asked once, when it is added). */
export async function castTitle(r: CastRequest): Promise<{ title: string; thumb?: string; author?: string }> {
  try {
    if (r.service === 'youtube') { const v = await api.ytVideo(r.id); return { title: v.title, thumb: v.thumb, author: v.uploader }; }
    if (r.service === 'jellyfin') { const s = await api.settings(); const x = await api.jf(`/Users/${s.jellyfin.user_id}/Items/${r.id}`); return { title: x.SeriesName ? `${x.SeriesName} · ${x.Name}` : x.Name, author: 'Jellyfin' }; }
    if (r.service === 'twitch') return { title: r.kind === 'vod' ? `${tr('Rediffusion', 'Past broadcast')} ${r.id}` : r.id, author: 'Twitch' };
    if (r.service === 'kick') return { title: r.kind === 'video' ? `${tr('Vidéo', 'Video')} ${r.channel || ''}`.trim() : r.id, author: 'Kick' };
  } catch { /* the id says enough */ }
  return { title: r.title || r.id, author: r.label };
}

async function jellyfinItem(r: CastRequest): Promise<Source> {
  const s = await api.settings();
  if (!s.jellyfin.token) throw new Error(tr('Jellyfin n’est pas connecté sur la console.', 'Jellyfin is not signed in on the console.'));
  const item = await api.jf(`/Users/${s.jellyfin.user_id}/Items/${r.id}`);
  let id = r.id;
  if (item.Type === 'Series') {             // a series: the episode to watch next, as its sheet does
    const next = await api.jellyfinNextFor(r.id);
    if (!next) throw new Error(tr('Rien à lire dans cette série.', 'Nothing to play in this series.'));
    id = next;
  } else if (item.IsFolder) {
    throw new Error(tr('Ce lien Jellyfin désigne un dossier : seul un film, un épisode ou un morceau peut être lu.', 'This Jellyfin link names a folder: only a film, an episode or a track can be played.'));
  }
  const at = startOf(r);
  const src = await jellyfin.source(id, at.decided === true && !at.startAt);
  return at.decided ? { ...src, startAt: at.startAt || 0, decided: true } : src;
}

/** The player's source for `r` (`audio`: the sound alone during a game, when the service has it). */
export async function castSource(r: CastRequest, audio = false): Promise<Source> {
  const tag = { castId: r.castId };
  if (r.service === 'youtube' && r.kind === 'video') {
    const src = await ytSource(r.id, audio);
    // The History is written by the session when it plays, and only when it is no trial (session.ts)
    const history = src.live ? undefined : { id: r.id, title: src.title, thumb: src.thumb || '', author: src.sub || '' };
    // a YouTube remote's list (« Associer à la TV »): what follows is the next video of that list
    const next = r.origin === 'lounge' && r.castId ? async () => { const n = await castNextRpc(r.castId!); return n.request ? castSource(n.request, audio) : null; } : undefined;
    return { ...src, history, ...startOf(r), ...tag, ...(next ? { next, nextLabel: tr('À suivre sur le téléphone', 'Up next on the phone') } : {}) };
  }
  if (r.service === 'twitch' && r.kind === 'live') {
    const p = await api.twitchProfile(r.id);
    if (!p.live) throw new Error(tr(`${p.name || r.id} n’est pas en direct.`, `${p.name || r.id} is not live.`));
    return { ...await liveSource({ kind: 'live', id: r.id, title: p.live.title || p.name, sub: [p.name, p.live.category].filter(Boolean).join(' · '), thumb: p.live.thumb || p.avatar }), ...tag };
  }
  if (r.service === 'twitch' && r.kind === 'vod') {
    const [manifest, d] = await Promise.all([api.twitchVodManifest(r.id),
      api.gql('query($id: ID!) { video(id: $id) { title owner { displayName } previewThumbnailURL(width: 440, height: 248) } }', { id: r.id }).catch(() => ({}))]);
    const v = (d as any)?.video;
    return { manifest, title: v?.title || `${tr('Rediffusion', 'Past broadcast')} ${r.id}`, sub: v?.owner?.displayName, service: 'twitch', channel: v?.owner?.displayName || '',
      resumeKey: 'tw:' + r.id, h264Only: true, thumb: v?.previewThumbnailURL, ...startOf(r), ...tag };
  }
  if (r.service === 'kick' && r.kind === 'live') {
    const p = await api.kickProfile(r.id);
    if (!p.live) throw new Error(tr(`${p.name || r.id} n’est pas en direct sur Kick.`, `${p.name || r.id} is not live on Kick.`));
    return { ...await liveSource({ kind: 'kick', id: r.id, title: p.live.title || p.name, sub: [p.name, p.live.category].filter(Boolean).join(' · '), thumb: p.live.thumb || p.avatar }), ...tag };
  }
  if (r.service === 'kick' && r.kind === 'video') {
    const k = await kickVideoRpc(r.id);
    if (!k.ok || !k.manifest) throw new Error(k.error || tr('Cette vidéo Kick ne se lit pas.', 'This Kick video cannot be played.'));
    return { manifest: k.manifest, title: k.title || tr('Vidéo Kick', 'Kick video'), sub: k.channel, service: 'kick', channel: k.channel || '', h264Only: true, thumb: k.thumb,
      resumeKey: 'kick:' + r.id, ...tag };
  }
  if (r.service === 'jellyfin') return { ...await jellyfinItem(r), ...tag };
  if (r.service === 'url' && r.manifest) {
    return { manifest: r.manifest, progressive: r.kind !== 'hls', title: r.title || tr('Vidéo envoyée à la console', 'Video sent to the console'), sub: 'DLNA', ...tag };
  }
  throw new Error(tr('Demande non reconnue.', 'Request not recognized.'));
}
