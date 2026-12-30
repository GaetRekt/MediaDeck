import { CxStatusRow, CxStyle } from './ui/console';
// The player of the global layer: full screen while its page is open, in a corner of the screen otherwise (session.ts).
// Nothing is ever drawn over a game. At once, on Steam's word that a game started (game.ts). what plays
// then goes on as sound alone, out of sight (setting « Pendant un jeu », background.ts), or stops; at the end of the game
// its picture comes back in its corner. The look every 3 s is gone — it only repeated the subscription to Steam's
// events (game.ts, which already reads Steam's list again after a start or a stop). Steam's state is read once when the
// player appears, and the state already known is looked at whenever what plays changes (background.ts gameStep).
import { useEffect, useState } from 'react';
import { Navigation, Focusable, PanelSection, PanelSectionRow, DialogButton, Field, SliderField, DropdownItem } from '@decky/ui';
import { useQuickAccessVisible } from '@decky/api';
import { Player } from './player';
import * as session from './session';
import { plain, speedLabel, tr } from './i18n';
import { useGame } from './useGame';
import { ChangeContent, PictureControls, QueueSection } from './quickPanel';
import { onGameActivity, playing, refresh as gameNow } from './game';
import { settings } from './api';
import { RETRY_MAX, gameStep, position, seekStep, whenGameStarts, type InGame } from './background';
import { PipView, pipPosition } from './pipView';

export function Host() {
  const [s, setS] = useState(session.get());
  useEffect(() => session.on(setS), []);
  // The sheet of what plays is on screen — the mini-player steps aside (it covered the sheet's corner)
  const [covered, setCovered] = useState(session.getCovered());
  useEffect(() => session.onCover(setCovered), []);
  // Another plugin's screen over the home (a screen saver) asked the mini-player to step aside
  const [aside, setAside] = useState(session.isAside());
  useEffect(() => session.onAside(setAside), []);
  useEffect(() => {
    if (!s) return;
    let starting = false;   // one move at a time: Steam's event and a change of what plays may come together
    const started = async () => {
      const now = session.get();
      if (!now || now.audio || now.pip || starting) return;
      starting = true;
      try {
        const setting = await settings().then((x) => x.in_game).catch(() => 'pip' as InGame);
        const what = whenGameStarts(setting, now.source);
        const full = !now.mini, here = session.getRemote()?.state().now || 0;
        if (session.get() !== now) return;    // stopped or changed meanwhile: that change is looked at on its own
        if (what === 'pip') session.pip(here);
        else if (what === 'audio') session.background();
        else if (what === 'stop') session.stop();
        if (full && what !== 'none') Navigation.NavigateBack();
      } finally {
        starting = false;
        if (session.get() !== now) step(playing());           // what changed while Steam's setting was read
      }
    };
    const ended = () => { const now = session.get(); if (now?.pip) session.foreground(pipPosition()); else if (now?.audio) session.foreground(); };
    const step = (running: boolean) => { const w = gameStep(session.get(), running); if (w === 'start') void started(); else if (w === 'end') ended(); };
    step(gameNow());                                            // the player appears during a game: Steam read once
    const offSession = session.on(() => step(playing()));       // something else plays, or plays differently
    const off = onGameActivity((running) => { if (running) void started(); else ended(); });
    return () => { offSession(); off(); };
  }, [!!s]);
  if (!s) return null;
  const close = () => { const full = !session.get()?.mini; session.stop(); if (full) Navigation.NavigateBack(); };
  if (s.pip) return <PipView source={s.source} at={s.pip.at} hidden={!!s.pip.hidden} startPaused={s.startPaused} />;
  return <><CxStyle /><Player key={JSON.stringify([s.source.manifest, s.source.startAt, s.handoffAt, !!s.source.trial, s.source.playId])} source={s.source} mini={s.mini} audio={!!s.audio} covered={aside || (!!covered && covered === session.sheetOf(s.source))} bind={session.control}
    handoffAt={s.handoffAt} startPaused={s.startPaused}
    onClose={close} onMinimize={() => Navigation.NavigateBack()} onNext={session.replace} /></>;
}

// In the quick access menu, from anywhere in Steam — during a game too: what plays,
// its position, play/pause, back and forward, what follows, MediaDeck's volume, the speed, the sleep timer, the picture or
// the sound alone during a game, stop. Read once a second only while the menu is shown.
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const SLEEPS = [0, 15, 30, 45, 60, 90, -1];
export function NowPlaying() {
  const [s, setS] = useState(session.get());
  const [st, setSt] = useState<session.RemoteState | null>(null);
  const visible = useQuickAccessVisible();
  const inGame = useGame();
  useEffect(() => session.on(setS), []);
  useEffect(() => {
    if (!s || !visible) return;
    const read = () => setSt(session.getRemote()?.state() || null);
    read();
    const id = setInterval(read, 1000);
    return () => clearInterval(id);
  }, [!!s, visible, s?.pip, s?.audio]);
  if (!s) return <><QueueSection inGame={inGame} />{inGame && <ChangeContent inGame />}</>;
  const r = session.getRemote();
  const step = seekStep(st?.duration || 0, !!st?.audioOnly || !!s.audio);
  const mode = s.pip ? tr('Image dans un coin, par-dessus le jeu', 'Picture in a corner, over the game')
    : s.audio ? (st?.audioOnly ? tr('Son seul pendant le jeu', 'Sound only during the game') : tr('Son seul pendant le jeu · image cachée, au plus bas', 'Sound only during the game · picture hidden, lowest level'))
      : '';
  // A reconnection under way, or given up
  const trouble = st?.failed ? tr('Lecture interrompue : la connexion est perdue.', 'Playback stopped: the connection is lost.')
    : st?.retry ? `${tr('Reconnexion…', 'Reconnecting…')} (${st.retry}/${RETRY_MAX})` : '';
  const btn = { flex: 1, minWidth: 0 } as const;
  // The title, then who and where in one line; a reconnection or a lost connection on a row of its
  // own with its state icon (it was the end of that line); how it plays during a game under it.
  return <><PanelSection title={tr('En cours', 'Now playing')}>
    <PanelSectionRow><Field label={plain(s.source.title)} description={[plain(s.source.sub || ''), st ? position(st.now, st.duration, st.live) : ''].filter(Boolean).join(' · ')} /></PanelSectionRow>
    {trouble && <CxStatusRow tone={st?.failed ? 'error' : 'busy'} label={trouble} />}
    {mode && <CxStatusRow tone="info" label={mode} />}
    {r && <PanelSectionRow><Focusable flow-children="row" style={{ display: 'flex', gap: 8 }}>
      {!s.source.live && <DialogButton style={btn} onClick={() => r.seek(-step)}>−{step} s</DialogButton>}
      <DialogButton style={btn} onClick={() => { r.toggle(); setSt(r.state()); }}>{st?.paused ? tr('Lire', 'Play') : tr('Pause', 'Pause')}</DialogButton>
      {!s.source.live && <DialogButton style={btn} onClick={() => r.seek(step)}>+{step} s</DialogButton>}
    </Focusable></PanelSectionRow>}
    {r && <PanelSectionRow><SliderField label={tr('Volume des vidéos', 'Video volume')} value={st?.volume ?? 100} min={0} max={100} step={5} showValue
      onChange={(v: number) => { r.volume(v); setSt({ ...(st || r.state()), volume: v }); }} /></PanelSectionRow>}
    {r && !s.source.live && <PanelSectionRow><DropdownItem label={tr('Vitesse', 'Speed')} rgOptions={SPEEDS.map((x) => ({ data: x, label: x === 1 ? tr('Normale', 'Normal') : speedLabel(x) }))}
      selectedOption={st?.speed ?? 1} onChange={(o: any) => r.speed(Number(o.data))} /></PanelSectionRow>}
    {r && <PanelSectionRow><DropdownItem label={tr('Arrêt programmé', 'Sleep timer')} rgOptions={SLEEPS.filter((m) => m !== -1 || !s.source.live)
      .map((m) => ({ data: m, label: m === 0 ? tr('Désactivé', 'Off') : m === -1 ? tr('À la fin de la vidéo', 'At the end of the video') : `${m} min` }))}
      selectedOption={SLEEPS.includes(st?.sleep ?? 0) ? st?.sleep ?? 0 : 0} onChange={(o: any) => r.sleep(Number(o.data))} /></PanelSectionRow>}
    {/* Buttons sharing a row; two full-width rows side by side pushed « Stop » out of the panel */}
    <PanelSectionRow><Focusable flow-children="row" style={{ display: 'flex', gap: 8 }}>
      {r && st?.hasNext && <DialogButton style={btn} onClick={() => r.next()}>{tr('Suivant', 'Next')}</DialogButton>}
      {inGame && s.pip && <DialogButton style={btn} onClick={() => session.background(st?.now)}>{tr('Son seul', 'Sound only')}</DialogButton>}
      {inGame && s.audio && !s.source.dash && !s.source.audioOnly && <DialogButton style={btn} onClick={() => session.pip(st?.now || 0)}>{tr('Image', 'Picture')}</DialogButton>}
      {!inGame && <DialogButton style={btn} onClick={session.expand}>{tr('Agrandir', 'Expand')}</DialogButton>}
      <DialogButton style={btn} onClick={session.stop}>{tr('Arrêter', 'Stop')}</DialogButton>
    </Focusable></PanelSectionRow>
  </PanelSection>
    {s.pip && <PictureControls s={s} />}
    <QueueSection inGame={inGame} />
    {visible && <ChangeContent inGame={inGame} />}
  </>;
}
