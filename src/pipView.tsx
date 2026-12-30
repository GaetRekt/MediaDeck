// The picture in a corner while a game runs. Gamescope draws one external
// overlay only, and Steam's performance overlay (mangoapp) keeps it for itself: a window of our own never shows over a
// game. Steam's main window can, as it does for its notifications — the way the plugin « decky-pip » did it: a BrowserView
// of that window, with Steam asked to keep its layer composed over the game (UI composition « Notification »). The view
// loads a small page from MediaDeck's local relay (pip_page.py: 127.0.0.1, token, hls.js from the plugin's own package);
// the quick access menu drives it through the relay (pip_command), and reads where it is (pip_state) once a second, only
// while the picture shows. The view never takes the focus: the game keeps the controller.
// The picture moves aside to a free corner while the quick access menu (right), the main menu
// (left) or the on-screen keyboard (bottom) is open, and comes back after (setting `pip_avoid`, on by default): Steam's
// main window says which is open (background.ts menusOpen). Steam tells no event when its side menus or its keyboard
// open (MenuStore has no subscription a plugin can use), so it is read twice a second (MENUS_EVERY_MS), and only while the
// picture is really there, shown, and asked to move aside (it was four times a second from the start). Its volume
// is the one chosen times the level during a game and the drop while the game is loud (`gain`); at the end, the queue
// goes first; a cut is tried again by the page itself (pip_page.py), and told here (`retry`). Given up (`failed`): the
// picture goes away with the playback, and it is said once — never a black rectangle left over the game.
// Its place is kept and Jellyfin told as in the player (keeper.ts), from the position the page gives: every 15 s and 10 s,
// and when it stops or ends — or only where it is when the mini-player takes it back.
import { useEffect, useRef, useState } from 'react';
import { callable } from '@decky/api';
import type { Source } from './player';
import * as session from './session';
import { keepVolume, onSettings, saveSettings, settings, wakeRelay, type Settings } from './api';
import { PLACE_EVERY_MS, REPORT_EVERY_MS, hasBegun, savePlace, telling } from './keeper';
import { MENUS_EVERY_MS, avoidRect, effectiveVolume, menusOpen, menusWatched, pipRect, type PipGeometry, type Rect } from './background';
import * as playQueue from './playQueue';
import { mainWindow, steamClass, useComposition } from './ui/steamInternals';
import { failure } from './notify';
import { plain, tr } from './i18n';

const pipOpen = callable<[string, string, number, number, boolean, boolean, number, boolean, number], { ok: boolean; url?: string; error?: string }>('pip_open');
const pipCommand = callable<[string, number?], { ok: boolean }>('pip_command');
const pipState = callable<[], { ok: boolean; now?: number; duration?: number; paused?: boolean; volume?: number; speed?: number; ended?: boolean; retry?: number; failed?: boolean }>('pip_state');
const pipClose = callable<[], { ok: boolean }>('pip_close');

// Steam's main window kept composed over a game (UI composition « Notification »), on both clients: the window's
// CompositionStateStore (Add/RemoveMinimumCompositionStateRequest, the same in the old and the new client), Steam's former
// hook only as a fallback (steamInternals.useComposition).
const NOTIFICATION = 1;   // EUIComposition.Notification

/** The last position the picture told (kept when it closes: the mini-player starts again from there). */
let lastAt = 0;
export const pipPosition = () => lastAt;

/** What follows does not load, and nothing on the game shows it: said. */
const notOpened = (x: any): null => { failure(tr('Vidéo suivante', 'Next video'), String(x?.message || x), tr('Lecture impossible', 'Cannot play')); return null; };

// Where Steam shows its notifications: its class on both clients (the old client's table, else the known hashes drawn).
function toastRect(doc: Document | undefined): Rect | undefined {
  try {
    if (!doc) return;
    const toastClass = steamClass('gamepadtoasts_GamepadToastPlaceholder', doc);
    if (!toastClass) return;
    const r = doc.getElementsByClassName(toastClass)[0]?.getBoundingClientRect();
    if (r?.width && r.height) return { x: r.x, y: r.y, width: r.width, height: r.height };
  } catch { /* Older Steam clients may use a different notification view. */ }
}

export function PipView({ source, at, hidden = false, startPaused = false }: { source: Source; at: number; hidden?: boolean; startPaused?: boolean }) {
  useComposition(NOTIFICATION, 'MediaDeck.pip');
  const view = useRef<any>(null);
  const known = useRef({ now: at, duration: 0, paused: startPaused, volume: 100, speed: 1, retry: 0, failed: false });
  const sleepAt = useRef(0);
  const stopAtEnd = useRef(false);   // the sleep timer « at the end of this video »
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  // Its rectangle from Settings › Lecture (corner, shift, width), set again whenever the quick access menu moves it, and
  // moved aside while a menu or the keyboard is open.
  const geometry = useRef<PipGeometry | undefined>(undefined);
  const avoid = useRef(true);
  const [avoiding, setAvoiding] = useState(true);   // the same, for the look at the menus (it runs only while it is on)
  const [ready, setReady] = useState(false);        // the view exists (pip_open answered, the BrowserView made)
  const placed = useRef('');
  const place = (g?: PipGeometry) => {
    if (g) geometry.current = g;
    const b = view.current?.b, win = mainWindow(), bw = win?.BrowserWindow || win?.m_BrowserWindow || null;
    if (!b) return;
    // SetBounds takes the main window's CSS pixels (1500 × 844 on a 1080p TV, not 1920 × 1080): a picture
    // scaled by devicePixelRatio would run off the right edge. decky-pip used the same CSS measures.
    const screen = { width: bw?.innerWidth || 1280, height: bw?.innerHeight || 800 };
    const home = pipRect(geometry.current, { ...screen, scale: 1 });
    const r = avoid.current ? avoidRect(home, screen, menusOpen(win), toastRect(bw?.document)) : home;
    const key = `${r.x},${r.y},${r.width},${r.height}`;
    if (key === placed.current) return;
    try { b.SetBounds(r.x, r.y, r.width, r.height); placed.current = key; } catch { /* the view keeps its place */ }
  };
  // The level during a game and the drop while the game is loud, given to the page as a factor of its volume.
  const [gameLevel, setGameLevel] = useState(100);
  const [duck, setDuckDb] = useState(session.getDuck());
  const gain = effectiveVolume(100, { inGame: true, gameLevel, duckDb: duck });
  useEffect(() => session.onDuck(setDuckDb), []);
  useEffect(() => { if (view.current) void pipCommand('gain', gain).catch(() => undefined); }, [gain]);
  useEffect(() => onSettings((x: Settings) => { avoid.current = x.pip_avoid !== false; setAvoiding(avoid.current); setGameLevel(x.game_volume || 100); placed.current = ''; place(x.pip); }), []);
  useEffect(() => { try { view.current?.b?.SetVisible?.(!hidden); } catch { /* as it was */ } }, [hidden]);
  // While the picture shows and moves aside: Steam's menus and keyboard looked at twice a second (cheap reads of its own
  // state). Hidden, not there yet, or « pip_avoid » off: no timer at all; its place is set again when it comes back.
  useEffect(() => {
    if (!menusWatched({ ready, hidden, avoid: avoiding })) return;
    place();
    const menus = setInterval(() => place(), MENUS_EVERY_MS);
    return () => clearInterval(menus);
  }, [hidden, ready, avoiding]);
  useEffect(() => {
    let dead = false, timer: any = 0, sleeper: any = 0, finishing = false;
    lastAt = at;
    const report = telling(source.report, source);
    let last = { at, duration: 0 }, paused = startPaused, saved = -1, savedAt = Date.now(), toldAt = 0;
    /** One look at the picture that really plays (`now` > 0): the service and the place, each at its pace. */
    const follow = (st: { now?: number; duration?: number; paused?: boolean }) => {
      if (!(Number(st.now) > 0)) return;
      last = { at: st.now!, duration: st.duration || last.duration }; paused = !!st.paused;
      if (source.live) return;
      const t = Date.now();
      if (report && !hasBegun(source.report)) { report.start(last.at); toldAt = t; }
      else if (report && t - toldAt >= REPORT_EVERY_MS) { report.progress(last.at, paused); toldAt = t; }
      if (!paused && t - savedAt >= PLACE_EVERY_MS && last.duration > 60 && Math.abs(last.at - saved) >= 5) { savedAt = t; saved = last.at; savePlace(source, source, last.at, last.duration); }
    };
    known.current = { now: at, duration: 0, paused: startPaused, volume: 100, speed: 1, retry: 0, failed: false };
    // The sleep timer set in the player (or before, over the game) goes on: the same time, not started again nor lost
    const sleepOn = (kept: session.Sleep) => {
      clearTimeout(sleeper);
      stopAtEnd.current = kept.minutes === -1;
      sleepAt.current = kept.minutes > 0 ? kept.at : 0;
      if (kept.minutes > 0) sleeper = setTimeout(() => session.stop(), Math.max(0, kept.at - Date.now()));
    };
    sleepOn(session.sleepFor(source));
    (async () => {
      const s = await settings().catch(() => null);
      const kind = source.progressive ? 'file' : 'hls';
      if (s) { avoid.current = s.pip_avoid !== false; setAvoiding(avoid.current); geometry.current = s.pip; }
      const address = await wakeRelay(source.manifest).catch(() => source.manifest);   // paused for a while: the relay may rest
      // the speed chosen in the player (kept in the settings), never for a live stream
      const r = await pipOpen(address, kind, at, s?.volume ?? 100, false, !!source.live,
        effectiveVolume(100, { inGame: true, gameLevel: s?.game_volume || 100, duckDb: session.getDuck() }), startPaused,
        source.live ? 1 : s?.speed || 1).catch(() => null);
      const win = mainWindow();
      if (dead || !r?.ok || !r.url || !win?.CreateBrowserView) { if (!dead) session.background(at); return; }   // no picture possible: the sound alone
      const v = win.CreateBrowserView('mediadeck-pip');
      const b = v?.GetBrowser?.() || v;
      view.current = { v, b };
      placed.current = ''; place(s?.pip);
      try { b.SetFocus?.(false); } catch { /* the game keeps the controller */ }
      try { v.LoadURL ? v.LoadURL(r.url) : b.LoadURL(r.url); } catch { session.background(at); return; }
      try { b.SetVisible(!hiddenRef.current); } catch { /* shown by default */ }
      setReady(true);
      // Where the picture is, once a second while it shows (for the quick access menu and the mini-player afterwards).
      timer = setInterval(async () => {
        const st = await pipState().catch(() => null);
        if (dead || !st?.ok) return;
        known.current = { now: st.now || 0, duration: st.duration || 0, paused: !!st.paused, volume: st.volume ?? 100, speed: st.speed || 1,
          retry: st.retry || 0, failed: !!st.failed };
        session.setPlaying(!st.paused && !st.ended && !st.failed);
        if (st.now) lastAt = st.now;
        follow(st);
        if (st.failed && !finishing) {
          finishing = true;
          failure(plain(source.title), Number(st.now) > 0 ? tr('La connexion est perdue.', 'The connection is lost.')
            : tr('Le flux ne répond pas.', 'The stream does not answer.'));
          session.stop();                // the view goes with it (the cleanup below), its place kept
          return;
        }
        if (st.ended && !finishing) {
          finishing = true;              // once: the page says « ended » every second until the next one is there
          // The queue first, then the suggestion when « À la fin » says so; the next one starts from its beginning
          // (switchTo: `at` 0), in the picture again.
          const pref = await settings().then((x) => x.after).catch(() => 'next');
          // A trial's picture never reaches the user's queue (playQueue.upcomingFor, userGate.ts)
          const n = stopAtEnd.current ? null : playQueue.upcomingFor(source) ? await playQueue.advance(false, source).catch(notOpened)
            : pref === 'next' && source.next ? await source.next().catch(() => null) : null;
          if (dead) return;
          if (n) session.switchTo(n, true); else session.stop();   // It follows by itself (session.ts begin)
        }
      }, 1000);
    })();
    session.setRemote({
      state: () => ({ ...known.current, live: !!source.live, hasNext: !!(source.next || playQueue.upcomingFor(undefined)), audioOnly: false,
        sleep: stopAtEnd.current ? -1 : sleepAt.current ? Math.max(1, Math.ceil((sleepAt.current - Date.now()) / 60000)) : 0 }),
      toggle: () => { void pipCommand('toggle'); known.current = { ...known.current, paused: !known.current.paused }; },
      seek: (d: number) => { if (!source.live) void pipCommand('seek', d); },
      // « Suivant » is asked for: the queue for whoever asks now (userGate.ts), never for a trial or a test mark
      next: () => { void (playQueue.upcomingFor(undefined) ? playQueue.advance(false) : source.next ? source.next() : Promise.resolve(null)).then((n) => (n ? session.switchTo(n) : undefined)).catch(notOpened); },
      // Kept as the player keeps them: the speed in the settings, the volume once the slider rests
      speed: (x: number) => { if (source.live) return; void pipCommand('speed', x); known.current = { ...known.current, speed: x }; void saveSettings({ speed: x }).catch(() => undefined); },
      volume: (p: number) => { void pipCommand('volume', p); known.current = { ...known.current, volume: p }; keepVolume(p); },
      sleep: (m: number) => sleepOn(session.setSleepFor(source, m)),
    });
    return () => {
      dead = true; clearInterval(timer); clearTimeout(sleeper); session.setRemote(null); session.setPlaying(false);
      const on = session.goesOn(source), told = hasBegun(source.report);   // taken back by the mini-player or the sound alone, or over
      if (told && !source.live) { if (on) report!.progress(last.at, paused); else report!.stop(last.at); }
      else if (!on) report?.end?.();
      savePlace(source, source, last.at, last.duration, !on);
      try { view.current?.b?.SetVisible?.(false); } catch { /* going */ }
      try { view.current?.v?.Destroy?.(); } catch { /* gone with Steam */ }
      view.current = null; setReady(false);
      void pipClose().catch(() => undefined);
    };
  }, [source.manifest, at, startPaused]);
  return null;
}
