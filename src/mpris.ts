// MediaDeck as an MPRIS2 player on the session bus (setting `mpris`, on by default): the backend
// holds the name `org.mpris.MediaPlayer2.mediadeck` (py_modules/mediadeck/mpris.py) while something plays; this side
// tells it what plays and applies what the bus asks.
//  - told: on each change of what plays (session, playing or paused, the queue), and while it plays every 2 s at most
//    (mprisState.ts `due`: only when something changed, or a heartbeat every 20 s). Nothing is told while nothing plays,
//    and the 2 s look runs only while it plays; `null` once when it stops: the backend leaves the bus.
//  - applied: the commands come as the event `mediadeck_mpris` and go to the player that is shown (session.ts Remote),
//    « previous » to the queue (playQueue.ts), « stop » as Y does, « raise » as « Agrandir » (never during a game).
import { addEventListener, callable, removeEventListener } from '@decky/api';
import { Navigation } from '@decky/ui';
import * as api from './api';
import * as session from './session';
import * as playQueue from './playQueue';
import { plain } from './i18n';
import { playing as gameRuns } from './game';
import { startHere } from './listen';
import { EVERY, due, plan, snapshot, type MprisState } from './mprisState';

const mprisState = callable<[MprisState | null], any>('mpris_state');

export function startMpris(): () => void {
  let on = true, gone = false, last: MprisState | null = null, lastAt = 0, later: any = 0, tick: any = 0;
  const read = () => {
    const s = session.get();
    return on && s ? snapshot(s.source, session.getRemote()?.state() || null, session.isPlaying(), playQueue.get().previous.length > 0, plain) : null;
  };
  const push = () => {
    if (gone) return;
    clearTimeout(later); later = 0;
    const next = read(), now = Date.now(), d = due(last, lastAt, next, now);
    if (d.send === 'later') { later = setTimeout(push, Math.max(0, d.at - now)); return; }
    if (d.send === 'now') { last = next; lastAt = now; void mprisState(next).catch(() => undefined); }
  };
  // The look every 2 s, only while something really plays.
  const follow = () => {
    const want = on && !!session.get() && session.isPlaying();
    if (want && !tick) tick = setInterval(push, EVERY);
    else if (!want && tick) { clearInterval(tick); tick = 0; }
    push();
  };
  const onCommand = async (name: string, value: unknown) => {
    if (!on) return;
    const r = session.getRemote(), a = plan(String(name), value, r?.state() || null);
    try {
      if (a.do === 'toggle') r?.toggle();
      else if (a.do === 'seek') r?.seek(a.value || 0);
      else if (a.do === 'next') r?.next();
      else if (a.do === 'volume') r?.volume(a.value ?? 100);
      else if (a.do === 'speed') r?.speed(a.value || 1);
      else if (a.do === 'previous' && playQueue.get().previous.length) await startHere((audio) => playQueue.back(audio), gameRuns());
      else if (a.do === 'raise' && !gameRuns()) session.expand();
      else if (a.do === 'stop' && session.get()) { const full = !session.get()?.mini; session.stop(); if (full) Navigation.NavigateBack(); }
    } catch { /* a command that could not be applied: the state told next says what is */ }
    setTimeout(push, 300);
  };
  addEventListener('mediadeck_mpris', onCommand);
  const take = (s: api.Settings) => { on = s.mpris !== false; follow(); };
  api.settings().then(take).catch(() => undefined);
  const offs = [api.onSettings(take), session.on(follow), session.onPlaying(follow), playQueue.on(() => push())];
  return () => {
    gone = true;
    offs.forEach((f) => f());
    removeEventListener('mediadeck_mpris', onCommand);
    clearTimeout(later); clearInterval(tick);
    if (last) void mprisState(null).catch(() => undefined);
    last = null;
  };
}
