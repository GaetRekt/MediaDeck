// The cards and rows every page is made of: posters (2:3) for films and series, wide pictures (16:9) for videos and
// episodes, round pictures for channels; what was started shows its progress; grey shapes while a row loads.
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Focusable, GamepadButton } from '@decky/ui';
import * as api from './api';
import { Card } from './api';
import { plain, tr, viewers } from './i18n';
import { Preview } from './preview';
import { preloadEngines } from './engines';
import { fadeOf, fadeWidth } from './rowFade';
import { useGame } from './useGame';
import { isActive, watchInput } from './activity';
import { ErrorPanel, holdTop } from './profiles';
import { CX_WORDS, CxButton, CxChip, cx, cxMix } from './ui/console';
import { dur, fs } from './look';
import { FitTitle } from './fitTitle';
import { columnsFor } from './fit';
import { cardVerb, playsAtOnce } from './cardVerb';

// The card opened last at this depth: back from its sheet, the focus lands on it again instead of the top of the page.
export const RestoreFocus = createContext('');
export const cardKey = (c: Card) => c.kind + ':' + c.id;
// What the mosaic shows at the top of a tab, told to the rows under it: a row it took its cards from goes on with the
// others, never with the same five again. `rows`: the keys of those rows, `cards`: the keys
// (cardKey) of the cards shown, one per line. The player's ▲▼ still go through the whole row.
export type Featuring = { rows: string; cards: string };
export const NOT_FEATURED: Featuring = { rows: '', cards: '' };
export const InMosaic = createContext<((x: Featuring) => void) | null>(null);
/** The cards of a row without those the mosaic shows (the same list when it holds none of them). */
export function besides(cards: Card[], without: string): Card[] {
  if (!without) return cards;
  const up = new Set(without.split('\n')), rest = cards.filter((c) => !up.has(cardKey(c)));
  return rest.length === cards.length ? cards : rest;
}
// `rev`: what the row holds, when it changes in place (« Plus tard » after X, « Historique »): the same row, its cards
// replaced where they are, without grey shapes nor a focus sent elsewhere.
export type Row = { title: string; load: () => Promise<Card[]>; key: string; empty?: string; rev?: string };
/** What a row is kept under (kept, fresh, loadRow): its key, and what it holds when that changes in place. */
export const rowId = (r: Row) => (r.rev ? r.key + '#' + r.rev : r.key);
/** A short mark of a list of ids (FNV-1a): a row's key changes when one channel replaces another, not only with the count. */
export function idsMark(ids: string[]): string {
  let h = 0x811c9dc5;
  for (const ch of ids.join('\n')) { h ^= ch.codePointAt(0)!; h = Math.imul(h, 0x01000193) >>> 0; }
  return ids.length + '.' + h.toString(36);
}
// The row a live stream was opened from: in the player, ▲▼ go to the one before or after it (page.tsx, zapping).
export const lastRow: { cards: Card[] } = { cards: [] };
export const opened = (cards: Card[], c: Card, onOpen: (c: Card) => void) => { if (c.live) lastRow.cards = cards; onOpen(c); };
/** The live streams ▲▼ go through from `card`, and where it is among them: those of the row it was opened from, only when it is
 * one of them. A channel opened elsewhere (« Chaînes suivies » of Kick, a notification) has none — never the streams of a row
 * left earlier, on another service perhaps. */
export function zapFrom(card: Card): { row: Card[]; at: number } | null {
  const row = lastRow.cards.filter((c) => c.live && (c.kind === 'live' || c.kind === 'kick'));
  const at = row.findIndex((c) => c.kind === card.kind && c.id === card.id);
  return row.length > 1 && at >= 0 ? { row, at } : null;
}

// Wide cards at 336 × 189, their title at 18 px, the line under it at 15 px.
const SIZE = { poster: [176, 264], wide: [336, 189], round: [150, 150], tall: [176, 236] };
function shapeOf(c: Card): keyof typeof SIZE {
  if (c.shape) return c.shape;
  if (c.kind === 'channel') return 'round';
  if (c.kind === 'game') return 'tall';
  return 'wide';
}

export const CARD_CSS = `
.md-card .md-pic{transition:transform ${dur(140)} ease, box-shadow ${dur(140)} ease;}
.md-card.md-card-focus .md-pic{transform:scale(1.04);box-shadow:${cx.ringArt},0 14px 30px ${cxMix(cx.shade, 55)};}
.md-card.md-card-focus .md-title{color:${cx.text};}
.md-skel{position:relative;overflow:hidden;background:${cxMix(cx.text, 5)};}
.md-skel::after{content:'';position:absolute;inset:0;background:linear-gradient(90deg,transparent 0%,${cxMix(cx.text, 7)} 50%,transparent 100%);transform:translateX(-100%);animation:md-shine ${dur(1400)} linear infinite;will-change:transform;}
@keyframes md-shine{from{transform:translateX(-100%)}to{transform:translateX(100%)}}
.md-strip[data-fade="r"]{-webkit-mask-image:linear-gradient(90deg,black calc(100% - var(--md-fade-r, 96px)),transparent);mask-image:linear-gradient(90deg,black calc(100% - var(--md-fade-r, 96px)),transparent);}
.md-strip[data-fade="l"]{-webkit-mask-image:linear-gradient(90deg,transparent,black 96px);mask-image:linear-gradient(90deg,transparent,black 96px);}
.md-strip[data-fade="lr"]{-webkit-mask-image:linear-gradient(90deg,transparent,black 96px,black calc(100% - var(--md-fade-r, 96px)),transparent);mask-image:linear-gradient(90deg,transparent,black 96px,black calc(100% - var(--md-fade-r, 96px)),transparent);}`;

// Drawn again only when its card changes (the page is drawn again at each setting saved: a home holds hundreds of them)
export const CardTile = memo(function CardTile({ card, onOpen, onNear }: { card: Card; onOpen: (c: Card) => void; onNear?: () => void }) {
  // The pills on a card at the card's own meta size (16 px, the page's floor; follows « Taille du texte »): the charter's
  // 13 px reads too small from the sofa (« En direct »)
  const shape = shapeOf(card);
  const [w, h] = SIZE[shape];
  const round = shape === 'round';
  const restore = useContext(RestoreFocus) === cardKey(card);
  // A picture that does not load (gone from the service, a host refused) gives way to the card's own
  // fallback — the initials of a channel, the title of a video — never the browser's broken image
  const [broken, setBroken] = useState('');
  const pic = card.thumb && broken !== card.thumb ? card.thumb : '';
  const badge = card.live ? viewers(card.viewers) : card.duration ? api.clock(card.duration) : '';
  // X on a YouTube video: into « Plus tard » (or out of it) without opening its sheet; a clock marks it a moment.
  const [later, setLater] = useState<boolean | null>(null);
  const video = card.kind === 'video';
  const toggleLater = async () => {
    const s = await api.settings();
    const on = !(s.later || []).some((k) => k.id === card.id);
    if (await api.remember('later', { id: card.id, title: card.title, thumb: card.thumb || '', author: card.sub || '' }, on)) setLater(on);   // Refused during a trial (userGate.ts)
  };
  return (
    <Focusable className={restore ? 'md-card md-restore' : 'md-card'} focusClassName="md-card-focus" noFocusRing autoFocus={restore} onActivate={() => onOpen(card)}
      onSecondaryButton={video ? () => void toggleLater() : undefined} onOKActionDescription={cardVerb(card)}
      onSecondaryActionDescription={video ? tr('Plus tard', 'Watch later') : undefined}
      onGamepadFocus={(e: any) => { preloadEngines(); onNear?.(); e.currentTarget?.scrollIntoView?.({ block: 'nearest', inline: 'center', behavior: 'smooth' }); }}
      style={{ width: w, flex: '0 0 auto', padding: '8px 6px' }}>
      <div className="md-pic" style={{ width: w, height: h, borderRadius: round ? '50%' : 10, overflow: 'hidden', background: cx.surface, position: 'relative' }}>
        {pic ? <img src={pic} alt="" loading="lazy" onError={() => setBroken(pic)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          : round ? <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: cx.dim, fontSize: fs(44), fontWeight: 700 }}>
              {plain(card.title).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</div>
          : <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: cx.dim, fontSize: fs(16), padding: 12, textAlign: 'center' }}>{plain(card.title)}</div>}
        {card.live && <CxChip fill={cx.live} style={{ position: 'absolute', left: 8, top: 8, fontSize: fs(16) }}>{tr('En direct', 'Live')}</CxChip>}
        {later !== null && <CxChip fill={later ? cx.accent : undefined} style={{ position: 'absolute', right: 8, bottom: 8, fontSize: fs(16) }}>
          {later ? tr('Dans « Plus tard »', 'In “Watch later”') : tr('Retirée de « Plus tard »', 'Out of “Watch later”')}</CxChip>}
        {card.played && <CxChip fill={cx.accent} style={{ position: 'absolute', right: 8, top: 8, fontSize: fs(16) }}>{tr('Vu', 'Watched')}</CxChip>}
        {badge && shape === 'wide' && <CxChip style={{ position: 'absolute', left: 8, bottom: card.progress ? 12 : 8, fontSize: fs(16) }}>{badge}</CxChip>}
        {card.progress ? <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 5, background: cxMix(cx.text, 25) }}>
          <div style={{ width: `${Math.min(100, card.progress * 100)}%`, height: '100%', background: cx.accent }} /></div> : null}
      </div>
      {/* The whole title, made smaller when it needs more than two lines (fitTitle.tsx), never « … » */}
      <FitTitle className="md-title" text={plain(card.title)} base={18} lines={2} lineHeight={1.25}
        style={{ color: cxMix(cx.text, 88), fontWeight: 600, marginTop: 14, textAlign: round ? 'center' : 'left' }} />
      {card.sub && <div style={{ color: cx.dim, fontSize: fs(16), marginTop: 3, ...CX_WORDS, textAlign: round ? 'center' : 'left' }}>{plain(card.sub)}</div>}
    </Focusable>
  );
});

function Skeleton({ wide = true }: { wide?: boolean }) {
  const [w, h] = wide ? SIZE.wide : SIZE.poster;
  return <div style={{ display: 'flex', gap: 12, padding: '8px 6px', overflow: 'hidden' }}>
    {Array.from({ length: wide ? 6 : 9 }).map((_, i) => <div key={i} style={{ flex: '0 0 auto' }}>
      <div className="md-skel" style={{ width: w, height: h, borderRadius: 10 }} />
      <div className="md-skel" style={{ width: w * 0.7, height: 13, borderRadius: 6, marginTop: 10 }} /></div>)}
  </div>;
}

// The rows just drawn are measured in one go before the next picture: every one read, then every one written. One after the
// other, each row's writing made the browser lay the whole page out again for the next one's reading (0.18 s at an opening).
type Look = { read: () => any; write: (m: any) => void };
const waiting = new Map<Element, Look>();
let planned = 0;        // when the next one was asked for (0: none), asked again after a second should its window have gone
function together<T>(el: HTMLElement, read: () => T, write: (m: T) => void): () => void {
  waiting.set(el, { read, write });
  if (!planned || Date.now() - planned > 1000) {
    planned = Date.now();
    const go = () => {
      planned = 0;
      const all = [...waiting.values()]; waiting.clear();
      const got = all.map((l) => l.read());
      all.forEach((l, i) => l.write(got[i]));
    };
    const view = el.ownerDocument.defaultView;
    if (view?.requestAnimationFrame) view.requestAnimationFrame(go); else setTimeout(go, 0);
  }
  return () => { if (waiting.get(el)?.read === read) waiting.delete(el); };
}

// `grab` (search results): the first card takes the controller's focus once the row is there, each time it changes;
// `grabWhere`, the first card that answers it instead (the first episode not watched yet), else the first.
// `empty`: said when the row comes back empty (otherwise an empty row is not shown). `onLoaded`: how many cards came.
// `holdsTop`: the first row of a view that has nothing above it (a game's streams, a Kick category, a playlist): Up from it
// stays in MediaDeck instead of reaching Steam's top bar.
// A row draws ROW_FIRST cards, then ROW_MORE more each time the focus or the view comes within ROW_NEAR of the last one
// drawn (the History and « Plus tard » hold a hundred each). The focus says it first: held, → runs ahead of the row's scrolling.
export const ROW_FIRST = 24, ROW_MORE = 24, ROW_NEAR = 10;
type ShelfProps = { row: Row; onOpen: (c: Card) => void; posters?: boolean; grab?: number;
  grabWhere?: (c: Card) => boolean; empty?: string; onLoaded?: (n: number) => void; holdsTop?: boolean; without?: string };
// The page gives a new row object at each of its drawings: the same key and title are the same row
const sameShelf = (a: ShelfProps, b: ShelfProps) => a.row.key === b.row.key && a.row.rev === b.row.rev && a.row.title === b.row.title && a.onOpen === b.onOpen && a.posters === b.posters
  && a.grab === b.grab && a.empty === b.empty && a.holdsTop === b.holdsTop && (a.without || '') === (b.without || '') && !a.grabWhere === !b.grabWhere && !a.onLoaded === !b.onLoaded;
export const Shelf = memo(function Shelf({ row, onOpen, posters, grab, grabWhere, empty, onLoaded, holdsTop, without = '' }: ShelfProps) {
  // A row seen a moment ago is drawn at once from memory (LB / RB between the services no longer redraws grey
  // shapes and makes the page jump), then refreshed quietly.
  const id = rowId(row);
  const [all, setCards] = useState<Card[] | null>(() => kept(id));
  // What the mosaic above shows is not drawn a second time here; the row is not shown when it holds nothing else
  const cards = useMemo(() => all && besides(all, without), [all, without]);
  const [error, setError] = useState<any>(null);
  const strip = useRef<HTMLDivElement>(null);
  const restored = useContext(RestoreFocus);
  const [upTo, setUpTo] = useState(ROW_FIRST);
  // The card to come back to is always among those drawn
  const back = restored && cards ? cards.findIndex((c) => cardKey(c) === restored) : -1;
  const drawn = Math.max(upTo, back + ROW_NEAR), total = cards?.length || 0;
  const more = useCallback(() => setUpTo(drawn + ROW_MORE), [drawn]);
  const pick = useCallback((x: Card) => opened(all || [], x, onOpen), [all, onOpen]);
  // The same row whose content changed (`rev`): its cards stay drawn until the new ones replace them, and the focus stays
  // in the row — on the card that took the place of the one taken out.
  const shownKey = useRef(row.key);
  const refocus = useRef(-1);
  const cardsRef = useRef(all);
  cardsRef.current = all;
  const focusedAt = () => {
    const el = strip.current, now = el?.ownerDocument?.activeElement;
    return el && now ? [...el.querySelectorAll('.md-card')].findIndex((n) => n === now || n.contains(now)) : -1;
  };
  const leftOut = useRef(without);
  if (leftOut.current !== without) { leftOut.current = without; refocus.current = focusedAt(); }
  useEffect(() => {
    let dead = false; const was = kept(id), same = shownKey.current === row.key && !!cardsRef.current;
    shownKey.current = row.key;
    if (was && same) refocus.current = focusedAt();
    if (was || !same) setCards(was);
    setError(null);
    if (!same) setUpTo(ROW_FIRST);
    if (fresh(id)) return;
    loadRow(row).then((c) => { if (dead) return; if (same) refocus.current = focusedAt(); setCards(c); }).catch((e) => { if (!dead && !was && !same) setError(e || 'error'); });
    return () => { dead = true; }; }, [id]);
  useLayoutEffect(() => {
    const at = refocus.current, el = strip.current;
    refocus.current = -1;
    if (at < 0 || !el || focusedAt() >= 0) return;
    const list = el.querySelectorAll('.md-card');
    (list[Math.min(at, list.length - 1)] as HTMLElement | undefined)?.focus();
  }, [cards]);
  useEffect(() => { if (cards) onLoaded?.(cards.length); }, [cards]);
  // The row melts into the edge (96 px) on the side that still has cards, instead of a card cut short.
  useEffect(() => {
    const el = strip.current; if (!el) return;
    let was = '';
    const read = () => ({ left: el.scrollLeft, width: el.clientWidth, full: el.scrollWidth });
    const write = ({ left, width, full }: ReturnType<typeof read>) => {
      const fade = fadeOf(left, width, full), wide = fadeWidth(left, width, full) + 'px';
      if (fade + wide !== was) { was = fade + wide; el.dataset.fade = fade; el.style.setProperty('--md-fade-r', wide); }
      if (drawn < total && width && full - left - width < (ROW_NEAR * full) / drawn) more();
    };
    const look = () => write(read());
    const cancel = together(el, read, write);
    el.addEventListener('scroll', look, { passive: true });
    return () => { cancel(); el.removeEventListener('scroll', look); };
  }, [cards, drawn]);
  const grabbed = useRef<{ grab?: number; cards: Card[] | null }>({ cards: null });
  useEffect(() => {
    if (!grab || !cards?.length || (grabbed.current.grab === grab && grabbed.current.cards === cards)) return;
    const at = grabWhere ? Math.max(0, cards.findIndex(grabWhere)) : 0;
    if (at >= drawn) { setUpTo(at + ROW_NEAR); return; }     // drawn first, then given the focus
    const id = setTimeout(() => { grabbed.current = { grab, cards }; (strip.current?.querySelectorAll('.md-card')[at] as HTMLElement | undefined)?.focus(); }, 60);
    return () => clearTimeout(id);
  }, [grab, cards, drawn]);
  if (cards && !cards.length && !error && (!empty || all?.length)) return null;
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ color: cx.text, fontSize: fs(22), fontWeight: 700, margin: '0 0 2px 8px' }}>{plain(row.title)}</div>
      {error ? <ErrorPanel error={error} page={false} />
        : !cards ? <Skeleton wide={!posters} />
        : !cards.length ? <div style={{ color: cx.dim, fontSize: fs(16), margin: '8px 8px 12px' }}>{empty}</div>
        : <Focusable ref={strip} className="md-strip" flow-children="row" onGamepadDirection={holdsTop ? holdTop : undefined} style={{ display: 'flex', alignItems: 'flex-start', overflowX: 'auto', overflowY: 'visible', scrollbarWidth: 'none' as any, gap: 8, padding: '4px 4px 6px' }}>
            {tileKeys(cards.slice(0, drawn)).map(([k, c], i) => <CardTile key={k} card={c} onOpen={pick} onNear={drawn < total && i >= drawn - ROW_NEAR ? more : undefined} />)}
          </Focusable>}
    </div>
  );
}, sameShelf);

/** Each card with the key React keeps it under: kind and id (a card that moves in its row is moved, not built again),
 * a suffix only for the second and later copies of the same card. */
export function tileKeys(cards: Card[]): [string, Card][] {
  const seen = new Map<string, number>();
  return cards.map((c) => { const k = cardKey(c), n = seen.get(k) || 0; seen.set(k, n + 1); return [n ? k + '~' + n : k, c]; });
}

// What the rows and banners last loaded, by their key: shown at once when a tab comes back, refreshed after
// FRESH_MS. In memory only, for the session.
const rows = new Map<string, { at: number; cards: Card[] }>();
const FRESH_MS = 120000;
export const kept = (key: string): Card[] | null => rows.get(key)?.cards || null;
export const fresh = (key: string): boolean => { const r = rows.get(key); return !!r && Date.now() - r.at < FRESH_MS; };
export const keep = (key: string, cards: Card[]) => { rows.set(key, { at: Date.now(), cards }); if (rows.size > 80) rows.delete(rows.keys().next().value as string); };
// A row asked for once at a time — the mosaic and the row below it read the same answer (one request, not two).
const asking = new Map<string, Promise<Card[]>>();
export function loadRow(row: Row): Promise<Card[]> {
  const id = rowId(row);
  const was = asking.get(id);
  if (was) return was;
  const p = row.load().then((c) => { keep(id, c); return c; }).finally(() => { asking.delete(id); });
  asking.set(id, p);
  return p;
}

// A whole library: posters in a grid read with the arrows, sorted as chosen.
export function Grid({ load, onOpen, sorts }: { load: (sort: string) => Promise<Card[]>; onOpen: (c: Card) => void; sorts?: [string, string][] }) {
  const [sort, setSort] = useState(sorts?.[0]?.[0] || '');
  const [cards, setCards] = useState<Card[] | null>(null);
  const [error, setError] = useState<any>(null);
  useEffect(() => { let dead = false; setCards(null); setError(null);
    load(sort).then((c) => !dead && setCards(c)).catch((e) => !dead && setError(e || 'error'));
    return () => { dead = true; }; }, [sort]);
  // As many columns as fit, one or two fewer when the last line would hold a lone poster (fit.ts columnsFor);
  // measured once the posters are there, before the screen is painted
  const grid = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(0);
  const COL = SIZE.poster[0] + 12, GAP = 8;
  useLayoutEffect(() => {
    const w = grid.current?.clientWidth || 0;   // the grid spans the page (inside its padding)
    if (!cards || !w) return;
    setCols(columnsFor(cards.length, Math.floor((w + GAP) / (COL + GAP))));
  }, [cards]);
  return (
    <Focusable flow-children="column" style={{ padding: '4px 24px 40px' }}>
       {sorts && <Focusable autoFocus flow-children="row" onGamepadDirection={(e: any) => e?.detail?.button === GamepadButton.DIR_UP} style={{ display: 'flex', gap: 10, margin: '0 8px 14px', flexWrap: 'wrap' }}>
        {/* the kit's button, the sort in use as the choice in place */}
        {sorts.map(([key, label]) => <CxButton key={key} size="meta" on={key === sort} legend={{ ok: key === sort ? '' : tr('Trier', 'Sort') }} onClick={() => setSort(key)}>{label}</CxButton>)}
      </Focusable>}
      {error ? <ErrorPanel error={error} /> : !cards ? <Skeleton wide={false} />
        // the columns that fit, the block centred in the page (a wrap left about 150 px empty on the right of the films)
        : <Focusable ref={grid} flow-children="grid" style={{ display: 'grid', gridTemplateColumns: cols ? `repeat(${cols}, ${COL}px)` : `repeat(auto-fill, ${COL}px)`, justifyContent: 'center', alignItems: 'start', gap: GAP }}>
            {tileKeys(cards).map(([k, c]) => <CardTile key={k} card={c} onOpen={onOpen} />)}
          </Focusable>}
    </Focusable>
  );
}

// YouTube pictures come in several sizes under the same address: the largest for the banner (the small one stays
// underneath while it loads, and if there is no large one).
export const big = (u?: string) => (u || '').replace(/\/(mq|hq|sd)default\.jpg/, '/maxresdefault.jpg').replace(/\/(mqdefault|hqdefault|sddefault)\.webp/, '/maxresdefault.webp');

// The first thing of a tab, large, like a console's video app: its picture across the page, the title, one button.
export function Featured({ load, onOpen, label, k, preview }: { load: () => Promise<Card[]>; onOpen: (c: Card) => void; label: string; k: string; preview?: boolean }) {
  // The banner takes the focus when the tab opens (not the search field, which keeps B to itself), unless the focus
  // goes back to a card opened before.
  const first = !useContext(RestoreFocus);
  const [c, setC] = useState<Card | null>(null);
  const [failed, setFailed] = useState(false);
  const [list, setList] = useState<Card[]>([]);
  const [focused, setFocused] = useState(false);
  // Steam marks the focused element with the focus class and sends it no DOM focus event: the class is watched.
  const pic = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = pic.current?.parentElement;
    if (!host) return;
    const look = () => setFocused(host.classList.contains('md-card-focus'));
    const watch = new MutationObserver(look);
    watch.observe(host, { attributes: true, attributeFilter: ['class'] }); look();
    return () => watch.disconnect();
  }, [c]);
  // Nothing to show (an error, an empty list): no banner rather than a grey shape for ever; the rows say why.
  useEffect(() => { let dead = false; setFailed(false);
    const take = (l: Card[]) => { setC(l.find((x) => x.thumb) || null); setList(l); setFailed(!l.some((x) => x.thumb)); };
    const was = kept(k); if (was) take(was);
    if (fresh(k)) return;
    load().then((l) => { keep(k, l); if (!dead) take(l); }).catch(() => { if (!dead && !was) setFailed(true); }); return () => { dead = true; }; }, [k]);
  // The banner is the same element while it loads (its grey shape) and once it is there. A tab changed by
  // LB / RB gives it the controller's focus at once (autoFocus), and keeps it there when the picture comes: before, the
  // focus fell on the search field or nowhere, then jumped to the banner when it appeared.
  if (!c && failed) return null;
  return (
    <Focusable onActivate={() => { if (c) opened(list, c, onOpen); }} className="md-card md-hero" focusClassName="md-card-focus" noFocusRing autoFocus={first}
      onOKActionDescription={cardVerb(c)}
      style={{ position: 'relative', height: 300, borderRadius: 18, overflow: 'hidden', margin: '0 6px 22px' }}>
      <div ref={pic} className={c ? 'md-pic' : 'md-pic md-skel'} style={{ position: 'absolute', inset: 0, borderRadius: 18,
        ...(c ? { background: `center/cover url("${big(c.thumb)}"), center/cover url("${c.thumb}")` } : {}) }}>
        {c && preview && c.live && focused && <Preview card={c} />}
      </div>
      {c && <>
      <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(90deg, ${cxMix(cx.ink, 95)} 0%, ${cxMix(cx.ink, 70)} 45%, ${cxMix(cx.ink, 5)} 80%)`, borderRadius: 18 }} />
      <div style={{ position: 'absolute', left: 36, bottom: 30, right: '40%' }}>
        <div style={{ color: cx.accent, fontSize: fs(16), fontWeight: 800 }}>{c.live ? tr('En direct', 'Live') : label}</div>
        <FitTitle text={plain(c.title)} base={30} lines={2} lineHeight={1.15} style={{ color: cx.text, fontWeight: 800, marginTop: 8 }} />
        {c.sub && <div style={{ color: cxMix(cx.text, 80), fontSize: fs(16), marginTop: 8 }}>{[plain(c.sub), c.live ? viewers(c.viewers) : ''].filter(Boolean).join(' · ')}</div>}
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, marginTop: 16, padding: '10px 22px', borderRadius: 999, background: cx.accent, color: cx.onAccent, fontWeight: 700, fontSize: fs(16) }}>
          {playsAtOnce(c) ? '▶ ' : ''}{cardVerb(c)}</div>
      </div>
      </>}
    </Focusable>
  );
}

// The banner of the Jellyfin tab, as the server's « Media Bar » plugin shows it in Jellyfin's web client
// (api.jellyfinSpotlight: its list.txt, else films and series at random): the backdrop across the page, the logo (else
// the title), the year, rating and genres, the overview, « Voir ». It turns every 9 s while nobody is on it; on it,
// Left and right turn it, A opens the film or series. The dots say where it is.
// It turns only while the screen is active (activity.ts: a press within a minute, Steam's window
// shown); at rest it keeps its picture, and turns again from the next press.
const spots: { at: number; list: api.Spot[] } = { at: 0, list: [] };
export const TURN_MS = 9000;
export function Spotlight({ onOpen }: { onOpen: (c: Card) => void }) {
  const first = !useContext(RestoreFocus);
  const [list, setList] = useState<api.Spot[]>(spots.list);
  const [at, setAt] = useState(0);
  const [focused, setFocused] = useState(false);
  const [failed, setFailed] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => { let dead = false; if (Date.now() - spots.at < FRESH_MS && spots.list.length) return;
    api.jellyfinSpotlight().then((l) => { spots.at = Date.now(); spots.list = l; if (!dead) { setList(l); setFailed(!l.length); } }).catch(() => { if (!dead && !spots.list.length) setFailed(true); });
    return () => { dead = true; }; }, []);
  useEffect(() => {
    const el = host.current; if (!el) return;
    const look = () => setFocused(el.classList.contains('md-card-focus'));
    const watch = new MutationObserver(look); watch.observe(el, { attributes: true, attributeFilter: ['class'] }); look();
    return () => watch.disconnect();
  }, [list.length]);
  // it turns only while shown and no game runs (useGame): nothing at all during a game
  const gaming = useGame();
  const [noLogo, setNoLogo] = useState('');      // A title logo that does not load: the title in words
  // the presses are read on the window that shows the banner (Steam's Big Picture window), its document says whether it is hidden
  useEffect(() => watchInput(host.current?.ownerDocument?.defaultView), []);
  useEffect(() => { if (focused || gaming || list.length < 2) return;
    const id = setInterval(() => { if (isActive(Date.now(), host.current?.ownerDocument)) setAt((n) => (n + 1) % list.length); }, TURN_MS);
    return () => clearInterval(id); }, [focused, gaming, list.length]);
  if (failed) return null;
  const s = list[at % Math.max(1, list.length)];
  const turn = (step: number) => setAt((n) => (n + step + list.length) % list.length);
  return (
    <Focusable ref={host} className="md-card md-hero" focusClassName="md-card-focus" noFocusRing autoFocus={first}
      onActivate={() => { if (s) onOpen(s.card); }} onOKActionDescription={cardVerb(s?.card)}
      onGamepadDirection={(e: any) => { const b = e?.detail?.button; if (list.length > 1 && (b === GamepadButton.DIR_LEFT || b === GamepadButton.DIR_RIGHT)) { turn(b === GamepadButton.DIR_LEFT ? -1 : 1); return true; } return false; }}
      style={{ position: 'relative', height: 380, borderRadius: 18, overflow: 'hidden', margin: '0 6px 22px' }}>
      <div className={s ? 'md-pic' : 'md-pic md-skel'} style={{ position: 'absolute', inset: 0, borderRadius: 18 }}>
        {list.map((x, n) => <div key={x.card.id} style={{ position: 'absolute', inset: 0, background: `center/cover url("${x.backdrop}")`, opacity: n === at ? 1 : 0, transition: `opacity ${dur(700)} ease` }} />)}
      </div>
      {s && <>
        <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(90deg, ${cxMix(cx.ink, 94)} 0%, ${cxMix(cx.ink, 72)} 42%, ${cxMix(cx.ink, 0)} 78%), linear-gradient(0deg, ${cxMix(cx.ink, 70)} 0%, transparent 40%)`, borderRadius: 18 }} />
        <div style={{ position: 'absolute', left: 40, bottom: 34, right: '42%' }}>
          {s.logo && noLogo !== s.logo ? <img src={s.logo} alt="" onError={() => setNoLogo(s.logo!)} style={{ maxWidth: 420, maxHeight: 120, objectFit: 'contain', objectPosition: 'left bottom', display: 'block', filter: `drop-shadow(0 4px 18px ${cxMix(cx.shade, 60)})` }} />
            : <div style={{ color: cx.text, fontSize: fs(34), fontWeight: 800, lineHeight: 1.1 }}>{plain(s.card.title)}</div>}
          {!!s.meta.length && <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14, color: cxMix(cx.text, 85), fontSize: fs(16), fontWeight: 600 }}>
            {s.meta.map((m, n) => <span key={n}>{n ? '· ' : ''}{m}</span>)}</div>}
          {s.overview && <div style={{ color: cxMix(cx.text, 78), fontSize: fs(16), lineHeight: 1.45, marginTop: 10, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{s.overview}</div>}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, marginTop: 16, padding: '10px 22px', borderRadius: 999, background: cx.accent, color: cx.onAccent, fontWeight: 700, fontSize: fs(16) }}>{cardVerb(s.card)}</div>
        </div>
        {list.length > 1 && <div style={{ position: 'absolute', right: 28, bottom: 26, display: 'flex', gap: 7, alignItems: 'center' }}>
          {list.map((_x, n) => <span key={n} style={{ width: n === at ? 22 : 8, height: 8, borderRadius: 999, background: n === at ? cx.accent : cxMix(cx.text, 35), transition: `width ${dur(300)} ease` }} />)}
        </div>}
      </>}
    </Focusable>
  );
}
