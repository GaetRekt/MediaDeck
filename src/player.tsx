// The player: one <video> over the whole screen, hls.js for HLS (Piped's YouTube streams in MPEG-TS, Twitch, Kick,
// Jellyfin), Shaka for Invidious's DASH, the controller for everything.
// A: pause · left/right (D-pad; the stick only shows the player): 10 s · L1/R1: 1 min · X: options (quality, and for Jellyfin audio, subtitles, version) ·
// Y: skip the segment offered · B: back. Segments (SponsorBlock, the server's media segments) are skipped or offered;
// at the end what follows is chosen (next episode or suggestion, again, or stop). The options menu also has the speed
// (kept from one video to the next), the chapters and a sleep timer.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { GamepadButton, footerClasses } from '@decky/ui';
import { FaCheck, FaPause, FaPlay, FaRedo } from 'react-icons/fa';
import type HlsType from 'hls.js';
import { engines } from './engines';   // hls.js and Shaka, loaded at the first playback (players.ts)
import { Chapter, Segment, Settings, clock, freshManifest, keepVolume, onSettings, saveSettings, settings, throughRelay, wakeRelay, type Kept } from './api';
import { colon, plain, speedLabel, tr } from './i18n';
import { hourOf } from './steamClock';
import { Chat, ChatLook, ChatSource, chatWidth } from './chat';
import * as codecs from './codecs';
import { CX_WORDS, CxChip, CxIcon, cx, cxMix, cxPageWidth, useLook } from './ui/console';
import { get as sessionNow, getDuck, goesOn, onDuck, onPlayerPage, retake, setLegend, setPlaying, setRemote, setSleepFor, setStream, sleepFor, type Legend } from './session';
import { playerButton, playerLegend, type PlayerState } from './gestures';
import { RELAY_REFUSED, RETRY_MAX, audioLevel, effectiveVolume, retryDelay } from './background';
import { useGame } from './useGame';
import { mainWindow, steamClass } from './ui/steamInternals';
import { FitTitle } from './fitTitle';
import * as playQueue from './playQueue';
import { LOOK_ID, dur as motionDur, fs, miniStyle, type Corner, type MiniSize } from './look';
import { parseVtt, type Subtitle } from './subs';
import { clockOf, startingPoint } from './resume';
import { PLACE_EVERY_MS, REPORT_EVERY_MS, savePlace, telling } from './keeper';
import { isTrial } from './trial';
import { failure } from './notify';
import { levelCap, offeredHeights, pictureAsk, screenCap } from './screen';

export type Report = { start: (pos: number) => void; progress: (pos: number, paused: boolean) => void; stop: (pos: number) => void; end?: () => void };
export type Menu = { key: string; label: string; current: string; items: { value: string; label: string }[] };
export type Trickplay = { width: number; height: number; cols: number; rows: number; count: number; interval: number; sheet: (n: number) => string };
export type Reloaded = { manifest: string; report?: Report; menus?: Menu[]; trickplay?: Trickplay; subtitle?: Subtitle | null };
export type Source = { manifest: string; dash?: boolean; progressive?: boolean; subtitle?: Subtitle | null; title: string; sub?: string; live?: boolean; resumeKey?: string; segments?: Segment[];
  service?: 'youtube' | 'twitch' | 'kick' | 'jellyfin'; channel?: string;   // what plays, as told to the other plugins (nowplaying.ts)
  startAt?: number;                                         // a position the service keeps (Jellyfin), before the local one
  height?: number; menus?: Menu[];                          // a server that transcodes: its own options, applied by reload
  reload?: (key: string, value: string) => Promise<Reloaded>;
  report?: Report; trickplay?: Trickplay;
  chapters?: Chapter[]; chat?: ChatSource;
  h264Only?: boolean;                                       // Twitch and Kick: their streams only exist in H.264
  audioOnly?: boolean;                                      // A file of sound alone (YouTube without an instance, during a game)
  zap?: (dir: 1 | -1) => Promise<Source | null>;            // a live stream: the one before or after it in the row it came from (▲▼)
  next?: () => Promise<Source | null>; nextTitle?: () => Promise<string | null>; nextLabel?: string;
  queueId?: string;                                         // An item of the queue (queue.ts), by its video id
  thumb?: string;                                           // Its picture, for the other players of the console (MPRIS)
  decided?: boolean;                                        // where it starts was chosen already (a sheet's buttons, a move to or from a game)
  fromStart?: boolean;                                      // « Depuis le début » of a sheet: from 0 whatever place is kept (resume.ts)
  sheet?: string;                                           // The sheet it was played from when no resumeKey says it (« jf:<id> »)
  castId?: string;                                          // cast: started by a receiver (cast.ts), which is told what plays
  playId?: number;                                          // This playback among all (session.ts begin), wherever it plays
  trial?: boolean;                                          // A trial's playback (trial.ts): nothing kept, nothing to resume
  history?: Kept };                                         // Its entry of the History, written by the session once it knows it is no trial (session.ts)
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
// During a game the player stays in the page, out of sight (1 px, transparent, no event): never drawn over a game.
const HIDDEN: CSSProperties = { position: 'fixed', left: 0, top: 0, width: 1, height: 1, opacity: 0, overflow: 'hidden', pointerEvents: 'none', zIndex: -1 };
const LATE_MS = 1500;        // without a picture this long, « Chargement… »
const ARRIVING_MS = 700;     // Steam's legend is still the page before's while the player's page opens
const SLEEP = [0, 15, 30, 45, 60, 90, -1];   // minutes; -1: at the end of this video

const LABEL: Record<string, [string, string]> = { sponsor: ['sponsor', 'sponsor'], selfpromo: ['autopromotion', 'self-promotion'],
  interaction: ['rappel d’abonnement', 'subscribe reminder'], intro: ['intro', 'intro'], outro: ['générique de fin', 'end credits'],
  preview: ['aperçu', 'preview'], music_offtopic: ['passage sans musique', 'non-music part'], filler: ['digression', 'filler'],
  Intro: ['intro', 'intro'], Outro: ['générique de fin', 'end credits'], Recap: ['récapitulatif', 'recap'], Preview: ['aperçu', 'preview'],
  Commercial: ['publicité', 'commercial'] };
const segLabel = (c: string) => (LABEL[c] ? tr(LABEL[c][0], LABEL[c][1]) : c);
// Said when Steam's browser has no H.264 here (codecs.ts) and the stream has nothing else.
function noH264(source: Source) {
  if (source.h264Only) return tr('Cette console ne décode pas le H.264 dans Steam : Twitch et Kick ne peuvent pas être lus. YouTube passe en VP9.',
    'This console cannot decode H.264 in Steam: Twitch and Kick cannot be played. YouTube switches to VP9.');
  const base = tr('Cette console ne décode pas le H.264 dans Steam, et ce flux n’existe qu’en H.264.', 'This console cannot decode H.264 in Steam, and this stream only comes in H.264.');
  return source.resumeKey?.startsWith('yt:') ? `${base} ${tr('Invidious (onglet Paramètres) propose le VP9.', 'Invidious (Settings tab) offers VP9.')}` : base;
}

export function Player({ source, onClose, onNext, onMinimize, mini = false, audio = false, covered = false, bind, handoffAt, startPaused }: { source: Source; onClose: () => void; onNext?: (next: Source, follows?: boolean) => void;
  onMinimize?: () => void; mini?: boolean; audio?: boolean; covered?: boolean; handoffAt?: number; startPaused?: boolean;
  bind?: { activate?: () => void; cancel?: () => void; onButton?: (evt: any) => void } }) {
  const video = useRef<HTMLVideoElement>(null);
  const player = useRef<any>(null);
  const holdOnOpen = useRef(startPaused === true);
  const dashPlayer = useRef<any>(null);
  const [manifest, setManifest] = useState(source.manifest);
  const startOverride = useRef<number | null>(null);
  // A trial (trial.ts), read when it starts — a test mark taken away before the player is left keeps it one.
  // The session's answer (session.ts begin, `trial` true or false) is the one that counts; the test mark is read
  // here only for a source the session never saw. The Host makes a new player when that answer changes (host.tsx).
  const decided = typeof source.trial === 'boolean';
  const trial = useRef(decided ? !!source.trial : isTrial(source)).current;
  // This playback, as the barrier of the user's data reads it (userGate.ts): every write of this player — the place
  // kept, NovaHome's « Reprendre », what Jellyfin is told, what is taken from the queue — goes through it with `me`, and a
  // trial's is refused there. A playback the session gave as the user's stays theirs while a test mark is set elsewhere.
  const me = useRef({ ...source, trial }).current;
  const sourceRef = useRef(source);
  sourceRef.current = source;
  // A trial tells Jellyfin nothing (no position, no « Reprendre » on the server); its transcode still stops when it is left
  const told = (r?: Report): Report | undefined => telling(r, me);
  const report = useRef<Report | undefined>(told(source.report));
  const [menus, setMenus] = useState<Menu[] | undefined>(source.menus);
  const [trick, setTrick] = useState<Trickplay | undefined>(source.trickplay);
  // A text subtitle the server gives apart (WebVTT): read once, shown through the <video>'s own text track
  const [subtitle, setSubtitle] = useState<Subtitle | null>(source.subtitle || null);
  useEffect(() => { setSubtitle(source.subtitle || null); }, [source]);
  useEffect(() => {
    const v = video.current as any;
    if (!v || typeof v.addTextTrack !== 'function') return;
    const track: TextTrack = v.__mdSubs || (v.__mdSubs = v.addTextTrack('subtitles', 'MediaDeck', subtitle?.lang || ''));
    try { while (track.cues && track.cues.length) track.removeCue(track.cues[0]); } catch { /* nothing to clear */ }
    track.mode = 'disabled';
    if (!subtitle) return;
    let dead = false;
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 15000);
    fetch(subtitle.url, { signal: stop.signal })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((text) => {
        if (dead) return;
        const Cue = (globalThis as any).VTTCue;
        for (const c of parseVtt(text)) { try { track.addCue(new Cue(c.start, c.end, c.text)); } catch { /* one bad cue */ } }
        track.mode = 'showing';
      })
      .catch(() => { if (!dead) setNote(tr('Sous-titres indisponibles', 'Subtitles unavailable')); })
      .finally(() => clearTimeout(timer));
    return () => { dead = true; stop.abort(); clearTimeout(timer); };
  }, [subtitle?.url]);
  const [error, setError] = useState('');
  const errorRef = useRef('');
  errorRef.current = error;
  const [shown, setShown] = useState(true);
  const [now, setNow] = useState(0);
  const [dur, setDur] = useState(0);
  const [paused, setPaused] = useState(false);
  const [note, setNote] = useState('');
  const [quality, setQuality] = useState('auto');
  const dashGone = useRef<Promise<unknown>>(Promise.resolve());
  // The options menu: a list of groups (quality, audio, subtitles, version), or one group's choices.
  const [menu, setMenu] = useState<{ group: number | null; index: number } | null>(null);
  const [aim, setAim] = useState<number | null>(null);           // where a seek lands, while the picture shows it
  const [upNext, setUpNext] = useState<{ title: string; left: number; label?: string } | null>(null);
  const hideTimer = useRef<any>(0);
  const aimTimer = useRef<any>(0);
  const skipped = useRef(new Set<number>());
  const mode = useRef<'skip' | 'ask' | 'off'>('skip');
  const offered = useRef<Segment | null>(null);
  const [, redraw] = useState(0);   // the legend drawn again when the offer comes or goes
  // Where the picture was last: the <video> is already gone when the page closes, so the reports read this.
  const last = useRef({ at: 0, duration: 0 });
  // Where it was started from (the service was told so), null while it was not: a stop before the first picture says that
  // place, never 0 — the server would forget where the film was.
  const startedAt = useRef<number | null>(null);
  const prefs = useRef<Settings | null>(null);
  const [speed, setSpeed] = useState(1);
  const [chatOn, setChatOn] = useState(false);
  const [look, setLook] = useState<ChatLook>({ size: 'medium', bots: true });
  const zapping = useRef(false);
  const [after, setAfter] = useState<'next' | 'repeat' | 'stop'>('next');
  // kept by the session: the picture over a game goes on with it, and gives it back (session.ts sleepFor)
  const [sleep, setSleepState] = useState(() => sleepFor(source));
  const setSleep = (m: number) => setSleepState(setSleepFor(source, m));
  const sleepRef = useRef(0);
  sleepRef.current = sleep.minutes;
  // Settings › Appearance — the size of the text, the corner and size of the mini-player, followed at once
  const [view, setView] = useState<{ corner: Corner; size: MiniSize }>({ corner: 'top-right', size: 'm' });
  // the look of Settings › Appearance on the player's root too (its colours, its text size, its motion)
  const appearance = useLook(LOOK_ID, 'media');
  // MediaDeck's own volume (the quick access menu sets it, during a game too). times the level chosen for a
  // game while one runs (`game_volume`), times the drop while the game is loud (guards.ts); the quick access menu keeps
  // showing the volume chosen.
  const [volume, setVolume] = useState(100);
  const [gameLevel, setGameLevel] = useState(100);
  const inGame = useGame();
  const [duck, setDuckDb] = useState(getDuck());
  useEffect(() => onDuck(setDuckDb), []);
  const mix = useRef({ volume, inGame, gameLevel, duckDb: duck });
  mix.current = { volume, inGame, gameLevel, duckDb: duck };
  const level = () => effectiveVolume(mix.current.volume, mix.current);
  useEffect(() => { if (video.current) video.current.volume = level(); }, [volume, inGame, gameLevel, duck]);
  // A game runs — out of sight, the stream on its audio-only level when it has one, else its lightest one.
  const audioRef = useRef(audio);
  audioRef.current = audio;
  // A video started before, played again without a choice made: « Reprendre à 12:34 » or « Depuis le début »
  // (resume.ts). The stream waits, paused at the kept place, until the choice; nothing is told to the service before it.
  const [ask, setAsk] = useState<{ at: number; index: number } | null>(null);
  const asking = useRef(false);
  const askAt = useRef(0);             // The kept place offered, for a choice made without A (takeUp)
  const askedOnce = useRef(false);
  const miniRef = useRef(mini);
  miniRef.current = mini;
  const audioOnly = useRef(false);
  // Out of sight or without its controls, nothing drawn says where the video is: nothing is drawn again for it.
  const watched = useRef(true);
  /** The picture asked of the stream for the sound alone of a game, the mini-player or the full screen (screen.ts
   * pictureAsk). `switching`: the mini-player opened or closed while it plays — the change comes at the next segment
   * (hls.js nextLevel; Shaka keeps two seconds), never a flush of what is on screen. */
  const applyAudio = (switching = false) => {
    const on = audioRef.current, p: HlsType | null = player.current, sp = dashPlayer.current;
    if (p && p.levels?.length) {
      if (on) { const pick = audioLevel(p.levels as any); audioOnly.current = pick.audioOnly; if (pick.index >= 0) { p.currentLevel = pick.index; } }
      else { audioOnly.current = false; capLevels(p, true, switching); }
    } else if (sp) {
      try { dashAsk(sp, switching); } catch { /* left as it was */ }
      audioOnly.current = false;
    } else audioOnly.current = !!(on && source.audioOnly);
  };
  useEffect(() => { applyAudio(); }, [audio]);
  // The mini-player decodes 540 lines at most: its corner needs no more, and Steam scrolls under it.
  const miniSeen = useRef(mini);
  useEffect(() => { if (miniSeen.current !== mini && !audioRef.current) applyAudio(true); miniSeen.current = mini; }, [mini]);
  // The height chosen by hand (X › Qualité), kept across a stream built again, the sound alone of a game and the mini-player.
  const qualityRef = useRef(quality);
  qualityRef.current = quality;
  const wanted = () => pictureAsk({ setting: prefs.current?.quality, cap: screenCap(), mini: miniRef.current, audio: audioRef.current, hand: qualityRef.current });
  /** The level of `value`'s height this console decodes best (codecs.ts), -1 when the stream has none. */
  const levelFor = (p: HlsType, value: string) => p.levels.map((l, i) => ({ l, i })).filter((x) => x.l.height === Number(value))
    .sort((a, b) => codecs.rank(a.l.videoCodec || a.l.codecSet) - codecs.rank(b.l.videoCodec || b.l.codecSet) || b.l.bitrate - a.l.bitrate)[0]?.i ?? -1;
  /** hls.js never above the output's height (540 lines in the mini-player; the same codec family all along), and the
   * height chosen by hand taken again in full screen. `leave`: the audio-only level of a game is left — automatic again
   * when nothing was chosen. `smooth`: switched at the next segment (nextLevel) rather than at once (currentLevel). */
  const capLevels = (p: HlsType, leave = false, smooth = false) => {
    if (!p.levels?.length) return;
    if (source.menus) { if (leave && !smooth) p.currentLevel = -1; return; }   // Jellyfin: its server chooses (X › Qualité reloads)
    const isAvc = (l: any) => /avc1/.test(l.videoCodec || l.codecSet || '');
    const avc = codecs.h264() && p.levels.some(isAvc);
    const want = wanted();
    const top = levelCap(p.levels.map((l: any) => ({ height: l.height || 0, avc: isAvc(l) })), want.maxHeight, avc, miniRef.current);
    if (top !== null) p.autoLevelCapping = top;
    const chosen = want.hand === 'auto' ? -1 : levelFor(p, want.hand);
    const set = (n: number) => { if (smooth) p.nextLevel = n; else p.currentLevel = n; };
    if (chosen >= 0) set(chosen); else if (leave) set(-1);
  };
  /** Shaka's track of `value`'s height this console decodes best (codecs.ts: H.264 is not forced where it cannot be read). */
  const dashPick = (sp: any, value: string, safeMargin = 0) => {
    const best = sp.getVariantTracks().filter((x: any) => x.height === Number(value)).sort((a: any, b: any) => codecs.rank(a.videoCodec) - codecs.rank(b.videoCodec) || b.bandwidth - a.bandwidth)[0];
    if (best) sp.selectVariantTrack(best, true, safeMargin);
  };
  /** Shaka's ceiling and the hand's choice, as for hls.js: automatic under the ceiling, or the height chosen by hand. */
  const dashAsk = (sp: any, switching = false) => {
    const want = wanted();
    sp.configure({ abr: { enabled: want.hand === 'auto', restrictions: { maxHeight: want.maxHeight } } });
    if (want.hand !== 'auto') dashPick(sp, want.hand, switching ? 2 : 0);
  };
  useEffect(() => {
    const take = (s: Settings) => { setView({ corner: s.mini_corner || 'top-right', size: s.mini_size || 'm' }); setVolume(s.volume ?? 100); setGameLevel(s.game_volume || 100); autoReconnect.current = s.auto_reconnect !== false; };
    settings().then(take).catch(() => undefined);
    return onSettings(take);
  }, []);

  useEffect(() => { if (!mini) poke(); }, [mini]);
  const poke = () => { if (video.current && !source.live) setNow(video.current.currentTime); setShown(true); clearTimeout(hideTimer.current); hideTimer.current = setTimeout(() => setShown(false), 4000); };
  // A cut of the network or a fatal error once it played — the stream is built again after 1, 2, 4, 8, 16, 30 s
  // (background.ts retryDelay), from where it was (a video) or at the live edge (a live stream); « Reconnexion… (n/6) »
  // is said, then a clear error after the sixth. A stream that never played says its error at once, as before.
  const autoReconnect = useRef(true);
  const [attempt, setAttempt] = useState(0);
  const [retry, setRetry] = useState(0);
  const retryRef = useRef(0);
  retryRef.current = retry;
  const tries = useRef(0);
  const retryTimer = useRef<any>(0);
  const played = useRef(false);       // it played at least once: a later error is a cut
  const again = useRef(false);        // the stream is being built again: the service is not told a new start
  const okSince = useRef(0);
  useEffect(() => () => clearTimeout(retryTimer.current), []);
  const reconnectWords = (n: number) => `${tr('Reconnexion…', 'Reconnecting…')} (${n}/${RETRY_MAX})`;
  // A paused stream asks for nothing, and the local relay stops after a minute without a request: it is asked for when the
  // video plays on or moves after such a pause, so that the address the player holds answers (api.ts wakeRelay).
  const quietSince = useRef(Date.now());
  const address = useRef(manifest);
  address.current = manifest;
  /** The stream built again from `at` at the address `to` (the same one, or another). */
  const rebuild = (at: number, to: string) => {
    startOverride.current = !source.live && at > 1 ? at : null;
    again.current = true;
    if (to !== address.current) { setStream({ manifest: to }); setManifest(to); }
    setAttempt((x) => x + 1);
  };
  const gone = useRef(false);
  useEffect(() => () => { gone.current = true; }, []);
  const wake = () => {
    if (!throughRelay(address.current) || Date.now() - quietSince.current < 30000) return;
    quietSince.current = Date.now();
    const was = address.current;
    wakeRelay(was).then((to) => { if (!gone.current && to !== was && address.current === was) rebuild(video.current?.currentTime || last.current.at, to); }).catch(() => undefined);
  };
  /** A fatal error: tried again, or said (`fallback` when reconnection is off or the stream never played). `stale`: the
   * service refuses the address (a YouTube one lives a few hours) — another one is asked for, `fallback` said without one. */
  const recover = (fallback: string, stale = false) => {
    if (!played.current || !autoReconnect.current) { setError(fallback); return; }
    if (retryTimer.current) return;                                     // a try is already on its way
    if (tries.current >= RETRY_MAX) {
      setRetry(0);
      setError(tr(`Connexion perdue : toujours rien après ${RETRY_MAX} essais. Le réseau de la console est à vérifier, puis la lecture à relancer.`,
        `Connection lost: still nothing after ${RETRY_MAX} tries. Check the console’s network, then play it again.`));
      return;
    }
    const n = ++tries.current, at = video.current?.currentTime || last.current.at;
    okSince.current = 0; setRetry(n);   // said on the picture as long as it lasts, not in a passing note
    retryTimer.current = setTimeout(() => {
      const was = address.current;
      const on = (to: string) => { if (!gone.current && retryTimer.current) { retryTimer.current = 0; rebuild(at, to); } };
      if (stale) {
        freshManifest(source).catch(() => '').then((to) => { if (to && to !== was) on(to); else if (!gone.current && retryTimer.current) { retryTimer.current = 0; setRetry(0); setError(fallback); } });
      } else if (throughRelay(was)) void wakeRelay(was).catch(() => was).then(on);
      else on(was);
    }, retryDelay(n) * 1000);
  };
  const say = (text: string) => { setNote(text); setTimeout(() => setNote((n) => (n === text ? '' : n)), 3500); };
  /** The choice made — from where it was, or from the start; the service is told the start only now. */
  const settle = (fromStart: boolean) => {
    if (!asking.current) return;
    asking.current = false; setAsk(null);
    const v = video.current;
    if (v && fromStart) { v.currentTime = 0; skipped.current.clear(); }
    if (v?.paused) v.play().catch(() => setPaused(true));
    startedAt.current = fromStart ? 0 : v?.currentTime || 0;
    report.current?.start(startedAt.current);
    poke();
  };
  // The offer left without A — out of sight (B, the Steam button, a game that starts), or played from elsewhere (the
  // quick access menu, MPRIS, a phone) — is taken up like A on « Reprendre à … » (session.ts retake): it goes on as it is only
  // while it matches the test mark now, otherwise it starts again from the kept place with a new answer.
  const takeUp = () => { if (!asking.current) return; if (retake(true, Math.max(0, askAt.current - 3))) return; settle(false); };
  // Out of sight (a game started, B, the quick access menu's « Lire »): it goes on from where it was.
  useEffect(() => { if ((mini || audio) && asking.current) takeUp(); }, [mini, audio]);

  useEffect(() => {
    let dead = false;
    (async () => {
      const s = await settings();
      prefs.current = s; mode.current = s.sponsorblock.mode;
      setLook({ size: s.chat_size || 'large', bots: s.chat_bots !== false, place: s.chat_place || 'side' });
      if (source.chat) setChatOn(!!s.live_chat);
      if (!source.live) { setSpeed(s.speed || 1); setAfter(s.after || 'next'); }
      // Jellyfin's position is the server's, YouTube's the one kept here (resume.ts); asked once, full screen only
      const first = startOverride.current === null && !again.current && !askedOnce.current;
      const transferred = first && handoffAt !== undefined;
      const point = transferred ? { at: handoffAt, ask: false }
        : first ? startingPoint(source, s.resume, s.resume_mode || 'ask') : { at: 0, ask: false };
      const start = startOverride.current ?? (again.current ? 0 : point.at);   // A live stream built again starts at its edge
      if (first) askedOnce.current = true;
      if (point.ask && !miniRef.current && !audioRef.current) { asking.current = true; askAt.current = point.at; setAsk({ at: point.at, index: 0 }); }
      const back = !transferred && startOverride.current === null ? 3 : 0;
      const seek = start > (transferred ? 0 : 10) ? start - back : undefined;
      const begin = () => { if (dead) return; if (video.current) video.current.volume = level(); if (video.current && !source.live) video.current.playbackRate = s.speed || 1;
        if (asking.current) { setPaused(true); poke(); return; }   // It waits for « Reprendre » or « Depuis le début »
        // A paused handoff (picture over a game, sound alone, mini-player) stays paused; Jellyfin is told the session, then the pause.
        if (holdOnOpen.current) { holdOnOpen.current = false; setPaused(true); report.current?.start(start); report.current?.progress(start, true); }
        else { video.current?.play().catch(() => setPaused(true)); if (!again.current) report.current?.start(start); }
        if (startedAt.current === null) startedAt.current = start;
        poke(); again.current = false; startOverride.current = null; };
      // Twitch and Kick exist only in H.264: without it here, said at once rather than an endless wait.
      if (source.h264Only && !codecs.h264()) { if (!dead) setError(noH264(source)); return; }
      if (source.progressive) {                   // YouTube without an instance, when it gives no HLS: one file, audio and video
        const v = video.current!;
        v.src = manifest;
        v.addEventListener('loadedmetadata', () => { if (!dead && seek !== undefined) v.currentTime = seek; begin(); }, { once: true });
        // From the second try, another address: the file's own may be over (a long pause)
        v.addEventListener('error', () => { if (!dead) recover(tr('Lecture impossible : YouTube a refusé le fichier.', 'Cannot play: YouTube refused the file.'), tries.current === 1 && /^yt:/.test(source.resumeKey || '')); }, { once: true });
        return;
      }
      // The engines come with the first playback (dist/players.js), kept for the next ones
      let Hls: Awaited<ReturnType<typeof engines>>['Hls'], shaka: any;
      try { ({ Hls, shaka } = await engines()); }
      catch { if (!dead) recover(tr('Lecture impossible : le lecteur vidéo ne s’est pas chargé.', 'Cannot play: the video player did not load.')); return; }
      if (dead) return;
      if (source.dash) {                          // Invidious: DASH through Shaka, up to the chosen height
        shaka.polyfill.installAll();
        await dashGone.current;                   // the former Shaka player (a stream built again) has let the <video> go
        if (dead) return;
        const sp = new shaka.Player();
        dashPlayer.current = sp;
        await sp.attach(video.current!);
        // H.264 first when this console decodes it (the cheapest), else VP9, then AV1: chosen from what Steam's browser says.
        // Never above the output's height, 540 lines in the mini-player, 144 for the sound alone of a game (wanted).
        sp.configure({ abr: { restrictions: { maxHeight: wanted().maxHeight } }, streaming: { bufferingGoal: 30, rebufferingGoal: 2 },
          preferredVideo: codecs.preferred().map((codec) => ({ label: '', role: '', language: '', codec, hdrLevel: '', layout: '' })) });
        // A critical error is a cut (tried again); Shaka retries the others itself.
        sp.addEventListener('error', (e: any) => { if (!dead && (e.detail?.severity ?? 2) === 2) recover(`${tr('Lecture impossible', 'Cannot play')} (${e.detail?.code ?? '?'})`); });
        try { await sp.load(manifest, seek); }
        catch (e: any) { if (!dead) { if (e?.code === 1001 && !played.current) setError(tr('Le service réserve cette vidéo : elle ne se lit pas ici.', 'The service restricts this video: it cannot play here.')); else recover(`${tr('Lecture impossible', 'Cannot play')} (${e?.code ?? '?'})`); } return; }
        // The height chosen by hand before a stream built again, taken again (full screen only)
        try { dashAsk(sp); } catch { /* left automatic */ }
        begin();
        return;
      }
      const p = new Hls({ maxBufferLength: source.live ? 12 : 30, maxMaxBufferLength: 60, capLevelToPlayerSize: false,
                          startPosition: seek ?? -1, liveSyncDurationCount: 3, backBufferLength: 10 });
      player.current = p;
      (globalThis as any).MediaDeckPlaying = p;   // diagnostics while something plays
      p.on(Hls.Events.MANIFEST_PARSED, () => {
        // Same codec family all along (H.264 first when this console decodes it: the cheapest), up to the chosen height.
        const levels = p.levels.map((l, i) => ({ i, h: l.height || 0, avc: /avc1/.test(l.videoCodec || l.codecSet || '') }));
        const avc = codecs.h264() && levels.some((l) => l.avc);
        // YouTube's HLS (without an instance) lists H.264 and VP9 side by side, sorted by bitrate. Capping by
        // index would leave the VP9 levels in, and hls.js would stay on VP9 720p under an H.264 1080p cap. The other
        // family is removed, highest first.
        if (avc && !source.menus) for (const l of [...levels].reverse()) if (!l.avc) p.removeLevel(l.i);
        // Never above the output's height, and the height chosen by hand before a stream built again taken again
        // (capLevels); started, or still playing, during a game: its audio-only level
        applyAudio();
        begin();
      });
      let retries = 0, recoveries = 0, recoveredAt = 0, manifestTries = 0;
      p.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal) return;
        const code = (d.response as any)?.code;
        // The master playlist itself failed before any picture: startLoad() never asks for it again (no level is known yet),
        // so the picture would stay black for good. A live stream that is over (404, 410) is said at once; otherwise the
        // playlist is asked for again three times (1, 2, 4 s), then said.
        const noManifest = !played.current && /^manifest(LoadError|LoadTimeOut|ParsingError)$/.test(String(d.details || ''));
        if (noManifest && source.live && (code === 404 || code === 410)) {
          p.stopLoad();
          if (!dead) setError(tr('Ce direct est terminé.', 'This stream has ended.'));
          return;
        }
        if (code === RELAY_REFUSED) {   // refused here, on the console: not the service's doing
          const words = tr('Lecture impossible : la console ne reconnaît pas l’adresse de cette vidéo. Le service, lui, n’a rien refusé.',
            'Cannot play: the console does not recognize this video’s address. The service itself refused nothing.');
          p.stopLoad();
          // It played until now (a pause of a day, the plugin reloaded): its playlist is asked for again, once
          if (!dead) { if (played.current && tries.current === 0) recover(words); else setError(words); }
          return;
        }
        if (code === 403 || code === 401 || code === 410) {   // the service refuses it: said, never retried in a loop
          const words = source.live ? tr('Ce direct n’est pas accessible sans compte.', 'This stream needs an account.')
            : tr('Le service réserve cette vidéo (abonnés ou compte) : elle ne se lit pas ici.', 'The service restricts this video (subscribers or account): it cannot play here.');
          p.stopLoad();
          // It played until now: its address is over, another one is asked for once (never in a loop). A live stream that
          // played for hours (its access token expired) is built again once from its master playlist: the relay asks for a
          // new token at each one; refused again, it is said.
          if (!dead) { if (played.current && tries.current === 0 && (source.live || /^yt:/.test(source.resumeKey || ''))) recover(words, !source.live); else setError(words); }
          return;
        }
        if (noManifest) {
          if (manifestTries < 3) { const n = ++manifestTries; setTimeout(() => { if (!dead) p.loadSource(manifest); }, retryDelay(n) * 1000); }
          else if (!dead) { p.stopLoad(); setError(tr('Lecture impossible : le flux ne répond pas.', 'Cannot play: the stream does not answer.')); }
          return;
        }
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR && !played.current && retries++ < 6) p.startLoad();   // never played yet: as before
        else if (d.type === Hls.ErrorTypes.NETWORK_ERROR) { if (!dead) { p.stopLoad(); recover(tr('Le flux ne répond plus.', 'The stream stopped answering.')); } }
        else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) {
          // Twice recoverMediaError, then once with the audio codec swapped, then said. Without a limit a codec
          // this console lacks (H.264 without VA-API) kept hls.js retrying for ever, and nothing was ever said.
          const at = video.current?.currentTime || 0;
          if (at > recoveredAt + 10) recoveries = 0;      // it played a while since: a new trouble, not the same one
          recoveredAt = at;
          const codec = /codec/i.test(String(d.details || ''));   // manifestIncompatibleCodecsError, bufferAddCodecError…
          if (!codec && recoveries < 2) { recoveries++; p.recoverMediaError(); }
          else if (!codec && recoveries === 2) { recoveries++; p.swapAudioCodec(); p.recoverMediaError(); }
          else {
            p.stopLoad();
            const words = !codecs.h264() ? noH264(source) : `${tr('Lecture impossible : ce format vidéo ne se décode pas ici.', 'Cannot play: this video format cannot be decoded here.')} (${d.details})`;
            if (!dead) { if (codec) setError(words); else recover(words); }   // a codec missing here never comes back by itself
          }
        }
        else if (!dead) { p.stopLoad(); recover(`${tr('Lecture impossible', 'Cannot play')} (${d.details})`); }
      });
      p.loadSource(manifest);
      p.attachMedia(video.current!);
      // Nothing decoded after 20 s and no H.264 here: the stream is surely H.264, said rather than left on a black screen.
      if (!codecs.h264()) setTimeout(() => { if (!dead && video.current && video.current.readyState === 0) { p.stopLoad(); setError(noH264(source)); } }, 20000);
      // With H.264 too: still nothing decoded after a minute (the playlist retried, its segments never came), said rather
      // than left on a black screen without a word. A minute, not 20 s: a server that transcodes can be slow to start.
      else setTimeout(() => { if (!dead && !played.current && !errorRef.current && video.current && video.current.readyState === 0) { p.stopLoad(); setError(tr('Lecture impossible : le flux ne répond pas.', 'Cannot play: the stream does not answer.')); } }, 60000);
    })();
    return () => { dead = true; player.current?.destroy(); player.current = null; (globalThis as any).MediaDeckPlaying = null;
      // Shaka's destroy() ends later (it waits for its appends, then empties the <video>): the next player attaches after it
      const sp = dashPlayer.current; dashPlayer.current = null;
      if (sp) dashGone.current = Promise.resolve().then(() => sp.destroy()).catch(() => undefined);
      if (source.progressive && video.current) { video.current.removeAttribute('src'); video.current.load(); } };
  }, [manifest, attempt]);

  // No picture yet, or none any more (the stream opens, or fills up again): said once it lasts. A slow start was a black
  // screen at 0:00 with nothing to tell it from a failure.
  const [late, setLate] = useState(false);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    let timer: any = 0;
    const wait = () => { clearTimeout(timer); timer = setTimeout(() => setLate(true), LATE_MS); };
    const here = () => { clearTimeout(timer); setLate(false); };
    const waits = ['waiting', 'emptied'], shows = ['playing', 'canplay', 'ended'];
    wait();
    for (const n of waits) v.addEventListener(n, wait);
    for (const n of shows) v.addEventListener(n, here);
    return () => { clearTimeout(timer); for (const n of waits) v.removeEventListener(n, wait); for (const n of shows) v.removeEventListener(n, here); };
  }, []);

  // Whether it really plays, for the screen kept on (guards.ts); and a stream that plays again after a cut.
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const sync = () => setPlaying(!v.paused && !v.ended);
    const ok = () => {
      played.current = true;
      wake();
      if (tries.current && okSince.current === 0) { setRetry(0); say(tr('Reconnecté', 'Reconnected')); }
      okSince.current = Date.now(); sync();
    };
    const chosen = () => { wake(); if (asking.current) takeUp(); };   // Played from elsewhere (quick access menu, MPRIS); taken up
    const resting = () => { quietSince.current = Date.now(); };
    v.addEventListener('playing', ok); v.addEventListener('play', chosen); v.addEventListener('pause', resting); v.addEventListener('seeking', wake);
    for (const e of ['play', 'pause', 'ended']) v.addEventListener(e, sync);
    return () => { v.removeEventListener('playing', ok); v.removeEventListener('play', chosen); v.removeEventListener('pause', resting); v.removeEventListener('seeking', wake); for (const e of ['play', 'pause', 'ended']) v.removeEventListener(e, sync); setPlaying(false); };
  }, []);
  useEffect(() => { if (error) { clearTimeout(retryTimer.current); retryTimer.current = 0; setPlaying(false); } }, [error]);
  // The sound alone (a game runs, nothing on screen) — a failure would go unseen: one notification, as an error
  useEffect(() => { if (error && audio) failure(plain(source.title), error); }, [error]);

  // While the player is open, notifications wait (notify.tsx).
  useEffect(() => { const g = globalThis as any; g.MediaDeckPlayerOpen = (g.MediaDeckPlayerOpen || 0) + 1; return () => { g.MediaDeckPlayerOpen = Math.max(0, g.MediaDeckPlayerOpen - 1); }; }, []);

  // On leaving: the position is kept here (and given to the service that keeps one).
  useEffect(() => () => {
    clearTimeout(hideTimer.current); clearTimeout(aimTimer.current);
    // The picture over a game takes this playback up (keeper.ts): the service is told where it is, not that it stopped
    if (goesOn(sourceRef.current)) {
      if (asking.current || startedAt.current === null) return;
      const { at, duration } = last.current;
      if (at > 0) { report.current?.progress(at, !!sessionNow()?.startPaused); savePlace(source, me, at, duration); }
      return;
    }
    // Closed before choosing — nothing was played: the service is not told a stop, the kept place stays
    if (asking.current || (startedAt.current === null && last.current.at === 0)) { report.current?.end?.(); return; }
    const { at, duration } = last.current, pos = at || startedAt.current || 0;
    if (!source.live) report.current?.stop(pos); else report.current?.end?.();
    // The place (the 200 latest, resume.ts) and NovaHome's « Reprendre » (recent.ts); a trial's is refused by the barrier
    savePlace(source, me, pos, duration, true);
  }, []);

  // The place is kept every 15 s while it plays, not only on leaving — the video's sheet then says where it
  // is (a cut, a restart of Steam, a sheet opened while the mini-player runs).
  useEffect(() => {
    if (!source.resumeKey || source.live) return;   // A trial's tick is refused by the barrier (userGate.ts)
    let saved = -1;
    const id = setInterval(() => {
      const v = video.current;
      if (!v || v.paused || asking.current) return;
      const { at: pos, duration } = last.current;
      if (duration <= 60 || Math.abs(pos - saved) < 5) return;
      saved = pos;
      savePlace(source, me, pos, duration);
    }, PLACE_EVERY_MS);
    return () => clearInterval(id);
  }, []);

  // Every ten seconds while something plays, the service that keeps a position is told (nothing otherwise).
  useEffect(() => {
    if (!source.report || source.live) return;
    const id = setInterval(() => { const v = video.current; if (v && !asking.current) report.current?.progress(v.currentTime, v.paused); }, REPORT_EVERY_MS);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const tick = () => {
      if ((watched.current || v.paused) && !source.live) setNow(v.currentTime);   // paused, the controls show: at the right second
      setDur(Number.isFinite(v.duration) ? v.duration : 0); setPaused(v.paused);
      if (tries.current && !retryTimer.current && !v.paused && okSince.current && Date.now() - okSince.current > 10000) tries.current = 0;   // a new cut starts over
      if (v.currentTime > 0) last.current = { at: v.currentTime, duration: Number.isFinite(v.duration) ? v.duration : 0 };
      const passed = offered.current;
      if (passed && (v.currentTime >= passed.end || v.currentTime < passed.start)) {   // X skips it while it plays, never later
        offered.current = null;
        redraw((n) => n + 1);
      }
      for (const seg of source.segments || []) {
        if (mode.current === 'ask' && v.currentTime < seg.start) skipped.current.delete(seg.start);   // gone back before it: offered again
        if (v.currentTime >= seg.start && v.currentTime < seg.end - 0.5 && !skipped.current.has(seg.start)) {
          skipped.current.add(seg.start);
          if (mode.current === 'skip') { v.currentTime = seg.end; say(`${tr('Passé', 'Skipped')}${colon}${segLabel(seg.category)}`); }
          else { offered.current = seg; redraw((n) => n + 1); say(`${segLabel(seg.category)} — ${tr('X pour passer', 'X to skip')}`); }
        }
      }
    };
    const ended = async () => {
      const what = source.live ? 'stop' : (prefs.current?.after || 'next');
      if (sleepRef.current === -1) return onClose();
      // A trial (trial.ts) that reaches its end with nothing to follow ends its session — never a player left
      // waiting in a corner, nor a trial that loops
      if (what === 'repeat') { if (trial) return onClose(); skipped.current.clear(); offered.current = null; v.currentTime = 0; void v.play(); return; }
      // The queue goes first, whatever « À la fin » says for the suggestions (it was filled to be played).
      // Never for a trial — the user's queue is not offered, let alone started, at a trial's end (userGate.ts)
      const queued = source.live ? null : playQueue.upcomingFor(me);
      if (queued && onNext) { setUpNext({ title: queued.title, left: 10, label: tr('Dans la file', 'From the queue') }); return; }
      if (what === 'stop' || !source.next || !onNext) { if (trial) onClose(); return; }
      const title = await source.nextTitle?.().catch(() => null);
      if (title) setUpNext({ title, left: 10 });
      else if (trial) onClose();
    };
    v.addEventListener('timeupdate', tick);
    v.addEventListener('pause', tick); v.addEventListener('play', tick); v.addEventListener('ended', ended);
    return () => { v.removeEventListener('timeupdate', tick); v.removeEventListener('pause', tick); v.removeEventListener('play', tick); v.removeEventListener('ended', ended); };
  }, [source.segments]);

  // The next episode starts by itself ten seconds after the end (A at once, B back to the sheet).
  // `follows` — « À suivre » (its countdown, or A on it) follows by itself and takes a trial's mark; the quick access
  // menu's « Suivant » (the remote) is asked for (session.ts begin)
  const goNext = async (follows = false) => {
    setUpNext(null);
    // The queue is taken for whoever's turn it is (userGate.ts): what follows by itself for this playback (`me`), a
    // « Suivant » asked for for whoever asks it now (no playback: refused while a trial plays or the test mark is set)
    const by = follows ? me : undefined;
    try { const n = playQueue.upcomingFor(by) ? await playQueue.advance(audioRef.current, by) : source.next ? await source.next() : null; if (n) onNext!(n, follows); else onClose(); } catch (e: any) { say(String(e?.message || e)); }
  };
  useEffect(() => {
    if (!upNext) return;
    if (upNext.left <= 0) { void goNext(true); return; }
    const id = setTimeout(() => setUpNext((u) => (u ? { ...u, left: u.left - 1 } : u)), 1000);
    return () => clearTimeout(id);
  }, [upNext]);

  // The sleep timer: the player closes at the time chosen (or at the end of this video).
  useEffect(() => {
    if (sleep.minutes <= 0) return;
    const id = setInterval(() => { if (Date.now() >= sleep.at) { video.current?.pause(); onClose(); } }, 5000);
    return () => clearInterval(id);
  }, [sleep]);
  const chapters = source.chapters || [];
  const chapterAt = (t: number) => { let c: Chapter | null = null; for (const x of chapters) if (x.start <= t) c = x; return c; };

  const seek = (d: number) => {
    const v = video.current; if (!v || source.live) return;
    v.currentTime = Math.max(0, Math.min((v.duration || 0) - 1, v.currentTime + d));
    setAim(v.currentTime); clearTimeout(aimTimer.current); aimTimer.current = setTimeout(() => setAim(null), 1500);
  };
  // What the quick access menu can do (session.ts Remote), read from the <video> when the menu asks.
  const goNextRef = useRef(goNext);
  goNextRef.current = goNext;
  useEffect(() => {
    setRemote({
      state: () => {
        const v = video.current;
        return { now: v?.currentTime || 0, duration: v && Number.isFinite(v.duration) ? v.duration : 0, paused: v ? v.paused : true, live: !!source.live,
          speed: v?.playbackRate || 1, volume: mix.current.volume, hasNext: !!((source.next || playQueue.upcomingFor(undefined)) && onNext), audioOnly: audioOnly.current || !!source.audioOnly,
          sleep: sleepRef.current, retry: retryRef.current, failed: !!errorRef.current };
      },
      toggle: () => { const v = video.current; if (!v) return; if (v.paused) void v.play().catch(() => undefined); else v.pause(); },
      seek: (d: number) => { const v = video.current; if (!v || source.live) return; v.currentTime = Math.max(0, Math.min((v.duration || 0) - 1, v.currentTime + d)); },
      next: () => { if ((source.next || playQueue.upcomingFor(undefined)) && onNext) void goNextRef.current(false); },
      speed: (x: number) => { if (source.live) return; setSpeed(x); if (video.current) video.current.playbackRate = x; void saveSettings({ speed: x }); if (prefs.current) prefs.current.speed = x; },
      volume: (percent: number) => { const n = Math.max(0, Math.min(100, Math.round(percent))); setVolume(n); keepVolume(n); },
      sleep: (m: number) => setSleep(m),
    });
    return () => setRemote(null);
  }, [source]);

  // Groups of the options menu: the server's own (Jellyfin), or the qualities the stream offers.
  const groups = (): Menu[] => {
    let base: Menu[] = menus || [];
    if (!menus?.length) {
      const p: HlsType | null = player.current;
      const tracks: any[] = dashPlayer.current?.getVariantTracks?.() || [];
      // The heights the stream offers up to the output's (1440p and 2160p cost the processor four times 1080p here)
      const heights = offeredHeights([...(p?.levels || []).map((l) => l.height), ...tracks.map((x) => x.height)], screenCap());
      base = heights.length > 1 || !source.live ? [{ key: 'quality', label: tr('Qualité', 'Quality'), current: quality, items: ['auto', ...heights.map(String)].map((q) => ({ value: q, label: qualityLabel(q) })) }] : [];
    }
    const extra: Menu[] = [];
    if (chapters.length) {
      const here = chapterAt(video.current?.currentTime || 0);
      extra.push({ key: 'chapter', label: tr('Chapitres', 'Chapters'), current: here ? String(here.start) : '',
        items: chapters.map((c) => ({ value: String(c.start), label: `${clock(c.start) || '0:00'}  ${c.title}` })) });
    }
    if (!source.live) {
      extra.push({ key: 'speed', label: tr('Vitesse', 'Speed'), current: String(speed), items: SPEEDS.map((x) => ({ value: String(x), label: x === 1 ? tr('Normale', 'Normal') : speedLabel(x) })) });
      extra.push({ key: 'after', label: tr('À la fin', 'At the end'), current: after, items: [
        { value: 'next', label: source.next ? (source.nextLabel || tr('Lire la suite', 'Play next')) : tr('Lire la suite', 'Play next') },
        { value: 'repeat', label: tr('Recommencer', 'Play again') }, { value: 'stop', label: tr('S’arrêter', 'Stop') }] });
    }
    if (source.chat) {   // The chat and where it shows, from the player itself
      extra.push({ key: 'chat', label: tr('Chat', 'Chat'), current: chatOn ? (look.place || 'side') : 'off', items: [
        { value: 'off', label: tr('Masqué', 'Hidden') }, { value: 'side', label: tr('À côté de l’image', 'Beside the picture') },
        { value: 'right', label: tr('Sur l’image, à droite', 'Over the picture, right') }, { value: 'left', label: tr('Sur l’image, à gauche', 'Over the picture, left') }] });
    }
    extra.push({ key: 'sleep', label: tr('Arrêt programmé', 'Sleep timer'), current: String(sleep.minutes), items: SLEEP.filter((m) => m !== -1 || !source.live)
      .map((m) => ({ value: String(m), label: m === 0 ? tr('Désactivé', 'Off') : m === -1 ? tr('À la fin de la vidéo', 'At the end of the video') : `${m} min` })) });
    return [...base, ...extra];
  };
  const openMenu = () => {
    const g = groups();
    if (g.length === 1) return setMenu({ group: 0, index: Math.max(0, g[0].items.findIndex((x) => x.value === g[0].current)) });
    setMenu({ group: null, index: 0 });
  };
  const choose = async (group: Menu, value: string) => {
    setMenu(null);
    const label = group.items.find((x) => x.value === value)?.label || value;
    const v0 = video.current;
    if (group.key === 'chapter') { if (v0) v0.currentTime = Number(value); return say(label.replace(/^\S+\s+/, '')); }
    if (group.key === 'speed') { const x = Number(value); setSpeed(x); if (v0) v0.playbackRate = x; void saveSettings({ speed: x }); if (prefs.current) prefs.current.speed = x; return say(`${group.label}${colon}${label}`); }
    if (group.key === 'after') { const x = value as any; setAfter(x); void saveSettings({ after: x }); if (prefs.current) prefs.current.after = x; return say(`${group.label}${colon}${label}`); }
    if (group.key === 'chat') {
      if (value === 'off') { setChatOn(false); void saveSettings({ live_chat: false }); }
      else { const place = value as any; setChatOn(true); setLook((l: any) => ({ ...l, place })); void saveSettings({ live_chat: true, chat_place: place }); }
      return say(`${group.label}${colon}${label}`);
    }
    if (group.key === 'sleep') { setSleep(Number(value)); return say(`${group.label}${colon}${label}`); }
    if (source.reload && group.key !== 'quality') {   // the server transcodes again, from where we are
      const v = video.current; startOverride.current = v ? v.currentTime : 0;
      try {
        const r = await source.reload(group.key, value);
        report.current?.end?.();
        setStream({ manifest: r.manifest, menus: r.menus, trickplay: r.trickplay, subtitle: r.subtitle || null, ...(r.report ? { report: r.report } : {}) });
        report.current = told(r.report) || report.current; setMenus(r.menus); setTrick(r.trickplay); setSubtitle(r.subtitle || null); setManifest(r.manifest);
        say(`${group.label}${colon}${label}`);
      } catch (e: any) { startOverride.current = null; say(`${tr('Changement impossible', 'Could not change it')} (${String(e?.message || e)})`); }
      return;
    }
    setQuality(value);
    qualityRef.current = value;
    const sp = dashPlayer.current;
    if (sp) {
      if (value === 'auto') sp.configure({ abr: { enabled: true } });
      else { sp.configure({ abr: { enabled: false } }); dashPick(sp, value); }
      say(`${tr('Qualité', 'Quality')}${colon}${label}`); return;
    }
    const p: HlsType | null = player.current; if (!p) return;
    if (value === 'auto') p.currentLevel = -1;
    else { const best = levelFor(p, value); if (best >= 0) p.currentLevel = best; }
    say(`${tr('Qualité', 'Quality')}${colon}${label}`);
  };
  const activate = () => {
    poke();
    // A on the offer « Reprendre à … » / « Depuis le début » is asked for too: when the session no longer matches the
    // Test mark it starts again where the choice says (the kept place, a few seconds back as below, or 0), the answer
    // given again (session.ts retake); nothing played yet, so the old player leaves nothing behind.
    if (ask) { if (retake(true, ask.index === 1 ? 0 : Math.max(0, ask.at - 3))) return; return settle(ask.index === 1); }
    if (upNext) return void goNext(true);
    if (menu) {
      const g = groups();
      if (menu.group === null) { const gr = g[menu.index]; return setMenu({ group: menu.index, index: Math.max(0, gr.items.findIndex((x) => x.value === gr.current)) }); }
      const gr = g[menu.group]; return void choose(gr, gr.items[menu.index].value);
    }
    const v = video.current; if (!v) return;
    if (v.paused && retake(true)) return;   // A on a pause takes the session up again at someone's asking (session.ts)
    v.paused ? v.play() : v.pause();
  };
  const cancel = () => {
    if (ask) return onClose();                          // nothing played yet: B leaves it
    if (upNext) { setUpNext(null); if (trial) onClose(); return; }   // B on « À suivre » ends a trial
    if (menu) return setMenu(menu.group !== null && groups().length > 1 ? { group: null, index: menu.group } : null);
    if (onMinimize && !error) return onMinimize();   // B: the picture goes to a corner and keeps playing
    onClose();
  };
  // « Options », or the one group of the menu and its choice (« Qualité · 1080p (HD) »).
  const optionsWords = (g = groups()) => { return g.length > 1 ? tr('Options', 'Options') : `${g[0].label} · ${g[0].items.find((x) => x.value === g[0].current)?.label || qualityLabel(g[0].current)}`; };
  // What the buttons mean now (gestures.ts): read at the press and for the legend.
  const gestureState = (g?: Menu[]): PlayerState => ({ ask: !!ask, upNext: !!upNext, menu: !!menu, error: !!error, paused, offered: !!offered.current,
    chat: !!source.chat, minimize: !!onMinimize, optionsHint: optionsWords(g) });
  // B is left to onCancelButton alone: closing here too unmounted the player before Steam saw the handler, and Steam
  // then went back out of MediaDeck as well.
  const onButton = (evt: any) => {
    poke();
    const v = video.current; if (!v) return;
    const b = evt.detail.button;
    // Y stops, ≡ the options, X the context — the same in every state of the player (gestures.ts)
    const act = playerButton(gestureState(), b);
    if (act === 'stop') return onClose();
    if (act === 'options') return openMenu();
    if (act === 'close-options') return setMenu(null);
    if (act === 'context') {
      if (offered.current) { v.currentTime = offered.current.end; offered.current = null; }
      else if (source.chat) {   // The places in turn: hidden → beside → over, right → over, left → hidden
        const order = ['off', 'side', 'right', 'left'] as const;
        const now = chatOn ? (look.place || 'side') : 'off';
        const next = order[(order.indexOf(now as any) + 1) % order.length];
        if (next === 'off') { setChatOn(false); void saveSettings({ live_chat: false }); }
        else { setChatOn(true); setLook((l: any) => ({ ...l, place: next })); void saveSettings({ live_chat: true, chat_place: next }); }
        say(`${tr('Chat', 'Chat')}${colon}${({ off: tr('masqué', 'hidden'), side: tr('à côté de l’image', 'beside the picture'), right: tr('sur l’image, à droite', 'over the picture, right'), left: tr('sur l’image, à gauche', 'over the picture, left') } as any)[next]}`);
      }
      return;
    }
    if (ask) {
      if (b === GamepadButton.DIR_UP) setAsk({ ...ask, index: 0 });
      if (b === GamepadButton.DIR_DOWN) setAsk({ ...ask, index: 1 });
      return;
    }
    if (menu) {
      const g = groups(), size = menu.group === null ? g.length : g[menu.group].items.length;
      if (b === GamepadButton.DIR_UP) setMenu({ ...menu, index: Math.max(0, menu.index - 1) });
      if (b === GamepadButton.DIR_DOWN) setMenu({ ...menu, index: Math.min(size - 1, menu.index + 1) });
      return;
    }
    switch (b) {
      case GamepadButton.DIR_LEFT: if (!stickLeaning()) seek(-10); break;   // the stick only shows the player
      case GamepadButton.DIR_RIGHT: if (!stickLeaning()) seek(10); break;
      case GamepadButton.BUMPER_LEFT: seek(-60); break;
      case GamepadButton.BUMPER_RIGHT: seek(60); break;
      case GamepadButton.DIR_UP: case GamepadButton.DIR_DOWN:
        // Zapping: the live stream before or after this one in the row it was opened from, like a TV's channels.
        // With the D-pad only. Steam sends the same « up/down » for the left stick; a stick that was leaning a
        // moment ago only shows the player again (the user's wish), it does not change the channel.
        if (stickLeaning()) break;
        if (source.live && source.zap && onNext && !zapping.current) {
          zapping.current = true; say(tr('Chaîne suivante…', 'Next channel…'));
          source.zap(b === GamepadButton.DIR_UP ? -1 : 1).then((n) => { if (n) onNext(n); else say(tr('Aucun autre direct dans cette rangée.', 'No other live stream in this row.')); })
            .catch((e) => say(String(e?.message || e))).finally(() => { zapping.current = false; });
        }
        break;
    }
  };
  if (bind) { bind.activate = activate; bind.cancel = cancel; bind.onButton = onButton; }
  const g = groups();
  const chapter = chapterAt(now);
  const open = menu && (menu.group === null ? { title: tr('Options', 'Options'), rows: g.map((x) => ({ label: x.label, right: x.items.find((i) => i.value === x.current)?.label || '' })) }
    : { title: g[menu.group].label, rows: g[menu.group].items.map((x) => ({ label: x.label, right: x.value === g[menu.group!].current ? <FaCheck aria-label={tr('Choix actuel', 'Current choice')} style={{ color: cx.accent }} /> : null as any })) });
  const visible = (shown || paused) && !error;
  watched.current = !audio && (mini || visible);
  // The buttons are told to Steam's legend at the bottom (the player page shows it), never written in the picture.
  const legend: Legend = playerLegend(gestureState(g));
  const legendKey = JSON.stringify(legend);
  useEffect(() => { if (!mini) setLegend(legend); }, [legendKey, mini]);
  // Full screen opens at once, its page a moment later: until then Steam's bar at the bottom still says the buttons of the
  // page before (« Agrandir la lecture » under a black picture). It waits for the player's own words.
  const [arrived, setArrived] = useState(onPlayerPage);
  const arriving = !mini && !arrived;
  useEffect(() => { if (mini) { setArrived(false); return; } const id = setTimeout(() => setArrived(true), ARRIVING_MS); return () => clearTimeout(id); }, [mini]);
  // Steam's own bars stay over the player (its button legend at the bottom hid the controls at 800 px high):
  // measured each time the controls show, and kept clear.
  const box = useRef<HTMLDivElement>(null);
  const [bars, setBars] = useState({ top: 0, bottom: 40 });
  useEffect(() => {
    const el = box.current; if (mini || !el) return;
    const measure = () => setBars((b) => { const n = steamBars(el); return n.top === b.top && n.bottom === b.bottom ? b : n; });
    measure();
    const win = el.ownerDocument.defaultView;
    win?.addEventListener('resize', measure);
    return () => win?.removeEventListener('resize', measure);
  }, [mini, visible]);

  // Read on a TV from 2 m: every text of the full-screen player at 18 px or more (at 100 %),
  // weights 500–600, one accent (--cx-accent) for the progress, the choice in place and the edge of every card over the
  // picture (the note, the options, « À suivre », the resume offer, the reconnection); 4 px steps; nothing moves but
  // opacity and transform.
  const card: CSSProperties = { position: 'absolute', background: cxMix(cx.ink, 94), color: cx.text, borderRadius: 16, boxShadow: `inset 4px 0 0 ${cx.accent}, 0 12px 40px ${cxMix(cx.shade, 50)}` };
  const choiceRow = (on: boolean): CSSProperties => ({ padding: '12px 24px 12px 28px', fontSize: fs(20), display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 24,
    background: on ? cx.surfaceFocus : 'transparent', color: on ? cx.accent : cx.text, fontWeight: on ? 600 : 500 });
  const reconnecting = !!retry && !error;
  const loading = late && !error && !reconnecting && !paused && !ask && !upNext;
  return (
    <div ref={box} style={{ ...(audio ? HIDDEN : mini ? { ...miniStyle(view.corner, view.size), opacity: covered ? 0 : 1, transition: `opacity ${motionDur(200)} ease` } : { position: 'fixed', inset: 0, zIndex: 7000, background: cx.shade, cursor: visible ? 'default' : 'none' }), ...appearance.vars }}>
      {!mini && arriving ? <style>{quiet(0)}</style> : !mini && !(visible || menu || upNext || ask) && <style>{quiet()}</style>}
      <style>{`video::cue{color:${cx.text};background:${cxMix(cx.shade, 62)};text-shadow:0 1px 3px ${cx.shade};}`}</style>
      <video ref={video} style={{ width: !mini && chatOn && source.chat && (look.place || 'side') === 'side' ? `calc(100% - ${chatWidth(look.size)}px)` : '100%', height: '100%', objectFit: 'contain', background: cx.shade }} />
      {mini && !audio && <MiniBar source={source} now={now} dur={dur} paused={paused} note={error ? tr('Lecture interrompue', 'Playback stopped') : retry ? reconnectWords(retry) : ''} />}
      {!mini && <>
      {chatOn && source.chat && !error && <Chat source={source.chat} look={look} lift={24 + Math.max(0, bars.bottom - 40)} />}
      {error && <div className="md-player-error" role="alert" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', padding: 48 }}>
        <div style={{ ...card, position: 'static', maxWidth: cxPageWidth('reading'), padding: '28px 36px', fontSize: fs(24), lineHeight: 1.45, textAlign: 'left' }}>{error}</div></div>}
      {/* A reconnection is said on the picture for as long as it lasts (it was a note gone after 3.5 s) */}
      {reconnecting && <div className="md-player-retry" role="status" style={{ ...card, left: '50%', top: '50%', transform: 'translate(-50%,-50%)', padding: '24px 32px', minWidth: 420, zIndex: 3 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: fs(26), fontWeight: 600 }}><CxIcon tone="busy" />{tr('Reconnexion…', 'Reconnecting…')}</div>
        <div style={{ fontSize: fs(18), color: SOFT, marginTop: 8, fontVariantNumeric: 'tabular-nums' }}>
          {tr(`Essai ${retry} sur ${RETRY_MAX}`, `Attempt ${retry} of ${RETRY_MAX}`)} · {source.live ? tr('reprend au direct', 'back at the live edge') : tr('reprend où elle était', 'back where it was')}</div>
      </div>}
      {loading && <div className="md-player-loading" role="status" style={{ ...card, left: '50%', top: '50%', transform: 'translate(-50%,-50%)', padding: '20px 28px', zIndex: 1,
        display: 'flex', alignItems: 'center', gap: 12, fontSize: fs(22), fontWeight: 600 }}><CxIcon tone="busy" />{tr('Chargement…', 'Loading…')}</div>}
      {note && <div className="md-player-note" style={{ ...card, top: 124 + bars.top, right: 48, zIndex: 2, padding: '12px 20px 12px 24px', borderRadius: 12, fontSize: fs(20) }}>{note}</div>}
      {/* « Reprendre à 12:34 » or « Depuis le début », where the options open (bottom right) */}
      {ask && <div className="md-player-resume" style={{ ...card, right: 48, bottom: 132 + bars.bottom, zIndex: 3, minWidth: 420, padding: '8px 0 12px' }}>
        <div style={{ padding: '12px 24px 8px 28px', fontSize: fs(18), color: SOFT }}>{tr('Déjà commencée', 'Already started')}</div>
        {dur > 0 && <div style={{ margin: '0 24px 12px 28px', height: 4, borderRadius: 2, background: cxMix(cx.text, 20) }}>
          <div style={{ width: `${Math.min(100, (ask.at / dur) * 100)}%`, height: '100%', borderRadius: 2, background: cx.accent }} /></div>}
        {[[tr(`Reprendre à ${clockOf(ask.at)}`, `Resume at ${clockOf(ask.at)}`), <FaPlay key="p" />], [tr('Depuis le début', 'From the start'), <FaRedo key="r" />]].map(([label, icon], i) =>
          <div key={i} style={choiceRow(i === ask.index)}><span style={{ display: 'flex', alignItems: 'center', gap: 12 }}><span style={{ display: 'grid', width: 20, fontSize: fs(18) }}>{icon}</span>{label}</span></div>)}
      </div>}
      {open && <div className="md-player-menu" style={{ ...card, right: 48, bottom: 132 + bars.bottom, zIndex: 2, padding: '8px 0', minWidth: 420, maxHeight: '70vh', overflowY: 'auto', scrollbarWidth: 'none' }}>
        <div style={{ padding: '12px 24px 8px 28px', fontSize: fs(18), color: SOFT }}>{open.title}</div>
        {open.rows.map((r, i) => <div key={i} ref={(el) => { if (el && i === menu!.index) el.scrollIntoView({ block: 'nearest' }); }} style={choiceRow(i === menu!.index)}>
          <span>{r.label}</span><span style={{ color: i === menu!.index ? cx.text : SOFT, fontWeight: 500 }}>{r.right}</span></div>)}
      </div>}
      {upNext && <div className="md-player-next" style={{ ...card, right: 48, bottom: 132 + bars.bottom, zIndex: 3, padding: '20px 28px', minWidth: 420, maxWidth: 640 }}>
        <div style={{ fontSize: fs(18), color: SOFT, fontVariantNumeric: 'tabular-nums' }}>{upNext.label || source.nextLabel || tr('Épisode suivant', 'Next episode')} · {upNext.left} s</div>
        <div style={{ fontSize: fs(22), fontWeight: 600, marginTop: 8, lineHeight: 1.3 }}>{plain(upNext.title)}</div>
      </div>}
      {/* In pause, what A does (▶), and the word — two bars said « pause » while A plays */}
      {paused && !error && !menu && !upNext && !ask && !reconnecting && <div className="md-player-paused" style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%,-50%)',
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, color: cx.text, textShadow: SHADOW }}>
        <div style={{ width: 112, height: 112, borderRadius: '50%', background: cxMix(cx.ink, 60), display: 'grid', placeItems: 'center' }}>
          <FaPlay size={40} style={{ marginLeft: 8 }} /></div>
        <div style={{ fontSize: fs(18), fontWeight: 600 }}>{tr('En pause', 'Paused')}</div></div>}
      {visible && <>
        <div className="md-player-top" style={{ position: 'absolute', left: 0, right: 0, top: 0, padding: `${28 + bars.top}px 48px 96px`, background: `linear-gradient(${cxMix(cx.shade, 88)} 0%, ${cxMix(cx.shade, 55)} 45%, transparent 100%)`, color: cx.text, textShadow: SHADOW,
          display: 'flex', alignItems: 'flex-start', gap: 32 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* The whole title, on two lines and smaller when it is long (fitTitle.tsx), never « … » */}
            <FitTitle text={plain(source.title)} base={30} lines={2} lineHeight={1.25} style={{ fontWeight: 600 }} />
            {source.sub && <div style={{ fontSize: fs(20), color: SOFT, marginTop: 4, ...CX_WORDS }}>{plain(source.sub)}</div>}
          </div>
          <div style={{ textAlign: 'right', flex: '0 0 auto', fontVariantNumeric: 'tabular-nums' }}>
            <div style={{ fontSize: fs(26), fontWeight: 500 }}>{wall(0)}</div>
            {!source.live && dur > 0 && <div style={{ fontSize: fs(18), color: SOFT, marginTop: 4 }}>{tr('fin à', 'ends at')} {wall((dur - now) / (speed || 1))}{speed !== 1 ? ` · ${speedLabel(speed)}` : ''}</div>}
            {sleep.minutes !== 0 && <div style={{ fontSize: fs(18), color: cx.accent, marginTop: 4 }}>{sleep.minutes === -1 ? tr('arrêt à la fin', 'stops at the end') : `${tr('arrêt dans', 'stops in')} ${Math.max(1, Math.ceil((sleep.at - Date.now()) / 60000))} min`}</div>}
          </div>
        </div>
        <div className="md-player-bottom" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: `104px 48px ${28 + bars.bottom}px`, background: `linear-gradient(transparent 0%, ${cxMix(cx.shade, 60)} 50%, ${cxMix(cx.shade, 90)} 100%)`, color: cx.text, textShadow: SHADOW }}>
          {chapter && !source.live && <div style={{ fontSize: fs(20), color: cx.text, fontWeight: 600, marginBottom: 12 }}>{chapter.title}</div>}
          {source.live ? <CxChip fill={cx.live} style={{ fontSize: fs(18), padding: '4px 12px', textShadow: 'none' }}>{tr('En direct', 'Live')}</CxChip> : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 20, fontSize: fs(20), fontVariantNumeric: 'tabular-nums' }}>
              <span>{clock(now) || '0:00'}</span>
              <div className="md-player-track" style={{ flex: 1, height: 8, background: cxMix(cx.text, 22), borderRadius: 4, position: 'relative' }}>
                {dur > 0 && chapters.slice(1).map((c) => <div key={'c' + c.start} style={{ position: 'absolute', left: `${(c.start / dur) * 100}%`, top: -2, bottom: -2, width: 4, background: cxMix(cx.shade, 75), zIndex: 1 }} />)}
                {(source.segments || []).map((s) => dur ? <div key={s.start} style={{ position: 'absolute', left: `${(s.start / dur) * 100}%`, width: `${((s.end - s.start) / dur) * 100}%`, top: 0, bottom: 0, background: cxMix(cx.warn, 85) }} /> : null)}
                <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: dur ? `${(now / dur) * 100}%` : 0, background: cx.accent, borderRadius: 4 }} />
                {dur > 0 && <div style={{ position: 'absolute', left: `${(now / dur) * 100}%`, top: '50%', width: 20, height: 20, borderRadius: '50%', background: cx.text, transform: 'translate(-50%,-50%)', boxShadow: `0 0 0 4px ${cxMix(cx.accent, 45)}` }} />}
                {aim !== null && trick && dur > 0 && <Thumb trick={trick} at={aim} left={`${(aim / dur) * 100}%`} />}
              </div>
              <span style={{ color: SOFT }}>-{clock(Math.max(0, dur - now)) || '0:00'}</span>
            </div>
          )}
          {/* Only what Steam's legend cannot show (the D-pad, the shoulder buttons); A, B, X, Y and ≡ are in it */}
          {(!source.live || source.zap) && <div style={{ display: 'flex', gap: 24, marginTop: 16, fontSize: fs(18), color: SOFT, flexWrap: 'wrap', alignItems: 'center' }}>
            {!source.live && <Hint k="◀ ▶" text="10 s" />}
            {/* Steam's own pictures of the shoulder buttons (the theme's PlayStation option swaps them by itself) */}
            {!source.live && <Hint glyphs={['xbox_lb', 'xbox_rb']} text="1 min" />}
            {/* the orange part of the bar, said in words: what it is and what happens to it */}
            {!source.live && !!source.segments?.length && <CxChip style={{ background: cxMix(cx.warn, 85), color: cx.ink, fontSize: fs(18), padding: '4px 12px', textShadow: 'none' }}>
              {segmentWords(source.service === 'youtube', mode.current)}</CxChip>}
            {source.live && source.zap && <Hint k="▲▼" text={tr('Chaîne', 'Channel')} />}
          </div>}
        </div>
      </>}
      </>}
    </div>
  );
}

// The picture in a corner while the controller is elsewhere (the corner and size chosen, look.ts miniStyle).
// The text over the picture: light, a little shadow, a softer line for what is second.
const SHADOW = `0 1px 4px ${cxMix(cx.shade, 70)}`, SOFT = cxMix(cx.text, 80);
function MiniBar({ source, now, dur, paused, note }: { source: Source; now: number; dur: number; paused: boolean; note?: string }) {
  return <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: '26px 14px 10px', background: `linear-gradient(transparent, ${cxMix(cx.shade, 85)})`, color: cx.text }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: fs(16), fontWeight: 600 }}>
      {source.live && <CxChip fill={cx.live}>{tr('En direct', 'Live')}</CxChip>}
      {/* The pause said by an icon, as every state of the charter, not by a mark written in the text */}
      {paused && <FaPause aria-label={tr('En pause', 'Paused')} style={{ color: cx.accent, flex: '0 0 auto', width: 14, height: 14 }} />}
      <FitTitle text={plain(source.title)} base={16} lines={2} lineHeight={1.25} style={{ flex: '1 1 auto', minWidth: 0 }} />
    </div>
    {note && <div style={{ fontSize: fs(16), fontWeight: 600, color: cx.accent, marginTop: 4 }}>{note}</div>}
    {!source.live && dur > 0 && <div style={{ height: 3, background: cxMix(cx.text, 25), borderRadius: 2, marginTop: 7 }}>
      <div style={{ width: `${(now / dur) * 100}%`, height: '100%', background: cx.accent, borderRadius: 2 }} /></div>}
  </div>;
}

const qualityLabel = (q: string) => q === 'auto' ? tr('Automatique', 'Automatic') : `${q}p${Number(q) >= 2160 ? ' (4K)' : Number(q) >= 1440 ? ' (QHD)' : Number(q) >= 1080 ? ' (HD)' : ''}`;
const wall = (inSeconds: number) => hourOf(Date.now() + inSeconds * 1000);
// The orange parts of the bar: YouTube's sponsors (SponsorBlock), Jellyfin's intro and credits; skipped, or offered with X.
function segmentWords(youtube: boolean, mode: string) {
  const what = youtube ? tr('Sponsor', 'Sponsor') : tr('Intro et générique', 'Intro and credits');
  const how = mode === 'skip' ? (youtube ? tr('sauté', 'skipped') : tr('sautés', 'skipped')) : mode === 'ask' ? (youtube ? tr('proposé (X)', 'offered (X)') : tr('proposés (X)', 'offered (X)')) : tr('signalé', 'marked');
  return `${what}${colon}${how}`;
}
function Hint({ k, glyphs, text }: { k?: string; glyphs?: string[]; text: string }) {
  if (glyphs) return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
    {glyphs.map((g) => <img key={g} src={`/steaminputglyphs/${g}.svg`} alt="" style={{ height: 28, width: 'auto', display: 'block' }} />)}{text}</span>;
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
    <span style={{ minWidth: 32, height: 32, padding: '0 8px', borderRadius: 8, background: cxMix(cx.text, 16), boxShadow: `inset 0 -2px 0 ${cxMix(cx.shade, 30)}`, color: cx.text, fontSize: fs(18), fontWeight: 600,
      display: 'inline-grid', placeItems: 'center', boxSizing: 'border-box', textShadow: 'none' }}>{k}</span>{text}</span>;
}
// Whether the left stick leans (beyond 0.3), read once at the press, from the browser's own view of the controllers:
// Steam's events do not tell the stick from the D-pad. Read at the press instead of every 50 ms while the
// player was full screen (20 wake-ups a second while the processor decodes the video).
function stickLeaning(): boolean {
  try {
    for (const g of navigator.getGamepads?.() || []) if (g && (Math.abs(g.axes[0] || 0) > 0.3 || Math.abs(g.axes[1] || 0) > 0.3)) return true;
  } catch { /* no gamepad view: every press counts as the D-pad */ }
  return false;
}
// One trickplay tile: the sheet holding it, moved so that only that tile shows.
function Thumb({ trick, at, left }: { trick: Trickplay; at: number; left: string }) {
  const n = Math.min(trick.count - 1, Math.floor((at * 1000) / trick.interval)), per = trick.cols * trick.rows, k = n % per;
  const w = 288, h = Math.round((w * trick.height) / trick.width), sx = w / trick.width;
  return <div style={{ position: 'absolute', left, bottom: 22, transform: 'translateX(-50%)', width: w, height: h, borderRadius: 8, border: `2px solid ${cx.text}`,
    boxShadow: `0 8px 24px ${cxMix(cx.shade, 60)}`, backgroundColor: cx.shade, backgroundImage: `url("${trick.sheet(Math.floor(n / per))}")`,
    backgroundSize: `${trick.cols * w}px ${trick.rows * trick.height * sx}px`, backgroundPosition: `-${(k % trick.cols) * w}px -${Math.floor(k / trick.cols) * h}px` }} />;
}
// How much of the screen Steam's own bars cover over the player: its button legend at the bottom (about 40 px at 800 px
// high, more on a bigger screen) and whatever sits over the top edge. What lies at each edge is looked at, and Steam's
// footer by its class; 40 px are kept at the bottom when nothing is found.
// Steam's class of its footer on both clients: Decky's table first, else the shared
// steamInternals.steamClass (the old client's table, else the known hashes drawn in the document).
function footerClass(doc?: Document): string {
  let c = '';
  try { c = (footerClasses as any)?.BasicFooter || ''; } catch { c = ''; }
  if (typeof c === 'string' && /^[\w-]+$/.test(c)) return c;
  let d: any = doc;
  try { if (!d) { const w = mainWindow(); d = (w?.BrowserWindow || w?.m_BrowserWindow)?.document; } } catch { d = undefined; }
  return d ? steamClass('footer_BasicFooter', d) : '';   // never looked for in a document without Steam's footer
}
function steamBars(root: HTMLElement) {
  const doc = root.ownerDocument, win = doc.defaultView || window, W = win.innerWidth, H = win.innerHeight;
  const over = (y: number, top: boolean) => {
    let edge = 0;
    try {
      for (let el = doc.elementFromPoint(W / 2, y) as HTMLElement | null; el && el !== doc.body && el !== doc.documentElement && !root.contains(el); el = el.parentElement) {
        const r = el.getBoundingClientRect();
        if (r.height > H / 4) break;                  // the page around the bar, not the bar
        edge = Math.max(edge, top ? r.bottom : H - r.top);
      }
    } catch { /* nothing measured */ }
    return edge;
  };
  let bottom = over(H - 2, false);
  try {
    const fc = footerClass(doc);
    const f = fc ? doc.querySelector(`.${fc}`) as HTMLElement | null : null;
    const r = f?.getBoundingClientRect();
    if (r && r.height > 0 && r.height < H / 4 && r.bottom >= H - 2) bottom = Math.max(bottom, H - r.top);
  } catch { /* kept as measured */ }
  return { top: Math.min(120, Math.round(over(2, true))), bottom: Math.min(120, Math.max(40, Math.round(bottom))) };
}
// While nothing is shown over the picture, Steam's own button legend at the bottom goes away too (any button brings
// both back).
const quiet = (ms = 400) => { const fc = footerClass(); return fc ? `.${fc}{opacity:0 !important;transition:opacity ${ms ? motionDur(ms) : '0s'};}` : ''; };
