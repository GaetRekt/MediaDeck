// The « à la une » mosaic at the top of each service's home — one large card and four small ones, the title on a
// shade at the bottom of the picture, and a small line under it: « source · il y a 12 min », or « en direct · 1 234
// spectateurs ». What fills it and how the controller moves in it: mosaic.ts (run as it is in the tests). Its cards come
// from the rows the home loads anyway, read once (cards.tsx: loadRow) — the mosaic asks for nothing of its own.
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Focusable, GamepadButton } from '@decky/ui';
import { Card } from './api';
import { ago, plain, tr, viewersExact } from './i18n';
import { big as largest, cardKey, fresh, InMosaic, kept, loadRow, NOT_FEATURED, opened, RestoreFocus, Row } from './cards';
import { metaOf, mosaicMove, pickMosaic, type Dir } from './mosaic';
import { Preview } from './preview';
import { CX_WORDS, cx, cxMix } from './ui/console';
import { dur, fs } from './look';
import { FitTitle } from './fitTitle';
import { cardVerb } from './cardVerb';

/** Where the mosaic's cards come from: rows of the home (`null` while they are not known yet), and what is taken of them
 * once they are all loaded. `pick` instead: given the rows as they come (undefined while one loads), the cards and the
 * label to show, or undefined to wait (YouTube's thematic rows: the first one that has cards). */
export type MosaicSource = { label: string; rows: Row[] | null; take?: (lists: Card[][]) => Card[];
  pick?: (lists: (Card[] | undefined)[]) => { cards: Card[]; label: string } | undefined };

// The large card is nearly half the screen: it grows less, so that its ring stays clear of the cards beside it (MOSAIC_GAP).
export const MOSAIC_GAP = 20;
// Transform and opacity only: the lift of the card in focus, its ring appearing, a picture appearing once loaded.
export const MOSAIC_CSS = `
.md-mo .md-mo-lift{transition:transform ${dur(180)} cubic-bezier(.2,.8,.2,1);}
.md-mo.md-card-focus .md-mo-lift{transform:scale(1.025);}
.md-mo-big.md-card-focus .md-mo-lift{transform:scale(1.015);}
.md-mo .md-mo-ring{opacity:0;transition:opacity ${dur(180)} ease;}
.md-mo.md-card-focus .md-mo-ring{opacity:1;}
.md-mo .md-mo-img{opacity:0;transition:opacity ${dur(300)} ease;}
.md-mo .md-mo-img.md-mo-in{opacity:1;}`;

const DIRS: Record<number, Dir> = { [GamepadButton.DIR_UP]: 'up', [GamepadButton.DIR_DOWN]: 'down', [GamepadButton.DIR_LEFT]: 'left', [GamepadButton.DIR_RIGHT]: 'right' };

// Each row of a source, as loaded: undefined while it is asked for, [] when it failed (the row below says why).
function useLists(sources: MosaicSource[]) {
  const rows = sources.flatMap((x) => x.rows || []);
  const keys = rows.map((r) => r.key).join('|');
  const [lists, setLists] = useState<Record<string, Card[]>>(() => {
    const out: Record<string, Card[]> = {};
    rows.forEach((r) => { const was = kept(r.key); if (was) out[r.key] = was; });
    return out;
  });
  useEffect(() => {
    let dead = false;
    const set = (key: string, cards: Card[]) => { if (!dead) setLists((l) => (l[key] === cards ? l : { ...l, [key]: cards })); };
    rows.forEach((r) => {
      const was = kept(r.key);
      if (was) set(r.key, was);
      if (fresh(r.key)) return;
      loadRow(r).then((c) => set(r.key, c)).catch(() => { if (!was) set(r.key, []); });
    });
    return () => { dead = true; };
  }, [keys]);
  const of = (x: MosaicSource): { cards: Card[]; label: string } | undefined => {
    if (!x.rows) return undefined;
    const got = x.rows.map((r) => lists[r.key]);
    if (x.pick) return x.pick(got);
    return got.every(Boolean) && x.take ? { cards: x.take(got as Card[][]), label: x.label } : undefined;
  };
  return of;
}

// A short card wrapped its line after « Chaîne · », the dot left alone at the end, and its
// text was 15 px (under the charter's 16). Each part after the first carries its dot in front of it, in the room a negative
// margin gives: a part that begins a line has its dot outside the box (clipped), so a line never ends nor starts with « · ».
const SEP = 14;
function MetaLine({ card, big }: { card: Card; big: boolean }) {
  const m = metaOf(card);
  const parts = [m.source ? plain(m.source) : '', ...(m.live ? [tr('en direct', 'live'), viewersExact(m.viewers)] : [m.at ? ago(m.at) : ''])].filter(Boolean);
  if (!parts.length) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: big ? 8 : 4, color: cxMix(cx.text, 74), fontSize: fs(big ? 17 : 16), lineHeight: 1.25, minWidth: 0 }}>
      {/* the live mark by the first line, even when the line wraps */}
      {m.live && <span style={{ height: '1.25em', display: 'flex', alignItems: 'center', flex: '0 0 auto' }}><span style={{ width: 8, height: 8, borderRadius: 4, background: cx.live }} /></span>}
      <div style={{ flex: '1 1 auto', minWidth: 0, overflow: 'hidden' }}>
        <div className="md-meta" style={{ display: 'flex', flexWrap: 'wrap', rowGap: 2, marginLeft: -SEP }}>
          {/* The channel's whole name, on its own line when the place is short (never « … ») */}
          {parts.map((t, i) => <span key={i} style={{ position: 'relative', paddingLeft: SEP, minWidth: 0, ...CX_WORDS, ...(i ? { flex: '0 0 auto' } : {}) }}>
            <span aria-hidden="true" style={{ position: 'absolute', left: SEP / 2 - 3 }}>·</span>{t}</span>)}
        </div>
      </div>
    </div>
  );
}

function Tile({ card, at, cards, onOpen, preview, first, place, into }: { card?: Card; at: number; cards: Card[]; onOpen: (c: Card) => void;
  preview: boolean; first: boolean; place: (at: number, dir: Dir) => boolean; into: (el: HTMLDivElement | null) => void }) {
  const big = at === 0;
  const back = useContext(RestoreFocus);
  const restore = !!card && back === cardKey(card);
  const host = useRef<HTMLDivElement | null>(null);
  // Steam marks the card in focus with a class and sends it no focus event: the class is watched (the large card only,
  // for the muted preview of a live stream).
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const el = host.current; if (!el || !big) return;
    const look = () => setFocused(el.classList.contains('md-card-focus'));
    const watch = new MutationObserver(look); watch.observe(el, { attributes: true, attributeFilter: ['class'] }); look();
    return () => watch.disconnect();
  }, [big]);
  const pic = card ? card.wide || card.thumb : '';
  const radius = 12;
  return (
    <Focusable ref={(el: HTMLDivElement | null) => { host.current = el; into(el); }}
      className={'md-card md-mo' + (big ? ' md-mo-big' : '') + (restore ? ' md-restore' : '')} focusClassName="md-card-focus" noFocusRing
      autoFocus={big ? first : restore} onActivate={() => { if (card) opened(cards, card, onOpen); }}
      onOKActionDescription={cardVerb(card)}
      onGamepadDirection={(e: any) => { const dir = DIRS[e?.detail?.button]; return dir ? place(at, dir) : false; }}
      // the large card is 16:9 and sets the height of the two lines; the small ones fill their place in them
      style={{ position: 'relative', minWidth: 0, ...(big ? { gridColumn: '1 / span 2', gridRow: '1 / span 2', aspectRatio: '16 / 9' } : {}) }}>
      <div className="md-mo-lift" style={{ position: 'absolute', inset: 0 }}>
        <div style={{ position: 'absolute', inset: 0, borderRadius: radius, overflow: 'hidden', background: cx.surface }}>
          {/* the large card asks for YouTube's largest picture, and falls back to the card's own when there is none */}
          {pic && <img className="md-mo-img" src={big ? largest(pic) : pic} alt="" loading={big ? 'eager' : 'lazy'} onLoad={(e) => e.currentTarget.classList.add('md-mo-in')}
            onError={(e) => { if (e.currentTarget.src !== pic) e.currentTarget.src = pic; }}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />}
          {card && big && preview && card.live && focused && <Preview card={card} />}
          {card && <>
            <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(0deg, ${cxMix(cx.shade, 86)} 0%, ${cxMix(cx.shade, 52)} ${big ? 30 : 42}%, transparent ${big ? 58 : 78}%)` }} />
            <div style={{ position: 'absolute', left: big ? 28 : 16, right: big ? 28 : 16, bottom: big ? 24 : 14 }}>
              <FitTitle text={plain(card.title)} base={big ? 28 : 16} lines={2} lineHeight={1.2} style={{ color: cx.text, fontWeight: 600 }} />
              <MetaLine card={card} big={big} />
            </div>
            {card.progress ? <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, background: cxMix(cx.text, 20) }}>
              <div style={{ width: `${Math.min(100, card.progress * 100)}%`, height: '100%', background: cx.accent }} /></div> : null}
          </>}
        </div>
        <div className="md-mo-ring" style={{ position: 'absolute', inset: 0, borderRadius: radius, boxShadow: cx.ringArt, pointerEvents: 'none' }} />
      </div>
    </Focusable>
  );
}

/**
 * The mosaic: `primary` first (followed channels live, subscriptions, « Continuer »…), completed or replaced by
 * `fallback` (the most watched, trending, latest additions). The large card takes the focus when the tab opens (unless
 * a card opened before takes it back); → goes through the small ones in reading order, then to the first row.
 */
// `holdsTop`: the mosaic is the tab's first row (Kick: no search above it): Up from its top cards stays in MediaDeck.
export function Mosaic({ primary, fallback, onOpen, preview = false, holdsTop = false }: { primary: MosaicSource; fallback: MosaicSource; onOpen: (c: Card) => void; preview?: boolean; holdsTop?: boolean }) {
  const first = !useContext(RestoreFocus);
  const of = useLists([primary, fallback]);
  const got1 = of(primary), got2 = of(fallback);
  const picked = pickMosaic(got1?.cards, got2?.cards);
  const box = useRef<HTMLDivElement | null>(null);
  const tiles = useRef<(HTMLDivElement | null)[]>([]);
  // The rows below are told what is up here before the screen is painted: they go on with the rest (cards.tsx InMosaic)
  const tell = useContext(InMosaic);
  const from = [primary, fallback].flatMap((x) => x.rows || []).map((r) => r.key).join('\n'), shown = picked.cards.map(cardKey).join('\n');
  useLayoutEffect(() => { tell?.(shown ? { rows: from, cards: shown } : NOT_FEATURED); }, [tell, from, shown]);
  useLayoutEffect(() => () => tell?.(NOT_FEATURED), [tell]);
  // While it loads, the same five places stand (grey): the large one holds the focus and keeps it once the pictures come.
  if (picked.ready && !picked.cards.length) return null;
  const count = picked.ready ? picked.cards.length : 5;
  // The first card below the mosaic, in the tab shown (the first row's).
  const toRow = () => {
    const root = box.current; if (!root) return true;
    const scope = root.closest('.md-tab') || root.ownerDocument;
    const next = Array.from(scope.querySelectorAll('.md-card')).find((el) => !root.contains(el) && (root.compareDocumentPosition(el) & 4)) as HTMLElement | undefined;
    next?.focus();
    return true;
  };
  const place = (at: number, dir: Dir): boolean => {
    const to = mosaicMove(at, dir, count);
    if (to === null) return false;
    if (to === 'row') return toRow();
    if (to !== 'stay') tiles.current[to]?.focus();
    return true;
  };
  // where the cards come from, as it is: the row the second choice was taken from (« Jeux vidéo », « Directs »…)
  const from2 = got2?.label || fallback.label, from1 = got1?.label || primary.label;
  const label = picked.from === 'both' ? `${from1} · ${from2}` : picked.from === 'fallback' ? from2 : picked.from === 'primary' ? from1 : '';
  return (
    <div ref={box} className="md-mosaic" style={{ margin: '0 6px 24px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, margin: '0 0 12px 2px', minHeight: 28 }}>
        <span style={{ color: cx.text, fontSize: fs(22), fontWeight: 700 }}>{tr('À la une', 'Featured')}</span>
        {label && <span style={{ color: cx.dim, fontSize: fs(16) }}>{label}</span>}
      </div>
      <Focusable flow-children="grid" onGamepadDirection={holdsTop ? (e: any) => e?.detail?.button === GamepadButton.DIR_UP : undefined} style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: MOSAIC_GAP }}>
        {Array.from({ length: count }).map((_, at) => {
          const card = picked.ready ? picked.cards[at] : undefined;
          // keyed by place: the large card stays the same element from its grey shape to its picture (the focus stays on it)
          return <Tile key={at} card={card} at={at} cards={picked.cards} onOpen={onOpen} preview={preview} first={first}
            place={place} into={(el) => { tiles.current[at] = el; }} />;
        })}
      </Focusable>
    </div>
  );
}
