// Followed channels: a notification when one goes live or posts a video, with its picture, its game and its title.
// Off until asked (quick access menu or the app's settings). Never while a game runs or MediaDeck plays something:
// what comes then waits, and is shown once the console is free again (the newest three, the rest named in one toast).
// Nothing is asked of any service while both switches are off; otherwise one round every five minutes.
// No round at all during a game — no Twitch, Kick or YouTube, no timer — and one round to catch up when the game
// ends (if one was due), 5 s later, once Steam has settled. What is known to be live stays known across it: no flood.
// That is « Ne pas déranger pendant un jeu » (setting `notify.quiet`, on by default, as ConsoleDeck's). Off, the
// rounds go on during a game and what they find shows over it at once. What waits (hold.ts) is never dropped: no expiry,
// a toast refused because a game began goes back to wait, and past the first three the others are named in one toast.
// The console's one queue (ui/novaNotify.ts): when ConsoleDeck runs, every notification goes to it at once —
// it draws them one at a time, at its place, and its « Ne pas déranger pendant un jeu » holds them during a game (the
// rounds follow its rule too). MediaDeck keeps to itself only what is its own: nothing while its player is open.
import { FaPlayCircle } from 'react-icons/fa';
import * as api from './api';
import { plain, tr } from './i18n';
import { onGameActivity, refresh as gameNow } from './game';
import { cxToast } from './ui/console';
import { createHold } from './hold';
import { novaHost, novaQuiet } from './ui/novaNotify';
import { highest, levelOf } from './levels';
import { NoticeAvatar } from './avatar';
import { seerrAgain, seerrRound } from './seerrNews';

const EVERY_MS = 5 * 60 * 1000, FREE_CHECK_MS = 30 * 1000, AFTER_GAME_MS = 5000, SHOWN_AT_ONCE = 3, GIVEN_AT_ONCE = 6, NAMED_AT_MOST = 6;
/** `who`: the channel or the film, named in the toast that sums up those past the first three. */
export type Notice = { key: string; at: number; title: string; body: string; who?: string; avatar?: string; open: () => void };

let opener: (view: { kind: string; id: string; title: string }) => void = () => {};
export function onOpen(fn: typeof opener) { opener = fn; }

// What is known to be live, and the videos already seen. What a channel already had is learned, not announced (no flood at
// start-up) — channel by channel, at its first answer: a service that could not be reached (the console starts before its
// network) has told nothing, and everything it says later is not new for all that.
const live = new Set<string>(), seen = new Set<string>();
const heard = new Map<string, number>();   // « tw:<login> », « kick:<slug> », « yt:<channel> »… → when it last answered
const SEEN_KEPT = 3000;
// A video is new when it was published since its channel last answered, less this margin (YouTube's feeds are sometimes
// late). An older one never seen before is not: a video deleted brings another back up the list.
const LATE_MS = 6 * 60 * 60 * 1000;
let round: any = 0, free: any = 0, resume: any = 0, on = false, last = 0, quiet = true;
let offGame: (() => void) | null = null;

// Through the charter (ui/console.tsx): the channel's picture, or MediaDeck's own icon — never Decky's logo.
// `urgent`: over a game (the example asked from the settings, or « Ne pas déranger pendant un jeu » off). Gives back what
// Steam refused (a game began meanwhile): it waits again (hold.ts).
const SOURCE = 'MediaDeck';
// Each notice says its importance (levels.ts) — a channel live or a new video comes in
// silence (`info`), a request the player made that arrived on Jellyfin is an `action` (a short sound).
const toastOf = (n: Notice, urgent: boolean) => ({ title: plain(n.title), body: plain(n.body), duration: 8000, onClick: n.open, urgent, source: SOURCE, level: levelOf(n.key),
  key: n.key, image: n.avatar, icon: n.avatar ? <NoticeAvatar src={n.avatar} /> : FaPlayCircle });   // avatar.tsx: the icon if it does not load
function show(list: Notice[], urgent = false): Notice[] {
  const most = novaHost() ? GIVEN_AT_ONCE : SHOWN_AT_ONCE;   // ConsoleDeck draws them one at a time, and keeps each in its history
  const first = list.slice(0, most), rest = list.slice(most);
  const back = first.filter((n) => !cxToast(toastOf(n, urgent)));
  if (back.length) return [...back, ...rest];
  if (!rest.length) return [];
  // The others are named, not only counted
  const names = Array.from(new Set(rest.map((n) => plain(n.who || n.title)))), shown = names.slice(0, NAMED_AT_MOST), more = names.length - shown.length;
  const body = shown.join(' · ') + (more > 0 ? tr(` · et ${more} autre(s)`, ` · and ${more} more`) : '');
  return cxToast({ title: tr(`Et aussi (${rest.length})`, `Also (${rest.length})`), body, icon: FaPlayCircle, urgent, duration: 8000, source: SOURCE, level: highest(rest.map((n) => levelOf(n.key))) }) ? [] : rest;
}

// What waits, and when it shows (hold.ts). With ConsoleDeck there, a game holds nothing here: its queue does (never urgent).
const calm = () => novaQuiet(quiet);
const hold = createHold<Notice>({ show: (list, urgent) => show(list, urgent && !novaHost()), quiet: () => quiet && !novaHost(), inGame: gameNow,
  playerOpen: () => !!(globalThis as any).MediaDeckPlayerOpen });
const deliver = (fresh: Notice[]) => hold.deliver(fresh);

async function twitchLive(s: api.Settings): Promise<Notice[]> {
  const here = s.twitch_follows.map((x) => x.id);
  // The account only names its channels that are live now: one it did not name before went live since, once the account answered
  const named = s.twitch.account ? await api.twitchFollowed().then((l) => l.map((c) => c.id)).catch(() => null) : [];
  const logins = Array.from(new Set([...here, ...(named || [])])).slice(0, 500);
  if (named) for (const key of [...live]) if (key.startsWith('tw:') && !logins.includes(key.slice(3))) live.delete(key);
  const accountKnown = heard.has('tw@');
  const users: any[] = [];
  for (let i = 0; i < logins.length; i += 100) {
    const d = await api.gql('query($l: [String!]) { users(logins: $l) { login displayName profileImageURL(width: 150) stream { title game { displayName } } } }', { l: logins.slice(i, i + 100) });
    users.push(...(d.users || []).filter(Boolean));
  }
  if (!s.twitch.account) heard.delete('tw@');      // signed in later: what is live then is learned first
  else if (named) heard.set('tw@', Date.now());
  const out: Notice[] = [];
  for (const u of users) {
    const key = 'tw:' + u.login, known = heard.has(key) || (accountKnown && !here.includes(u.login));
    heard.set(key, Date.now());
    if (!u.stream) { live.delete(key); continue; }
    if (live.has(key)) continue;
    live.add(key);
    if (!known) continue;
    out.push({ key, at: Date.now(), who: u.displayName, avatar: u.profileImageURL, title: tr(`${u.displayName} est en direct sur Twitch`, `${u.displayName} is live on Twitch`),
      body: [u.stream.game?.displayName, u.stream.title].filter(Boolean).join(' · '), open: () => opener({ kind: 'twitch', id: u.login, title: u.displayName }) });
  }
  return out;
}

// The followed Kick channels this round found live, as cards — the « à la une » mosaic of the Kick tab shows them
// without asking Kick again (Kick's popular list, which the tab loads, only holds the 24 most watched).
const kickNow = new Map<string, { at: number; card: api.Card }>();
const KICK_KNOWN_MS = 2 * EVERY_MS;
// Kick is asked channel by channel, KICK_A_ROUND at a round: beyond, the next round goes on from there.
const KICK_A_ROUND = 20;
let kickFrom = 0, kickRounds = 1;
export function knownKickLive(now = Date.now()): api.Card[] {
  return Array.from(kickNow.values()).filter((x) => now - x.at < KICK_KNOWN_MS * kickRounds).map((x) => x.card);
}

async function kickLive(s: api.Settings): Promise<Notice[]> {
  const out: Notice[] = [];
  const all = s.kick_follows, n = Math.min(all.length, KICK_A_ROUND);
  const turn = Array.from({ length: n }, (_x, i) => all[(kickFrom + i) % all.length]);
  kickRounds = Math.max(1, Math.ceil(all.length / KICK_A_ROUND));
  kickFrom = all.length > n ? (kickFrom + n) % all.length : 0;
  for (const f of turn) {
    const p = await api.kickProfile(f.id).catch(() => null);
    if (!p) continue;                             // no answer: nothing learned
    const key = 'kick:' + f.id, known = heard.has(key);
    heard.set(key, Date.now());
    if (!p.live) { live.delete(key); kickNow.delete(f.id); continue; }
    kickNow.set(f.id, { at: Date.now(), card: { kind: 'kick', id: f.id, title: p.live.title || p.name, thumb: p.live.thumb || undefined, live: true,
      viewers: p.live.viewers, by: p.name, sub: [p.name, p.live.category].filter(Boolean).join(' · ') } });
    if (live.has(key)) continue;
    live.add(key);
    if (!known) continue;
    out.push({ key, at: Date.now(), who: p.name, avatar: p.avatar || f.avatar, title: tr(`${p.name} est en direct sur Kick`, `${p.name} is live on Kick`),
      body: [p.live.category, p.live.title].filter(Boolean).join(' · '), open: () => opener({ kind: 'kick', id: f.id, title: p.name }) });
  }
  return out;
}

async function videos(): Promise<Notice[]> {
  const subs = await api.followed();              // no answer: nothing learned (check)
  if (!subs.length) return [];
  const { cards, answered } = await api.ytFeedOf(subs.map((x) => x.id));
  const now = Date.now(), before = new Map(heard);
  heard.set('yt', now);
  for (const id of answered || subs.map((x) => x.id)) heard.set('yt:' + id, now);
  const out: Notice[] = [];
  for (const c of cards) {
    if (c.kind !== 'video' || seen.has(c.id)) continue;
    seen.add(c.id);
    const who = (c.sub || '').split(' · ')[0];
    const ch = subs.find((x) => x.id === c.channel) || subs.find((x) => x.name === who);
    const since = before.get(ch ? 'yt:' + ch.id : 'yt');
    if (since === undefined) continue;            // the channel's first answer: what it already had
    if (!c.live && c.at !== undefined && c.at < since - LATE_MS) continue;
    out.push({ key: 'yt:' + c.id, at: Date.now(), who: who || c.title, avatar: ch?.avatar || c.thumb, title: c.live ? tr(`${who} est en direct sur YouTube`, `${who} is live on YouTube`) : tr(`Nouvelle vidéo de ${who}`, `New video from ${who}`),
      body: c.title, open: () => opener({ kind: 'video', id: c.id, title: c.title }) });
  }
  for (const id of seen) { if (seen.size <= SEEN_KEPT) break; seen.delete(id); }
  return out;
}

// A film or a series requested through Seerr that arrived on Jellyfin (api.ts: through Jellyfin Enhanced); A opens it in
// Jellyfin. seerrNews.ts decides what arrived: a media seen on its way before and available now, once — never a request
// Seerr merely touched again, never twice the same film. One notice per media (its key), whatever the number of requests.
async function requests(): Promise<Notice[]> {
  const list = await api.seerrRequestList().catch(() => null);
  if (!list) return [];                           // Seerr not reached: nothing learned, nothing forgotten
  const out: Notice[] = [];
  for (const media of seerrRound(list)) {
    const q = list.find((x) => x.key === media)!;
    const it = await api.seerrItem(media).catch(() => null);
    if (!it) { seerrAgain(media); continue; }     // its title did not load: told at the next round rather than never
    out.push({ key: 'seerr:' + media, at: Date.now(), who: it.title, avatar: it.poster, title: tr(`« ${it.title} » est disponible`, `“${it.title}” is available`),
      body: tr('La demande est arrivée sur Jellyfin.', 'Your request has arrived on Jellyfin.'),
      open: () => opener(it.jellyfinId || q.jellyfinId ? { kind: 'jfitem', id: (it.jellyfinId || q.jellyfinId)!, title: it.title } : { kind: 'seerr', id: media, title: it.title }) });
  }
  return out;
}

async function check() {
  if (calm() && gameNow()) return;                // a timer that fired as the game began: the round waits for its end
  last = Date.now();
  const s = await api.settings();
  if (!s.notify?.live && !s.notify?.videos && s.notify?.requests === false) return;
  const fresh: Notice[] = [];
  if (s.notify.live) fresh.push(...await twitchLive(s).catch(() => []), ...await kickLive(s).catch(() => []));
  if (s.notify.videos) fresh.push(...await videos().catch(() => []));
  // Seerr's arrivals are decided against what was kept from before (seerrNews.ts), so they are told from the first round
  // on: a film that arrived while the plugin was reloading is not lost.
  const arrived = s.notify.requests !== false ? await requests() : [];
  if (on) deliver([...fresh, ...arrived]);
}

// The timers: a round `first` ms from now then every five minutes, and a look every 30 s for what waits.
function arm(first: number) {
  const next = (ms: number) => { round = setTimeout(() => { void check(); next(EVERY_MS); }, ms); };
  next(first);
  free = setInterval(() => deliver([]), FREE_CHECK_MS);
}
function disarm() { clearTimeout(round); clearInterval(free); clearTimeout(resume); round = free = resume = 0; }

// A game starts: nothing runs. It ends: 5 s later, what waited is shown, and the round due (if any) is made at once.
// « Ne pas déranger pendant un jeu » off: the rounds go on, and what waited for the player shows now.
function onGame(running: boolean) {
  if (!on) return;
  if (!calm()) { deliver([]); return; }
  disarm();
  if (running) return;
  resume = setTimeout(() => {
    resume = 0;
    if (!on || gameNow()) return;
    deliver([]);
    const wait = last + EVERY_MS - Date.now();
    if (wait <= 0) { void check(); arm(EVERY_MS); } else arm(wait);
  }, AFTER_GAME_MS);
}

// Started and stopped with the switches; called at load and whenever the settings change.
export function follow(s: api.Settings) {
  const want = !!(s.notify?.live || s.notify?.videos || (s.notify?.requests !== false && s.jellyfin?.token));
  const wasQuiet = quiet;
  quiet = s.notify?.quiet !== false;
  if (want && !on) {
    on = true; heard.clear(); live.clear(); seen.clear(); kickNow.clear(); last = 0; kickFrom = 0;
    offGame = onGameActivity(onGame);
    if (calm() && gameNow()) return;              // switched on during a game: the first round when it ends
    void check(); arm(EVERY_MS);
  } else if (!want && on) {
    on = false; disarm(); offGame?.(); offGame = null; hold.clear();
  } else if (on && quiet !== wasQuiet && gameNow()) {
    // changed during a game: on, the rounds stop until its end; off, they start again and what waited shows now
    disarm();
    if (!quiet) { deliver([]); const wait = last + EVERY_MS - Date.now(); if (wait <= 0) { void check(); arm(EVERY_MS); } else arm(wait); }
  }
}
// An example, from the settings: what a notification looks like. Drawn in the settings page
// itself (settings.tsx NoticeExample), never sent — neither to Steam's toaster (its tray kept it) nor to the console's queue
// (ConsoleDeck's history kept it), nor anywhere in MediaDeck's own history. A followed channel's level is `info`: silent.
// No real channel is named: the words say what a real one would show.
export function sampleNote(): { title: string; body: string } {
  return { title: tr('Une chaîne suivie est en direct sur Twitch', 'A followed channel is live on Twitch'),
    body: tr('Exemple · le jeu et le titre du direct s’affichent ici', 'Example · the stream’s game and title show here') };
}
export function stop() { if (on) { on = false; disarm(); offGame?.(); offGame = null; hold.clear(); } }
/** A playback the player asked for failed where nothing shows it (the sound alone, during a game): said
 * at once, over the game (`urgent`), as an `error` (a short sound). The same playback says it once (its key). */
export function failure(what: string, why: string, title = tr('Lecture interrompue', 'Playback stopped')) {
  return cxToast({ title, body: plain(`${what} · ${why}`).slice(0, 240), icon: FaPlayCircle, urgent: true,
    duration: 8000, source: SOURCE, key: 'fail:' + what, level: levelOf('fail:') });
}
