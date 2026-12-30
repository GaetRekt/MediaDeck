// YouTube through an Invidious instance: the same cards, pages and sheets as through Piped. Invidious serves a video
// as DASH (played by Shaka Player), its segments through the instance itself (local=true) so nothing goes to Google.
import type { Card, Profile, Stream, VideoSheet } from './api';
import { chaptersFrom } from './chapters';
import { ago, byline, compact, lang, locale, tr } from './i18n';
import { instanceError } from './errors';

let base = '';
export function setInvidious(api: string) { base = (api || '').replace(/\/+$/, ''); }

async function inv(path: string): Promise<any> {
  if (!base) throw instanceError('Invidious', '', null, 'none');
  const what = /^\/api\/v1\/videos\//.test(path) ? 'video' : 'list';
  let r: Response;
  try { r = await fetch(base + path + (path.includes('?') ? '&' : '?') + `hl=${lang}`, { signal: AbortSignal.timeout(12000) }); }
  catch { throw instanceError('Invidious', base, null, what); }
  if (!r.ok) throw instanceError('Invidious', base, r.status, what);
  // A page that is not JSON (Cloudflare, a maintenance page): the instance fails, said as such — never « Unexpected token »
  try { return await r.json(); }
  catch { throw instanceError('Invidious', base, null, what); }
}
const abs = (u?: string) => !u ? undefined : u.startsWith('//') ? 'https:' + u : u.startsWith('/') ? base + u : u;
const thumb = (list?: any[], want = 'medium') => abs((list || []).find((t) => t.quality === want)?.url || (list || [])[0]?.url);
const avatar = (list?: any[]) => abs((list || []).slice().sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url);
const count = (text?: string) => {   // « 995K », « 1.2M »
  const m = /([\d.,]+)\s*([KMB])?/i.exec(text || ''); if (!m) return 0;
  return Math.round(parseFloat(m[1].replace(',', '.')) * ({ K: 1e3, M: 1e6, B: 1e9 } as any)[(m[2] || '').toUpperCase()] || parseFloat(m[1]));
};

export function card(x: any): Card | null {
  if (!x) return null;
  if (x.type === 'channel') return { kind: 'channel', id: x.authorId, title: x.author, thumb: avatar(x.authorThumbnails), sub: x.subCount ? `${compact(x.subCount)} ${tr('abonnés', 'subscribers')}` : '' };
  if (x.type === 'playlist') return { kind: 'playlist', id: x.playlistId, title: x.title, thumb: abs(x.playlistThumbnail), sub: `${x.videoCount} ${tr('vidéos', 'videos')}` };
  if (x.type && x.type !== 'video' && x.type !== 'shortVideo') return null;
  // A stream on air may come without liveNow but with no length and "0 seconds ago": shown as live, not as just posted.
  const live = !!x.liveNow || (!x.lengthSeconds && /^(il y a )?0 sec|^0 seconds? ago/i.test(x.publishedText || ''));
  const when = x.isUpcoming ? tr('à venir', 'upcoming') : live ? '' : x.published > 0 ? ago(x.published * 1000) : x.publishedText;
  return { kind: 'video', id: x.videoId, title: x.title, thumb: thumb(x.videoThumbnails), sub: [byline(x.author), when].filter(Boolean).join(' · '),
           duration: x.lengthSeconds > 0 ? x.lengthSeconds : undefined, live, viewers: x.viewCount, by: byline(x.author) || undefined, channel: x.authorId || undefined, at: !live && x.published > 0 ? x.published * 1000 : undefined };
}
const cards = (list: any) => ((Array.isArray(list) ? list : list?.videos || list?.playlists || []) as any[]).map(card).filter(Boolean) as Card[];

const TYPE: Record<string, string> = { gaming: 'gaming', music: 'music', movies: 'movies' };
export async function trending(region: string, category: string): Promise<Card[]> {
  if (category && !TYPE[category]) return [];          // Invidious has no live or podcast chart
  try { return cards(await inv(`/api/v1/trending?region=${region}${category ? '&type=' + TYPE[category] : ''}`)); }
  catch (e) { if (category) return []; throw e; }
}
export async function search(q: string): Promise<Card[]> { return cards(await inv(`/api/v1/search?q=${encodeURIComponent(q)}&type=all`)); }
export async function playlist(id: string): Promise<Card[]> { return cards(await inv(`/api/v1/playlists/${encodeURIComponent(id)}`)); }
export async function channelVideos(id: string): Promise<Card[]> { return cards(await inv(`/api/v1/channels/${encodeURIComponent(id)}/videos`)); }
// No feed without an account: the latest videos of every followed channel, newest first (60), and the channels whose videos
// are known now. Asked eight at a time and FEED_ROUND_MS in all, each channel kept FEED_KEPT_MS; the ones a round had no time
// for (or that did not answer) keep their videos of before and are asked first at the next one.
export const FEED_KEPT_MS = 10 * 60 * 1000, FEED_ROUND_MS = 20 * 1000;
const feeds = new Map<string, { at: number; list: any[] }>();
export async function feed(ids: string[]): Promise<{ cards: Card[]; answered: string[] }> {
  const of = (id: string) => feeds.get(base + '|' + id), started = Date.now();
  const due = ids.filter((id) => !of(id) || started - of(id)!.at >= FEED_KEPT_MS).sort((a, b) => (of(a)?.at || 0) - (of(b)?.at || 0));
  const answered = new Set(ids.filter((id) => !due.includes(id)));
  let last: unknown = null, i = 0;
  const one = async () => {
    while (i < due.length && Date.now() - started < FEED_ROUND_MS) {
      const id = due[i++];
      try { feeds.set(base + '|' + id, { at: Date.now(), list: (await inv(`/api/v1/channels/${encodeURIComponent(id)}/videos`)).videos || [] }); answered.add(id); }
      catch (e) { last = e; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, due.length) }, one));
  if (last && !ids.some(of)) throw last;                    // nothing at all came: said, never taken for « no video »
  if (feeds.size > 600) for (const k of [...feeds.keys()]) if (!ids.some((id) => k === base + '|' + id)) feeds.delete(k);
  const list = ids.flatMap((id) => of(id)?.list || []).sort((a: any, b: any) => (b.published || 0) - (a.published || 0)).slice(0, 60);
  return { cards: list.map(card).filter(Boolean) as Card[], answered: ids.filter((id) => answered.has(id)) };
}
export async function profile(id: string): Promise<Profile> {
  const c = await inv(`/api/v1/channels/${encodeURIComponent(id)}`);
  const tabs: string[] = c.tabs || [];
  const rows: Profile['rows'] = [{ title: tr('Vidéos', 'Videos'), load: () => channelVideos(id) }];
  if (tabs.includes('streams')) rows.push({ title: tr('Directs', 'Live'), load: async () => cards(await inv(`/api/v1/channels/${encodeURIComponent(id)}/streams`)) });
  if (tabs.includes('playlists')) rows.push({ title: tr('Listes de lecture', 'Playlists'), load: async () => cards(await inv(`/api/v1/channels/${encodeURIComponent(id)}/playlists`)) });
  if (tabs.includes('shorts')) rows.push({ title: 'Shorts', load: async () => cards(await inv(`/api/v1/channels/${encodeURIComponent(id)}/shorts`)) });
  return { id, name: c.author, avatar: avatar(c.authorThumbnails), banner: abs((c.authorBanners || [])[0]?.url), description: c.description,
           followers: c.subCount, verified: c.authorVerified, rows };
}
// A video's answer, read once for its sheet and « Lire »: kept five minutes for this instance, one request at a time.
const KEPT_MS = 300000;
const videos = new Map<string, { at: number; answer: Promise<any> }>();
export function forgetVideo(id: string) { for (const k of [...videos.keys()]) if (k.endsWith('\n' + id)) videos.delete(k); }
function videoOf(id: string): Promise<any> {
  const key = base + '\n' + id, was = videos.get(key);
  if (was && Date.now() - was.at < KEPT_MS) return was.answer;
  const answer = inv(`/api/v1/videos/${encodeURIComponent(id)}`);
  videos.set(key, { at: Date.now(), answer });
  answer.catch(() => { if (videos.get(key)?.answer === answer) videos.delete(key); });
  if (videos.size > 20) videos.delete(videos.keys().next().value as string);
  return answer;
}
export async function video(id: string): Promise<VideoSheet> {
  const v = await videoOf(id);
  return { id, title: v.title, description: v.description || '', views: v.viewCount, likes: v.likeCount, date: v.published ? new Date(v.published * 1000).toLocaleDateString(locale) : '',
           uploader: v.author, uploaderId: v.authorId, avatar: avatar(v.authorThumbnails) || '', subscribers: count(v.subCountText), duration: v.lengthSeconds,
           live: !!v.liveNow, thumb: thumb(v.videoThumbnails, 'maxresdefault') || thumb(v.videoThumbnails, 'high') || '',
           related: (v.recommendedVideos || []).map((x: any) => card({ ...x, type: 'video' })).filter(Boolean) as Card[] };
}
export async function stream(id: string): Promise<Stream & { dash: boolean }> {
  const v = await videoOf(id);
  const extra = { thumb: thumb(v.videoThumbnails, 'medium') || '', chapters: chaptersFrom(v.description || '') };
  if (v.liveNow && v.hlsUrl) return { title: v.title, uploader: v.author, uploaderId: v.authorId, manifest: abs(v.hlsUrl)!, duration: 0, live: true, dash: false, ...extra };
  // A live stream Invidious gives no HLS for: its DASH would be empty (Shaka's 4004). Said, rather than tried.
  if (v.liveNow) throw Object.assign(new Error(tr('Cette instance Invidious ne donne pas le flux de ce direct.', 'This Invidious instance does not provide this live stream.')), { liveWithoutHls: true });
  return { title: v.title, uploader: v.author, uploaderId: v.authorId, manifest: `${base}/api/manifest/dash/id/${encodeURIComponent(id)}?local=true`,
           duration: v.lengthSeconds, live: false, dash: true, ...extra };
}
