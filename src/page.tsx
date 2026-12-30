// MediaDeck's tab in Steam: rows of cards per service, like a console's video apps. Nothing is asked for until a
// tab is shown; closing the page stops everything (the relay stops by itself a minute later).
import { ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Focusable, GamepadButton, Navigation, TextField, gamepadTabbedPageClasses, useParams } from '@decky/ui';
import { FaCog, FaSearch, FaTwitch } from 'react-icons/fa';
import * as session from './session';
import * as api from './api';
import { Card } from './api';
import type { Source } from './player';
import * as jellyfin from './jellyfin';
import { AccountBar, ConnectView, Service } from './connect';
import { SettingsView } from './settings';
import { byline, plain, tr } from './i18n';
import { JellyfinView, PageNav, ProfileView, VideoView, holdTop, liveSheet } from './profiles';
import { SeerrView } from './seerr';
import { noteInput } from './activity';
import { CARD_CSS, cardKey, Featured, type Featuring, Grid, idsMark, InMosaic, NOT_FEATURED, RestoreFocus, Row, Shelf, Spotlight, zapFrom } from './cards';
import { cx, CX_CSS, CX_SCROLL_TOP, CxButton, cxLegend, cxMix, cxRubricLegend, CxTabs, useCxTopBar, useLook } from './ui/console';
import { useGame } from './useGame';
import { LOOK_ID, fs } from './look';
import { Mosaic, MOSAIC_CSS } from './mosaicView';
import { firstFilled, followedIn, liveOnly, newestFirst, recent } from './mosaic';
import { knownKickLive } from './notify';
import { type Visit, visits } from './visits';
import { viewOfKey } from './openRoute';

export { PLAY_ROUTE } from './session';
// The player is its own page: Steam gives the controller's focus to a page when it opens, and B goes back to the list
// by Steam's own back. Where the list was is kept here across that round trip.
// No tab chosen yet (''): YouTube when its instance is set, Twitch otherwise (never an empty YouTube tab as the first sight).
// A tab's search (the words typed and the results) is kept here too, so that B from a video opened from the results
// comes back to them instead of the tab's home.
const memo: Visit<View> & { search: Record<string, { q: string; asked?: string; rows?: Row[] }> } = { tab: '', stack: [], opened: [], search: {}, base: 0 };
// Where the page opens again and where B leaves it (visits.ts, and B straight back from a sheet opened from outside).
const visit = visits(memo);
// The controller's focus when the page opens (or a tab, or a view): the card opened last, the main button, the first
// card, then the search field. Steam gave none (« Select / Back » only, until the first press). Moves made here
// stop as soon as the player presses a button.
const AIMS = ['.md-restore', '.md-first', '.md-card', '.cx-button, .md-choice', '.md-search input'];
let lastInput = 0, hold = 0;   // hold: a search runs, its first result takes the focus (Shelf's grab), left alone till then
const shown = (el: Element) => (el as HTMLElement).getClientRects().length > 0;
function aim(root: HTMLElement): { el: HTMLElement; rank: number } | null {
  for (let rank = 0; rank < AIMS.length; rank++) {
    const hit = Array.from(root.querySelectorAll(AIMS[rank])).find(shown) as HTMLElement | undefined;
    if (hit) return { el: (hit.tagName !== 'INPUT' && hit.querySelector('input')) || hit, rank };
  }
  return null;
}
// Steam's tabs slide the tab that leaves out while the new one comes in, both in the page
// for a moment. The focus is only looked for in the tab shown (`.md-tab-<id>`), never in the one leaving — the focus
// went there, then fell when it was removed. The tab's scroll starts at the top (Steam's scroll of the tabs, and the
// page's own), instead of where the tab before was left.
export const tabClass = (id: string) => 'md-tab md-tab-' + id;
const SCROLLS = ['[class*="TabContentsScroll"]', (gamepadTabbedPageClasses as any)?.TabContentsScroll ? '.' + (gamepadTabbedPageClasses as any).TabContentsScroll : ''].filter(Boolean).join(', ');
// Steam writes its tabs' titles in capitals (« YOUTUBE », « PARAMÈTRES ») — the charter
// wants the sentence case, so MediaDeck sets it on its own tabs (within its page only); and Steam's legend at the bottom hid
// half of a row focused at the end of a tab: the scroll keeps room for it (LEGEND_ROOM), in the page and in Steam's tabs.
const LEGEND_ROOM = 96;
const cls = (k: string) => { const c = (gamepadTabbedPageClasses as any)?.[k]; return typeof c === 'string' && c ? '.' + c : ''; };
export const TABS_CSS = [
  `.md-page :is(${['[class*="TabTitle"]', '[class*="TabHeaderRowWrapper"] [class*="Tab"]', cls('Tab'), cls('TabTitle')].filter(Boolean).join(', ')}){text-transform:none!important;letter-spacing:0!important;}`,
  `.md-page :is(${SCROLLS}){scroll-padding-bottom:${LEGEND_ROOM}px;}`,
].join('');
function toTop(root: HTMLElement) {
  root.scrollTop = 0;
  root.querySelectorAll(SCROLLS).forEach((el) => { (el as HTMLElement).scrollTop = 0; });
}
const rankOf = (a: Element) => { const i = AIMS.findIndex((sel) => a.matches(sel) || (a.tagName === 'INPUT' && !!a.closest(sel.split(',')[0].replace(/ input$/, '')))); return i < 0 ? 99 : i; };
const enterView = (v: { kind: string; id: string; title: string }) =>
  visit.enter(v.kind === 'twitch' ? 'twitch' : v.kind === 'kick' ? 'kick' : v.kind === 'jfitem' || v.kind === 'seerr' ? 'jellyfin' : 'youtube', [v as View]);
// Opens a channel or a video page from outside the app (a notification, NovaHome's « Reprendre »), on top of the tab it
// belongs to. B on it goes back where the player came from (visits.ts).
export function openView(v: { kind: string; id: string; title: string }) {
  enterView(v);
  Navigation.CloseSideMenus?.(); Navigation.Navigate('/mediadeck');
}
// What a notification was about, by an address of its own (openRoute.ts): the console's history of notifications opens the
// film or the channel even after a restart, when the notification's action is gone. B goes back to that history.
export function OpenPage() {
  let key = '';
  try { key = String((useParams as any)?.()?.key || ''); } catch { /* the home, then */ }
  useState(() => { const v = viewOfKey(key); if (v && !visit.fromPlayer()) enterView(v); return null; });
  return <MediaDeckPage />;
}
// From the quick access menu, which no longer has any field: the Settings tab (the instance), or the sign-in
// page of a service (QR code to the phone, Quick Connect, Twitch's code).
export function openTab(tab: 'settings' | 'youtube' | 'twitch' | 'kick' | 'jellyfin') {
  visit.enter(tab, []);
  Navigation.CloseSideMenus?.(); Navigation.Navigate('/mediadeck');
}
// « Ouvrir MediaDeck » of the quick access menu: the home of the tab left last.
export const openHome = () => openTab((visit.home() || 'youtube') as Parameters<typeof openTab>[0]);
// The player's page holds the controller's focus and hands the buttons to the player of the global layer (host.tsx).
// Leaving it, by B or by any other way, sends the picture to its corner.
export function PlayerPage() {
  useEffect(() => { session.setPlayerPage(true); if (!session.get()) Navigation.NavigateBack(); return () => { session.setPlayerPage(false); session.shrink(); }; }, []);
  const c = session.control;
  // The page keeps the controller's focus. When it slipped away (a stream changing, the chat appearing), it fell
  // on Steam's own top bar, hidden behind the picture, and A opened Steam's search instead of choosing a quality.
  // Not while a game runs (it stops the player; the page may stay under the game until Steam leaves it).
  const box = useRef<HTMLDivElement>(null);
  const gaming = useGame();
  // Steam's legend at the bottom says what the buttons do now (the player tells it: session.setLegend).
  const [legend, setLegendState] = useState(session.getLegend());
  useEffect(() => session.onLegend(setLegendState), []);
  // On the focus leaving the page (focusout), looked at on the next frame — no look every 400 ms any more.
  useEffect(() => {
    const el = box.current; if (gaming || !el) return;
    const view = el.ownerDocument.defaultView || window;
    let frame = 0;
    const look = () => {
      frame = 0;
      const a = el.ownerDocument.activeElement as HTMLElement | null;
      if (a && (el.contains(a) || a.closest('[role="dialog"], .ModalPosition, [class*="ModalPosition"]'))) return;
      el.focus();
    };
    const later = () => { if (!frame) frame = view.requestAnimationFrame(look); };
    el.addEventListener('focusout', later);
    return () => { el.removeEventListener('focusout', later); if (frame) view.cancelAnimationFrame(frame); };
  }, [gaming]);
  // X, Y and ≡ are handled by onButtonDown; their empty handlers only let Steam show what the legend says of them.
  return <Focusable ref={box} noFocusRing autoFocus onActivate={() => c.activate?.()} onButtonDown={(e: any) => c.onButton?.(e)} onCancelButton={() => c.cancel?.()}
    onSecondaryButton={legend.x ? () => {} : undefined} onOptionsButton={legend.y ? () => {} : undefined} onMenuButton={legend.menu ? () => {} : undefined}
    {...cxLegend({ ok: '', cancel: '', ...legend })} style={{ position: 'fixed', inset: 0, zIndex: 6990, background: cx.shade }}><span /></Focusable>;
}

type View = { kind: 'channel' | 'game' | 'folder' | 'playlist' | 'video' | 'twitch' | 'kick' | 'kickcat' | 'jfitem' | 'connect' | 'seerr' | 'person'; id: string; title: string };

function Search({ id, placeholder, hint, onSearch }: { id: string; placeholder: string; hint: string; onSearch: (q: string) => void }) {
  const [q, setQState] = useState(() => memo.search[id]?.q || '');
  const setQ = (x: string) => { memo.search[id] = { ...memo.search[id], q: x }; setQState(x); };
  // « Rechercher » is always there (disabled, it was almost invisible): the field empty, it opens Steam's keyboard
  // on the field (a click on a field does, as a touch would); otherwise it searches.
  const field = useRef<HTMLDivElement>(null);
  const go = () => {
    if (q.trim()) return onSearch(q.trim());
    const input = field.current?.querySelector('input');
    input?.focus(); input?.click();
  };
  return (
    <Focusable flow-children="row" onGamepadDirection={holdTop} style={{ display: 'flex', gap: 10, alignItems: 'center', margin: '0 6px 16px' }}>
      <div ref={field} className="md-search" style={{ flex: 1 }}><TextField label="" value={q} onChange={(e: any) => setQ(e.target.value)}
        // @ts-ignore — passed on to the input
        placeholder={hint}
        // @ts-ignore — Steam's text field submits on Enter of the on-screen keyboard; the keyboard then closes (blur) and
        // the first result takes the focus (Shelf's grab)
        onKeyDown={(e: any) => { if (e.key === 'Enter' && q.trim()) { e.target?.blur?.(); onSearch(q.trim()); } }} /></div>
      <CxButton icon={<FaSearch />} onClick={go}>{placeholder}</CxButton>
    </Focusable>
  );
}

// A search's row, its results read once: back on the tab, they show again without asking the service again (a failed
// search is asked again).
function kept(row: Row): Row {
  let got: Promise<Card[]> | undefined;
  return { ...row, load: () => got ||= row.load().catch((e) => { got = undefined; throw e; }) };
}
// A search may give several rows (Jellyfin: the library, then what Seerr can request). The first row that has
// results takes the controller's focus once the rows before it are known to be empty; the first row says when it is empty.
const asRows = (r: Row | Row[]) => (Array.isArray(r) ? r : [r]);
function Rows({ rows, onOpen, search, header, hero }: { rows: Row[]; onOpen: (c: Card) => void; search?: { id: string; label: string; hint: string; run: (q: string) => Row | Row[] }; header?: ReactNode; hero?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [field, setField] = useState(0);   // a new search field (empty) once a search is cleared
  // What the mosaic above shows now, and the rows it took it from: those rows go on with the rest (cards.tsx InMosaic)
  const [featured, setFeatured] = useState<Featuring>(NOT_FEATURED);
  const tell = useCallback((x: Featuring) => setFeatured((was) => (was.rows === x.rows && was.cards === x.cards ? was : x)), []);
  // The search left on this tab, if any: the same rows while the query asks the same thing (same instance…).
  const [found, setFound] = useState<Row[] | null>(() => {
    const m = search && memo.search[search.id];
    if (!search || !m?.rows || m.asked === undefined) return null;
    const again = asRows(search.run(m.asked));
    if (again.map((r) => r.key).join('|') === m.rows.map((r) => r.key).join('|')) return m.rows;
    m.rows = again.map(kept);
    return m.rows;
  });
  const [grab, setGrab] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const run = (q: string) => {
    lastInput = Date.now(); hold = lastInput + 4000;
    const list = asRows(search!.run(q)).map(kept);
    memo.search[search!.id] = { q, asked: q, rows: list };
    setCounts({}); setFound(list); setGrab((n) => n + 1);
  };
  // B on the results of a search clears it — the tab's home again, the focus on the empty field (A types a new
  // one); the next B leaves MediaDeck as on any home. Without results shown, B goes on to the tab (back).
  const clear = () => {
    if (!search) return;
    delete memo.search[search.id];
    lastInput = Date.now(); hold = 0;
    setFound(null); setCounts({}); setField((n) => n + 1);
    setTimeout(() => (box.current?.querySelector('.md-search input') as HTMLElement | null)?.focus(), 60);
  };
  // which row takes the focus: the first with cards, once every row before it came back empty
  let target = -1;
  for (let i = 0; found && i < found.length; i++) {
    const n = counts[found[i].key];
    if (n === undefined) break;
    if (n > 0) { target = i; break; }
  }
  return (
    <Focusable ref={box} flow-children="column" style={{ padding: '8px 24px 40px' }}
      onCancelButton={found ? clear : undefined} onCancelActionDescription={found ? tr('Effacer la recherche', 'Clear the search') : undefined}>
      {search ? <Focusable flow-children="row" style={{ display: 'flex', alignItems: 'flex-start', gap: 4 }}>
        <div style={{ flex: 1, minWidth: 0 }}><Search key={field} id={search.id} placeholder={search.label} hint={search.hint} onSearch={run} /></div>{header}
      </Focusable> : header}
      {found && found.map((r, i) => <Shelf key={r.key} row={r} onOpen={onOpen} grab={i === target ? grab : 0}
        empty={r.empty ?? (i === 0 ? tr('Aucun résultat.', 'No results.') : undefined)}
        onLoaded={(n) => setCounts((c) => (c[r.key] === n ? c : { ...c, [r.key]: n }))} />)}
      {!found && <InMosaic.Provider value={tell}>{hero}</InMosaic.Provider>}
      {/* a list alone (a game's streams, a Kick category, a playlist): Up from its first row stays in MediaDeck */}
      {rows.map((r, i) => <Shelf key={r.key} row={r} onOpen={onOpen} without={featured.rows.split('\n').includes(r.key) ? featured.cards : ''} holdsTop={i === 0 && !search && !header && !hero} />)}
    </Focusable>
  );
}

export function MediaDeckPage() {
  // the look chosen in Settings › Appearance (the console's, or MediaDeck's own), on the page's root: the same with and
  // without a theme (ui/console.tsx useLook)
  const appearance = useLook(LOOK_ID, 'media');
  useState(visit.start);   // before the stack is read below, once per opening
  // leaving: to the player (full screen) keeps the sheet for B; anywhere else, the next opening starts on the tab's home
  useEffect(() => () => { const now = session.get(); visit.leave(!!now && !now.mini); }, []);
  const [tab, setTabState] = useState(memo.tab);
  const root = useRef<HTMLDivElement>(null);
  // The page starts under Steam's top bar, measured (0 when a theme hides it), never a fixed 40 px.
  const [s, setS] = useState<api.Settings | null>(null);
  const topBar = useCxTopBar(root, !!s);
  const [stack, setStackState] = useState<View[]>(memo.stack);
  // Another tab: the card to come back to belonged to the tab before (it kept the new tab's banner from taking the focus).
  // A tab starts at its top (the page kept the scroll of the one left, and jumped when the new one drew)
  const setTab = (x: string) => { if (x !== memo.tab) { memo.opened = []; try { if (root.current) root.current.scrollTop = 0; } catch { /* gone */ } } visit.pick(x); setTabState(x); };
  // The tab shown, or '' while a view (a channel, a sheet…) is over the tabs: where the focus is looked for.
  const shownTab = useRef('');
  const setStack = (x: View[]) => { visit.setStack(x); setStackState(x); };
  const setPlaying = (src: Source) => session.play(src);
  // While something plays in its corner: ≡ opens it again, Y stops it (one button, as on NovaHome's home;
  // Y in the player itself too, View nothing).
  const [now, setNow] = useState(session.get());
  useEffect(() => session.on(setNow), []);
  const [busy, setBusy] = useState('');
  const [subs, setSubs] = useState<{ id: string; name: string; avatar: string }[]>([]);
  // whether the subscriptions are known yet (the mosaic waits for them rather than show trending, then switch)
  const [subsKnown, setSubsKnown] = useState(false);
  // Read again from the backend each time the page opens: a setting changed elsewhere shows without a reload.
  useEffect(() => { api.settings().then(setS); void api.reloadSettings(); return api.onSettings(setS); }, []);
  // null until the libraries are known (the mosaic's « latest additions » wait for them)
  const [libs, setLibs] = useState<api.Library[] | null>(null);
  useEffect(() => { if (s?.jellyfin.token) api.jellyfinLibraries().then(setLibs).catch(() => setLibs([])); }, [s?.jellyfin.token, s?.jellyfin.server]);
  useEffect(() => { if (s) api.followed().then(setSubs).catch(() => setSubs(s.subscriptions)).finally(() => setSubsKnown(true)); }, [s?.piped_account, s?.invidious_account, s?.yt_provider, s?.subscriptions.length]);

  const back = () => { if (!visit.backLeaves(stack.length)) setStack(stack.slice(0, -1)); else Navigation.NavigateBack(); };
  const toSettings = () => { setStack([]); setTab('settings'); };
  // The focus (AIMS above): given when none is held in the page, and moved to a better place while the page, a tab or a
  // view has just opened and nothing was pressed yet (a card appearing after the account button, say).
  const opened = useRef(Date.now());
  useEffect(() => { opened.current = Date.now(); }, [tab, stack.length, stack[stack.length - 1]?.id]);
  // The look every 300 ms rests while a game runs (a game started with the page left open: from the quick access
  // menu, an invitation), and comes back when it ends.
  const gaming = useGame();
  // A new tab starts at its top, before it is drawn (and once more on the next frame, Steam's tabs settling).
  useLayoutEffect(() => {
    const el = root.current; if (!el || memo.stack.length) return;
    toTop(el);
    const view = el.ownerDocument.defaultView, f = view?.requestAnimationFrame(() => toTop(el));
    return () => { if (f !== undefined) view?.cancelAnimationFrame(f); };
  }, [tab]);
  // No look every 300 ms for as long as the page is open any more — on the focus leaving (focusout, looked at
  // on the next frame), and every 300 ms only during the 5 s after an opening (a tab, a view), while the page draws.
  const look = useRef<() => void>(() => {});
  useEffect(() => {
    const el = root.current; if (gaming || !el) return;
    const view = el.ownerDocument.defaultView || window;
    let frame = 0, wait: any = 0;
    look.current = () => {
      if (Date.now() < hold) { clearTimeout(wait); wait = setTimeout(() => look.current(), hold - Date.now() + 50); return; }
      const doc = el.ownerDocument, a = doc.activeElement as HTMLElement | null;
      const scope = (shownTab.current && el.querySelector('.md-tab-' + shownTab.current) as HTMLElement | null) || el;
      // in the page but outside the tab shown: in the tab leaving, about to be removed
      const away = !!a && scope !== el && el.contains(a) && !scope.contains(a) && !!a.closest('.md-tab');
      const lost = !a || a === doc.body || a === doc.documentElement || !a.isConnected || a === el || away;
      const fresh = lastInput < opened.current && Date.now() - opened.current < 5000 && !!a && el.contains(a);
      if (!lost && !fresh) return;
      const best = aim(scope);
      if (!best || best.el === a || (!lost && rankOf(a!) <= best.rank)) return;
      best.el.focus();
    };
    const later = () => { if (!frame) frame = view.requestAnimationFrame(() => { frame = 0; look.current(); }); };
    el.addEventListener('focusout', later);
    return () => { el.removeEventListener('focusout', later); if (frame) view.cancelAnimationFrame(frame); clearTimeout(wait); look.current = () => {}; };
  }, [gaming, !!s]);
  useEffect(() => {
    if (gaming || !s) return;
    const id = setInterval(() => look.current(), 300);
    const stop = setTimeout(() => clearInterval(id), 5000);
    return () => { clearInterval(id); clearTimeout(stop); };
  }, [gaming, !!s, tab, stack.length, stack[stack.length - 1]?.id]);
  // An opening under way (« Ouverture… », 1 to 3 s): a second A on « Lire » or « Regarder le direct » waits for it, never a
  // second request nor a second player page.
  const opening = useRef(false);
  const once = async (f: () => Promise<void>) => { if (opening.current) return; opening.current = true; try { await f(); } finally { opening.current = false; } };
  const opens = useRef<(c: Card) => void>(() => {});
  const open = useCallback((c: Card) => opens.current(c), []);   // the same function all along: the rows and cards that did not change are not drawn again
  opens.current = async (c: Card) => {
    memo.opened[stack.length] = cardKey(c); memo.opened.length = stack.length + 1;
    try {
      // A video opens its sheet (Lire first), a live stream its channel's page (Regarder first): the description,
      // the followers and the replays are one press away, playing is still A then A. The legend says each (cardVerb.ts).
      if (c.kind === 'channel' && c.id.startsWith('twitch:')) return setStack([...stack, { kind: 'twitch', id: c.id.slice(7), title: c.title }]);
      if (c.kind === 'channel') return setStack([...stack, { kind: 'channel', id: c.id, title: c.title }]);
      if (c.kind === 'video') return setStack([...stack, { kind: 'video', id: c.id, title: c.title }]);
      if (c.kind === 'live') return setStack([...stack, { kind: 'twitch', id: c.id, title: c.title }]);
      if (c.kind === 'kick') return setStack([...stack, { kind: 'kick', id: c.id, title: c.title }]);
      if (c.kind === 'jellyfin') return setStack([...stack, { kind: 'jfitem', id: c.id, title: c.title }]);
      if (c.kind === 'seerr') return setStack([...stack, { kind: 'seerr', id: c.id, title: c.title }]);
      if (c.kind === 'person') return setStack([...stack, { kind: 'person', id: c.id, title: c.title }]);   // A person of the cast
      if (c.kind === 'game') return setStack([...stack, { kind: c.id.startsWith('kick:') ? 'kickcat' : 'game', id: c.id.replace(/^kick:/, ''), title: c.title }]);
      if (c.kind === 'folder' || c.kind === 'playlist') return setStack([...stack, { kind: c.kind, id: c.id, title: c.title }]);
      setBusy(tr('Ouverture…', 'Opening…'));
      if (c.kind === 'vod') {
        if (opening.current) return;
        await once(async () => setPlaying({ manifest: await api.twitchVodManifest(c.id), title: c.title, sub: c.sub, service: 'twitch', channel: '', resumeKey: 'tw:' + c.id, h264Only: true }));
      }
    } catch (e: any) { const m = String(e?.message || e); setBusy(m); setTimeout(() => setBusy((b) => (b === m ? '' : b)), 4000); return; }
    setBusy('');
  };

  if (!s) return <div style={{ padding: 40, color: cx.text }}>{tr('Chargement…', 'Loading…')}</div>;

  const top = stack[stack.length - 1];
  const active = tab || (api.ytReady(s) ? 'youtube' : 'twitch');
  shownTab.current = top ? '' : active;
  let body;
  // a message is taken away by its own timer only: never the one said after it
  const say = (m: string) => { setBusy(m); setTimeout(() => setBusy((b) => (b === m ? '' : b)), 3000); };
  // A live stream as the player takes it, with the others of the row it came from one press away (▲▼).
  const liveSource = async (card: Card): Promise<Source> => {
    const l = await api.liveManifest(card);
    const near = zapFrom(card);
    const zap = near ? async (dir: 1 | -1) => liveSource(near.row[(near.at + dir + near.row.length) % near.row.length]) : undefined;
    // The channel's page it plays from (« tw:<login> », « kick:<slug> »): there, « Revenir au direct » instead of a new stream
    return { manifest: l.manifest, chat: l.chat, title: card.title, sub: card.sub, live: true, zap, h264Only: true, thumb: card.thumb,
      service: card.kind === 'kick' ? 'kick' : 'twitch', channel: (card.sub || '').split(' · ')[0], sheet: liveSheet(card.kind === 'kick' ? 'kick' : 'twitch', card.id) };
  };
  const playLive = (card: Card) => once(async () => {
    try { setBusy(tr('Ouverture…', 'Opening…')); setPlaying(await liveSource(card)); setBusy(''); }
    catch (e: any) { say(String(e?.message || e)); }
  });
  // A YouTube video as the player takes it: its chapters, and what follows (the first suggestion not seen yet).
  const ytSource = async (id: string): Promise<Source> => {
    const [st, segs] = await Promise.all([api.ytStream(id), api.sponsorSegments(id)]);
    let following: Promise<Card | null> | null = null;
    const nextCard = () => following ||= api.ytVideo(id).then(async (v) => {
      const seen = new Set(((await api.settings()).history || []).map((k) => k.id));
      return v.related.find((c) => c.kind === 'video' && !seen.has(c.id)) || v.related.find((c) => c.kind === 'video') || null;
    }).catch(() => null);
    return { manifest: st.manifest, dash: st.dash, progressive: st.progressive, title: st.title, sub: byline(st.uploader), live: st.live, service: 'youtube', channel: st.uploader || '', resumeKey: 'yt:' + id, segments: segs, chapters: st.chapters, thumb: st.thumb,
      // Its entry of the History, written by the session when it plays and is no trial (session.ts)
      history: st.live ? undefined : { id, title: st.title, thumb: st.thumb || '', author: st.uploader, duration: st.duration || undefined },
      nextLabel: tr('À suivre', 'Up next'), nextTitle: async () => (await nextCard())?.title || null,
      next: async () => { const c = await nextCard(); return c ? ytSource(c.id) : null; } };
  };
  // `decided` — the sheet's two buttons (« Reprendre à … », « Depuis le début ») chose where it starts: the player
  // does not ask again (resume.ts). Elsewhere (a channel's « Lire ») it asks when the video was started before.
  // « Depuis le début » starts from 0 by itself (`fromStart`, resume.ts); the place kept is taken away only once the
  // session said the playback is the user's — a test playback (its mark set) never takes the user's place away.
  const playVideo = (id: string, fromStart = false, decided = true) => once(async () => {
    try {
      setBusy(tr('Ouverture…', 'Opening…'));
      setPlaying({ ...await ytSource(id), decided, ...(fromStart ? { fromStart } : {}) }); setBusy('');
      const c = session.get()?.source;
      // For that playback, through the barrier of the user's data (userGate.ts): a trial's is refused there
      if (fromStart && c && c.resumeKey === 'yt:' + id) {
        const st0 = await api.settings(); const resume = { ...st0.resume }; delete resume['yt:' + id]; await api.saveSettings({ resume }, c);
      }
    } catch (e: any) { say(String(e?.message || e)); }
  });
  if (top?.kind === 'channel') {
    body = <ProfileView key={'yt' + top.id} kind="youtube" load={() => api.ytChannelProfile(top.id)} onOpen={open} Shelf={Shelf} say={say}
      onPlayLive={() => {}} onPlayFirst={(c) => playVideo(c.id, false, false)} />;
  } else if (top?.kind === 'twitch') {
    body = <ProfileView key={'tw' + top.id} kind="twitch" load={() => api.twitchProfile(top.id)} onOpen={open} Shelf={Shelf} say={say} onPlayFirst={open}
      onPlayLive={(p) => playLive({ kind: 'live', id: p.id, title: p.live?.title || p.name, sub: [p.name, p.live?.category].filter(Boolean).join(' · ') })} />;
  } else if (top?.kind === 'kick') {
    body = <ProfileView key={'k' + top.id} kind="kick" load={() => api.kickProfile(top.id)} onOpen={open} Shelf={Shelf} say={say}
      onPlayLive={(p) => playLive({ kind: 'kick', id: p.id, title: p.live?.title || p.name, sub: [p.name, p.live?.category].filter(Boolean).join(' · ') })} />;
  } else if (top?.kind === 'video') {
    body = <VideoView key={'v' + top.id} id={top.id} onPlay={(v, fromStart) => playVideo(v.id, fromStart)} onOpen={open} Shelf={Shelf} say={say} />;
  } else if (top?.kind === 'jfitem') {
    body = <JellyfinView key={'jf' + top.id} id={top.id} say={say} onOpen={open} Shelf={Shelf} onPlay={async (itemId, fromStart) => {
      try { setBusy(tr('Ouverture…', 'Opening…')); setPlaying({ ...await jellyfin.source(itemId, fromStart), decided: true }); setBusy(''); }
      catch (e: any) { say(String(e?.message || e)); }
    }} />;
  } else if (top?.kind === 'seerr') {
    body = <SeerrView key={'sr' + top.id} id={top.id} onOpen={open} say={say} />;
  } else if (top?.kind === 'kickcat') {
    body = <Rows rows={[{ key: 'kc' + top.id + s.twitch_language, title: tr('Directs', 'Live'), load: () => api.kickLive(s.twitch_language, Number(top.id)) }]} onOpen={open} />;
  } else if (top?.kind === 'game') {
    body = <Rows rows={[{ key: 'g' + top.id, title: tr('Directs', 'Live'), load: () => api.twitchTop(s.twitch_language, top.id) }]} onOpen={open} />;
  } else if (top?.kind === 'playlist') {
    body = <Rows rows={[{ key: 'pl' + top.id, title: tr('Vidéos', 'Videos'), load: () => api.ytPlaylist(top.id) }]} onOpen={open} />;
  } else if (top?.kind === 'connect') {
    body = <ConnectView key={'c' + top.id} s={s} service={top.id as Service} onDone={back} />;
  } else if (top?.kind === 'folder') {
    body = <Grid key={'f' + top.id} load={(sort) => api.jellyfinItems(top.id, sort)} sorts={api.SORTS} onOpen={open} />;
  } else if (top?.kind === 'person') {   // The films and series of the library a person plays in or directs
    body = <Grid key={'p' + top.id} load={(sort) => api.jellyfinPerson(top.id, sort)} sorts={api.SORTS} onOpen={open} />;
  }

  const bar = (service: Service) => <AccountBar top s={s} service={service} say={say}
    onConnect={() => setStack([...stack, { kind: 'connect', id: service, title: tr('Connexion', 'Sign in') }])} />;
  const instance = api.ytMode(s) + (api.ytMode(s) === 'invidious' ? s.invidious_api : api.ytMode(s) === 'piped' ? s.piped_api : '');
  // No instance yet: what YouTube needs, and the way to the Settings tab, instead of an empty frame and a red line.
  const ytSetup = <Focusable flow-children="column" style={{ padding: '8px 24px 40px' }}>
    <div style={{ margin: '10px 6px 22px', padding: '34px 40px', borderRadius: 18, background: cx.surface }}>
      <div style={{ color: cx.accent, fontSize: fs(16), fontWeight: 800 }}>YouTube</div>
      <div style={{ color: cx.text, fontSize: fs(30), fontWeight: 800, marginTop: 8 }}>{tr('Choisir une instance', 'Choose an instance')}</div>
      <div style={{ color: cxMix(cx.text, 80), fontSize: fs(16), lineHeight: 1.5, marginTop: 10, maxWidth: 780 }}>
        {tr('YouTube se lit ici par une instance Piped ou Invidious, sans passer par Google. Aucune n’est fournie et les instances publiques changent souvent : une adresse se saisit dans Paramètres, et « Tester » dit si elle répond. Twitch et Kick marchent déjà sans rien régler.',
            'YouTube plays here through a Piped or Invidious instance, without Google. None is included and public instances come and go: enter an address in Settings, and “Test” checks whether it responds. Twitch and Kick already work with nothing to set up.')}</div>
      <Focusable flow-children="row" onGamepadDirection={holdTop} style={{ display: 'flex', gap: 12, marginTop: 22, flexWrap: 'wrap' }}>
        <CxButton kind="main" className="md-first" icon={<FaCog />} onClick={toSettings}>{tr('Choisir une instance', 'Choose an instance')}</CxButton>
        <CxButton icon={<FaTwitch />} onClick={() => setTab('twitch')}>{tr('Aller sur Twitch', 'Go to Twitch')}</CxButton>
      </Focusable>
    </div>
  </Focusable>;
  // The « à la une » mosaic at the top of each home (Settings › Appearance; the banner of before when it is off).
  // It reads rows of the home itself (the same keys, read once: cards.tsx loadRow), never a request of its own.
  const mosaic = s.mosaic !== false;
  const feedRow: Row | null = subs.length ? { key: 'feed' + idsMark(subs.map((x) => x.id)) + s.piped_account + s.yt_provider, title: tr('Abonnements', 'Subscriptions'), load: () => api.ytFeed(subs.map((x) => x.id)) } : null;
  const trendRows: Row[] = api.TRENDING.map(([cat, title]) => ({ key: 'trend' + cat + s.region + s.yt_provider + s.piped_api + s.invidious_api, title, load: () => api.ytTrending(cat) }));
  const ytHero = mosaic
    ? <Mosaic onOpen={open} primary={{ label: tr('Abonnements', 'Subscriptions'), rows: subsKnown ? (feedRow ? [feedRow] : []) : null, take: (l) => recent(l[0] || [], Date.now()) }}
        // then trending, then the first thematic row of the home that has videos (gaming, live…): never History
        fallback={{ label: tr('Tendances', 'Trending'), rows: trendRows, pick: (l) => firstFilled(l, trendRows.map((r) => r.title)) }} />
    : <Featured k={'fy' + s.region + instance} label={tr('À la une', 'Featured')} load={() => api.ytTrending('')} onOpen={open} />;
  // MediaDeck's home (the first tab) resumes Jellyfin too when it is signed in: its « Continuer » first (what was left
  // under way is what one comes back for; an empty row is not shown)
  const jfOnHome: Row[] = s.jellyfin?.token && s.history_shown !== false
    ? [{ key: 'jrh' + s.jellyfin.user_id, title: tr('Continuer sur Jellyfin', 'Continue on Jellyfin'), load: api.jellyfinResume }] : [];
  const youtube = !api.ytReady(s) ? ytSetup : <Rows onOpen={open} header={bar('youtube')} hero={ytHero} search={{ id: 'youtube', label: tr('Rechercher', 'Search'), hint: tr('Une vidéo, une chaîne…', 'A video, a channel…'), run: (q) => ({ key: 'yq' + instance + q, title: tr(`« ${q} »`, `“${q}”`), load: () => api.ytSearch(q) }) }} rows={[
    ...jfOnHome,
    ...(feedRow ? [feedRow] : []),
    ...(s.later?.length ? [{ key: 'later', rev: idsMark(s.later.map((k) => k.id)), title: tr('Plus tard', 'Watch later'), load: async () => { const now = await api.settings(); return (now.later || []).map((k) => api.keptCard(k, now.resume)); } }] : []),
    ...(s.history?.length && s.history_shown !== false ? [{ key: 'hist', rev: idsMark(s.history.map((k) => k.id)), title: tr('Historique', 'History'), load: async () => { const now = await api.settings(); return (now.history || []).map((k) => api.keptCard(k, now.resume)); } }] : []),
    ...((s.piped_account && s.yt_provider === 'piped') || (s.invidious_account && s.yt_provider === 'invidious') ? [{ key: 'lists' + s.yt_provider, title: tr('Listes de lecture', 'Playlists'), load: api.ytPlaylists }] : []),
    ...(subs.length ? [{ key: 'chans' + idsMark(subs.map((x) => x.id)) + s.piped_account, title: tr('Chaînes suivies', 'Followed channels'), load: async () => subs.map((x) => ({ kind: 'channel', id: x.id, title: x.name, thumb: x.avatar } as Card)) }] : []),
    ...trendRows,
  ]} />;
  const twFollowed: Row[] = [
    ...(s.twitch.account ? [{ key: 'tf' + s.twitch.login, title: tr('Chaînes suivies en direct', 'Followed channels live'), load: api.twitchFollowed }] : []),
    ...(s.twitch_follows.length ? [{ key: 'tfl' + idsMark(s.twitch_follows.map((x) => x.id)), title: tr('Suivies sur la console', 'Followed on the console'), load: () => api.twitchFollowsLive(s.twitch_follows.map((x) => x.id)) }] : []),
  ];
  const twTop: Row = { key: 'tl' + s.twitch_language, title: tr('Directs', 'Live'), load: () => api.twitchTop(s.twitch_language) };
  const twHero = mosaic
    ? <Mosaic onOpen={open} preview={s.preview !== false} primary={{ label: tr('Chaînes suivies en direct', 'Followed channels live'), rows: twFollowed, take: (l) => liveOnly(l.flat()) }}
        fallback={{ label: tr('Les plus regardées', 'Most watched'), rows: [twTop], take: (l) => l[0] || [] }} />
    : <Featured k={'ft' + s.twitch_language} label={tr('À la une', 'Featured')} load={() => api.twitchTop(s.twitch_language)} onOpen={open} preview={s.preview !== false} />;
  const twitch = <Rows onOpen={open} header={bar('twitch')} hero={twHero} search={{ id: 'twitch', label: tr('Rechercher', 'Search'), hint: tr('Une chaîne, un jeu…', 'A channel, a game…'), run: (q) => ({ key: 'tq' + q, title: tr(`« ${q} »`, `“${q}”`), load: () => api.twitchSearch(q) }) }} rows={[
    ...twFollowed,
    twTop,
    { key: 'tg', title: tr('Catégories', 'Categories'), load: api.twitchGames },
  ]} />;
  // Kick's followed channels live: those among the popular list the tab loads, and those the notifications' last round
  // found live (notify.tsx) — Kick is not asked once more.
  const kickTop: Row = { key: 'k' + s.twitch_language, title: tr('Directs', 'Live'), load: () => api.kickLive(s.twitch_language) };
  const kickHero = mosaic
    ? <Mosaic onOpen={open} preview={s.preview !== false} holdsTop
        primary={{ label: tr('Chaînes suivies en direct', 'Followed channels live'), rows: s.kick_follows.length ? [kickTop] : [],
          take: (l) => [...knownKickLive().filter((c) => s.kick_follows.some((f) => f.id === c.id)), ...followedIn(l[0] || [], s.kick_follows.map((f) => f.id))] }}
        fallback={{ label: tr('Populaires', 'Popular'), rows: [kickTop], take: (l) => l[0] || [] }} />
    : <Featured k={'fk' + s.twitch_language} label={tr('À la une', 'Featured')} load={() => api.kickLive(s.twitch_language)} onOpen={open} preview={s.preview !== false} />;
  const kick = <Rows onOpen={open} hero={kickHero} rows={[
    ...(s.kick_follows.length ? [{ key: 'kf' + idsMark(s.kick_follows.map((x) => x.id)), title: tr('Chaînes suivies', 'Followed channels'), load: async () => s.kick_follows.map((x) => ({ kind: 'kick', id: x.id, title: x.name, thumb: x.avatar } as Card)) }] : []),
    kickTop,
    { key: 'kcat', title: tr('Catégories', 'Categories'), load: api.kickCategories }]} />;
  // Jellyfin's home: what is under way, then each library (films, series, shows…) with its latest additions; a library's
  // tile opens all of it, sorted as chosen.
  // A search of the library, and of what Seerr can request when the server has it (api.seerrSearch gives nothing otherwise)
  const jellySearch = { id: 'jellyfin', label: tr('Rechercher', 'Search'), hint: tr('Un film, une série, un épisode…', 'A film, a series, an episode…'), run: (q: string): Row[] => [
    { key: 'jq' + s.jellyfin.server + q, title: tr(`Dans la médiathèque · « ${q} »`, `In your library · “${q}”`), load: () => api.jellyfinSearch(q), empty: tr('Rien de tel dans la médiathèque.', 'Nothing matching in your library.') },
    { key: 'sq' + s.jellyfin.server + q, title: tr(`À demander · « ${q} »`, `To request · “${q}”`), load: () => api.seerrSearch(q) },
  ] };
  const jfResume: Row = { key: 'jr', title: tr('Reprendre', 'Continue watching'), load: api.jellyfinResume };
  const jfLatest: Row[] | null = libs && libs.map((l) => ({ key: 'jl' + l.id, title: `${l.name} · ${tr('ajouts récents', 'recently added')}`, load: () => api.jellyfinLatestIn(l.id) }));
  const jfHero = mosaic
    ? <Mosaic onOpen={open} primary={{ label: tr('Continuer', 'Continue watching'), rows: [jfResume], take: (l) => l[0] || [] }}
        fallback={{ label: tr('Derniers ajouts', 'Latest additions'), rows: jfLatest, take: newestFirst }} />
    : <Spotlight onOpen={open} />;
  const jelly = s.jellyfin.token ? <Rows onOpen={open} header={bar('jellyfin')} search={jellySearch} hero={jfHero} rows={[
    { key: 'jv' + (libs || []).length, title: tr('Mes médias', 'My media'), load: api.jellyfinViews },
    jfResume, { key: 'jn', title: tr('À suivre', 'Up next'), load: api.jellyfinNextUp },
    ...(jfLatest || []),
    // Seerr through Jellyfin Enhanced (rows left out when the server has none)
    { key: 'sq', title: tr('Mes demandes', 'My requests'), load: api.seerrRequests },
    { key: 'st', title: tr('À demander · tendances', 'To request · trending'), load: api.seerrTrending },
  ]} /> : <ConnectView s={s} service="jellyfin" onDone={() => {}} />;

  return (
    <RestoreFocus.Provider value={memo.opened[stack.length] || ''}>
    <PageNav.Provider value={{ settings: toSettings, back: stack.length ? back : undefined }}>
    <Focusable ref={root} className="cx-scroll md-page" onCancelButton={back} style={{ ...appearance.vars, position: 'fixed', inset: 0, top: topBar, scrollPaddingTop: CX_SCROLL_TOP, scrollPaddingBottom: LEGEND_ROOM, background: cx.ink, overflowY: 'auto', zIndex: 10 }}
      // The template's tabs form — the ink of the console, « LB RB Rubriques » in Steam's legend
      {...(top ? {} : cxRubricLegend())}
      onMenuButton={now ? session.expand : undefined} onMenuActionDescription={now ? tr('Agrandir la lecture', 'Expand the player') : undefined}
      // Y stops what plays. With onButtonDown on this node, Steam gives Y to onButtonDown
      // only — onOptionsButton would show « Arrêter la lecture » in the legend and never be called. So Y is handled below, and the
      // empty onOptionsButton only lets Steam's legend say it (as the player's catcher does for X and Y).
      onOptionsButton={now ? () => {} : undefined} onOptionsActionDescription={now ? tr('Arrêter la lecture', 'Stop playback') : undefined}
      onButtonDown={(e: any) => { lastInput = Date.now(); noteInput(); if (now && e?.detail?.button === GamepadButton.OPTIONS) session.stop(); }}>
      <style>{`${CX_CSS}${TABS_CSS}${CARD_CSS}${MOSAIC_CSS}.md-search input{background:${cx.surface}!important;color:${cx.text}!important;border:1px solid ${cx.line}!important;border-radius:999px!important;padding:12px 22px!important;font-size:${fs(17)}!important;}.md-search input:focus{border-color:${cx.accent}!important;background:${cx.surfaceFocus}!important;}.md-search input::placeholder{color:${cx.dim};opacity:1;font-style:normal;}`}</style>
      {busy && <div style={{ position: 'fixed', top: topBar + 12, right: 28, background: cxMix(cx.ink, 92), color: cx.text, padding: '8px 14px', borderRadius: 8, zIndex: 20 }}>{busy}</div>}
      {top ? (<>
        {['game', 'folder', 'playlist', 'kickcat', 'person'].includes(top.kind) ? <div style={{ display: 'flex', alignItems: 'baseline', gap: 16, padding: '22px 32px 10px' }}>
          <div style={{ color: cx.text, fontSize: fs(30), fontWeight: 800 }}>{plain(top.title)}</div>
          <div style={{ color: cx.dim, fontSize: fs(16) }}>{stack.length > 1 ? stack[stack.length - 2].title : { game: 'Twitch', kickcat: 'Kick', playlist: tr('Liste de lecture', 'Playlist'), folder: 'Jellyfin', person: 'Jellyfin' }[top.kind as string]}</div>
        </div> : <div style={{ height: 12 }} />}{body}</>) : (
        // The shared template's tabs (CxTabs: Steam's row; each tab keeps B for the page, as before)
        <CxTabs open={active} onPick={setTab} onBack={back} tabClass={tabClass} tabs={[
          { id: 'youtube', label: 'YouTube', content: youtube },
          { id: 'twitch', label: 'Twitch', content: twitch },
          { id: 'kick', label: 'Kick', content: kick },
          { id: 'jellyfin', label: 'Jellyfin', content: jelly },
          { id: 'settings', label: tr('Paramètres', 'Settings'), content: <SettingsView s={s} say={say} onConnect={(service) => setStack([...stack, { kind: 'connect', id: service, title: tr('Connexion', 'Sign in') }])} /> },
        ]} />)}
    </Focusable>
    </PageNav.Provider>
    </RestoreFocus.Provider>
  );
}
