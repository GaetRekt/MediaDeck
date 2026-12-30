import { useEffect, useState, type ComponentType } from 'react';
import { ButtonItem, DropdownItem, PanelSection, PanelSectionRow, Router, getGamepadNavigationTrees } from '@decky/ui';
import { definePlugin, routerHook, useQuickAccessVisible } from '@decky/api';
import { FaPlayCircle } from 'react-icons/fa';
import * as api from './api';
import { MediaDeckPage, OpenPage, PLAY_ROUTE, PlayerPage, openHome, openTab, openView } from './page';
import { Host, NowPlaying } from './host';
import * as session from './session';
import { plain, setBackendLanguage, tr } from './i18n';
import { followSteamClock } from './steamClock';
import * as notify from './notify';
import { publish } from './nowplaying';
import { onGameActivity, playing as gamePlaying, refresh as gameNow, startGameWatch } from './game';
import { CxBusy, CxDetail, CxErrorBoundary, CxMore, CxQamPanel, CxStatusRow, CxStyle, cxFocusPanelStart, cxLookJoin, cxWatchQuickAccessOpen, useLook } from './ui/console';
import { LOOK_ID, consoleRules, followPhoneLook, takeOverOwnTextSize } from './look';
import { advisedNote, effectiveQuality, qualityChoices, screenCap } from './screen';
import { askLengthWith, followHistory, onRecent, read as recentEntry, setHistoryShown, viewOf } from './recent';
import { followJellyfinContinue } from './jfContinue';
import { clearLeftMark, tidyTrials, watchMark } from './trial';
import { CxQamTitle, cxQuickTab } from './ui/quickTab';
import { UpdatesPanelSection, startUpdates } from './ui/updates';
import { reloadAfterPlayback } from './afterPlayback';
import { startGuards } from './guards';
import { startQueue } from './playQueue';
import { startMpris } from './mpris';
import { startCast } from './cast';
import { useGame } from './useGame';
import { PLACE } from './place';
import { OPEN_ROUTE } from './openRoute';
import { steamMenuEntry } from './shared/steamMenuEntry';

const ROUTE = '/mediadeck';

// The first row of the menu, drawn at once, before what plays and before the settings are read
// (« Ouvrir » first). MediaDeck's own tab gives it the focus on entering; Decky's list of plugins
// gives it to its own back arrow first, and Down reaches « Ouvrir » at once. Something paused: « Reprendre « titre » »
// (play, then full screen).
function OpenRow() {
  const [now, setNow] = useState(session.get());
  useEffect(() => session.on(setNow), []);
  const inGame = useGame();
  const visible = useQuickAccessVisible();   // read again each time the menu opens
  const paused = !!now && !!session.getRemote()?.state().paused;
  const label = paused ? tr(`Reprendre « ${plain(now!.source.title)} »`, `Resume “${plain(now!.source.title)}”`) : tr('Ouvrir les vidéos et directs', 'Open Videos & live');
  // Opened from Decky's list, the focus stayed on Decky's back arrow (or the tab's icon). The shared
  // cxFocusPanelStart gives it to this first button through Steam's navigation tree.
  useEffect(() => {
    if (!visible) return;
    const t = setTimeout(() => cxFocusPanelStart(label), 120);
    return () => clearTimeout(t);
  }, [visible]);
  const go = () => {
    const r = session.getRemote();
    if (!now || !r?.state().paused) return openHome();
    r.toggle();
    if (!inGame) session.expand();
  };
  return <PanelSection>
    <PanelSectionRow><ButtonItem layout="below" onClick={go}>{label}</ButtonItem></PanelSectionRow>
  </PanelSection>;
}

// The console charter (ui/console.tsx): no field in this menu, no size nor colour of its own, no mark in the
// text. Only what is used often — open (or resume), what plays and the queue, the quality, all the
// settings. Notifications, accounts, the segments and the tab are in the page's Settings tab. YouTube's source is said in
// words, never by an address (ytMode: « local » when the console reads YouTube itself).
function Panel() {
  const [s, setS] = useState<api.Settings | null>(null);
  useEffect(() => { api.settings().then(setS); return api.onSettings(setS); }, []);
  useEffect(() => { gameNow(); }, []);   // Steam's word read again when the menu opens, should an end of game have gone unheard
  const save = (patch: Partial<api.Settings>) => { void api.saveSettings(patch); };
  const local = !!s && api.ytMode(s) === 'local';
  const [cap] = useState(screenCap);
  const server = s?.yt_provider === 'invidious' ? 'Invidious' : 'Piped';
  return <>
    <OpenRow />
    <NowPlaying />
    {!s ? <PanelSection><CxBusy label={tr('Lecture des réglages…', 'Reading the settings…')} /></PanelSection> : <>
    <PanelSection>
      {/* Up to the screen's resolution, 1080p advised (screen.ts) — said under the menu: the choice has 64 px here */}
      <PanelSectionRow><DropdownItem label={tr('Qualité maximale', 'Maximum quality')} description={advisedNote(cap, tr('conseillé', 'recommended')) || undefined}
        rgOptions={qualityChoices(cap).map(([data, label]) => ({ data, label }))}
        selectedOption={effectiveQuality(s.quality, cap)} onChange={(o) => save({ quality: o.data })} /></PanelSectionRow>
      <PanelSectionRow><ButtonItem layout="below" description={tr('Notifications, comptes, lecture, apparence, sources…', 'Notifications, accounts, playback, appearance, sources…')} onClick={() => openTab('settings')}>{tr('Tous les paramètres', 'All settings')}</ButtonItem></PanelSectionRow>
    </PanelSection>
    <PanelSection title="YouTube">
      <CxStatusRow tone="ok" label={local ? tr('YouTube prêt, lu par la console', 'YouTube ready, played by the console itself') : tr(`YouTube passe par le serveur ${server}`, `YouTube goes through your ${server} server`)} />
      <PanelSectionRow><ButtonItem layout="below" onClick={() => openTab('settings')}>{tr('Source de YouTube', 'YouTube source')}</ButtonItem></PanelSectionRow>
    </PanelSection>
    </>}
    <UpdatesPanelSection onSettings={() => openTab('settings')} />
    <PanelSection><CxMore title={tr('À propos', 'About')}><CxDetail label={`MediaDeck ${api.version}`} /></CxMore></PanelSection>
  </>;
}

/** A route's page in the charter's net (CxErrorBoundary), its place read each time the page is drawn (place.ts). */
function safePage<P extends object>(Page: ComponentType<P>, onError?: (e: unknown) => void): ComponentType<P> {
  return (props: P) => <CxErrorBoundary name={PLACE()} onError={onError}><Page {...props} /></CxErrorBoundary>;
}

/** The panel in the hue of its place, as MediaDeck's pages are: the look's colours on a box around it, read there by the kit and by
 * a theme (the quick access menu's own window is in home's hue). The same in Decky's panel and in MediaDeck's own tab. */
const PlacePanel = () => <div style={useLook(LOOK_ID, 'media').vars}><Panel /></div>;

// MediaDeck's own tab in the quick access menu, as GameDeck has (setting `quick_access_tab`, on by default).
const tab = cxQuickTab(0x4d4444 /* MDD */, PLACE(), <FaPlayCircle />, <PlacePanel />);
const syncTab = (s: api.Settings | null) => tab.sync(s?.quick_access_tab !== false);

// « Vidéos et directs » in Steam's main menu (setting `steam_menu`, on by default): the same page as the tab's « Ouvrir ».
const menu = steamMenuEntry({ key: 'mediadeck', route: ROUTE, label: PLACE, paths: ['M6 9h24v18H6z', 'M15.5 14v8l6.5-4z'] },
  { trees: () => getGamepadNavigationTrees() as any[], onGame: onGameActivity, playing: gamePlaying });
const syncMenu = (s: api.Settings | null) => menu.sync(s?.steam_menu !== false);

const SafeHost = () => <CxErrorBoundary name={PLACE()} fallback={() => null} onError={() => session.stop()}><Host /></CxErrorBoundary>;

export default definePlugin(() => {
  setBackendLanguage();
  // The console's look (Settings › Appearance), shared with the other plugins without a host (ui/console.tsx cxLookJoin);
  // MediaDeck's own text size of before comes into it once
  const leaveLook = cxLookJoin(LOOK_ID);
  // MediaDeck's pages for the phone wear that look too (phone_look.py): told now and at each saved change
  const unphoneLook = followPhoneLook(api.setPhoneLook);
  api.settings().then((s) => takeOverOwnTextSize(s.text_scale, consoleRules())).catch(() => undefined);
  // Whether a game runs, from Steam's events (game.ts): before anything that depends on it
  const stopGame = startGameWatch({ router: Router });
  // Each page inside the charter's net (ui/console.tsx CxErrorBoundary): never Decky's
  // red page on the TV — a sentence, A « Réessayer », B back. The player stops what played (no sound without a picture);
  // the global layer draws nothing in its place.
  // A page that breaks names the place (« Vidéos et directs »), never the plugin, read when it is drawn
  routerHook.addRoute(ROUTE, safePage(MediaDeckPage), { exact: true });
  routerHook.addRoute(OPEN_ROUTE, safePage(OpenPage), { exact: true });   // what a notification was about (openRoute.ts)
  routerHook.addRoute(PLAY_ROUTE, safePage(PlayerPage, () => session.stop()), { exact: true });
  routerHook.addGlobalComponent('MediaDeckPlayer', SafeHost);   // the player, full screen or in its corner
  // Notifications of followed channels: they open the channel (or the video) in MediaDeck.
  notify.onOpen(openView);
  api.settings().then(notify.follow).catch(() => undefined);
  const unwatch = api.onSettings(notify.follow);
  // « Historique » hidden in the settings — nothing to resume is offered outside (NovaHome's « Reprendre »)
  // And the History with its kept places, from which « Reprendre » is rebuilt when Steam's storage has none (recent.ts)
  const history = (s: api.Settings) => { setHistoryShown(s.history_shown !== false); followHistory(s); };
  // The length of an older History entry (kept without it), asked once when « Reprendre » is read (a read only)
  askLengthWith((id) => api.ytVideo(id).then((v) => Number(v?.duration) || 0));
  // Jellyfin's « Continuer » in « Reprendre » too (jfContinue.ts: a read of the server, never on a timer)
  const stopJfContinue = followJellyfinContinue();
  api.settings().then(history).catch(() => undefined);
  // A test playback mark still set (a trial never ended) would make every playback asked for a trial: taken
  // away at once, and said in the log
  if (clearLeftMark()) { console.warn('MediaDeck: the trial mark MediaDeckTrial was still set at load; taken away'); void api.trialMarkLeft().catch(() => undefined); }
  // The mark lasts a bounded time (trial.ts): over, it goes by itself, and the log says it
  const unmark = watchMark(() => { console.warn('MediaDeck: the trial mark MediaDeckTrial was over its time; taken away'); void api.trialMarkExpired().catch(() => undefined); });
  // What a trial's clip left in the History and the places kept before this version goes, once (trial.ts)
  api.settings().then((s) => { const patch = tidyTrials(s); if (patch) return api.saveSettings(patch as any); }).catch(() => undefined);
  const unhistory = api.onSettings(history);
  const unplace = api.onPlace(() => { api.settings().then(followHistory).catch(() => undefined); });
  // The tab follows its setting, read with the others (nothing more is asked at load) and whenever it changes.
  let gone = false;
  const syncDoors = (s: api.Settings | null) => { if (!gone) { syncTab(s); syncMenu(s); } };
  api.settings().then(syncDoors).catch(() => syncDoors(null));
  const untab = api.onSettings(syncDoors);
  // What plays, for the other plugins (NovaHome's home): globalThis.MediaDeckNowPlaying, see nowplaying.ts:
  // whether it really plays (ConsoleDeck: busy, not urgent), a pause (ConsoleDeck's Rest), what to resume (NovaHome).
  const unpublish = publish({ get: session.get, on: session.on, expand: session.expand, stop: session.stop, isPlaying: session.isPlaying, onPlaying: session.onPlaying,
    pause: () => { const r = session.getRemote(); if (r && !r.state().paused) r.toggle(); },
    recent: recentEntry, onRecent, openRecent: (r) => { const v = viewOf(r as any); if (v) openView(v); },
    // The mini-player steps aside for a screen another plugin draws over the home, and says it
    stepAside: session.stepAside, isAside: session.isAside, onAside: session.onAside,
    // its own sheet on screen: the mini-player already steps aside there (host.tsx) — not `shown` either
    isCovered: () => { const now = session.get(), c = session.getCovered(); return !!now && !!c && c === session.sheetOf(now.source); }, onCover: session.onCover }, plain);
  const unwatchQam = cxWatchQuickAccessOpen();
  // « in use » while something plays — an « idle » lock of logind that ConsoleDeck respects (no update, restart
  // or sleep over a film). The screen saver's inhibition too, only while it really plays (released at the pause),
  // and the drop of the volume while the game is loud (guards.ts); the queue of videos (playQueue.ts).
  const stopClock = followSteamClock();      // the player's time on Steam's 12 or 24 hours
  const stopGuards = startGuards();
  const stopQueue = startQueue();
  // MediaDeck as an MPRIS2 player on the session bus while something plays (mpris.ts, setting `mpris`).
  const stopMpris = startMpris();
  // Cast: what the receivers of the backend ask (cast.ts): play, queue, pause, seek… from the phone's apps.
  const stopCast = startCast();
  // Updates of MediaDeck itself (ui/updates.tsx): told by notification, reloaded by Decky when nothing plays.
  // The shared updates.tsx of its toasts and its block of the console's Updates page
  // titled by the place (« Vidéos et directs »), never « MediaDeck »
  const stopUpdates = startUpdates({ name: 'MediaDeck', label: PLACE, icon: FaPlayCircle, busy: () => !!session.get(), settings: () => openTab('settings') });
  // An update installed while a video was open waits for its end too, not only for a game's (afterPlayback.ts)
  const stopUpdateAfter = reloadAfterPlayback({ onSession: session.on });
  return {
    name: 'MediaDeck',
    titleView: <CxQamTitle>{PLACE()}</CxQamTitle>,   // Steam's class through steamInternals (ui/quickTab.tsx)
    // the charter's rules are drawn with the panel they style; in CxQamPanel — the console's focus and sentence-case
    // section titles without a theme, every rule inside the panel's own box (ui/console.tsx)
    content: <CxQamPanel><CxStyle /><PlacePanel /></CxQamPanel>,
    icon: <FaPlayCircle />,
    onDismount() { session.stop(); unpublish(); unwatchQam(); stopGuards(); stopQueue(); leaveLook(); stopMpris(); stopCast(); stopUpdates(); unphoneLook(); gone = true; untab(); tab.stop(); menu.stop(); routerHook.removeGlobalComponent('MediaDeckPlayer'); routerHook.removeRoute(ROUTE); routerHook.removeRoute(OPEN_ROUTE); routerHook.removeRoute(PLAY_ROUTE); notify.stop(); unwatch?.(); unhistory(); unplace(); stopUpdateAfter(); unmark(); askLengthWith(null); stopClock(); stopJfContinue(); stopGame(); },
  };
});
