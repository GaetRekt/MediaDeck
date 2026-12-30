// What plays now, whichever page is shown. The player lives in a global layer of Steam (index.tsx): full screen while
// its page is open, then in a corner of the screen when B goes back — it keeps playing while the controller moves
// through MediaDeck, the library or the home screen. Its page only holds the controller's focus and hands the buttons
// over (`control`). « Agrandir » (MediaDeck's page, the quick access menu) opens it again; Y stops it. A game
// that starts leaves only its sound (Settings › Lecture › « Pendant un jeu »), or stops it.
import { Navigation } from '@decky/ui';
import type { Source } from './player';
import { isTrial } from './trial';
import { remember } from './api';
import { follow as gateFollows } from './userGate';

export const PLAY_ROUTE = '/mediadeck/play';
// A game runs — `audio`: the sound goes on, the player out of sight; `pip`: the picture in a corner over the game,
// drawn by a BrowserView (pipView.tsx) from `pip.at` (background.ts).
export type Session = { source: Source; mini: boolean; audio?: boolean; pip?: { at: number; hidden?: boolean };
  handoffAt?: number; startPaused?: boolean };
let current: Session | null = null;
// The barrier of the user's data reads what plays now for a write that belongs to no playback (userGate.ts)
gateFollows(() => current?.source ?? null);
const listeners = new Set<(s: Session | null) => void>();
const emit = () => listeners.forEach((f) => f(current));

export const get = () => current;
export function on(f: (s: Session | null) => void) { listeners.add(f); return () => { listeners.delete(f); }; }
// The buttons of the controller, given by the player page to the player that is shown.
export const control: { activate?: () => void; cancel?: () => void; onButton?: (evt: any) => void } = {};
// What each button does now, for Steam's legend at the bottom (A, B, X, Y, ≡): the player says it, its page
// shows it (cxLegend). Nothing is written in the picture any more. ≡ the options, Y stops, View nothing.
export type Legend = { ok?: string; cancel?: string; x?: string; y?: string; menu?: string };
let legend: Legend = {};
const legendListeners = new Set<(l: Legend) => void>();
/** The player's own page (page.tsx PlayerPage) is on screen: Steam's bar at the bottom says the player's buttons. */
let pageThere = false;
export const setPlayerPage = (on: boolean) => { pageThere = on; };
export const onPlayerPage = () => pageThere;
export const getLegend = () => legend;
export function setLegend(l: Legend) {
  if (JSON.stringify(l) === JSON.stringify(legend)) return;
  legend = l; legendListeners.forEach((f) => f(l));
}
export function onLegend(f: (l: Legend) => void) { legendListeners.add(f); return () => { legendListeners.delete(f); }; }

// The sheet of what plays (« yt:<id> », « jf:<id> »). While that sheet is on screen, its main button goes
// back to the playback (expand, nothing reloaded) and the mini-player steps aside rather than cover the sheet's corner.
export const sheetOf = (s?: Source | null) => (s ? s.sheet || s.resumeKey || '' : '');
let covered = '';
const coverListeners = new Set<(key: string) => void>();
export const getCovered = () => covered;
export function cover(key: string) { if (key === covered) return; covered = key; coverListeners.forEach((f) => f(key)); }
export function onCover(f: (key: string) => void) { coverListeners.add(f); return () => { coverListeners.delete(f); }; }

// Another plugin's screen comes over the home — a screen saver of the home — and asks the
// mini-player to step aside (MediaDeckNowPlaying.stepAside, nowplaying.ts): its picture fades out, the sound and the
// session go on, until every one who asked gave it back. A new playback, « Agrandir » or the stop give it back at once:
// a picture is never lost behind a screen that forgot it.
const asides = new Set<string>();
const asideListeners = new Set<(on: boolean) => void>();
const toldAside = () => { const on = asides.size > 0; asideListeners.forEach((f) => { try { f(on); } catch { /* a reader's fault stays its own */ } }); };
export const isAside = () => asides.size > 0;
export function onAside(f: (on: boolean) => void) { asideListeners.add(f); return () => { asideListeners.delete(f); }; }
/** Steps the mini-player aside for `who` (a name, at most 40 letters); what it returns gives it back (once). */
export function stepAside(who: string): () => void {
  const key = String(who || '?').slice(0, 40) + '#' + Math.random().toString(36).slice(2, 8);
  asides.add(key); if (asides.size === 1) toldAside();
  let done = false;
  return () => { if (done) return; done = true; if (asides.delete(key) && asides.size === 0) toldAside(); };
}
function clearAside() { if (asides.size) { asides.clear(); toldAside(); } }

// A trial's playback (trial.ts) is marked when it starts. the History is written here, once the playback is
// marked — never where a source is built.
// Who asked decides. Reading the mark of what plays for every way in would let a test playback left in
// the mini-player make each of the user's next playbacks a trial (« Lire » on the page, NovaHome's « Reprendre », a
// phone, « Changer de contenu »: no History, nothing to resume, nothing told to Jellyfin). So:
//  - a playback someone asked for (all the functions below, `follows` left false) is a trial only when the test mark
//    (globalThis.MediaDeckTrial) is set now, or when it is a sample clip or marked itself (trial.ts isTrial);
//  - only what follows by itself (`follows`: the player's « À suivre », the end of the picture over a game) takes the
//    mark of what plays. « Suivant » / « Précédent » of the quick access menu are asked for. A test keeps its mark set
//    for its whole run.
// The answer is written in the source either way (`trial` true or false): the player reads it there for as long as
// it plays (player.tsx), and a new answer for the same video makes a new player (host.tsx): the user's « Lire » on the
// video of a trial left in the mini-player is theirs, and a test playback on the video the user watches never writes its
// place over theirs.
// What follows by itself never reads the test mark again: its answer is the one of what plays, both ways — the
// User's « À suivre » stays theirs while a test mark is set, a trial's stays a trial once the mark is gone. Only a
// sample clip or a source marked itself is a trial whatever came before.
const NO_MARK = {};
let plays = 0;
// What the server changed of what plays since it started (another quality, another audio track: a new address and a new
// report), told by the player: the picture over a game goes on with it, not with the stream the source came with.
let stream: Partial<Source> | null = null;
export function setStream(s: Partial<Source>) { if (current) stream = { ...stream, ...s }; }
/** Whether the playback `s` still goes on (handed to the picture over a game, or back), or is over. */
export const goesOn = (s: Source): boolean => !!current && s.playId !== undefined && current.source.playId === s.playId;
function begin(source: Source, follows = false): Source {
  const mark = follows ? NO_MARK : globalThis;
  const s = { ...source, trial: !!source.trial || isTrial(source, mark) || (follows && !!current?.source.trial), playId: ++plays };
  stream = null;
  // The History goes through the barrier for this playback (userGate.ts): a trial's is refused there
  if (s.history && !s.live) void remember('history', s.history, true, s).catch(() => undefined);
  return s;
}

export function play(source: Source) { source = begin(source); clearAside(); current = { source, mini: false }; emit(); Navigation.Navigate(PLAY_ROUTE); }
/** What plays changes in place (the player's onNext); `follows`: it follows by itself (« À suivre »), not asked for. */
export function replace(source: Source, follows = false) { if (current) { source = begin(source, follows); current = { ...current, source, handoffAt: undefined, startPaused: undefined }; emit(); } }
export function expand() { if (!current) return; retake(); clearAside(); current = { ...current, mini: false }; emit(); Navigation.CloseSideMenus?.(); Navigation.Navigate(PLAY_ROUTE); }
// The session taken up again at someone's asking — « Revenir à la lecture » of its sheet, « Agrandir »
// (NovaHome, the quick access menu, the media keys), « Lire » on what is paused (the quick access menu, a phone, the media
// keys, A on the player) — is asked for like a new playback. It goes on as it is only while what it is matches the test
// mark now (mark set ⇔ a trial's session); otherwise it starts again where it is, the answer given again by `begin`: the
// old player goes, a trial's leaving nothing behind, the user's keeping its real place (player.tsx), and the new one is
// the user's (History, place, « Reprendre ») or a trial's (nothing written). Otherwise a test playback left in the
// Mini-player would stay a trial when the user comes back to it, and the user's playback taken up by a test would get the
// Test's place written over theirs.
// What follows by itself (« À suivre », the end of a game bringing the picture back) never asks again.
/** Starts the session again where it is when the test mark no longer says what it is; true when it did. `play`: it is
 * taken up to play (« Lire » on a pause), not paused. `seconds`: where it starts again, when someone chose it (the
 * player's offer « Reprendre à … » / « Depuis le début »); where it is otherwise. */
export function retake(play = false, seconds?: number): boolean {
  const c = current;
  if (!c) return false;
  const asked = { ...c.source, trial: undefined };
  if (!!c.source.trial === isTrial(asked)) return false;
  const at = handoff(c, seconds);
  const source = begin(asked);
  const startPaused = play ? false : at.startPaused;
  current = c.pip ? { source, mini: c.mini, startPaused, pip: { at: at.handoffAt ?? 0, hidden: c.pip.hidden } }
    : { source, mini: c.mini, audio: c.audio, handoffAt: at.handoffAt, startPaused };
  emit();
  return true;
}
export function shrink() { if (current && !current.mini) { current = { ...current, mini: true }; emit(); } }
export function stop() { clearAside(); current = null; emit(); setPlaying(false); }
// A game starts — the sound goes on out of sight, or the picture goes over the game in its corner; it ends — the
// picture comes back in the mini-player, from where it was.
// That place is kept without asking again whether to resume (resume.ts `decided`).
function handoff(s: Session, seconds?: number): Pick<Session, 'handoffAt' | 'startPaused'> {
  const state = getRemote()?.state();
  return { handoffAt: s.source.live ? 0 : Math.max(0, seconds ?? state?.now ?? s.pip?.at ?? 0),
    startPaused: state?.paused ?? s.startPaused ?? false };
}
export function background(seconds?: number) {
  if (!current || current.audio) return;
  const playback = current.pip ? handoff(current, seconds) : current;
  current = { ...playback, source: current.source, mini: true, audio: true, pip: undefined };
  emit();
}
export function pip(seconds: number) {
  if (!current || current.pip) return;
  const playback = handoff(current, seconds);
  current = { source: stream ? { ...current.source, ...stream } : current.source, mini: true, startPaused: playback.startPaused, pip: { at: playback.handoffAt ?? 0 } };
  stream = null;
  emit();
}
/** The picture over the game hidden or shown again, the sound going on (the quick access menu). */
export function pipHidden(hidden: boolean) { if (current?.pip) { current = { ...current, pip: { ...current.pip, hidden } }; emit(); } }
export function foreground(seconds?: number) {
  if (!current || (!current.audio && !current.pip)) return;
  const playback = current.pip ? handoff(current, seconds) : current;
  current = { ...playback, source: current.source, mini: true, audio: undefined, pip: undefined };
  emit();
}
/** Starts something during a game, from the quick access menu: heard only, or seen in a corner over the game. */
export function listen(source: Source) { source = begin(source); current = { source, mini: true, audio: true }; emit(); }
export function watch(source: Source) { source = begin(source); current = { source, mini: true, pip: { at: 0 } }; emit(); }
/** Something else chosen from the quick access menu, the queue or a phone, or what follows the picture over a game: it takes
 * the place of what plays, in the same way (picture over the game, sound alone, or the mini-player), from its start; a
 * trial's place is taken by a trial only when it follows by itself (`follows`, `begin`). */
export function switchTo(source: Source, follows = false) {
  if (!current) return play(source);
  source = begin(source, follows);
  current = current.pip ? { source, mini: true, pip: { at: 0, hidden: current.pip.hidden } } : current.audio ? { source, mini: true, audio: true } : { source, mini: current.mini };
  emit();
}

// The sleep timer of a playback (the player's options, the quick access menu), kept here by its playback: the player and
// the picture over a game read the same time — handed from one to the other, it is neither lost nor started again.
export type Sleep = { minutes: number; at: number };   // minutes: 0 off, -1 at the end of the video; `at` when it stops
let sleepKept: { playId?: number; sleep: Sleep } = { sleep: { minutes: 0, at: 0 } };
export const sleepFor = (s: Source): Sleep => (s.playId !== undefined && sleepKept.playId === s.playId ? sleepKept.sleep : { minutes: 0, at: 0 });
export function setSleepFor(s: Source, minutes: number): Sleep {
  const sleep = { minutes, at: minutes > 0 ? Date.now() + minutes * 60000 : 0 };
  sleepKept = { playId: s.playId, sleep };
  return sleep;
}

// What the quick access menu can do to what plays, handed in by the player that is shown (player.tsx).
export type RemoteState = { now: number; duration: number; paused: boolean; live: boolean; speed: number; volume: number;
  hasNext: boolean; audioOnly: boolean; sleep: number; retry?: number; failed?: boolean };   // A reconnection under way (n of 6), or given up
export type Remote = { state: () => RemoteState; toggle: () => void; seek: (seconds: number) => void; next: () => void;
  speed: (rate: number) => void; volume: (percent: number) => void; sleep: (minutes: number) => void };
let remote: Remote | null = null;
export const getRemote = () => remote;
// « Lire » on what is paused, from anywhere (the quick access menu, a phone, the media keys), takes the session up
// again at someone's asking (retake).
export function setRemote(r: Remote | null) {
  remote = r && { ...r, toggle: () => { let paused = false; try { paused = !!r.state().paused; } catch { /* read as playing */ } if (paused && retake(true)) return; r.toggle(); } };
}

// Whether something really plays now (not paused, not ended, not failed), told by the player or by the picture over
// a game; the screen is kept on only then (guards.ts).
let playingNow = false;
const playingListeners = new Set<(p: boolean) => void>();
export const isPlaying = () => playingNow;
export function setPlaying(p: boolean) { if (p === playingNow) return; playingNow = p; playingListeners.forEach((f) => f(p)); }
export function onPlaying(f: (p: boolean) => void) { playingListeners.add(f); return () => { playingListeners.delete(f); }; }

// The drop of MediaDeck's volume while the game is loud (dB, 0 or below), told by the backend (duck.py, guards.ts).
let duckDb = 0;
const duckListeners = new Set<(db: number) => void>();
export const getDuck = () => duckDb;
export function setDuck(db: number) {
  const d = Math.max(-40, Math.min(0, Number(db) || 0));
  if (d === duckDb) return;
  duckDb = d; duckListeners.forEach((f) => f(d));
}
export function onDuck(f: (db: number) => void) { duckListeners.add(f); return () => { duckListeners.delete(f); }; }
