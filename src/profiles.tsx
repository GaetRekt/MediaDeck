// Profile pages (YouTube, Twitch, Kick channels) and the YouTube video sheet, laid out like a console's video app: a
// wide header over the banner or the picture, the main action first under the focus, a row of clear pill buttons.
import { type ComponentType, ReactNode, createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Focusable, GamepadButton } from '@decky/ui';
import { FaArrowLeft, FaBell, FaCheck, FaCheckCircle, FaClock, FaCog, FaHeart, FaInfoCircle, FaListUl, FaPlay, FaRedo, FaUser } from 'react-icons/fa';
import * as api from './api';
import { explain } from './errors';
import { byline, colon, pct, plain, tr, viewers } from './i18n';
import { Card, Profile, VideoSheet } from './api';
import { cx, CX_WORDS, CxButton, CxChip, cxMix, cxPageWidth, CxStatus } from './ui/console';
import * as playQueue from './playQueue';
import * as session from './session';
import { useGame } from './useGame';
import { END_GAP, MIN_AT, clockOf } from './resume';
import { MINI_SIZES, chipFs, fs } from './look';
import { FitTitle } from './fitTitle';

const muted = cx.dim;

// Up from the first row of a view stays in MediaDeck. Steam otherwise took the focus
// up to its own white search bar, out of the charter. Put on the first row only: an ancestor would hold every Up under it.
export const holdTop = (e: any) => e?.detail?.button === GamepadButton.DIR_UP;

// Ways out the page gives to what it shows: its Settings tab, and the view before (B does the same; none on a tab's
// home, where B leaves MediaDeck).
export const PageNav = createContext<{ settings?: () => void; back?: () => void }>({});

// An error in words, with what to do: the Settings tab when the instance is the cause, back to the view before. Its
// buttons hold the controller's focus, so B goes back in MediaDeck instead of out of it (never to Steam's home).
export function ErrorPanel({ error, page = true }: { error: any; page?: boolean }) {
  const nav = useContext(PageNav);
  const e = explain(error);
  const toSettings = e.settings && nav.settings;
  return (
    <div style={{ padding: page ? '30px 32px' : '8px 8px 12px' }}>
      <div style={{ fontSize: fs(page ? 19 : 15), lineHeight: 1.45, maxWidth: 900, color: cx.text }}><CxStatus tone="error" label={e.text} /></div>
      {(toSettings || nav.back) && <Focusable flow-children="row" style={{ display: 'flex', gap: 12, marginTop: page ? 18 : 10, flexWrap: 'wrap' }}>
        {toSettings && <CxButton kind={(page) ? "main" : "plain"} className={(page) ? "md-first" : undefined} icon={<FaCog />} onClick={nav.settings!}>{tr('Ouvrir les paramètres', 'Open the settings')}</CxButton>}
        {nav.back && <CxButton className={(page && !toSettings) ? "md-first" : undefined} icon={<FaArrowLeft />} onClick={nav.back}>{tr('Retour', 'Back')}</CxButton>}
      </Focusable>}
    </div>
  );
}

// While a page loads, it holds the controller's focus: B then goes back in MediaDeck, not out of it.
function Loading() {
  return <Focusable className="md-first" noFocusRing onActivate={() => {}} onOKActionDescription="" style={{ padding: 30, color: muted }}><CxStatus tone="busy" label={tr('Chargement…', 'Loading…')} /></Focusable>;
}

// A long text read with the controller: one paragraph after another, the page follows the focus.
export function LongText({ text }: { text: string }) {
  const paras = (text || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
  if (!paras.length) return null;
  return (
    <Focusable flow-children="column" style={{ maxWidth: cxPageWidth('reading'), margin: '4px 0 18px' }}>
      {paras.map((p, i) => <Focusable key={i} className="cx-item" noFocusRing onActivate={() => {}} onOKActionDescription="" focusClassName="cx-focus-flat"
        onGamepadFocus={(e: any) => e.currentTarget?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })}
        style={{ color: cxMix(cx.text, 85), fontSize: fs(16), lineHeight: 1.5, padding: '4px 10px', borderRadius: 6, whiteSpace: 'pre-wrap' }}>{p}</Focusable>)}
    </Focusable>
  );
}

const clamp = (lines: number) => ({ display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical' as const, overflow: 'hidden' });

function Hero({ backdrop, children }: { backdrop?: string; children: ReactNode }) {
  return (
    <div style={{ position: 'relative', minHeight: 300, margin: '-12px -24px 8px', padding: '0 40px', display: 'flex', alignItems: 'flex-end', overflow: 'hidden' }}>
      {backdrop && <div style={{ position: 'absolute', inset: 0, background: `center/cover url("${backdrop}")`, opacity: 0.55 }} />}
      <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(180deg, ${cxMix(cx.ink, 15)} 0%, ${cxMix(cx.ink, 65)} 55%, ${cx.ink} 100%)` }} />
      <div style={{ position: 'relative', width: '100%', paddingBottom: 18 }}>{children}</div>
    </div>
  );
}

// A video's sheet: its words on the ink, on the left, and its picture in its own frame on the right — never the words over the
// picture: a YouTube thumbnail carries its own big letters, and the title laid on them could not be read. Nothing
// covers the picture; it keeps its 16:9, as wide as the room left by the words allows (560 px at most).
// `compact`: the buttons under it take a second line; the picture gives them its height, and « À suivre » stays where it is.
export const VIDEO_THUMB_MAX = 560;
export const VIDEO_THUMB_COMPACT = 440;
export function VideoHero({ thumb, compact, children }: { thumb?: string; compact?: boolean; children: ReactNode }) {
  const [broken, setBroken] = useState(false);
  const max = compact ? VIDEO_THUMB_COMPACT : VIDEO_THUMB_MAX;
  return (
    <div data-md-video-hero="" style={{ display: 'flex', alignItems: 'flex-end', gap: 40, margin: '0 16px 22px', paddingTop: 18, minWidth: 0 }}>
      <div data-md-video-words="" style={{ flex: '1 1 0', minWidth: 0, paddingBottom: 4 }}>{children}</div>
      {thumb && !broken ? <img data-md-video-thumb="" src={thumb} alt="" draggable={false} onError={() => setBroken(true)}
        style={{ flex: `0 1 ${max}px`, width: `min(${max}px, 40%)`, minWidth: 0, aspectRatio: '16 / 9', objectFit: 'cover', borderRadius: 14,
          background: cx.surface, boxShadow: `inset 0 0 0 1px ${cx.line}` }} /> : null}
    </div>
  );
}

// The sheet of what plays now (`key`: « yt:<id> », « jf:<id> »). Its main button goes back to the playback
// (session.expand: nothing reloaded, no seconds lost) and says where it is, read each second while the sheet shows; the
// mini-player steps aside meanwhile (session.cover). Something else plays in the corner: `clear`, the room the pills
// leave on their right so that the mini-player covers none of them.
function useNowPlaying(key: string) {
  const [now, setNow] = useState(session.get());
  useEffect(() => session.on(setNow), []);
  const mine = !!key && !!now && session.sheetOf(now.source) === key;
  const [at, setAt] = useState(0);
  const gaming = useGame();   // read each second only while the sheet shows, never under a game
  useEffect(() => {
    if (!mine || gaming) return;
    session.cover(key);
    const read = () => setAt(session.getRemote()?.state().now || 0);
    read();
    const id = setInterval(read, 1000);
    return () => { clearInterval(id); session.cover(''); };
  }, [mine, key, gaming]);
  const [corner, setCorner] = useState<{ corner?: string; size?: string }>({});
  useEffect(() => api.onSettings((s) => setCorner({ corner: s.mini_corner, size: s.mini_size })), []);
  useEffect(() => { api.settings().then((s) => setCorner({ corner: s.mini_corner, size: s.mini_size })).catch(() => undefined); }, []);
  const inCorner = !!now && now.mini && !now.audio && !now.pip && !mine && (corner.corner || 'top-right') === 'top-right';
  const clear = inCorner ? (MINI_SIZES[(corner.size || 'm') as keyof typeof MINI_SIZES] || MINI_SIZES.m)[0] + 40 : 0;
  return { mine, at, clear };
}
const backLabel = (at: number) => `${tr('Revenir à la lecture', 'Back to playback')} · ${clockOf(at)}`;
/** The sheet a live stream plays from — its channel's page (page.tsx liveSource); there A goes back to it. */
export const liveSheet = (kind: 'twitch' | 'kick', id: string) => (kind === 'kick' ? 'kick:' : 'tw:') + id;

type Shelf = ComponentType<{ row: { key: string; title: string; load: () => Promise<Card[]> }; onOpen: (c: Card) => void; grab?: number; grabWhere?: (c: Card) => boolean }>;

export function ProfileView({ load, kind, onOpen, onPlayLive, onPlayFirst, Shelf, say }: { load: () => Promise<Profile>; kind: 'youtube' | 'twitch' | 'kick';
  onOpen: (c: Card) => void; onPlayLive: (p: Profile) => void; onPlayFirst?: (c: Card) => void; Shelf: Shelf; say: (m: string) => void }) {
  const [p, setP] = useState<Profile | null>(null);
  const [err, setErr] = useState<any>(null);
  const [followed, setFollowed] = useState(false);
  const [about, setAbout] = useState(false);
  const [first, setFirst] = useState<Card | null>(null);
  // This channel's live stream already plays (in its corner, or heard during a game): A goes back to it, nothing
  // started again (« Regarder le direct » started a new stream from the beginning of the buffer).
  const playing = useNowPlaying(p && kind !== 'youtube' ? liveSheet(kind, p.id) : '');
  useEffect(() => { load().then((x) => { setP(x); x.rows[0]?.load().then((c) => setFirst(c.find((v) => v.kind === 'video' || v.kind === 'vod') || null)).catch(() => {}); })
    .catch((e) => setErr(e || 'error')); }, []);
  useEffect(() => { if (!p) return;
    (kind === 'youtube' ? api.followed() : api.settings().then((s) => kind === 'twitch' ? s.twitch_follows : s.kick_follows))
      .then((l) => setFollowed(l.some((x) => x.id === p.id))).catch(() => {}); }, [p?.id]);
  if (err) return <ErrorPanel error={err} />;
  if (!p) return <Loading />;
  const toggle = async () => {
    const who = { id: p.id, name: p.name, avatar: p.avatar || '' };
    try {
      if (kind === 'youtube') await api.follow(who, !followed);
      else await api.followLocal(kind === 'twitch' ? 'twitch_follows' : 'kick_follows', who, !followed);
      setFollowed(!followed); say(!followed ? tr('Chaîne suivie', 'Channel followed') : tr('Chaîne retirée', 'Channel removed'));
    } catch (e: any) { say(String(e?.message || e)); }
  };
  const facts = [p.followers ? `${api.compact(p.followers)} ${tr('abonnés', 'followers')}` : '', kind === 'youtube' ? 'YouTube' : kind === 'twitch' ? 'Twitch' : 'Kick'].filter(Boolean).join(' · ');
  return (
    <Focusable flow-children="column" style={{ padding: '12px 24px 40px' }}>
      <Hero backdrop={p.banner || p.live?.thumb}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 26 }}>
          {p.avatar && <img src={p.avatar} alt="" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} style={{ width: 132, height: 132, borderRadius: '50%', objectFit: 'cover', boxShadow: `0 6px 24px ${cxMix(cx.shade, 50)}`, border: `3px solid ${cxMix(cx.text, 15)}` }} />}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ color: cx.text, fontSize: fs(34), fontWeight: 800, lineHeight: 1.1 }}>{plain(p.name)}{p.verified ? <FaCheckCircle aria-label={tr('Chaîne vérifiée', 'Verified channel')} style={{ color: cx.accent, fontSize: fs(22), marginLeft: 10 }} /> : null}</div>
            <div style={{ color: cxMix(cx.text, 80), fontSize: fs(16), marginTop: 6 }}>{facts}</div>
            {p.live && <div style={{ marginTop: 8, color: cx.text, fontSize: fs(16), ...CX_WORDS }}>
              <CxChip fill={cx.live} style={{ marginRight: 8 }}>{tr('En direct', 'Live')}</CxChip>
              {plain(p.live.title)}{p.live.category || viewers(p.live.viewers) ? <span style={{ color: muted }}> · {[p.live.category, viewers(p.live.viewers)].filter(Boolean).join(' · ')}</span> : null}</div>}
            {!about && p.description && <div style={{ color: cxMix(cx.text, 72), fontSize: fs(16), marginTop: 8, maxWidth: 900, ...clamp(2) }}>{p.description}</div>}
          </div>
        </div>
      </Hero>
      <Focusable autoFocus flow-children="row" onGamepadDirection={holdTop} style={{ display: 'flex', gap: 14, margin: '0 16px 20px', flexWrap: 'wrap', paddingRight: playing.clear }}>
        {playing.mine ? <CxButton kind="main" className="md-first" icon={<FaPlay />} onClick={session.expand}>{tr('Revenir au direct', 'Back to the live stream')}</CxButton>
          : p.live ? <CxButton kind="main" className="md-first" icon={<FaPlay />} onClick={() => onPlayLive(p)}>{tr('Regarder le direct', 'Watch live')}</CxButton>
          : first && onPlayFirst ? <CxButton kind="main" className="md-first" icon={<FaPlay />} onClick={() => onPlayFirst(first)}>{tr('Dernière vidéo', 'Latest video')}</CxButton> : null}
        <CxButton on={followed} icon={followed ? <FaCheck /> : <FaBell />} onClick={toggle}>{kind === 'youtube' ? (followed ? tr('Abonné', 'Following') : tr('S’abonner', 'Follow'))
          : (followed ? tr('Suivie', 'Following') : tr('Suivre', 'Follow'))}</CxButton>
        {p.description && <CxButton icon={<FaInfoCircle />} onClick={() => setAbout(!about)}>{about ? tr('Masquer la description', 'Hide the description') : tr('Description', 'Description')}</CxButton>}
      </Focusable>
      {about && <div style={{ margin: '0 16px' }}><LongText text={p.description || ''} /></div>}
      {kind === 'kick' && !p.rows.length && <div style={{ color: muted, fontSize: fs(16), margin: '0 24px 16px' }}>
        {tr('Les rediffusions Kick ne sont pas encore lisibles.', 'Kick replays cannot be played yet.')}</div>}
      {p.rows.map((r, i) => <Shelf key={p.id + i} row={{ key: p.id + r.title, title: r.title, load: r.load }} onOpen={onOpen} />)}
    </Focusable>
  );
}

export function VideoView({ id, onPlay, onOpen, Shelf, say }: { id: string; onPlay: (v: VideoSheet, fromStart: boolean) => void; onOpen: (c: Card) => void; Shelf: Shelf; say: (m: string) => void }) {
  const [v, setV] = useState<VideoSheet | null>(null);
  const [err, setErr] = useState<any>(null);
  const [resume, setResume] = useState(0);
  const [about, setAbout] = useState(false);
  const [followed, setFollowed] = useState(false);
  const [later, setLater] = useState(false);
  const [down, setDown] = useState(0);
  // « Ajouter à la file » — played after what plays, before any suggestion (the quick access menu shows the queue)
  const [queued, setQueued] = useState(playQueue.has(id));
  useEffect(() => playQueue.on(() => setQueued(playQueue.has(id))), [id]);
  const playing = useNowPlaying('yt:' + id);
  useEffect(() => {
    api.ytVideo(id).then((x) => { setV(x); api.followed().then((l) => setFollowed(l.some((c) => c.id === x.uploaderId))).catch(() => {}); })
      .catch((e) => setErr(e || 'error'));
    api.settings().then((s) => { setResume(s.resume['yt:' + id] || 0); setLater((s.later || []).some((k) => k.id === id)); });
    api.dislikes(id).then(setDown);
    // what the player keeps at its stop (and every 15 s) shows at once: the sheet read it only when it opened
    const offs = [api.onSettings((s) => setResume(s.resume['yt:' + id] || 0)), api.onPlace((key, at) => { if (key === 'yt:' + id) setResume(at); })];
    return () => offs.forEach((f) => f());
  }, [id]);
  // stopped from this sheet (Y): the place it stopped at until the backend says the one it kept
  const wasMine = useRef(false);
  useEffect(() => { if (playing.mine) wasMine.current = true; else if (wasMine.current) { wasMine.current = false; if (playing.at > 10) setResume(playing.at); } }, [playing.mine]);
  // The buttons on two lines (« Revenir à la lecture · 12:34 » next to all the others, or a bigger text)
  const pills = useRef<HTMLDivElement>(null);
  const [twoLines, setTwoLines] = useState(false);
  useLayoutEffect(() => {
    const row = pills.current?.children;
    if (row?.length) setTwoLines((row[row.length - 1] as HTMLElement).offsetTop > (row[0] as HTMLElement).offsetTop + 20);
  });
  if (err) return <ErrorPanel error={err} />;
  if (!v) return <Loading />;
  // Nothing to suggest (a channel's only video, a feed that does not answer): the description takes the room of « À suivre »
  const alone = !v.related.length;
  const facts = [v.live ? '' : api.clock(v.duration), v.views ? `${api.compact(v.views)} ${tr('vues', 'views')}` : '', v.likes > 0 ? `${api.compact(v.likes)} ${tr('j’aime', 'likes')}` : '', down > 0 ? `${api.compact(down)} ${tr('je n’aime pas', 'dislikes')}` : '', v.date].filter(Boolean).join('  ·  ');
  const follow = async () => {
    try { await api.follow({ id: v.uploaderId, name: v.uploader, avatar: v.avatar }, !followed); setFollowed(!followed); say(!followed ? tr('Chaîne suivie', 'Channel followed') : tr('Chaîne retirée', 'Channel removed')); }
    catch (e: any) { say(String(e?.message || e)); }
  };
  const enqueue = () => {
    if (queued) { say(playQueue.removeId(id) ? tr('Retirée de la file', 'Removed from the queue') : api.trialRefused()); return; }
    if (!playQueue.add({ id, title: v.title, thumb: v.thumb, author: v.uploader })) { say(api.trialRefused()); return; }   // refused during a trial (userGate.ts)
    say(playQueue.has(id) ? tr('Ajoutée à la file : elle passera après ce qui joue.', 'Added to the queue: it will play after the current video.') : tr('La file est pleine (100 vidéos).', 'The queue is full (100 videos).'));
  };
  const keep = async () => {
    if (!await api.remember('later', { id, title: v.title, thumb: v.thumb, author: v.uploader }, !later)) return say(api.trialRefused());   // refused during a trial (userGate.ts)
    setLater(!later);
    say(!later ? tr('Ajoutée à « Plus tard »', 'Added to “Watch later”') : tr('Retirée de « Plus tard »', 'Removed from “Watch later”'));
  };
  return (
    <Focusable flow-children="column" style={{ padding: '12px 24px 40px' }}>
      <VideoHero thumb={v.thumb} compact={twoLines}>
        <FitTitle text={plain(v.title)} base={32} lines={2} lineHeight={1.15} style={{ color: cx.text, fontWeight: 800, maxWidth: 1300 }} />
        <div style={{ color: cxMix(cx.text, 80), fontSize: fs(16), marginTop: 10, display: 'flex', alignItems: 'center', gap: 12 }}>
          {v.live && <CxChip fill={cx.live}>{tr('En direct', 'Live')}</CxChip>}{facts}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14 }}>
          {v.avatar && <img src={v.avatar} alt="" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} style={{ width: 44, height: 44, borderRadius: '50%' }} />}
          <div><div style={{ color: cx.text, fontSize: fs(17), fontWeight: 700 }}>{byline(v.uploader)}</div>
            {v.subscribers > 0 && <div style={{ color: muted, fontSize: fs(16) }}>{api.compact(v.subscribers)} {tr('abonnés', 'subscribers')}</div>}</div>
        </div>
        {(playing.mine ? playing.at : resume) > 10 && v.duration > 0 && <div style={{ height: 4, background: cxMix(cx.text, 20), borderRadius: 2, marginTop: 14, maxWidth: 520 }}>
          <div style={{ height: '100%', width: `${Math.min(100, ((playing.mine ? playing.at : resume) / v.duration) * 100)}%`, background: cx.accent, borderRadius: 2 }} /></div>}
      </VideoHero>
      <Focusable ref={pills} autoFocus flow-children="row" onGamepadDirection={holdTop} style={{ display: 'flex', gap: 14, margin: '0 16px 20px', flexWrap: 'wrap', paddingRight: playing.clear }}>
        {playing.mine ? <CxButton kind="main" className="md-first" icon={<FaPlay />} onClick={session.expand}>{backLabel(playing.at)}</CxButton>
          : <CxButton kind="main" className="md-first" icon={<FaPlay />} onClick={() => onPlay(v, false)}>{resume > 10 ? `${tr('Reprendre à', 'Resume at')} ${api.clock(resume)}` : tr('Lire', 'Play')}</CxButton>}
        {(resume > 10 || playing.mine) && <CxButton icon={<FaRedo />} onClick={() => onPlay(v, true)}>{tr('Depuis le début', 'From the start')}</CxButton>}
        <CxButton icon={<FaUser />} onClick={() => onOpen({ kind: 'channel', id: v.uploaderId, title: v.uploader })}>{tr('La chaîne', 'Channel')}</CxButton>
        {!v.live && <CxButton on={queued} icon={queued ? <FaCheck /> : <FaListUl />} onClick={enqueue}>{queued ? tr('Dans la file', 'In the queue') : tr('Ajouter à la file', 'Add to the queue')}</CxButton>}
        {!v.live && <CxButton on={later} icon={later ? <FaCheck /> : <FaClock />} onClick={keep}>{later ? tr('Dans « Plus tard »', 'In “Watch later”') : tr('Plus tard', 'Watch later')}</CxButton>}
        <CxButton on={followed} icon={followed ? <FaCheck /> : <FaBell />} onClick={follow}>{followed ? tr('Abonné', 'Following') : tr('S’abonner', 'Follow')}</CxButton>
        {v.description && !alone && <CxButton icon={<FaInfoCircle />} onClick={() => setAbout(!about)}>{about ? tr('Masquer la description', 'Hide the description') : tr('Description', 'Description')}</CxButton>}
      </Focusable>
      {(about || alone) && <div style={{ margin: '0 16px' }}><LongText text={v.description} /></div>}
      <Shelf row={{ key: 'rel' + id, title: tr('À suivre', 'Up next'), load: async () => v.related }} onOpen={onOpen} />
    </Focusable>
  );
}

export function JellyfinView({ id, onPlay, onOpen, Shelf, say }: { id: string; onPlay: (itemId: string, fromStart: boolean) => void;
  onOpen: (c: Card) => void; Shelf: Shelf; say: (m: string) => void }) {
  const [x, setX] = useState<api.JfItem | null>(null);
  const [err, setErr] = useState<any>(null);
  const [about, setAbout] = useState(false);
  const [seasons, setSeasons] = useState<api.Season[]>([]);
  const [season, setSeason] = useState('');
  // The next episode (the main button says it), the season it belongs to, and a season chosen with A hands the
  // focus to its first episode not watched yet
  const [next, setNext] = useState<api.NextEpisode | null>(null);
  const [picked, setPicked] = useState(0);
  const [noLogo, setNoLogo] = useState('');      // A logo that does not load gives way to the title in words
  const playing = useNowPlaying('jf:' + id);
  useEffect(() => {
    api.jellyfinItem(id).then((it) => {
      setX(it);
      if (it.type === 'Series' || it.type === 'Season') {
        const series = it.seriesId || it.id;
        Promise.all([api.jellyfinSeasons(series), api.jellyfinNextEpisode(series).catch(() => null)]).then(([l, n]) => {
          setSeasons(l); setNext(n); setSeason(it.type === 'Season' ? it.id : api.defaultSeason(l, n?.seasonId));
        }).catch(() => {});
      }
    }).catch((e) => { setErr(e || 'error'); });
  }, [id]);
  if (err) return <ErrorPanel error={err} />;
  if (!x) return <Loading />;
  const series = x.type === 'Series' || x.type === 'Season';
  const resume = !series && x.position >= MIN_AT && x.position <= x.duration - END_GAP ? x.position : 0;
  const play = async (fromStart: boolean) => {
    if (!series) return onPlay(x.id, fromStart);
    const n = next || await api.jellyfinNextEpisode(x.seriesId || x.id).catch(() => null);
    if (!n) return say(tr('Aucun épisode à lire', 'No episode to play'));
    onPlay(n.id, false);
  };
  const mark = async (what: 'FavoriteItems' | 'PlayedItems', on: boolean) => {
    try { await api.jellyfinMark(x.id, what, on); setX({ ...x, ...(what === 'FavoriteItems' ? { favorite: on } : { played: on, position: 0 }) }); say(what === 'FavoriteItems' ? (on ? tr('Ajouté aux favoris', 'Added to favorites') : tr('Retiré des favoris', 'Removed from favorites'))
      : (on ? tr('Marqué comme vu', 'Marked as watched') : tr('Marqué comme non vu', 'Marked as unwatched'))); }
    catch (e: any) { say(String(e?.message || e)); }
  };
  return (
    <Focusable flow-children="column" style={{ padding: '12px 24px 40px' }}>
      <div style={{ position: 'relative', minHeight: 430, margin: '-12px -24px 6px', padding: '0 48px', display: 'flex', alignItems: 'flex-end', overflow: 'hidden' }}>
        {x.backdrop && <div style={{ position: 'absolute', inset: 0, background: `center 20%/cover url("${x.backdrop}")` }} />}
        <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(90deg, ${cxMix(cx.ink, 96)} 0%, ${cxMix(cx.ink, 75)} 40%, ${cxMix(cx.ink, 10)} 75%), linear-gradient(180deg, transparent 55%, ${cx.ink} 100%)` }} />
        <div style={{ position: 'relative', maxWidth: 820, paddingBottom: 18 }}>
          {x.sub && <div style={{ color: cx.accent, fontSize: fs(16), fontWeight: 700, marginBottom: 8 }}>{x.sub}</div>}
          {x.logo && x.type !== 'Episode' && noLogo !== x.logo ? <img src={x.logo} alt="" onError={() => setNoLogo(x.logo!)} style={{ maxWidth: 460, maxHeight: 150, objectFit: 'contain', objectPosition: 'left bottom', display: 'block' }} />
            : <FitTitle text={x.title} base={38} lines={2} lineHeight={1.1} style={{ color: cx.text, fontWeight: 800 }} />}
          {x.tagline && <div style={{ color: cxMix(cx.text, 85), fontSize: fs(17), fontStyle: 'italic', marginTop: 10 }}>{x.tagline}</div>}
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 12, color: cxMix(cx.text, 85), fontSize: fs(16) }}>
            {x.facts.map((f, i) => <span key={i} style={i === 1 && /^[A-Z0-9-+]{1,6}$/.test(f) ? { border: `1px solid ${cxMix(cx.text, 50)}`, borderRadius: 4, padding: '0 6px', fontSize: chipFs() } : {}}>{f}</span>)}
            {x.critic ? <span>{tr('Critiques', 'Critics')} {pct(x.critic)}</span> : null}
            {x.endsAt && !series && <span style={{ color: muted }}>· {tr('fin à', 'ends at')} {x.endsAt}</span>}
          </div>
          {x.genres.length > 0 && <div style={{ color: muted, fontSize: fs(16), marginTop: 6 }}>{x.genres.join(' · ')}</div>}
          {(x.audio.length > 0 || x.subs.length > 0 || x.versions > 1) && <div style={{ color: muted, fontSize: fs(16), marginTop: 6 }}>
            {[x.audio.length ? `${tr('Audio', 'Audio')}${colon}${x.audio.join(', ')}` : '', x.subs.length ? `${tr('Sous-titres', 'Subtitles')}${colon}${x.subs.join(', ')}` : '',
              x.versions > 1 ? tr(`${x.versions} versions`, `${x.versions} versions`) : ''].filter(Boolean).join('  ·  ')}</div>}
          {!about && x.overview && <div style={{ color: cxMix(cx.text, 80), fontSize: fs(16), lineHeight: 1.45, marginTop: 12, ...clamp(3) }}>{x.overview}</div>}
          {resume > 0 && <div style={{ height: 5, background: cxMix(cx.text, 20), borderRadius: 3, marginTop: 16, maxWidth: 480 }}>
            <div style={{ height: '100%', width: `${(resume / x.duration) * 100}%`, background: cx.accent, borderRadius: 3 }} /></div>}
        </div>
      </div>
      <Focusable autoFocus flow-children="row" onGamepadDirection={holdTop} style={{ display: 'flex', gap: 14, margin: '0 22px 22px', flexWrap: 'wrap', paddingRight: playing.clear }}>
        {playing.mine ? <CxButton kind="main" className="md-first" icon={<FaPlay />} onClick={session.expand}>{backLabel(playing.at)}</CxButton>
          : <CxButton kind="main" className="md-first" icon={<FaPlay />} onClick={() => play(false)}>{series ? api.nextLabel(next) : resume ? `${tr('Reprendre à', 'Resume at')} ${api.clock(resume)}` : tr('Lire', 'Play')}</CxButton>}
        {(resume > 0 || playing.mine) && <CxButton icon={<FaRedo />} onClick={() => play(true)}>{tr('Depuis le début', 'From the start')}</CxButton>}
        <CxButton on={x.favorite} icon={<FaHeart />} onClick={() => mark('FavoriteItems', !x.favorite)}>{x.favorite ? tr('En favori', 'In favorites') : tr('Ajouter aux favoris', 'Add to favorites')}</CxButton>
        <CxButton on={x.played} icon={<FaCheck />} onClick={() => mark('PlayedItems', !x.played)}>{x.played ? tr('Vu', 'Watched') : tr('Marquer vu', 'Mark watched')}</CxButton>
        {x.overview && <CxButton icon={<FaInfoCircle />} onClick={() => setAbout(!about)}>{about ? tr('Masquer le résumé', 'Hide the summary') : tr('Résumé', 'Summary')}</CxButton>}
      </Focusable>
      {about && <div style={{ margin: '0 22px' }}><LongText text={x.overview} /></div>}
      {series && seasons.length > 0 && <>
        <Focusable flow-children="row" style={{ display: 'flex', gap: 10, margin: '0 22px 4px', flexWrap: 'wrap' }}>
          {seasons.map((se) => <CxButton key={se.id} size="meta" on={se.id === season} legend={{ ok: tr('Choisir', 'Choose') }} onClick={() => { setSeason(se.id); setPicked((k) => k + 1); }}>{se.name}</CxButton>)}
        </Focusable>
        {season && <Shelf row={{ key: 'eps' + season, title: tr('Épisodes', 'Episodes'), load: () => api.jellyfinEpisodes(x.seriesId || x.id, season) }} onOpen={onOpen}
          grab={picked} grabWhere={(c) => !c.played} />}
      </>}
      {x.type === 'Episode' && x.seriesId && x.seasonId && <Shelf row={{ key: 'sib' + x.seasonId, title: tr('Épisodes de la saison', 'Episodes of the season'), load: () => api.jellyfinEpisodes(x.seriesId!, x.seasonId!) }} onOpen={onOpen} />}
      {/* A on a person opens what the library has with them (page.tsx, view « person ») — A did nothing before */}
      {x.people.length > 0 && <Shelf row={{ key: 'cast' + x.id, title: tr('Distribution', 'Cast'), load: async () => x.people.map((p) => ({ kind: 'person', id: p.id, title: p.name, sub: p.role, thumb: p.photo, shape: 'round' } as Card)) }} onOpen={onOpen} />}
      {x.type !== 'Episode' && <Shelf row={{ key: 'sim' + x.id, title: tr('Dans le même genre', 'More like this'), load: () => api.jellyfinSimilar(x.id) }} onOpen={onOpen} />}
    </Focusable>
  );
}
