// The services MediaDeck reads. Steam's browser asks Piped, SponsorBlock, Twitch's API and Jellyfin itself; Twitch's
// and Kick's video goes through the plugin's local relay (Steam's origin is refused there).
import { callable } from '@decky/api';
import * as inv from './invidious';
import { ago, byline, colon, compact, locale, tr, viewers } from './i18n';
import { instanceError } from './errors';
import { defaultSeason, nextLabel as nextWords, type NextEpisode, type Season } from './jfrules';
import { forget, jellyfinPlace } from './recent';
import { keep as keepIn, progressOf } from './resume';
import { SAMPLES } from './trial';
import * as gate from './userGate';
import type { Who } from './userGate';
export { defaultSeason, type NextEpisode, type Season };

export type Settings = {
  piped_api: string; invidious_api: string; yt_provider: 'piped' | 'invidious' | 'local'; yt_fallback?: boolean; region: string; quality: number; twitch_language: string; jf_direct?: boolean;
  sponsorblock: { mode: 'skip' | 'ask' | 'off'; categories: string[] };
  jellyfin: { server: string; user_id: string; user_name: string; token: string; device?: string };
  subscriptions: { id: string; name: string; avatar: string }[];
  twitch_follows: { id: string; name: string; avatar: string }[];
  kick_follows: { id: string; name: string; avatar: string }[];
  piped_user: string; piped_account: boolean; invidious_account: boolean;
  twitch: { client_id: string; login: string; account: boolean };
  resume: Record<string, number>;
  notify: { live: boolean; videos: boolean; requests?: boolean; quiet?: boolean };
  twitch_ads: boolean; live_chat: boolean; chat_size: 'small' | 'medium' | 'large'; chat_place?: 'side' | 'right' | 'left'; chat_bots: boolean; preview: boolean; speed: number; after: 'next' | 'repeat' | 'stop';
  history: Kept[]; later: Kept[]; history_shown?: boolean;   // « Historique » shown (row, quick access menu, NovaHome)
  quick_access_tab: boolean;   // MediaDeck's own tab in the quick access menu
  steam_menu?: boolean;        // « Vidéos et directs » in Steam's main menu
  text_scale?: 100 | 115 | 130; mini_corner?: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left'; mini_size?: 's' | 'm' | 'l';   // Settings › Appearance
  in_game?: 'pip' | 'audio' | 'stop'; volume?: number;   // What a game that starts does to what plays; MediaDeck's own volume (%)
  pip?: { corner: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left'; dx: number; dy: number; width: number };   // The picture over a game
  // The screen kept on, reconnection, the queue, the picture out of the menus' way, the level during a game, the drop
  keep_awake?: boolean; auto_reconnect?: boolean; queue?: { id: string; title: string; thumb?: string; author?: string }[]; queue_shuffle?: boolean;
  pip_avoid?: boolean; game_volume?: 100 | 70 | 50 | 35; duck?: boolean; duck_sensitivity?: 'low' | 'medium' | 'high'; duck_depth?: 6 | 10 | 15 | 20;
  // MediaDeck on the session bus (MPRIS2); asking where a video started before starts again
  mpris?: boolean; resume_mode?: 'ask' | 'resume' | 'start';
  // cast: the receivers, each behind its setting (py_modules/mediadeck/cast/)
  cast_send?: boolean; cast_jellyfin?: boolean; cast_youtube?: boolean; cast_dlna?: boolean; cast_in_game?: boolean; cast_lan_only?: boolean;
  // The « à la une » mosaic at the top of each home (off: the banner of before)
  mosaic?: boolean;
};
// A video kept on the console (history, « watch later »): enough to show its tile.
// `duration` (seconds) kept with what is watched, so that the History shows how far each one went.
export type Kept = { id: string; title: string; thumb: string; author: string; duration?: number; at?: number };
export const keptCard = (k: Kept, resume?: Record<string, number>): Card => ({ kind: 'video', id: k.id, title: k.title, thumb: k.thumb, sub: k.author,
  duration: k.duration, progress: progressOf(resume?.['yt:' + k.id], k.duration) });
// Whether it may be written is the barrier's answer (userGate.ts), for `who`: the playback it belongs to (the
// session gives the one it answered for, session.ts begin), none for a sheet's « Plus tard ». A trial's clip is never kept.
/** Said when the barrier refuses a gesture (userGate.ts). */
export const trialRefused = () => tr('Essai en cours : rien n’est écrit.', 'A trial is running: nothing is written.');
/** False when nothing was written: a trial's clip, or refused by the barrier. */
export async function remember(list: 'history' | 'later', k: Kept, on = true, who?: Who): Promise<boolean> {
  if (on && SAMPLES.has('yt:' + k.id)) return false;
  if (!gate.allows(list, who)) return false;
  const s = await settings();
  const rest = (s[list] || []).filter((x) => x.id !== k.id);
  // When it was watched (`at`, ms), so that « Reprendre » rebuilt from the History is never older than a month (recent.ts)
  await saveSettings({ [list]: on ? [list === 'history' ? { ...k, at: Date.now() } : k, ...rest].slice(0, 100) : rest } as any, who);
  return true;
}

export type Card = {
  kind: 'video' | 'channel' | 'live' | 'kick' | 'jellyfin' | 'folder' | 'game' | 'playlist' | 'vod' | 'seerr' | 'person';
  id: string; title: string; thumb?: string; sub?: string; duration?: number; viewers?: number; live?: boolean;
  shape?: 'poster' | 'wide' | 'round';   // 2:3 for films and series, 16:9 otherwise
  progress?: number; played?: boolean;   // how much was already watched (0–1)
  // who posted it (a channel), when (ms; Jellyfin: last watched), when it was
  // added (Jellyfin), a wide picture when the card's own is a poster (Jellyfin's backdrop) — all read from the same answer
  by?: string; at?: number; added?: number; wide?: string;
  channel?: string;   // a YouTube video's channel, by its id (the notifications learn channel by channel)
};

// A test playback mark found set when the plugin loaded, said in the backend's log (trial.ts clearLeftMark)
export const trialMarkLeft = callable<[], { ok: boolean }>('trial_mark_left');
// Every account signed out at once (Settings › Accounts)
export const forgetAccounts = callable<[], { ok: boolean; settings: Settings }>('accounts_forget');
/** The colours of the pages for the phone (py_modules/mediadeck/phone_look.py): the look MediaDeck draws with. */
export const setPhoneLook = callable<[Record<string, string>], { ok: boolean }>('set_phone_look');
// A test playback mark over its time (trial.ts markState), taken away and said in the backend's log
export const trialMarkExpired = callable<[], { ok: boolean }>('trial_mark_expired');
const getSettingsRpc = callable<[], { ok: boolean; settings: Settings; version: string; device?: string }>('get_settings');
const saveSettingsRpc = callable<[Partial<Settings>], { ok: boolean; settings: Settings }>('save_settings');
const keepPlaceRpc = callable<[string, number | null, boolean], { ok: boolean }>('keep_place');
const relayStartRpc = callable<[], { ok: boolean; base: string; key: string }>('relay_start');
const kickLiveRpc = callable<[string, string, number], { ok: boolean; data?: any; error?: string }>('kick_live');
const kickCategoriesRpc = callable<[], { ok: boolean; data?: any[]; error?: string }>('kick_categories');
const pipedSubsRpc = callable<[], { ok: boolean; data?: any; error?: string }>('piped_subscriptions');
const pipedListsRpc = callable<[], { ok: boolean; data?: any; error?: string }>('piped_playlists');
const pipedSubscribeRpc = callable<[string, boolean], { ok: boolean; error?: string }>('piped_subscribe');
const invSubsRpc = callable<[], { ok: boolean; data?: any; error?: string }>('invidious_subscriptions');
const invFeedRpc = callable<[], { ok: boolean; data?: any; error?: string }>('invidious_feed');
const invListsRpc = callable<[], { ok: boolean; data?: any; error?: string }>('invidious_playlists');
const invSubscribeRpc = callable<[string, boolean], { ok: boolean; error?: string }>('invidious_subscribe');
const pipedFeedRpc = callable<[string[]], { ok: boolean; data?: any; error?: string }>('piped_feed');
const kickProfileRpc = callable<[string], { ok: boolean; data?: any; error?: string }>('kick_profile');
// YouTube without an instance — yt-dlp on the console (py_modules/mediadeck/ytlocal.py), in Piped's shapes
type LocalRpc = { ok: boolean; data?: any; error?: string };
export type LocalStatus = { ok: boolean; python: boolean; ytdlp: string; runtime: string; runtime_own: boolean; state: 'idle' | 'busy' | 'ready' | 'error'; message: string };
const ytLocalStatusRpc = callable<[], LocalStatus>('yt_local_status');
const ytLocalPrepareRpc = callable<[boolean], LocalStatus>('yt_local_prepare');
const ytLocalSearchRpc = callable<[string], LocalRpc>('yt_local_search');
const ytLocalTrendingRpc = callable<[string], LocalRpc>('yt_local_trending');
const ytLocalChannelRpc = callable<[string, string], LocalRpc>('yt_local_channel');
const ytLocalFeedRpc = callable<[string[]], LocalRpc & { answered?: string[] }>('yt_local_feed');
const ytLocalVideoRpc = callable<[string, boolean, boolean?, boolean?], LocalRpc>('yt_local_video');
const local = (r: LocalRpc) => { if (!r.ok) throw new Error(r.error || tr('YouTube ne répond pas', 'YouTube does not answer')); return r.data; };
export const ytLocalStatus = () => ytLocalStatusRpc();
export const ytLocalPrepare = (check = true) => ytLocalPrepareRpc(check);
const kickChannelRpc = callable<[string], { ok: boolean; playback_url?: string; title?: string; user?: string; chatroom?: number; error?: string }>('kick_channel');

let cached: Settings | null = null;
export let version = '';
// cast: the name Jellyfin shows for this console's session (« MediaDeck · <the console's name> »), the backend's own
let device = 'Steam';
const listeners = new Set<(s: Settings) => void>();

export async function settings(): Promise<Settings> {
  if (!cached) { const r = await getSettingsRpc(); cached = r.settings; version = r.version; device = r.device || device; }
  return cached;
}
// The only way to the backend's settings — what is the user's data (the History, the places kept, « Plus tard »,
// the followed channels, the queue) goes through the barrier for `who` (userGate.ts); what it refuses is left out, and
// nothing is sent when nothing is left.
export async function saveSettings(patch: Partial<Settings>, who?: Who): Promise<Settings> {
  const allowed = gate.filter(patch, who);
  if (!allowed) return settings();
  const r = await saveSettingsRpc(allowed);
  cached = r.settings;
  listeners.forEach((f) => f(r.settings));
  return r.settings;
}
// MediaDeck's volume from the quick access menu's slider (the player, the picture over a game): applied at once by who
// plays, saved once the slider rests (450 ms), one request at a time, the last value winning — a slider held from 100 to 20
// wrote the whole settings sixteen times, each drawing again every page that follows them.
export const VOLUME_REST_MS = 450;
let volumeWanted: number | null = null, volumeTimer: any = 0, volumeSaving = false;
export function keepVolume(percent: number) {
  volumeWanted = Math.max(0, Math.min(100, Math.round(percent)));
  clearTimeout(volumeTimer);
  volumeTimer = setTimeout(() => void saveVolume(), VOLUME_REST_MS);
}
async function saveVolume() {
  if (volumeSaving || volumeWanted === null) return;
  const n = volumeWanted;
  volumeWanted = null; volumeSaving = true;
  try { await saveSettings({ volume: n }); } catch { /* kept for the next change */ }
  finally { volumeSaving = false; if (volumeWanted !== null) void saveVolume(); }
}
// Where a video is, kept every 15 s while it plays: that place alone goes to the backend, and only who shows it is told
// (its sheet, « Reprendre ») — the whole settings written, sent back and every page drawn again was a jolt every 15 s.
const placeListeners = new Set<(key: string, at: number) => void>();
/** `at`: the place kept (seconds), 0 when nothing is kept any more. */
export function onPlace(f: (key: string, at: number) => void) { placeListeners.add(f); return () => { placeListeners.delete(f); }; }
/** The place `pos` of `key` by the rule of resume.ts, for the playback `who` (the barrier refuses a trial's). `leaving`:
 * the playback ends, the backend writes it with the settings. */
export async function keepPlace(key: string, pos: number, duration: number, who?: Who, leaving = false): Promise<void> {
  if (!gate.allows('resume', who)) return;
  const s = await settings();
  const resume = keepIn(s.resume, key, pos, duration), at = resume[key];
  if (at === undefined && s.resume?.[key] === undefined) return;   // nothing before, nothing now
  s.resume = resume;                                        // the settings known here, at once
  await keepPlaceRpc(key, at ?? null, leaving);
  placeListeners.forEach((f) => f(key, at ?? 0));
}
export function applySettings(s: Settings) { cached = s; listeners.forEach((f) => f(s)); }
// Read again from the backend (each time the page opens): a setting changed elsewhere shows without reloading the plugin.
export async function reloadSettings() {
  try {
    const r = await getSettingsRpc(); version = r.version;
    if (JSON.stringify(r.settings) !== JSON.stringify(cached)) applySettings(r.settings);
  } catch { /* the cached ones stay */ }
}
// Whether YouTube has its instance (Piped or Invidious, the one chosen).
// YouTube always answers — through the instance when one is set, else without one (yt-dlp on the console).
export const ytInstance = (s: Settings) => s.yt_provider !== 'local' && !!(s.yt_provider === 'invidious' ? s.invidious_api : s.piped_api);
export const ytReady = (_s: Settings) => true;
export type YtMode = 'piped' | 'invidious' | 'local';
export const ytMode = (s: Settings): YtMode => (ytInstance(s) ? s.yt_provider as YtMode : 'local');
// Through the instance, or without one when there is none, or when it fails and « yt_fallback » is on.
async function viaYt<T>(instance: () => Promise<T>, without: () => Promise<T>): Promise<T> {
  const s = await settings();
  if (ytMode(s) === 'local') return without();
  try { return await instance(); }
  catch (e) { if (s.yt_fallback === false) throw e; return without(); }
}
export function onSettings(f: (s: Settings) => void) { listeners.add(f); return () => { listeners.delete(f); }; }

// A service that fails says so in the console's language, naming its host — never the browser's « Failed to fetch »,
// « signal timed out » or « Unexpected token '<' ».
async function json(url: string, init?: RequestInit, timeout = 12000): Promise<any> {
  const host = new URL(url).hostname;
  let r: Response;
  try { r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) }); }
  catch (e: any) {
    const late = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    throw new Error(late ? tr(`${host} ne répond pas (plus de ${Math.round(timeout / 1000)} s).`, `${host} does not answer (over ${Math.round(timeout / 1000)} s).`)
      : tr(`${host} est injoignable depuis la console.`, `${host} cannot be reached from the console.`));
  }
  if (!r.ok) throw Object.assign(new Error(`${host}${colon}${tr("erreur", "error")} ${r.status}`), { status: r.status });
  try { return await r.json(); }
  catch { throw new Error(tr(`${host} a envoyé une réponse illisible.`, `${host} sent an answer that cannot be read.`)); }
}

// ---- YouTube through Piped --------------------------------------------------------------------------------------
const pipedId = (url: string) => (url || '').replace(/^.*[?&]v=/, '').replace(/^\/(channel|playlist)\//, '').replace(/^\//, '');
function pipedCard(x: any): Card | null {
  if (!x) return null;
  if (x.type === 'channel') return { kind: 'channel', id: pipedId(x.url), title: x.name, thumb: x.thumbnail, sub: x.subscribers > 0 ? `${compact(x.subscribers)} ${tr('abonnés', 'subscribers')}` : '' };
  if (x.type && x.type !== 'stream') return null;
  // A stream on air comes with no length and "0 seconds ago": it is shown as live, not as just uploaded.
  const live = x.duration === -1 || (!x.duration && /^(il y a )?0 sec|^0 seconds? ago/i.test(x.uploadedDate || ''));
  return { kind: 'video', id: pipedId(x.url), title: x.title, thumb: x.thumbnail, sub: [byline(x.uploaderName), live ? '' : (x.uploaded > 0 ? ago(x.uploaded) : x.uploadedDate)].filter(Boolean).join(' · '),
           duration: x.duration > 0 ? x.duration : undefined, live, viewers: x.views, by: byline(x.uploaderName) || undefined, channel: pipedId(x.uploaderUrl || '') || undefined, at: !live && x.uploaded > 0 ? x.uploaded : undefined };
}
// A video's /streams answer, read once for its sheet, « Lire » and what follows it: kept five minutes by instance, one
// request at a time; a failure is not kept. freshManifest forgets it (an address that is over asks for a new one).
export const STREAMS_KEPT_MS = 300000;
const streamsKept = new Map<string, { at: number; answer: Promise<any> }>();
export function forgetStreams(id: string) {
  const end = '/streams/' + encodeURIComponent(id);
  for (const k of [...streamsKept.keys()]) if (k.endsWith(end)) streamsKept.delete(k);
  inv.forgetVideo(id);
}
export async function piped(path: string): Promise<any> {
  const s = await settings();
  if (!s.piped_api) throw instanceError('Piped', '', null, 'none');
  const video = /^\/streams\//.test(path);
  const ask = async () => {
    try { return await json(s.piped_api + path); }
    catch (e: any) { throw instanceError('Piped', s.piped_api, e?.status || null, video ? 'video' : 'list'); }
  };
  if (!video) return ask();
  const key = s.piped_api + path, was = streamsKept.get(key);
  if (was && Date.now() - was.at < STREAMS_KEPT_MS) return was.answer;
  const answer = ask();
  streamsKept.set(key, { at: Date.now(), answer });
  answer.catch(() => { if (streamsKept.get(key)?.answer === answer) streamsKept.delete(key); });
  if (streamsKept.size > 20) streamsKept.delete(streamsKept.keys().next().value as string);
  return answer;
}
// « Tester » in the Settings tab: the address as given, asked for what MediaDeck asks first (the trending page), within
// five seconds. Public instances come and go: this says at once whether this one answers now.
export function instanceAddress(text: string) {
  let a = (text || '').trim().replace(/\/+$/, '');
  if (a && !/^https?:\/\//i.test(a)) a = 'https://' + a;
  return a;
}
export async function testInstance(kind: 'piped' | 'invidious', text: string): Promise<{ ok: boolean; text: string }> {
  const base = instanceAddress(text);
  if (!base) return { ok: false, text: tr('Aucune adresse saisie.', 'Enter an address first.') };
  const region = (await settings()).region;
  const t0 = Date.now();
  const secs = () => ((Date.now() - t0) / 1000).toLocaleString(locale, { maximumFractionDigits: 1 });
  try {
    const r = await fetch(kind === 'piped' ? `${base}/trending?region=${region}` : `${base}/api/v1/trending?region=${region}`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) {
      if (kind === 'invidious') {   // trending is often switched off on Invidious: its statistics say it is there
        const st = await fetch(`${base}/api/v1/stats`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
        if (st?.ok) return { ok: true, text: tr(`Répond en ${secs()} s (sans tendances).`, `Answered in ${secs()} s (no trending videos).`) };
      }
      return { ok: false, text: tr(`Ne fonctionne pas pour l’instant (erreur ${r.status}).`, `Not working right now (error ${r.status}).`) };
    }
    let list: any;
    try { list = await r.json(); }
    catch { return { ok: false, text: kind === 'piped' ? tr('Ce n’est pas l’adresse de l’API (souvent « pipedapi.… »).', 'This is not the API address (often “pipedapi.…”).') : tr('Ce n’est pas une instance Invidious.', 'This is not an Invidious instance.') }; }
    const n = Array.isArray(list) ? list.length : 0;
    return { ok: true, text: tr(`Répond en ${secs()} s (${n} vidéos en tendance).`, `Answered in ${secs()} s (${n} trending videos).`) };
  } catch (e: any) {
    return { ok: false, text: e?.name === 'TimeoutError' || e?.name === 'AbortError' ? tr('Pas de réponse en 5 s.', 'No answer within 5 s.') : tr('Injoignable depuis la console.', 'Unreachable from the console.') };
  }
}
// Many instances no longer receive the general chart; the categories that still answer fill the home page (as in
// StreamLane). A category the instance does not serve gives an empty row, which is not shown.
export const TRENDING = [['', tr('Tendances', 'Trending')], ['gaming', tr('Jeux vidéo', 'Gaming')], ['music', tr('Musique', 'Music')], ['live', tr('Directs', 'Live')],
  ['podcasts', 'Podcasts'], ['movies', tr('Films', 'Movies')]];
async function viaInvidious() { const s = await settings(); if (ytMode(s) !== 'invidious') return false; inv.setInvidious(s.invidious_api); return true; }
export async function ytTrending(category = ''): Promise<Card[]> {
  return viaYt(() => ytTrendingInstance(category), async () => {
    try { return ((local(await ytLocalTrendingRpc(category)) as any[]) || []).map(pipedCard).filter(Boolean) as Card[]; }
    catch (e) { if (category) return []; throw e; }
  });
}
async function chartOf(s: Settings, category: string): Promise<Card[]> {
  if (await viaInvidious()) return inv.trending(s.region, category);
  return ((await piped(`/trending${category ? '/' + category : ''}?region=${s.region}`)) || []).map(pipedCard).filter(Boolean) as Card[];
}
// The general chart, asked for once by the home page's six rows together (each category compares itself to it), kept a
// minute for this instance and this region only.
const CHART_KEPT_MS = 60000;
let general: { key: string; at: number; cards: Promise<Card[]> } | null = null;
function generalChart(s: Settings): Promise<Card[]> {
  const key = [ytMode(s), s.piped_api, s.invidious_api, s.region].join('\n');
  if (general && general.key === key && Date.now() - general.at < CHART_KEPT_MS) return general.cards;
  const cards = chartOf(s, '');
  const mine = (general = { key, at: Date.now(), cards });
  cards.catch(() => { if (general === mine) general = null; });
  return cards;
}
async function ytTrendingInstance(category = ''): Promise<Card[]> {
  const s = await settings();
  if (!category) return generalChart(s);
  const chart = (await generalChart(s).catch(() => [] as Card[])).slice(0, 4).map((c) => c.id).join();
  let cards: Card[];
  try { cards = await chartOf(s, category); }
  catch (e) {
    // A category is an extra: one the instance does not serve, or not right now (a 503), is left out.
    if (ytMode(s) === 'invidious') throw e;
    return [];
  }
  // Some instances answer every category with the general chart: such a row would only repeat the first one.
  const head = cards.slice(0, 4).map((c) => c.id).join();
  return head && head === chart ? [] : cards;
}
export async function ytSearch(q: string): Promise<Card[]> {
  return viaYt(async () => {
    if (await viaInvidious()) return inv.search(q);
    const r = await piped(`/search?q=${encodeURIComponent(q)}&filter=all`);
    return (r.items || []).map(pipedCard).filter(Boolean) as Card[];
  }, async () => ((local(await ytLocalSearchRpc(q)) as any[]) || []).map(pipedCard).filter(Boolean) as Card[]);
}
// Piped refuses Steam's browser for its POST and authenticated calls: the account goes through the backend, which keeps
// the session to itself.
const ok = <T,>(r: { ok: boolean; data?: T; error?: string }): T => { if (!r.ok) throw new Error(r.error || tr('Piped ne répond pas', 'Piped does not answer')); return r.data as T; };
export async function ytFeed(ids: string[]): Promise<Card[]> { return (await ytFeedOf(ids)).cards; }
/** The followed channels' latest videos, and the channels that answered (null: all of them, an instance's own feed). */
export type Feed = { cards: Card[]; answered: string[] | null };
export async function ytFeedOf(ids: string[]): Promise<Feed> {
  if (!ids.length) return { cards: [], answered: [] };
  return viaYt(() => ytFeedInstance(ids), () => ytLocalFeedOf(ids));
}
// The followed channels' public RSS feeds (no account, no key): their latest videos, newest first.
async function ytLocalFeedOf(ids: string[]): Promise<Feed> {
  const r = await ytLocalFeedRpc(ids);
  return { cards: ((local(r) as any[]) || []).map(pipedCard).filter(Boolean) as Card[], answered: r.answered || null };
}
const ytLocalFeed = async (ids: string[]): Promise<Card[]> => (await ytLocalFeedOf(ids)).cards;
async function ytFeedInstance(ids: string[]): Promise<Feed> {
  if (await viaInvidious()) {
    if ((await settings()).invidious_account) return { cards: ((ok(await invFeedRpc()) as any[]) || []).map((x) => inv.card({ ...x, type: 'video' })).filter(Boolean) as Card[], answered: null };
    return inv.feed(ids);
  }
  return { cards: (ok(await pipedFeedRpc(ids)) as any[] || []).map(pipedCard).filter(Boolean) as Card[], answered: null };
}
export async function followed(): Promise<{ id: string; name: string; avatar: string }[]> {
  const s = await settings();
  if (s.yt_provider === 'invidious' && s.invidious_account) return ok(await invSubsRpc()) || [];
  return s.piped_account && s.yt_provider === 'piped' ? ok(await pipedSubsRpc()) || [] : s.subscriptions;
}
export async function ytPlaylists(): Promise<Card[]> {
  if (await viaInvidious()) return ((ok(await invListsRpc()) as any[]) || []).map((p) => ({ kind: 'playlist', id: p.playlistId, title: p.title, sub: `${p.videoCount} ${tr('vidéos', 'videos')}`,
    thumb: p.videos?.[0]?.videoThumbnails?.[0]?.url } as Card));
  return ((ok(await pipedListsRpc()) as any[]) || []).map((p) => ({ kind: 'playlist', id: p.id, title: p.name, thumb: p.thumbnail, sub: `${p.videos} ${tr('vidéos', 'videos')}` } as Card));
}
export async function ytPlaylist(id: string): Promise<Card[]> {
  if (await viaInvidious()) return inv.playlist(id);
  return ((await piped(`/playlists/${encodeURIComponent(id)}`)).relatedStreams || []).map(pipedCard).filter(Boolean) as Card[];
}
export async function follow(channel: { id: string; name: string; avatar: string }, on: boolean) {
  if (!gate.allows('subscriptions')) throw new Error(trialRefused());   // A trial follows nobody (userGate.ts)
  const s = await settings();
  if (s.invidious_account && s.yt_provider === 'invidious') { const r = await invSubscribeRpc(channel.id, on); if (!r.ok) throw new Error(r.error || tr('Échec', 'Failed')); return; }
  if (s.piped_account && s.yt_provider === 'piped') { const r = await pipedSubscribeRpc(channel.id, on); if (!r.ok) throw new Error(r.error || tr('Échec', 'Failed')); listeners.forEach((f) => f(s)); return; }
  const subs = on ? [...s.subscriptions.filter((x) => x.id !== channel.id), channel] : s.subscriptions.filter((x) => x.id !== channel.id);
  await saveSettings({ subscriptions: subs });
}
import { Chapter, chaptersFrom } from './chapters';
import type { ChatSource } from './chat';
export type { Chapter } from './chapters';
export type Stream = { title: string; uploader: string; uploaderId: string; manifest: string; duration: number; live: boolean; dash?: boolean; progressive?: boolean;
  thumb?: string; chapters?: Chapter[]; audioOnly?: boolean };
// Return YouTube Dislike's estimate (YouTube no longer gives the number).
export async function dislikes(id: string): Promise<number> {
  try { return (await json(`https://returnyoutubedislikeapi.com/votes?videoId=${encodeURIComponent(id)}`, undefined, 5000)).dislikes || 0; }
  catch { return 0; }
}
// `audio` — the sound alone (a game runs), when the source has a file of sound only; the usual stream otherwise.
// `fresh` — the address given before is refused: the backend asks YouTube for another one.
export async function ytStream(id: string, audio = false, fresh = false): Promise<Stream> {
  return viaYt(() => ytStreamInstance(id, audio), () => ytStreamLocal(id, audio, fresh));
}
/** Piped's audio-only files: AAC (m4a) first, then the highest bitrate; null when there is none. */
export function bestAudio(list: any[]): string | null {
  const ok = (list || []).filter((a) => a && typeof a.url === 'string' && a.url && !a.videoOnly);
  if (!ok.length) return null;
  const score = (a: any) => [/mp4|m4a/i.test(`${a.mimeType || ''} ${a.format || ''}`) ? 1 : 0, Number(a.bitrate) || 0];
  ok.sort((a, b) => { const x = score(a), y = score(b); return y[0] - x[0] || y[1] - x[1]; });
  return ok[0].url;
}
/** Another address for a YouTube video whose own no longer answers (it lives a few hours: a pause of an evening), of the
 * same kind of stream; '' when there is none. */
export async function freshManifest(src: { resumeKey?: string; live?: boolean; dash?: boolean; progressive?: boolean; audioOnly?: boolean }): Promise<string> {
  const id = /^yt:(.+)$/.exec(src.resumeKey || '')?.[1];
  if (!id || src.live) return '';
  forgetStreams(id);
  const st = await ytStream(id, !!src.audioOnly, true);
  return !!st.dash === !!src.dash && !!st.progressive === !!src.progressive && !!st.audioOnly === !!src.audioOnly ? st.manifest : '';
}
// Without an instance: YouTube's own HLS through the local relay, else its progressive file (no ad in either).
async function ytStreamLocal(id: string, audio = false, fresh = false): Promise<Stream> {
  const r = local(await ytLocalVideoRpc(id, true, audio, fresh));
  const manifest = r.hls || r.progressive;
  if (!manifest) throw new Error(tr('YouTube ne donne pas de flux lisible pour cette vidéo.', 'YouTube gives no playable stream for this video.'));
  const chapters: Chapter[] = (r.chapters || []).map((c: any) => ({ start: c.start, title: c.title }));
  return { title: r.title, uploader: r.uploader, uploaderId: pipedId(r.uploaderUrl || ''), manifest, progressive: !r.hls, duration: r.duration, live: !!r.livestream,
           thumb: r.thumbnailUrl, chapters: chapters.length ? chapters : chaptersFrom(r.description || ''), audioOnly: !!r.audioOnly };
}
async function ytStreamInstance(id: string, audio = false): Promise<Stream> {
  if (await viaInvidious()) {
    try { return await inv.stream(id); }
    catch (e: any) { if (!e?.liveWithoutHls || !(await settings()).piped_api) throw e; }   // a live stream: Piped, when there is one
  }
  const r = await piped(`/streams/${encodeURIComponent(id)}`);
  const sound = audio && !r.livestream ? bestAudio(r.audioStreams || []) : null;   // A game runs
  if (sound) return { title: r.title, uploader: r.uploader, uploaderId: pipedId(r.uploaderUrl || ''), manifest: sound, progressive: true, audioOnly: true,
    duration: r.duration, live: false, thumb: r.thumbnailUrl, chapters: (r.chapters || []).map((c: any) => ({ start: c.start, title: c.title })) };
  const manifest = r.hls || r.dash;   // DASH only when there is no HLS: played by Shaka then
  if (!manifest) throw new Error(tr('Pas de flux lisible pour cette vidéo sur cette instance.', 'No playable stream for this video on this instance.'));
  const chapters: Chapter[] = (r.chapters || []).map((c: any) => ({ start: c.start, title: c.title }));
  return { title: r.title, uploader: r.uploader, uploaderId: pipedId(r.uploaderUrl || ''), manifest, dash: !r.hls, duration: r.duration, live: !!r.livestream,
           thumb: r.thumbnailUrl, chapters: chapters.length ? chapters : chaptersFrom(htmlText(r.description || '')) };
}
export type Segment = { start: number; end: number; category: string };
export async function sponsorSegments(id: string): Promise<Segment[]> {
  const s = await settings();
  if (s.sponsorblock.mode === 'off' || !s.sponsorblock.categories.length) return [];
  const cats = encodeURIComponent(JSON.stringify(s.sponsorblock.categories));
  try {
    const r = await json(`https://sponsor.ajay.app/api/skipSegments?videoID=${encodeURIComponent(id)}&categories=${cats}`, undefined, 6000);
    return (r || []).map((x: any) => ({ start: x.segment[0], end: x.segment[1], category: x.category }));
  } catch { return []; }   // 404: no segment for this video
}

// ---- Twitch -------------------------------------------------------------------------------------------------------
const TWITCH = 'kimne78kx3ncx6brgo4mv6wki5h1ko';   // twitch.tv's own client, used without a login
export async function gql(query: string, variables: any = {}): Promise<any> {
  const r = await json('https://gql.twitch.tv/gql', { method: 'POST', headers: { 'Client-Id': TWITCH }, body: JSON.stringify({ query, variables }) });
  if (r.errors?.length) throw new Error('Twitch' + colon + r.errors[0].message);
  return r.data;
}
const box = (url: string, w: number, h: number) => (url || '').replace('{width}', String(w)).replace('{height}', String(h));
const liveCard = (n: any): Card => ({ kind: 'live', id: n.broadcaster?.login, title: n.title || n.broadcaster?.displayName, live: true,
  thumb: box(n.previewImageURL, 440, 248), viewers: n.viewersCount, by: n.broadcaster?.displayName, sub: [n.broadcaster?.displayName, n.game?.displayName].filter(Boolean).join(' · ') });
const LIVE_FIELDS = 'title viewersCount previewImageURL(width: 440, height: 248) broadcaster { login displayName } game { displayName }';
export async function twitchTop(language: string, game = ''): Promise<Card[]> {
  const langs = language ? `languages: [${language.toUpperCase()}]` : '';
  if (game) {
    const d = await gql(`query($name: String!) { game(name: $name) { streams(first: 30, options: { ${langs} }) { edges { node { ${LIVE_FIELDS} } } } } }`, { name: game });
    return (d.game?.streams?.edges || []).map((e: any) => liveCard(e.node));
  }
  const d = await gql(`{ streams(first: 30, options: { ${langs} }) { edges { node { ${LIVE_FIELDS} } } } }`);
  return (d.streams?.edges || []).map((e: any) => liveCard(e.node));
}
export async function twitchGames(): Promise<Card[]> {
  const d = await gql('{ games(first: 30) { edges { node { name displayName viewersCount boxArtURL(width: 188, height: 250) } } } }');
  return (d.games?.edges || []).map((e: any) => ({ kind: 'game', id: e.node.name, title: e.node.displayName, thumb: e.node.boxArtURL,
    sub: viewers(e.node.viewersCount) } as Card));
}
export async function twitchSearch(q: string): Promise<Card[]> {
  const d = await gql('query($q: String!) { searchFor(userQuery: $q, platform: "web") { channels { items { login displayName profileImageURL(width: 150) stream { viewersCount title previewImageURL(width: 440, height: 248) game { displayName } } } } } }', { q });
  return (d.searchFor?.channels?.items || []).map((c: any) => c.stream
    ? liveCard({ ...c.stream, broadcaster: { login: c.login, displayName: c.displayName } })
    : { kind: 'channel', id: 'twitch:' + c.login, title: c.displayName, thumb: c.profileImageURL, sub: tr('hors ligne', 'offline') } as Card);
}

const twitchFollowedRpc = callable<[], { ok: boolean; data?: any[]; error?: string }>('twitch_followed');
export async function twitchFollowed(): Promise<Card[]> {
  const r = await twitchFollowedRpc();
  if (!r.ok) throw new Error(r.error || tr('Twitch ne répond pas', 'Twitch does not answer'));
  return (r.data || []).map((x: any) => ({ kind: 'live', id: x.login, title: x.title || x.name, thumb: x.thumb, viewers: x.viewers, live: true, by: x.name,
    sub: [x.name, x.game].filter(Boolean).join(' · ') } as Card));
}

// ---- Kick (through the backend) and the relay ---------------------------------------------------------------------
export async function kickLive(language: string, category = 0): Promise<Card[]> {
  const r = await kickLiveRpc(language, '', category);
  if (!r.ok) throw new Error(r.error || tr('Kick ne répond pas', 'Kick does not answer'));
  const rows = r.data?.data?.livestreams || r.data?.data || [];
  return (Array.isArray(rows) ? rows : []).map((x: any) => ({ kind: 'kick', id: x.channel?.slug || x.slug, title: x.title || x.session_title,
    thumb: x.thumbnail?.src || x.thumbnail?.url, viewers: x.viewer_count, live: true, by: x.channel?.username || x.channel?.slug, sub: [x.channel?.username || x.channel?.slug, x.category?.name].filter(Boolean).join(' · ') } as Card));
}
export async function kickCategories(): Promise<Card[]> {
  const r = await kickCategoriesRpc();
  if (!r.ok) throw new Error(r.error || tr('Kick ne répond pas', 'Kick does not answer'));
  return (r.data || []).map((c: any) => ({ kind: 'game', id: 'kick:' + c.id, title: c.name, thumb: c.banner, sub: viewers(c.viewers) } as Card));
}
// The relay stops after a minute without a request — a paused video asks for nothing. It comes back at the same address
// (relay.py) when it is asked for: the player does so when it plays on or tries again.
const LOCAL = /^http:\/\/127\.0\.0\.1:\d+(?=\/)/;
export const throughRelay = (url: string) => LOCAL.test(url || '');
/** `url` with the relay started: the same address, or the relay's new one when its port was taken meanwhile. */
export async function wakeRelay(url: string): Promise<string> {
  if (!throughRelay(url)) return url;
  const r = await relayStartRpc();
  return r?.base ? url.replace(LOCAL, r.base).replace(/([?&]t=)[^&]*/, (_m, t) => t + r.key) : url;
}
export async function liveManifest(card: Card): Promise<{ manifest: string; chat?: ChatSource }> {
  const relay = await relayStartRpc();
  if (card.kind === 'kick') {
    const c = await kickChannelRpc(card.id);
    if (!c.ok || !c.playback_url) throw new Error(c.error || tr('Ce direct est terminé.', 'This stream has ended.'));
    return { manifest: `${relay.base}/p?t=${relay.key}&u=${encodeURIComponent(c.playback_url)}`, chat: c.chatroom ? { kind: 'kick', room: c.chatroom } : undefined };
  }
  return { manifest: `${relay.base}/twitch/live/${encodeURIComponent(card.id)}.m3u8?t=${relay.key}`, chat: { kind: 'twitch', login: card.id } };
}

// ---- Jellyfin -----------------------------------------------------------------------------------------------------
const JF_CLIENT = 'MediaDeck';
// The device of this console's session, the backend's own (cast/jellyfin.py device_of): one session for both. The constant is
// the one of a session made before each console had its own.
const JF_DEVICE = 'mediadeck-steam';
export const jfDevice = () => cached?.jellyfin?.device || JF_DEVICE;
export function jfAuth(token = '') {
  return `MediaBrowser Client="${JF_CLIENT}", Device="${encodeURIComponent(device)}", DeviceId="${jfDevice()}", Version="0.44.0"${token ? `, Token="${token}"` : ''}`;
}
export async function jf(path: string) {
  const s = (await settings()).jellyfin;
  if (!s.token) throw new Error(tr('Jellyfin n’est pas connecté : la connexion se fait dans l’onglet Jellyfin.', 'Jellyfin is not connected: sign in from the Jellyfin tab.'));
  return json(s.server + path, { headers: { Authorization: jfAuth(s.token) } });
}
const POSTER = new Set(['Movie', 'Series', 'Season', 'BoxSet', 'MusicAlbum', 'Folder', 'CollectionFolder']);
const jfImg = (s: Settings['jellyfin'], id: string, kind: string, tag?: string, size = 'maxHeight=480') => tag ? `${s.server}/Items/${id}/Images/${kind}?${size}&tag=${tag}&quality=90` : undefined;
const jfCard = (x: any, s: Settings['jellyfin'], landscape = false): Card => {
  const episode = x.Type === 'Episode';
  const wide = landscape || episode || x.Type === 'Video' || x.Type === 'TvChannel';
  // An episode shows its own picture, else the series' backdrop; a film or a series its poster.
  const thumb = wide ? ((landscape && !episode ? jfImg(s, x.Id, 'Thumb', x.ImageTags?.Thumb, 'maxWidth=640') || jfImg(s, x.Id, 'Backdrop', x.BackdropImageTags?.[0], 'maxWidth=640') : undefined)
                        || jfImg(s, x.Id, 'Primary', x.ImageTags?.Primary, 'maxWidth=640') || jfImg(s, x.ParentThumbItemId || x.SeriesId, 'Thumb', x.ParentThumbImageTag, 'maxWidth=640')
                        || jfImg(s, x.ParentBackdropItemId || x.SeriesId, 'Backdrop', x.ParentBackdropImageTags?.[0], 'maxWidth=640'))
                     : jfImg(s, x.Id, 'Primary', x.ImageTags?.Primary);
  const ep = episode ? `S${x.ParentIndexNumber ?? '?'} ${tr('É', 'E')}${x.IndexNumber ?? '?'}` : '';
  return { kind: x.Type === 'CollectionFolder' || x.Type === 'Folder' || x.Type === 'BoxSet' ? 'folder' : 'jellyfin', id: x.Id, title: (episode || x.Type === 'Season') ? x.SeriesName || x.Name : x.Name,
    thumb, shape: !landscape && POSTER.has(x.Type) ? 'poster' : 'wide',
    sub: episode ? [ep, x.Name].filter(Boolean).join(' · ') : x.Type === 'Season' ? x.Name
      : [x.ProductionYear, x.Type === 'Series' && x.ChildCount ? `${x.ChildCount} ${tr('saison', 'season')}${x.ChildCount > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · '),
    duration: x.RunTimeTicks ? Math.round(x.RunTimeTicks / 1e7) : undefined,
    progress: x.UserData?.PlayedPercentage ? x.UserData.PlayedPercentage / 100 : undefined, played: !!x.UserData?.Played,
    // The mosaic's wide picture and its « il y a … » (nothing more is asked: DateCreated is one more field of FIELDS). The
    // backdrop first, a film's or an episode's series': the mosaic writes the title on it, and it is the one picture that bears
    // no words of its own — a thumb has the logo, and a server may print « 1080p » in the corner of a thumb or an episode's still
    wide: jfImg(s, x.Id, 'Backdrop', x.BackdropImageTags?.[0], 'maxWidth=1280') || jfImg(s, x.ParentBackdropItemId || x.SeriesId, 'Backdrop', x.ParentBackdropImageTags?.[0], 'maxWidth=1280')
      || (wide ? thumb : undefined),
    at: Date.parse(x.UserData?.LastPlayedDate || '') || undefined, added: Date.parse(x.DateCreated || '') || undefined };
};
const FIELDS = 'Fields=PrimaryImageAspectRatio,ChildCount,DateCreated&EnableImageTypes=Primary,Backdrop,Thumb,Logo';
export type Library = { id: string; name: string; type: string };
export async function jellyfinLibraries(): Promise<Library[]> {
  const s = (await settings()).jellyfin;
  return ((await jf(`/Users/${s.user_id}/Views`)).Items || []).filter((x: any) => !['playlists', 'livetv', 'music'].includes(x.CollectionType))
    .map((x: any) => ({ id: x.Id, name: x.Name, type: x.CollectionType || '' }));
}
export async function jellyfinViews(): Promise<Card[]> {
  const s = (await settings()).jellyfin;
  // A music library opened on an empty page: MediaDeck plays films, series and videos, not albums. It is not offered.
  return ((await jf(`/Users/${s.user_id}/Views`)).Items || []).filter((x: any) => x.CollectionType !== 'music').map((x: any) => ({ ...jfCard({ ...x, Type: 'CollectionFolder' }, s), shape: 'wide',
    thumb: jfImg(s, x.Id, 'Primary', x.ImageTags?.Primary, 'maxWidth=640') } as Card));
}
// The banner of films and series at the top of the Jellyfin tab, as the server's own « Media Bar » plugin shows it
// in Jellyfin's web client (MakD/Jellyfin-Media-Bar and its plugin forks): the list its administrator wrote in
// `web/avatars/list.txt` — item ids one per line, `#` lines and a first title line skipped, filters `genre:`, `tag:`,
// `studio:`, `year:`, `person:` (commas: « or ») — else, as the Media Bar does, films and series at random, here the ones
// not watched yet and with a backdrop. Each one: its backdrop, its logo when it has one, the overview, year, rating.
export type Spot = { card: Card; backdrop: string; logo?: string; overview: string; meta: string[] };
const SPOT = 'Fields=Overview,Genres,CommunityRating,OfficialRating,ProductionYear,ChildCount,RunTimeTicks&EnableImageTypes=Backdrop,Logo,Primary&EnableUserData=true';
const HEX = /^[0-9a-f]{32}$/i;
const FILTERS: Record<string, string> = { genre: 'Genres', tag: 'Tags', studio: 'Studios', year: 'Years', person: 'Person' };
export function spotList(text: string): { ids: string[]; filters: [string, string][] } {
  const ids: string[] = [], filters: [string, string][] = [];
  text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).forEach((l) => {
    const id = l.replace(/-/g, '');
    if (HEX.test(id)) { ids.push(id); return; }
    const m = /^([a-z]+):\s*(.+)$/i.exec(l);
    if (m && FILTERS[m[1].toLowerCase()]) filters.push([FILTERS[m[1].toLowerCase()], m[2].split(',').map((v) => v.trim()).filter(Boolean).join('|')]);
  });
  return { ids, filters };
}
export async function jellyfinSpotlight(): Promise<Spot[]> {
  const s = (await settings()).jellyfin;
  const base = `/Users/${s.user_id}/Items?Recursive=true&IncludeItemTypes=Movie,Series&${SPOT}`;
  let items: any[] = [];
  try {
    const r = await fetch(`${s.server}/web/avatars/list.txt`, { cache: 'no-store' });
    if (r.ok && (r.headers.get('content-type') || 'text').includes('text')) {
      const { ids, filters } = spotList(await r.text());
      if (ids.length) items = (await jf(`/Users/${s.user_id}/Items?Ids=${ids.slice(0, 40).join(',')}&${SPOT}`)).Items || [];
      for (const [key, value] of filters) items.push(...((await jf(`${base}&${key}=${encodeURIComponent(value)}&SortBy=Random&Limit=12`)).Items || []));
    }
  } catch { /* no list on this server: at random, as the Media Bar does */ }
  if (!items.length) items = (await jf(`${base}&SortBy=Random&Limit=16&IsPlayed=false&ImageTypes=Backdrop`)).Items || [];
  const seen = new Set<string>();
  return items.filter((x) => x?.BackdropImageTags?.length && !seen.has(x.Id) && seen.add(x.Id)).slice(0, 10).map((x) => ({
    card: jfCard(x, s), backdrop: jfImg(s, x.Id, 'Backdrop', x.BackdropImageTags[0], 'maxWidth=1920')!, logo: jfImg(s, x.Id, 'Logo', x.ImageTags?.Logo, 'maxWidth=640'),
    overview: String(x.Overview || ''),
    meta: [x.ProductionYear, x.OfficialRating, x.CommunityRating ? `★ ${Number(x.CommunityRating).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}` : '',
      x.Type === 'Series' && x.ChildCount ? `${x.ChildCount} ${tr('saison', 'season')}${x.ChildCount > 1 ? 's' : ''}` : x.RunTimeTicks ? clock(Math.round(x.RunTimeTicks / 1e7)) : '',
      (x.Genres || []).slice(0, 2).join(' · ')].filter(Boolean).map(String) }));
}
// ---- Seerr (Jellyseerr/Overseerr), through the Jellyfin server's « Jellyfin Enhanced » plugin when its Seerr part
// is on (its own routes `/JellyfinEnhanced/jellyseerr/*`, with the Jellyfin token MediaDeck already holds: no Seerr account,
// no address to type; the server finds the linked Seerr user and applies its rights and quotas). Without that plugin,
// nothing is shown. Notifications tell when a request is there.
// Only the server's own answer is kept (yes or no, for this server and this account). No answer — the network or the server
// not there yet when the console starts — is asked again, SEERR_AGAIN_MS later at the earliest.
export const SEERR_AGAIN_MS = 4 * 60 * 1000;   // under the five minutes between two rounds of the notifications
let seerrOn: { account: string; answer: boolean | null; at: number; asking: Promise<boolean | null> | null } | null = null;
/** true or false as the server says, null while it did not answer. */
export async function seerrKnown(): Promise<boolean | null> {
  const s = (await settings()).jellyfin;
  if (!s?.token) return false;
  const account = `${s.server}|${s.user_id}`;
  if (seerrOn?.account !== account) seerrOn = { account, answer: null, at: 0, asking: null };
  const mine = seerrOn;
  if (mine.answer !== null) return mine.answer;
  if (mine.asking) return mine.asking;
  if (mine.at && Date.now() - mine.at < SEERR_AGAIN_MS) return null;
  mine.asking = (async () => {
    try {
      const r = await fetch(`${s.server}/JellyfinEnhanced/public-config`, { signal: AbortSignal.timeout(8000) });
      if (r.ok) mine.answer = !!(await r.json())?.JellyseerrEnabled;
      else if (r.status === 404) mine.answer = false;      // the server is there, without the plugin
    } catch { /* not an answer */ }
    mine.at = Date.now(); mine.asking = null;
    return mine.answer;
  })();
  return mine.asking;
}
export const seerrReady = async (): Promise<boolean> => (await seerrKnown()) === true;
const seerr = (path: string) => jf(`/JellyfinEnhanced/jellyseerr/${path}`);
const TMDB = (p?: string, w = 'w342') => (p ? `https://image.tmdb.org/t/p/${w}${p}` : undefined);
// Seerr's media status: 1 unknown, 2 pending, 3 processing, 4 partially available, 5 available.
export function seerrStatus(n?: number): string {
  return ({ 2: tr('Demandé', 'Requested'), 3: tr('En préparation', 'Processing'), 4: tr('En partie disponible', 'Partly available'), 5: tr('Disponible', 'Available') } as Record<number, string>)[n || 0] || '';
}
const seerrLang = () => tr('fr', 'en');
const seerrCard = (x: any): Card => ({ kind: 'seerr', id: `${x.mediaType}:${x.id}`, title: x.title || x.name || '', thumb: TMDB(x.posterPath), shape: 'poster',
  sub: seerrStatus(x.mediaInfo?.status) || String(x.releaseDate || x.firstAirDate || '').slice(0, 4) });
export async function seerrTrending(): Promise<Card[]> {
  if (!await seerrReady()) return [];
  const r = await seerr(`discover/trending?page=1&language=${seerrLang()}`);
  return (r?.results || []).filter((x: any) => (x.mediaType === 'movie' || x.mediaType === 'tv') && x.posterPath).slice(0, 20).map(seerrCard);
}
export async function seerrSearch(q: string): Promise<Card[]> {
  if (!q.trim() || !await seerrReady()) return [];
  const r = await seerr(`search?query=${encodeURIComponent(q.trim())}&page=1&language=${seerrLang()}`);
  return (r?.results || []).filter((x: any) => x.mediaType === 'movie' || x.mediaType === 'tv').slice(0, 20).map(seerrCard);
}
export type SeerrItem = { type: 'movie' | 'tv'; id: number; title: string; year: string; overview: string; poster?: string; backdrop?: string; status: number; jellyfinId?: string };
const items = new Map<string, SeerrItem>();
export async function seerrItem(key: string): Promise<SeerrItem> {
  const [type, id] = key.split(':');
  const x = await seerr(`${type === 'tv' ? 'tv' : 'movie'}/${Number(id)}?language=${seerrLang()}`);
  const it: SeerrItem = { type: type === 'tv' ? 'tv' : 'movie', id: Number(id), title: x?.title || x?.name || '', year: String(x?.releaseDate || x?.firstAirDate || '').slice(0, 4),
    overview: x?.overview || '', poster: TMDB(x?.posterPath), backdrop: TMDB(x?.backdropPath, 'w1280'), status: Number(x?.mediaInfo?.status || 0), jellyfinId: x?.mediaInfo?.jellyfinMediaId || undefined };
  items.set(key, it);
  return it;
}
// My requests, the latest first: their titles from each title's page (12 at most, kept for the session).
export type SeerrRequest = { id: number; key: string; status: number; jellyfinId?: string };
/** null: Seerr could not be asked (not « no request »). */
export async function seerrRequestList(): Promise<SeerrRequest[] | null> {
  const on = await seerrKnown();
  if (!on) return on === null ? null : [];
  const r = await seerr('request?take=20&skip=0&filter=all&sort=modified');
  return (r?.results || []).filter((x: any) => x?.media?.tmdbId).map((x: any) => ({ id: x.id, key: `${x.media.mediaType || x.type}:${x.media.tmdbId}`,
    status: Number(x.media.status || 0), jellyfinId: x.media.jellyfinMediaId || undefined }));
}
export async function seerrRequests(): Promise<Card[]> {
  const list = (await seerrRequestList() || []).slice(0, 12);
  const out = await Promise.all(list.map(async (q) => { try { const it = items.get(q.key) || await seerrItem(q.key);
    return { kind: 'seerr', id: q.key, title: it.title, thumb: it.poster, shape: 'poster', sub: seerrStatus(q.status) || tr('Demandé', 'Requested') } as Card; } catch { return null; } }));
  return out.filter(Boolean) as Card[];
}
export async function seerrAsk(it: SeerrItem): Promise<void> {
  const s = (await settings()).jellyfin;
  const r = await fetch(`${s.server}/JellyfinEnhanced/jellyseerr/request`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: jfAuth(s.token) },
    body: JSON.stringify({ mediaType: it.type, mediaId: it.id, ...(it.type === 'tv' ? { seasons: 'all' } : {}) }) });
  if (r.ok) return;
  const text = await r.text().catch(() => '');
  if (r.status === 403 && /csrf/i.test(text)) throw new Error(tr('La protection CSRF de Seerr bloque les demandes faites par Jellyfin Enhanced : à désactiver dans Seerr.', 'Seerr’s CSRF protection blocks the requests made through Jellyfin Enhanced: turn it off in Seerr.'));
  throw new Error(tr(`Demande refusée (${r.status})`, `Request refused (${r.status})`) + (/quota/i.test(text) ? tr(' : quota atteint.', ': quota reached.') : ''));
}
export async function jellyfinResume(): Promise<Card[]> {
  const s = (await settings()).jellyfin;
  // Like Jellyfin's own home: wide pictures, and what is left to watch rather than the whole length.
  return ((await jf(`/Users/${s.user_id}/Items/Resume?Limit=24&MediaTypes=Video&${FIELDS}`)).Items || []).map((x: any) => {
    const c = jfCard(x, s, true), left = x.RunTimeTicks ? (x.RunTimeTicks - (x.UserData?.PlaybackPositionTicks || 0)) / 1e7 : 0;
    return { ...c, sub: [c.sub, left > 60 ? tr(`reste ${clock(left)}`, `${clock(left)} left`) : ''].filter(Boolean).join(' · ') };
  });
}
/** What Jellyfin says was left under way last (its « Continuer », on any device), for « Reprendre » (recent.ts): null when
 * Jellyfin is not signed in (nothing asked) or nothing is under way. A read only. */
export async function jellyfinContinue(): Promise<{ id: string; title: string; channel: string; thumb: string; position: number; duration: number; at: number } | null> {
  const s = (await settings()).jellyfin;
  if (!s?.token || !s.server || !s.user_id) return null;
  const x = ((await jf(`/Users/${s.user_id}/Items/Resume?Limit=1&MediaTypes=Video&${FIELDS}`)).Items || [])[0];
  if (!x?.Id) return null;
  const c = jfCard(x, s, true);
  return { id: String(x.Id), title: x.Type === 'Episode' ? [c.title, c.sub].filter(Boolean).join(' · ') : c.title, channel: x.Type === 'Episode' ? '' : String(x.ProductionYear || ''),
    thumb: c.thumb || '', position: Math.floor((x.UserData?.PlaybackPositionTicks || 0) / 1e7), duration: Math.floor((x.RunTimeTicks || 0) / 1e7),
    at: Date.parse(x.UserData?.LastPlayedDate || '') || 0 };
}
export async function jellyfinLatestIn(library: string): Promise<Card[]> {
  const s = (await settings()).jellyfin;
  // A single new episode comes back as the episode itself — shown with its series' poster in a row of posters, as
  // Jellyfin's web client does (it was a wide picture among posters, the row stretched it and left a gap under it)
  return ((await jf(`/Users/${s.user_id}/Items/Latest?ParentId=${library}&Limit=24&GroupItems=true&${FIELDS}`)) || []).map((x: any) => {
    const c = jfCard(x, s);
    if (x.Type !== 'Episode' || !x.SeriesId || !x.SeriesPrimaryImageTag) return c;
    return { ...c, shape: 'poster', thumb: jfImg(s, x.SeriesId, 'Primary', x.SeriesPrimaryImageTag) } as Card;
  });
}
export const SORTS: [string, string][] = [['DateCreated,SortName', tr('Ajouts récents', 'Recently added')], ['SortName', tr('A à Z', 'A to Z')],
  ['CommunityRating,SortName', tr('Mieux notés', 'Top rated')], ['PremiereDate,SortName', tr('Date de sortie', 'Release date')]];
export async function jellyfinItems(parent: string, sort = 'SortName', unplayed = false): Promise<Card[]> {
  const s = (await settings()).jellyfin;
  const order = sort.split(',').map((f) => f === 'SortName' ? 'Ascending' : 'Descending').join(',');
  return ((await jf(`/Users/${s.user_id}/Items?ParentId=${parent}&SortBy=${sort}&SortOrder=${order}&Limit=300&${FIELDS}${unplayed ? '&IsPlayed=false' : ''}`
    + `&IncludeItemTypes=Movie,Series,Video,MusicVideo,BoxSet,Folder&Recursive=false`)).Items || []).map((x: any) => jfCard(x, s));
}
export async function jellyfinSeasons(series: string): Promise<Season[]> {
  const s = (await settings()).jellyfin;
  return ((await jf(`/Shows/${series}/Seasons?userId=${s.user_id}`)).Items || []).map((x: any) => ({ id: x.Id, name: x.Name, index: x.IndexNumber ?? undefined }));
}
// The episode « Lire la suite » plays — Jellyfin's Next Up without its « first episode » fallback (so that « Commencer »
// can be told apart), else the first episode of a real season. The rules (the season shown, the words of the button): jfrules.ts.
export async function jellyfinNextEpisode(series: string): Promise<NextEpisode | null> {
  const s = (await settings()).jellyfin;
  const next = ((await jf(`/Shows/NextUp?UserId=${s.user_id}&SeriesId=${series}&Limit=1&DisableFirstEpisode=true`)).Items || [])[0];
  if (next) return { id: next.Id, season: next.ParentIndexNumber ?? undefined, episode: next.IndexNumber ?? undefined, seasonId: next.SeasonId, started: true };
  const list: any[] = (await jf(`/Shows/${series}/Episodes?userId=${s.user_id}&Limit=60`)).Items || [];
  const first = list.find((x) => (x.ParentIndexNumber ?? 1) >= 1) || list[0];
  return first ? { id: first.Id, season: first.ParentIndexNumber ?? undefined, episode: first.IndexNumber ?? undefined, seasonId: first.SeasonId, started: false } : null;
}
export const nextLabel = (n: NextEpisode | null) => nextWords(n, tr);
export async function jellyfinEpisodes(series: string, season: string): Promise<Card[]> {
  const s = (await settings()).jellyfin;
  return ((await jf(`/Shows/${series}/Episodes?seasonId=${season}&userId=${s.user_id}&${FIELDS}`)).Items || [])
    .map((x: any) => ({ ...jfCard(x, s), title: `${x.IndexNumber ?? ''}. ${x.Name}`, sub: x.PremiereDate ? new Date(x.PremiereDate).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' }) : '' } as Card));
}
export async function jellyfinNextFor(series: string): Promise<string | null> {
  return (await jellyfinNextEpisode(series))?.id || null;
}
// The search of the Jellyfin tab — films, series and episodes of the library whose name matches.
export async function jellyfinSearch(q: string): Promise<Card[]> {
  if (!q.trim()) return [];
  const s = (await settings()).jellyfin;
  return ((await jf(`/Users/${s.user_id}/Items?searchTerm=${encodeURIComponent(q.trim())}&Recursive=true&IncludeItemTypes=Movie,Series,Episode&Limit=40&${FIELDS}`)).Items || [])
    .map((x: any) => jfCard(x, s));
}
// A person of the cast (A on their round picture): the films and series of the library they are in, sorted as chosen.
export async function jellyfinPerson(person: string, sort = 'SortName'): Promise<Card[]> {
  const s = (await settings()).jellyfin;
  const order = sort.split(',').map((f) => f === 'SortName' ? 'Ascending' : 'Descending').join(',');
  return ((await jf(`/Users/${s.user_id}/Items?PersonIds=${encodeURIComponent(person)}&Recursive=true&IncludeItemTypes=Movie,Series&SortBy=${sort}&SortOrder=${order}&Limit=200&${FIELDS}`)).Items || [])
    .map((x: any) => jfCard(x, s));
}
export async function jellyfinSimilar(id: string): Promise<Card[]> {
  const s = (await settings()).jellyfin;
  return ((await jf(`/Items/${id}/Similar?userId=${s.user_id}&limit=16&${FIELDS}`)).Items || []).map((x: any) => jfCard(x, s));
}
export async function jellyfinMark(id: string, what: 'FavoriteItems' | 'PlayedItems', on: boolean) {
  if (!gate.allows('jellyfin')) throw new Error(trialRefused());  // A trial marks nothing on the server (userGate.ts)
  const s = (await settings()).jellyfin;
  const r = await fetch(`${s.server}/Users/${s.user_id}/${what}/${id}`, { method: on ? 'POST' : 'DELETE', headers: { Authorization: jfAuth(s.token) } });
  if (!r.ok) throw new Error(`Jellyfin${colon}${tr('erreur', 'error')} ${r.status}`);
  if (what === 'PlayedItems') forget('jf:' + id);   // the server forgot its place: « Reprendre » does too
}

export const BITRATE: Record<number, number> = { 2160: 40e6, 1440: 20e6, 1080: 10e6, 720: 5e6, 480: 2.5e6 };
export async function jellyfinNextUp(): Promise<Card[]> {
  const s = (await settings()).jellyfin;
  return ((await jf(`/Shows/NextUp?UserId=${s.user_id}&Limit=24&${FIELDS}`)).Items || []).map((x: any) => jfCard(x, s, true));
}
export type Person = { id: string; name: string; role: string; photo?: string };
export type JfItem = { id: string; type: string; title: string; sub: string; overview: string; facts: string[]; genres: string[]; backdrop?: string; poster?: string;
  logo?: string; duration: number; position: number; folder: boolean; played: boolean; favorite: boolean; seriesId?: string; seasonId?: string;
  tagline?: string; people: Person[]; endsAt?: string; audio: string[]; subs: string[]; versions: number; critic?: number };
// 5400 → "1 h 30" ("1h 30m" in English), 1260 → "21 min": how a film's length is written on its sheet.
export const human = (s: number) => { const m = Math.round(s / 60); if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, '0'); return tr(`${h} h ${mm}`, `${h}h ${mm}m`); };
// The languages of a file's tracks, written in the interface's language (what LanguageTags and Open Subtitles add show
// here too). Jellyfin gives ISO 639-2 codes, sometimes the bibliographic ones ('fre') that Intl does not know.
const BIB: Record<string, string> = { fre: 'fra', ger: 'deu', chi: 'zho', cze: 'ces', dut: 'nld', gre: 'ell', per: 'fas', rum: 'ron', slo: 'slk', wel: 'cym',
  alb: 'sqi', arm: 'hye', baq: 'eus', bur: 'mya', geo: 'kat', ice: 'isl', mac: 'mkd', mao: 'mri', may: 'msa', tib: 'bod' };
let names: any;
function languages(streams: any[]): string[] {
  try { names = names || new (Intl as any).DisplayNames([locale], { type: 'language' }); } catch { names = null; }
  const out = streams.map((m) => { const c = (m.Language || '').toLowerCase(); if (!c || c === 'und') return '';
    try { const n = names?.of(BIB[c] || c); return n ? n[0].toUpperCase() + n.slice(1) : c; } catch { return c; } }).filter(Boolean);
  return Array.from(new Set(out));
}
export async function jellyfinItem(id: string): Promise<JfItem> {
  const s = (await settings()).jellyfin;
  const x = await jf(`/Users/${s.user_id}/Items/${id}`);
  const back = jfImg(s, x.Id, 'Backdrop', x.BackdropImageTags?.[0], 'maxWidth=1920') || jfImg(s, x.ParentBackdropItemId, 'Backdrop', x.ParentBackdropImageTags?.[0], 'maxWidth=1920');
  const logo = jfImg(s, x.Id, 'Logo', x.ImageTags?.Logo, 'maxWidth=700') || jfImg(s, x.ParentLogoItemId, 'Logo', x.ParentLogoImageTag, 'maxWidth=700');
  const ep = x.Type === 'Episode' ? `${tr('Saison', 'Season')} ${x.ParentIndexNumber ?? '?'} · ${tr('Épisode', 'Episode')} ${x.IndexNumber ?? '?'}` : '';
  const duration = x.RunTimeTicks ? x.RunTimeTicks / 1e7 : 0, position = jellyfinPlace(x.Id, x.UserData);
  const left = duration - position;
  const endsAt = duration ? new Date(Date.now() + left * 1000).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : undefined;
  return { id: x.Id, type: x.Type, title: x.Name, sub: [x.SeriesName, ep].filter(Boolean).join(' · '), overview: x.Overview || '', tagline: (x.Taglines || [])[0],
    facts: [x.ProductionYear, x.OfficialRating, x.CommunityRating ? `★ ${x.CommunityRating.toLocaleString(locale, { maximumFractionDigits: 1 })}` : '',
            duration ? (x.Type === 'Series' ? `${Math.round(duration / 60)} min ${tr('par épisode', 'per episode')}` : human(duration)) : '',
            x.Type === 'Series' && x.ChildCount ? `${x.ChildCount} ${tr('saison', 'season')}${x.ChildCount > 1 ? 's' : ''}` : ''].filter(Boolean).map(String),
    genres: (x.Genres || []).slice(0, 4), backdrop: back, logo, poster: jfImg(s, x.Id, 'Primary', x.ImageTags?.Primary, 'maxHeight=720'),
    duration, position, folder: !!x.IsFolder, played: !!x.UserData?.Played, favorite: !!x.UserData?.IsFavorite, seriesId: x.SeriesId || (x.Type === 'Series' ? x.Id : undefined),
    seasonId: x.SeasonId, endsAt, critic: x.CriticRating, versions: (x.MediaSources || []).length,
    audio: languages((x.MediaStreams || []).filter((m: any) => m.Type === 'Audio')), subs: languages((x.MediaStreams || []).filter((m: any) => m.Type === 'Subtitle')),
    people: (x.People || []).filter((p: any) => p.Type === 'Actor' || p.Type === 'Director').slice(0, 16)
      .map((p: any) => ({ id: p.Id, name: p.Name, role: p.Type === 'Director' ? tr('Réalisation', 'Director') : p.Role || '', photo: jfImg(s, p.Id, 'Primary', p.PrimaryImageTag, 'maxHeight=300') })) };
}

export { compact } from './i18n';
export function clock(s?: number) {
  if (!s || s < 0) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
}

// ---- Profile pages and video sheets -----------------------------------------------------------------------------
export type Profile = { id: string; name: string; avatar?: string; banner?: string; description?: string; followers?: number; verified?: boolean;
  live?: { title: string; viewers: number; category?: string; thumb?: string } | null; rows: { title: string; load: () => Promise<Card[]> }[] };

/** The words of a description an instance sends as HTML. Read in a document of its own, where nothing loads and nothing runs:
 * in an element of Steam's document, even one never shown, a picture's `onerror` would run. */
export function htmlText(html: string) {
  const doc = new DOMParser().parseFromString((html || '').replace(/<br\s*\/?>/gi, '\n'), 'text/html');
  return (doc.body?.textContent || '').trim();
}
export async function ytChannelProfile(id: string): Promise<Profile> {
  return viaYt(() => ytChannelProfileInstance(id), async () => {
    const r = local(await ytLocalChannelRpc(id, 'videos'));
    const tab = (name: string) => async () => ((local(await ytLocalChannelRpc(id, name)).relatedStreams || []) as any[]).map(pipedCard).filter(Boolean) as Card[];
    const rows: Profile['rows'] = [{ title: tr('Vidéos', 'Videos'), load: async () => (r.relatedStreams || []).map(pipedCard).filter(Boolean) as Card[] },
      { title: tr('Directs', 'Live'), load: tab('streams') }, { title: 'Shorts', load: tab('shorts') }];
    return { id, name: r.name, avatar: r.avatarUrl, banner: r.bannerUrl, description: r.description, followers: r.subscriberCount, verified: false, rows };
  });
}
async function ytChannelProfileInstance(id: string): Promise<Profile> {
  if (await viaInvidious()) return inv.profile(id);
  const r = await piped(`/channel/${encodeURIComponent(id)}`);
  const tab = (name: string) => (r.tabs || []).find((x: any) => x.name === name);
  const rows: Profile['rows'] = [{ title: tr('Vidéos', 'Videos'), load: async () => (r.relatedStreams || []).map(pipedCard).filter(Boolean) as Card[] }];
  for (const [name, title] of [['livestreams', tr('Directs', 'Live')], ['playlists', tr('Listes de lecture', 'Playlists')], ['shorts', 'Shorts']]) {
    const t = tab(name);
    if (t) rows.push({ title, load: async () => ((await piped(`/channels/tabs?data=${encodeURIComponent(t.data)}`)).content || [])
      .map((x: any) => x.type === 'playlist' ? { kind: 'playlist', id: pipedId(x.url), title: x.name, thumb: x.thumbnail, sub: `${x.videos} ${tr('vidéos', 'videos')}` } as Card : pipedCard(x)).filter(Boolean) as Card[] });
  }
  return { id, name: r.name, avatar: r.avatarUrl, banner: r.bannerUrl, description: r.description, followers: r.subscriberCount, verified: r.verified, rows };
}
export type VideoSheet = { id: string; title: string; description: string; views: number; likes: number; date: string; uploader: string;
  uploaderId: string; avatar: string; subscribers: number; duration: number; live: boolean; thumb: string; related: Card[] };
export async function ytVideo(id: string): Promise<VideoSheet> {
  return viaYt(() => ytVideoInstance(id), async () => {
    const r = local(await ytLocalVideoRpc(id, false));
    const channel = pipedId(r.uploaderUrl || '');
    // No suggestions without an instance: the channel's latest videos instead (its RSS feed, instant).
    const related = channel ? (await ytLocalFeed([channel]).catch(() => [] as Card[])).filter((c) => c.id !== id) : [];
    return { id, title: r.title, description: r.description || '', views: r.views, likes: r.likes, date: r.uploadDate ? new Date(r.uploadDate).toLocaleDateString(locale) : '',
      uploader: r.uploader, uploaderId: channel, avatar: r.uploaderAvatar || '', subscribers: r.uploaderSubscriberCount, duration: r.duration,
      live: !!r.livestream, thumb: r.thumbnailUrl, related };
  });
}
async function ytVideoInstance(id: string): Promise<VideoSheet> {
  if (await viaInvidious()) return inv.video(id);
  const r = await piped(`/streams/${encodeURIComponent(id)}`);
  return { id, title: r.title, description: htmlText(r.description), views: r.views, likes: r.likes, date: r.uploadDate ? new Date(r.uploadDate).toLocaleDateString(locale) : '',
    uploader: r.uploader, uploaderId: pipedId(r.uploaderUrl || ''), avatar: r.uploaderAvatar, subscribers: r.uploaderSubscriberCount, duration: r.duration,
    live: !!r.livestream, thumb: r.thumbnailUrl, related: (r.relatedStreams || []).map(pipedCard).filter(Boolean) as Card[] };
}
export async function twitchProfile(login: string): Promise<Profile> {
  const d = await gql(`query($l: String!) { user(login: $l) { login displayName description followers { totalCount } profileImageURL(width: 300) bannerImageURL
    stream { title viewersCount previewImageURL(width: 640, height: 360) game { displayName } }
    videos(first: 30, type: ARCHIVE) { edges { node { id title lengthSeconds viewCount publishedAt previewThumbnailURL(width: 440, height: 248) } } }
    highlights: videos(first: 20, type: HIGHLIGHT) { edges { node { id title lengthSeconds viewCount publishedAt previewThumbnailURL(width: 440, height: 248) } } } } }`, { l: login });
  const u = d.user;
  if (!u) throw new Error(tr('Chaîne Twitch introuvable', 'Twitch channel not found'));
  const vods = (list: any) => (list?.edges || []).map((e: any) => ({ kind: 'vod', id: e.node.id, title: e.node.title, thumb: e.node.previewThumbnailURL, duration: e.node.lengthSeconds,
    sub: [new Date(e.node.publishedAt).toLocaleDateString(locale), `${compact(e.node.viewCount)} ${tr('vues', 'views')}`].join(' · ') } as Card));
  return { id: u.login, name: u.displayName, avatar: u.profileImageURL, banner: u.bannerImageURL, description: u.description, followers: u.followers?.totalCount,
    live: u.stream ? { title: u.stream.title, viewers: u.stream.viewersCount, category: u.stream.game?.displayName, thumb: u.stream.previewImageURL } : null,
    rows: [{ title: tr('Rediffusions', 'Past broadcasts'), load: async () => vods(u.videos) }, { title: tr('Temps forts', 'Highlights'), load: async () => vods(u.highlights) }] };
}
export async function twitchFollowsLive(logins: string[]): Promise<Card[]> {
  if (!logins.length) return [];
  const d = await gql(`query($l: [String!]) { users(logins: $l) { login displayName profileImageURL(width: 150) stream { ${LIVE_FIELDS} } } }`, { l: logins.slice(0, 100) });
  const users = (d.users || []).filter(Boolean);
  return [...users.filter((u: any) => u.stream).map((u: any) => liveCard({ ...u.stream, broadcaster: { login: u.login, displayName: u.displayName } })),
    ...users.filter((u: any) => !u.stream).map((u: any) => ({ kind: 'channel', id: 'twitch:' + u.login, title: u.displayName, thumb: u.profileImageURL, sub: tr('hors ligne', 'offline') } as Card))];
}
export async function kickProfile(slug: string): Promise<Profile> {
  const r = await kickProfileRpc(slug);
  if (!r.ok) throw new Error(r.error || tr('Kick ne répond pas', 'Kick does not answer'));
  const k = r.data;
  return { id: k.slug, name: k.name, avatar: k.avatar, banner: k.banner, description: k.bio, followers: Number(k.followers) || 0, verified: k.verified, live: k.live, rows: [] };
}
export async function twitchVodManifest(id: string): Promise<string> {
  const relay = await relayStartRpc();
  return `${relay.base}/twitch/vod/${encodeURIComponent(id)}.m3u8?t=${relay.key}`;
}
export async function followLocal(list: 'twitch_follows' | 'kick_follows', who: { id: string; name: string; avatar: string }, on: boolean) {
  // Refused out loud, as follow() — the barrier left the list out silently, and the sheet said
  // « Chaîne suivie » during a trial though nothing was written
  if (!gate.allows('follows')) throw new Error(trialRefused());
  const s = await settings();
  const cur = s[list] || [];
  await saveSettings({ [list]: on ? [...cur.filter((x) => x.id !== who.id), who] : cur.filter((x) => x.id !== who.id) } as any);
}

