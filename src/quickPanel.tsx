// The quick access menu during a game. Two sections beside « En cours » (host.tsx): where the picture is over the game (corner,
// moves by 5 % of the screen, width, hidden or shown), and short lists to play something else without leaving the game.
// Each list is asked when its heading is pressed: nothing is read in the background.
// The queue (« File de lecture »): what follows, the previous and the next one, the random order,
// each item played or removed; it follows the queue's own changes (playQueue.ts), never by polling.
import { useEffect, useRef, useState } from 'react';
import { ButtonItem, DialogButton, DropdownItem, Field, Focusable, PanelSection, PanelSectionRow, SliderField, TextField, ToggleField } from '@decky/ui';
import * as api from './api';
import * as jellyfin from './jellyfin';
import * as session from './session';
import type { Source } from './player';
import { plain, tr } from './i18n';
import { CX_WORDS, CxStatusRow } from './ui/console';
import { PIP_SIZES, nudge, shortList, type PipGeometry } from './background';
import { followedLive, liveSource, nothingLive, startHere, ytSource } from './listen';
import * as playQueue from './playQueue';
import { historyShown } from './recent';
import { FaChevronDown, FaChevronRight, FaPlay, FaTimes } from 'react-icons/fa';

const DEFAULT: PipGeometry = { corner: 'top-right', dx: 0, dy: 0, width: 30 };
const btn = { flex: 1, minWidth: 0 } as const;

export function PictureControls({ s }: { s: session.Session }) {
  const [g, setG] = useState<PipGeometry | null>(null);
  useEffect(() => { void api.settings().then((x) => setG(x.pip || DEFAULT)).catch(() => setG(DEFAULT)); }, []);
  if (g === null) return null;
  const save = (next: PipGeometry) => { setG(next); void api.saveSettings({ pip: next as any }); };
  const hidden = !!s.pip?.hidden;
  return <PanelSection title={tr('Image', 'Picture')}>
    <PanelSectionRow><ButtonItem layout="below" onClick={() => session.pipHidden(!hidden)}
      description={hidden ? tr('Le son continue.', 'The sound keeps playing.') : ''}>{hidden ? tr('Afficher l’image', 'Show the picture') : tr('Masquer l’image', 'Hide the picture')}</ButtonItem></PanelSectionRow>
    <PanelSectionRow><DropdownItem label={tr('Coin', 'Corner')} selectedOption={g.corner || 'top-right'} onChange={(o: any) => save({ ...g, corner: o.data, dx: 0, dy: 0 })}
      rgOptions={[['top-right', tr('En haut à droite', 'Top right')], ['top-left', tr('En haut à gauche', 'Top left')], ['bottom-right', tr('En bas à droite', 'Bottom right')],
        ['bottom-left', tr('En bas à gauche', 'Bottom left')]].map(([data, label]) => ({ data, label }))} /></PanelSectionRow>
    <PanelSectionRow><Focusable flow-children="row" style={{ display: 'flex', gap: 8 }}>
      <DialogButton style={btn} onClick={() => save(nudge(g, 'left'))} aria-label={tr('Vers la gauche', 'Left')}>◀</DialogButton>
      <DialogButton style={btn} onClick={() => save(nudge(g, 'up'))} aria-label={tr('Vers le haut', 'Up')}>▲</DialogButton>
      <DialogButton style={btn} onClick={() => save(nudge(g, 'down'))} aria-label={tr('Vers le bas', 'Down')}>▼</DialogButton>
      <DialogButton style={btn} onClick={() => save(nudge(g, 'right'))} aria-label={tr('Vers la droite', 'Right')}>▶</DialogButton>
    </Focusable></PanelSectionRow>
    <PanelSectionRow><SliderField label={tr('Taille (% de la largeur)', 'Size (% of the width)')} value={g.width || 30} min={20} max={60} step={5} showValue
      onChange={(v: number) => save({ ...g, width: v })} /></PanelSectionRow>
    <PanelSectionRow><Focusable flow-children="row" style={{ display: 'flex', gap: 8 }}>
      {(['s', 'm', 'l'] as const).map((k) => <DialogButton key={k} style={btn} onClick={() => save({ ...g, width: PIP_SIZES[k] })}>
        {k === 's' ? tr('Petite', 'Small') : k === 'm' ? tr('Moyenne', 'Medium') : tr('Grande', 'Large')}</DialogButton>)}
      <DialogButton style={btn} onClick={() => save({ ...g, dx: 0, dy: 0 })}>{tr('Recentrer', 'Reset')}</DialogButton>
    </Focusable></PanelSectionRow>
  </PanelSection>;
}

type ListKey = 'resume' | 'subs' | 'live' | 'jf' | 'search';
type Item = { key: string; title: string; sub?: string; make: (audio: boolean) => Promise<Source> };

/** Short lists to play something else from the quick access menu: during a game it goes over the game (picture or sound,
 * as Settings › Lecture says), elsewhere into the player. */
export function ChangeContent({ inGame }: { inGame: boolean }) {
  const [open, setOpen] = useState<ListKey | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [said, setSaid] = useState('');
  const [q, setQ] = useState('');
  const request = useRef(0);
  const showing = useRef<ListKey | null>(null);
  const starting = useRef(false);
  useEffect(() => () => { request.current++; }, []);
  const yt = (c: api.Card): Item => ({ key: 'yt' + c.id, title: c.title, sub: c.sub, make: (audio) => ytSource(c.id, audio) });
  const select = (k: ListKey | null, message = '') => {
    showing.current = k;
    setOpen(k);
    setItems([]);
    setSaid(message);
    return ++request.current;
  };
  const load = async (k: ListKey) => {
    if (showing.current === k) { select(null); return; }
    const id = select(k, tr('Chargement…', 'Loading…'));
    try {
      let list: Item[] = [];
      if (k === 'resume') {
        // the History and, Jellyfin signed in, its « Continuer » (any device), the latest first: one list, by date
        const st = await api.settings();
        const mine = (st.history || []).map((h) => ({ card: { kind: 'video', id: h.id, title: h.title, sub: h.author } as api.Card, at: Number(h.at) || 0 }));
        const theirs = st.jellyfin?.token ? (await api.jellyfinResume().catch(() => [] as api.Card[])).map((c) => ({ card: c, at: Number(c.at) || 0 })) : [];
        const both = [...mine, ...theirs].sort((a, b) => b.at - a.at).map((x) => x.card);
        list = shortList(both, ['video', 'jellyfin'], 10).map((c) => (c.kind === 'jellyfin' ? { key: 'jf' + c.id, title: c.title, sub: c.sub, make: () => jellyfin.source(c.id, false) } : yt(c)));
      }
      else if (k === 'subs') { const subs = await api.followed(); list = shortList(await api.ytFeed(subs.map((x) => x.id)), ['video']).map(yt); }
      else if (k === 'live') list = shortList(await followedLive(), ['live', 'kick'], 10).map((c) => ({ key: c.kind + c.id, title: c.title, sub: c.sub, make: () => liveSource(c) }));
      else if (k === 'jf') {
        const cards = [...await api.jellyfinResume().catch(() => []), ...await api.jellyfinNextUp().catch(() => [])];
        list = shortList(cards, ['jellyfin'], 10).map((c) => ({ key: 'jf' + c.id, title: c.title, sub: c.sub, make: () => jellyfin.source(c.id, false) }));
      }
      if (request.current !== id) return;
      setItems(list); setSaid(list.length ? '' : k === 'live' ? nothingLive() : tr('Rien ici pour l’instant.', 'Nothing here yet.'));
    } catch (e: any) { if (request.current === id) setSaid(String(e?.message || e)); }
  };
  const search = async () => {
    if (!q.trim()) return;
    const id = select('search', tr('Recherche…', 'Searching…'));
    try {
      const list = shortList(await api.ytSearch(q.trim()), ['video']).map(yt);
      if (request.current !== id) return;
      setItems(list); setSaid(list.length ? '' : tr('Aucun résultat.', 'No result.'));
    } catch (e: any) { if (request.current === id) setSaid(String(e?.message || e)); }
  };
  const choose = async (it: Item) => {
    if (starting.current) return;
    starting.current = true;
    const id = request.current;
    setSaid(tr('Ouverture…', 'Opening…'));
    try {
      const message = await startHere(it.make, inGame);
      if (request.current === id) setSaid(message);
    } catch (e: any) { if (request.current === id) setSaid(String(e?.message || e)); }
    finally { starting.current = false; }
  };
  const heading = (k: ListKey, label: string) => <PanelSectionRow key={k}><ButtonItem layout="below" onClick={() => void load(k)}>{open === k
    ? <FaChevronDown aria-hidden="true" style={{ width: 12, height: 12, marginRight: 8 }} /> : <FaChevronRight aria-hidden="true" style={{ width: 12, height: 12, marginRight: 8 }} />}{label}</ButtonItem></PanelSectionRow>;
  const list = (k: ListKey) => open === k ? items.map((it) => <PanelSectionRow key={it.key}><ButtonItem layout="below" description={plain(it.sub || '')} onClick={() => void choose(it)}>{plain(it.title)}</ButtonItem></PanelSectionRow>) : null;
  return <PanelSection title={inGame ? tr('Pendant le jeu', 'During the game') : tr('Changer de contenu', 'Play something else')}>
    {historyShown() ? <>{heading('resume', tr('Reprendre', 'Resume'))}{list('resume')}</> : null}
    {heading('subs', tr('Abonnements', 'Subscriptions'))}{list('subs')}
    {heading('live', tr('En direct', 'Live now'))}{list('live')}
    {heading('jf', tr('Jellyfin · continuer et à suivre', 'Jellyfin · continue and up next'))}{list('jf')}
    <PanelSectionRow><TextField label={tr('Rechercher sur YouTube', 'Search YouTube')} value={q} onChange={(e: any) => setQ(e.target.value)} /></PanelSectionRow>
    <PanelSectionRow><ButtonItem layout="below" onClick={() => void search()}>{tr('Rechercher', 'Search')}</ButtonItem></PanelSectionRow>
    {list('search')}
    {said && <CxStatusRow tone="info" label={said} />}
  </PanelSection>;
}

/** The queue in the quick access menu — shown when it holds something (or something to go back to). A plays an
 * item now, the cross removes it; « Précédent » and « Suivant » go through it, as what plays goes (picture, sound, mini-player). */
export function QueueSection({ inGame }: { inGame: boolean }) {
  const [q, setQ] = useState(playQueue.get());
  const [said, setSaid] = useState('');
  useEffect(() => playQueue.on(setQ), []);
  if (!q.items.length && !q.previous.length) return null;
  const go = async (make: (audio: boolean) => Promise<Source | null>) => {
    setSaid(tr('Ouverture…', 'Opening…'));
    try { setSaid(await startHere(make, inGame)); } catch (e: any) { setSaid(String(e?.message || e)); }
  };
  const next = playQueue.upcoming();
  return <PanelSection title={tr('File de lecture', 'Queue')}>
    {/* what follows as the label, who it comes from under it; each item numbered, ▸ for the one that follows */}
    <PanelSectionRow><Field label={next ? `${tr('À suivre', 'Up next')}${tr(' : ', ': ')}${plain(next.title)}` : tr('La file est vide', 'The queue is empty')}
      description={[next?.author ? plain(next.author) : '', q.items.length ? tr(`${q.items.length} dans la file, avant les suggestions`, `${q.items.length} in the queue, before the suggestions`) : ''].filter(Boolean).join(' · ')} /></PanelSectionRow>
    <PanelSectionRow><Focusable flow-children="row" style={{ display: 'flex', gap: 8 }}>
      {q.previous.length > 0 && <DialogButton style={btn} onClick={() => void go(playQueue.back)}>{tr('Précédent', 'Previous')}</DialogButton>}
      {next && <DialogButton style={btn} onClick={() => void go(playQueue.advance)}>{session.get() ? tr('Suivant', 'Next') : tr('Lire la file', 'Play the queue')}</DialogButton>}
    </Focusable></PanelSectionRow>
    {q.items.length > 1 && <PanelSectionRow><ToggleField label={tr('Lecture aléatoire', 'Shuffle')} checked={q.shuffle} onChange={(v: boolean) => playQueue.shuffle(v)} /></PanelSectionRow>}
    {q.items.map((it, i) => <PanelSectionRow key={it.id}><Focusable flow-children="row" style={{ display: 'flex', gap: 8 }}>
      <DialogButton style={{ flex: 1, minWidth: 0, textAlign: 'left', whiteSpace: 'normal', ...CX_WORDS, lineHeight: 1.3 }} onClick={() => void go((audio) => playQueue.playAt(i, audio))}>
        {/* The one that follows marked by an icon, not by « ▸ » written in the text (charter: no mark in the text) */}
        {i === q.next ? <FaPlay aria-label={tr('À suivre', 'Up next')} style={{ width: 12, height: 12, marginRight: 8, verticalAlign: 'baseline' }} /> : `${i + 1}. `}{plain(it.title)}</DialogButton>
      <DialogButton style={{ flex: '0 0 auto', minWidth: 0, width: 48, padding: 0 }} aria-label={tr('Retirer de la file', 'Remove from the queue')} onClick={() => playQueue.remove(i)}><FaTimes /></DialogButton>
    </Focusable></PanelSectionRow>)}
    {q.items.length > 1 && <PanelSectionRow><ButtonItem layout="below" onClick={playQueue.clear}>{tr('Vider la file', 'Clear the queue')}</ButtonItem></PanelSectionRow>}
    {said && <CxStatusRow tone="info" label={said} />}
  </PanelSection>;
}
