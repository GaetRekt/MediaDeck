// Cast — what the receivers of the backend (py_modules/mediadeck/cast/: « Envoyer à la console », Jellyfin's
// « Lire sur », YouTube's « Associer à la TV », DLNA) ask of the interface:
//  - `mediadeck_cast` (request, mode): play now — as anything started from the quick access menu, so during a game it goes
//    over the game as picture in picture (or the sound alone, as Settings › Lecture says) — or add to the queue ('next' at
//    its head, 'queue' at its end; with nothing playing, it plays now). How it went is told back (`cast_done`): the phone's
//    page shows it.
//  - `mediadeck_cast_control` (command): pause, play, seek, next, previous, stop, volume, mute, a message — applied to the
//    player that is shown (session.ts Remote), as the MPRIS commands are.
//  - while a source a receiver started plays, what it plays is told back (`cast_state`, at most every 2 s, only when it
//    changed; castRules.ts `due`), and `null` once when it stops or something else plays.
//  - whether a game runs (`cast_game`): with « Accepter le cast pendant un jeu » off, the backend stops listening then.
import { addEventListener, callable, removeEventListener, toaster } from '@decky/api';
import { Navigation } from '@decky/ui';
import * as api from './api';
import * as session from './session';
import * as playQueue from './playQueue';
import { tr } from './i18n';
import { novaSend } from './ui/novaNotify';
import { onGameActivity, playing as gameRuns } from './game';
import { startHere } from './listen';
import { castSource, castTitle } from './castSource';
import { EVERY, castState, control, due, queueId, type CastCommand, type CastMode, type CastRequest, type CastState } from './castRules';

const castDone = callable<[string, boolean, string], any>('cast_done');
const castStateRpc = callable<[string, CastState | null], any>('cast_state');
const castGame = callable<[boolean], any>('cast_game');

async function enqueue(r: CastRequest, mode: CastMode): Promise<string> {
  const about = await castTitle(r);
  const item = { id: queueId(r), title: about.title, thumb: about.thumb, author: about.author };
  // The queue refused (a trial, userGate.ts) is told to the phone as refused, never « fait »
  const took = mode === 'next' ? playQueue.addNext(item) : playQueue.add(item);
  if (!took) throw new Error(api.trialRefused());
  return tr(`Ajouté à la file : ${about.title}`, `Added to the queue: ${about.title}`);
}

/** A YouTube playlist link: its first video now, the others in the queue (the list comes from the Piped or Invidious
 * instance; without one, it is refused with a clear message). A video link that names a list plays that video alone. */
async function playlist(r: CastRequest, all = false): Promise<CastRequest> {
  let cards: api.Card[] = [];
  try { cards = (await api.ytPlaylist(r.id)).filter((c) => c.kind === 'video').slice(0, 50); }
  catch { throw new Error(tr('Les listes de lecture YouTube demandent une instance Piped ou Invidious (Paramètres › Sources).', 'YouTube playlists need a Piped or Invidious instance (Settings › Sources).')); }
  if (!cards.length) throw new Error(tr('Cette liste de lecture est vide.', 'This playlist is empty.'));
  const rest = cards.slice(all ? 0 : 1);
  let took = 0;
  for (const c of rest) if (playQueue.add({ id: c.id, title: c.title, thumb: c.thumb, author: c.sub })) took += 1;
  if (rest.length && !took) throw new Error(api.trialRefused());   // The queue refused, said so
  return { ...r, kind: 'video', id: cards[0].id };
}

export function startCast(): () => void {
  let gone = false, inGame = gameRuns(), lastId = '', last: CastState | null = null, lastAt = 0, later: any = 0, tick: any = 0;
  let muted: number | null = null;

  const onPlay = async (req: CastRequest, mode: CastMode) => {
    if (gone || !req?.castId) return;
    const id = req.castId;
    try {
      const s = await api.settings();
      if (gameRuns() && s.cast_in_game === false) { void castDone(id, false, tr('La console ne prend pas de cast pendant un jeu.', 'The console does not accept casting during a game.')); return; }
      if ((mode === 'queue' || mode === 'next') && session.get()) {
        if (req.kind === 'playlist') { await playlist(req, true); void castDone(id, true, tr('Liste ajoutée à la file.', 'List added to the queue.')); }
        else void castDone(id, true, await enqueue(req, mode));
        return;
      }
      const r = req.service === 'youtube' && req.kind === 'playlist' ? await playlist(req) : req;
      const said = await startHere((audio) => castSource(r, audio), gameRuns());
      void castDone(id, !said, said);
    } catch (e: any) {
      void castDone(id, false, String(e?.message || e));
    }
  };

  const onControl = async (c: CastCommand) => {
    if (gone || !c) return;
    if (c.do === 'message') {
      // through the console's one queue when ConsoleDeck runs (ui/novaNotify.ts)
      // a message typed in a Jellyfin app: information, in silence (charter v2's rule; Decky plays a sound unless told not to)
      if (!novaSend({ source: 'MediaDeck', title: c.header || tr('Vidéos et directs', 'Videos & live'), body: c.text || '', level: 'info' })) toaster.toast({ title: c.header || tr('Vidéos et directs', 'Videos & live'), body: c.text || '', duration: c.timeout || 5000, playSound: false });
      return;
    }
    const r = session.getRemote(), a = control(c, r?.state() || null, muted);
    try {
      if (a.do === 'toggle') r?.toggle();
      else if (a.do === 'seek') r?.seek(a.value || 0);
      else if (a.do === 'next') r?.next();
      else if (a.do === 'previous') {
        if (playQueue.get().previous.length) await startHere((audio) => playQueue.back(audio), gameRuns());
        else r?.seek(-(r.state().now || 0));
      } else if (a.do === 'volume') { r?.volume(a.value ?? 100); if (a.keep !== undefined) muted = a.keep; }
      else if (a.do === 'stop' && session.get()) { const full = !session.get()?.mini; session.stop(); if (full) Navigation.NavigateBack(); }
    } catch { /* told by the next state */ }
    setTimeout(push, 300);
  };

  // What plays, told back to the receiver that started it.
  const read = () => {
    const s = session.get();
    const id = s?.source.castId || '';
    return { id, state: id ? castState(session.getRemote()?.state() || null, session.isPlaying()) : null };
  };
  const push = () => {
    if (gone) return;
    clearTimeout(later); later = 0;
    const { id, state } = read(), now = Date.now();
    if (lastId && id !== lastId) {                     // something else plays, or nothing: the receiver is told once
      void castStateRpc(lastId, null).catch(() => undefined);
      lastId = ''; last = null;
    }
    if (!id) return;
    const d = due(last, lastAt, state, now);
    if (d.send === 'later') { later = setTimeout(push, Math.max(0, d.at - now)); return; }
    if (d.send === 'now') { last = state; lastAt = now; lastId = id; void castStateRpc(id, state).catch(() => undefined); }
  };
  const follow = () => {
    const want = !!session.get()?.source.castId;
    if (want && !tick) tick = setInterval(push, EVERY);
    else if (!want && tick) { clearInterval(tick); tick = 0; }
    push();
  };

  addEventListener('mediadeck_cast', onPlay);
  addEventListener('mediadeck_cast_control', onControl);
  void castGame(inGame).catch(() => undefined);
  const offs = [session.on(follow), session.onPlaying(follow),
    onGameActivity((running) => { if (running !== inGame) { inGame = running; void castGame(running).catch(() => undefined); } })];
  return () => {
    gone = true;
    offs.forEach((f) => f());
    removeEventListener('mediadeck_cast', onPlay);
    removeEventListener('mediadeck_cast_control', onControl);
    clearTimeout(later); clearInterval(tick);
    if (lastId) void castStateRpc(lastId, null).catch(() => undefined);
  };
}
