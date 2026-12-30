// Jellyfin playback as its own apps do it, so the server's plugins see an ordinary client: PlaybackInfo picks the
// version, the audio track and the subtitles (the user's language preferences, versions merged by Merge Versions,
// subtitles fetched by Open Subtitles), and gives the transcoding address and the play session; reports carry that
// session (Playback Reporting, scrobblers); the transcode is ended on leaving; segments come from the server (Intro
// Skipper, Segment Editor), the next episode follows, trickplay pictures show where a seek lands.
import * as gate from './userGate';
import { BITRATE, jfDevice, Segment, jf, jfAuth, settings } from './api';
import type { Menu, Report, Source, Trickplay } from './player';
import { colon, tr } from './i18n';
import { jellyfinVideo, outputChannels } from './codecs';
import { effectiveQuality, screenCap } from './screen';
import { jellyfinPlace } from './recent';
import { deliveryUrl, type Subtitle } from './subs';
import { chaptersOf, playMethod, type Method } from './jfrules';
export { playMethod } from './jfrules';

export const JF_QUALITIES = [2160, 1440, 1080, 720, 480];
export type Choice = { height: number; audio?: number; sub?: number; version?: string; force?: boolean };

export { BITMAP_SUBS, profile } from './jfprofile';
import { profile } from './jfprofile';

async function post(path: string, body: any, method = 'POST') {
  const s = (await settings()).jellyfin;
  const r = await fetch(s.server + path, { method, headers: { 'Content-Type': 'application/json', Authorization: jfAuth(s.token) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`Jellyfin${colon}${tr('erreur', 'error')} ${r.status}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

const label = (x: any) => x.DisplayTitle || [x.Language, x.Codec].filter(Boolean).join(' · ') || `#${x.Index}`;

export type Playback = { manifest: string; session: string; source: string; choice: Choice; menus: Menu[]; trickplay?: Trickplay; method: Method; subtitle: Subtitle | null };
export async function playback(id: string, want: Choice): Promise<Playback> {
  const all = await settings(), s = all.jellyfin;
  const cap = screenCap();
  want = { ...want, height: effectiveQuality(want.height, cap) };
  const bitrate = BITRATE[want.height] || 10e6;
  const info = await post(`/Items/${id}/PlaybackInfo?UserId=${s.user_id}`, {
    UserId: s.user_id, DeviceProfile: profile(bitrate, (all as any).jf_direct !== false, jellyfinVideo(), outputChannels(), want.height), MaxStreamingBitrate: bitrate, MediaSourceId: want.version,
    AudioStreamIndex: want.audio, SubtitleStreamIndex: want.sub, EnableDirectPlay: false, EnableDirectStream: false, EnableTranscoding: true,
    AllowVideoStreamCopy: !want.force, AllowAudioStreamCopy: true, AutoOpenLiveStream: true });
  const sources: any[] = info?.MediaSources || [];
  const src = sources.find((x) => x.Id === want.version) || sources[0];
  if (!src?.TranscodingUrl) throw new Error(tr('Jellyfin ne propose pas de lecture pour cet élément.', 'Jellyfin offers no playback for this item.'));
  const streams: any[] = src.MediaStreams || [];
  const audio = streams.filter((x) => x.Type === 'Audio'), subs = streams.filter((x) => x.Type === 'Subtitle');
  const choice: Choice = { height: want.height, version: src.Id, force: want.force,
    audio: want.audio ?? src.DefaultAudioStreamIndex ?? audio.find((x) => x.IsDefault)?.Index ?? audio[0]?.Index,
    sub: want.sub ?? src.DefaultSubtitleStreamIndex ?? -1 };
  let url: string = src.TranscodingUrl.replace(/([?&])api_key=/i, '$1ApiKey=');
  if (!/[?&]ApiKey=/i.test(url)) url += `&ApiKey=${s.token}`;
  if (!/[?&]MaxHeight=/i.test(url)) url += `&MaxHeight=${want.height}`;
  const menus: Menu[] = [
    { key: 'height', label: tr('Qualité', 'Quality'), current: String(choice.height), items: JF_QUALITIES.filter((h) => h <= cap).map((h) => ({ value: String(h), label: `${h}p` })) },
  ];
  if (audio.length > 1) menus.push({ key: 'audio', label: tr('Audio', 'Audio'), current: String(choice.audio), items: audio.map((x) => ({ value: String(x.Index), label: label(x) })) });
  if (subs.length) menus.push({ key: 'sub', label: tr('Sous-titres', 'Subtitles'), current: String(choice.sub),
    items: [{ value: '-1', label: tr('Aucun', 'None') }, ...subs.map((x) => ({ value: String(x.Index), label: label(x) + (x.IsExternal ? ` · ${tr('fichier', 'file')}` : '') }))] });
  if (sources.length > 1) menus.push({ key: 'version', label: tr('Version', 'Version'), current: src.Id, items: sources.map((x) => ({ value: x.Id, label: x.Name || x.Id })) });
  // The chosen text subtitle, as WebVTT, beside the stream (DeliveryMethod External)
  const chosen = subs.find((x) => x.Index === choice.sub);
  const subtitle: Subtitle | null = chosen && chosen.DeliveryMethod === 'External' && chosen.DeliveryUrl
    ? { url: deliveryUrl(s.server, chosen.DeliveryUrl, s.token), lang: chosen.Language || '' } : null;
  return { manifest: s.server + url, session: info.PlaySessionId || src.TranscodingUrl.match(/PlaySessionId=([^&]+)/)?.[1] || '', source: src.Id, choice, menus, method: playMethod(src.TranscodingUrl), subtitle,
    trickplay: await trickplay(id, src.Id).catch(() => undefined) };
}

// The server's thumbnails (Jellyfin 10.9+): sheets of tiles, one tile every `interval` milliseconds.
async function trickplay(id: string, source: string): Promise<Trickplay | undefined> {
  const s = (await settings()).jellyfin;
  const item = await jf(`/Users/${s.user_id}/Items/${id}?Fields=Trickplay`);
  const sizes = item?.Trickplay?.[source] || item?.Trickplay?.[id];
  if (!sizes) return undefined;
  const width = Object.keys(sizes).map(Number).sort((a, b) => Math.abs(a - 320) - Math.abs(b - 320))[0];
  const t = sizes[width];
  return { width: t.Width, height: t.Height, cols: t.TileWidth, rows: t.TileHeight, count: t.ThumbnailCount, interval: t.Interval,
    sheet: (n: number) => `${s.server}/Videos/${id}/Trickplay/${width}/${n}.jpg?MediaSourceId=${source}&ApiKey=${s.token}` };
}

export function report(id: string, play: Playback): Report {
  const base = { ItemId: id, MediaSourceId: play.source, PlaySessionId: play.session, PlayMethod: play.method, CanSeek: true,
    AudioStreamIndex: play.choice.audio, SubtitleStreamIndex: play.choice.sub };
  const ticks = (pos: number) => Math.round(pos * 1e7);
  const send = (path: string, extra: any) => post(path, { ...base, ...extra }).catch(() => undefined);
  // What the server is told goes through the barrier of the user's data (userGate.ts); the player binds it to its
  // own playback (player.tsx), a trial's is refused there — its transcode still ends
  return gate.report({ start: (pos) => { void send('/Sessions/Playing', { PositionTicks: ticks(pos) }); },
           progress: (pos, paused) => { void send('/Sessions/Playing/Progress', { PositionTicks: ticks(pos), IsPaused: paused }); },
           stop: (pos) => { void send('/Sessions/Playing/Stopped', { PositionTicks: ticks(pos) }).then(() => end(play.session)); },
           end: () => { void end(play.session); } });
}
// The transcode stops at once instead of running on for nothing.
const end = (session: string) => session ? post(`/Videos/ActiveEncodings?DeviceId=${jfDevice()}&PlaySessionId=${session}`, null, 'DELETE').catch(() => undefined) : undefined;

// Intro, credits, recap, preview: the server's media segments (Intro Skipper and Segment Editor fill them on
// Jellyfin 10.10+); Intro Skipper's own address on servers where it does not write segments.
export async function segments(id: string): Promise<Segment[]> {
  try {
    const own = ((await jf(`/MediaSegments/${id}`)).Items || []).filter((x: any) => x.Type && x.Type !== 'Unknown')
      .map((x: any) => ({ start: x.StartTicks / 1e7, end: x.EndTicks / 1e7, category: x.Type }));
    if (own.length) return own;
  } catch { /* an older server */ }
  try {
    const r = await jf(`/Episode/${id}/IntroSkipperSegments`);
    return Object.entries(r || {}).filter(([, v]: any) => v && v.Valid !== false && v.End > v.Start)
      .map(([k, v]: any) => ({ start: v.Start, end: v.End, category: k === 'Introduction' ? 'Intro' : k === 'Credits' ? 'Outro' : k }));
  } catch { return []; }
}

export async function nextEpisode(id: string): Promise<string | null> {
  const s = (await settings()).jellyfin;
  const item = await jf(`/Users/${s.user_id}/Items/${id}`);
  if (item.Type !== 'Episode' || !item.SeriesId) return null;
  const list = (await jf(`/Shows/${item.SeriesId}/Episodes?UserId=${s.user_id}&StartItemId=${id}&Limit=2`)).Items || [];
  return list[1]?.Id || null;
}

// Everything the player needs for one item, and how to go on to the next episode.
export async function source(id: string, fromStart: boolean, want?: Partial<Choice>): Promise<Source> {
  const s = await settings();
  const item = await jf(`/Users/${s.jellyfin.user_id}/Items/${id}?Fields=Chapters`);
  const episode = item.Type === 'Episode';
  const sub = episode ? [item.SeriesName, `${tr('S', 'S')}${item.ParentIndexNumber ?? '?'} ${tr('É', 'E')}${item.IndexNumber ?? '?'}`].filter(Boolean).join(' · ') : [item.ProductionYear].filter(Boolean).join('');
  // Without a choice, the server applies the user's audio and subtitle preferences.
  let [play, segs] = await Promise.all([playback(id, { height: s.quality, ...want }), segments(id)]);
  const next = episode ? nextEpisode(id).catch(() => null) : Promise.resolve(null);
  return {
    // Its picture for MPRIS (the server's images need no key: the token is never put in it)
    thumb: item.ImageTags?.Primary ? `${s.jellyfin.server}/Items/${id}/Images/Primary?maxHeight=480&tag=${item.ImageTags.Primary}`
      : item.SeriesPrimaryImageTag && item.SeriesId ? `${s.jellyfin.server}/Items/${item.SeriesId}/Images/Primary?maxHeight=480&tag=${item.SeriesPrimaryImageTag}` : undefined,
    manifest: play.manifest, subtitle: play.subtitle, title: item.Name, sheet: 'jf:' + id, sub, service: 'jellyfin', channel: episode ? item.SeriesName || '' : '', segments: segs, report: report(id, play), trickplay: play.trickplay,
    startAt: fromStart ? 0 : jellyfinPlace(id, item.UserData), menus: play.menus, height: play.choice.height, chapters: chaptersOf(item, (i) => `${tr('Chapitre', 'Chapter')} ${i}`),
    reload: async (key: string, value: string) => {
      // Only another height needs the picture converted (and keeps needing it); another audio track, subtitle or version
      // leaves the video copied as it is when the server can — it converts by itself a subtitle that must be burnt in.
      const c: Choice = { ...play.choice, force: key === 'height' || !!play.choice.force, [key]: key === 'version' ? value : Number(value) };
      if (key === 'version') { c.audio = undefined; c.sub = undefined; }
      play = await playback(id, c);
      return { manifest: play.manifest, subtitle: play.subtitle, report: report(id, play), menus: play.menus, trickplay: play.trickplay };
    },
    next: episode ? async () => { const n = await next; return n ? source(n, true, { height: play.choice.height }) : null; } : undefined,
    nextTitle: episode ? async () => { const n = await next; if (!n) return null; const x = await jf(`/Users/${s.jellyfin.user_id}/Items/${n}`);
      return `${tr('S', 'S')}${x.ParentIndexNumber ?? '?'} ${tr('É', 'E')}${x.IndexNumber ?? '?'} · ${x.Name}`; } : undefined,
  };
}
