// What MediaDeck plays, for the other plugins of Steam (NovaHome shows it on its home screen). Every Decky
// plugin runs in the same JS context of Steam: while MediaDeck is loaded, it puts there a small interface that stays
// the same from one version to the next (new fields may come, none will go or change meaning).
//
//   globalThis.MediaDeckNowPlaying = {
//     version: 1,
//     get(): NowPlaying | null,   // null: nothing plays
//     expand(): void,             // the player full screen again (its page; B sends it back to its corner)
//     stop(): void,               // stops for good, as Y in the player
//     pause(): void,              // Paused, not stopped (nothing when nothing plays or already paused) —
//                                 // ConsoleDeck at the start of a Rest asked for by the player
//     recent(): Recent | null,    // What was watched last and can be resumed (null while something plays)
//                                 // (rebuilt from the History's latest video and its kept place when Steam's storage has none)
//     openRecent(): void,         // its sheet in MediaDeck, « Reprendre à … » first
//     stepAside(who): () => void, // The mini-player steps aside for a screen of another plugin that
//                                 // comes over the home (a screen saver of the home): its picture fades out, the sound and
//                                 // the session go on; the function returned gives it back (once; each caller its own).
//                                 // A new playback, « Agrandir » or the stop give it back too. Nothing plays: a no-op.
//   }
//   NowPlaying = { playing: true, title: string, channel: string,
//                  service: 'youtube' | 'twitch' | 'kick' | 'jellyfin' | '', live: boolean, mini: boolean,
//                  paused: boolean, pausedSince: number,
//                  shown: boolean, aside: boolean }   // optional, see below
//   Recent = { title: string, channel: string, service: 'youtube' | 'jellyfin' | 'twitch' | 'kick', thumb: string,
//              position: number, duration: number, at: number, live?: true }
//   (a Twitch or Kick channel watched live, for 12 hours — `live: true`, `title` the channel's name, position and
//   duration 0; openRecent() opens the channel. A reader that knows only YouTube and Jellyfin shows it without a service.
//   Nothing is offered while « Historique » is hidden in MediaDeck's settings.)
//
// `title`: the video, the stream or the episode, without its emoji; `channel`: who it comes from (the channel, the
// streamer, the series; '' when unknown); `mini`: playing in its corner rather than full screen. `playing` stays true
// while a session exists (NovaHome reads it so); `paused` says that nothing moves now — paused,
// loading, waiting for a reconnection — and `pausedSince` since when (ms since the epoch, 0 while it plays): ConsoleDeck
// counts a session as « busy, not urgent » (no install, no restart for maintenance, never against the Rest) until a pause
// has lasted two hours. `shown`: a picture of MediaDeck is on the screen now — the player full screen or the
// mini-player in its corner over Steam's pages (not the sound alone during a game, not the picture over a game, not while
// stepped aside); `aside`: stepped aside at someone's request (stepAside). NovaHome's sky reads it so: something plays and
// is not paused — someone watches, the sky does not come; paused in its corner — the sky may come, and asks the
// mini-player to step aside for as long as it stays (its label never passes under the picture). Recent: `position` and `duration` in seconds, `at` when it was left (ms since the epoch).
//
// On each change (something starts, stops, another stream of the row, full screen or corner), MediaDeck sends
//   window.dispatchEvent(new CustomEvent('mediadeck-now-playing', { detail: get() }))
// once when the interface is put in place, and a last time (detail null) when the plugin is unloaded, after removing
// `globalThis.MediaDeckNowPlaying`. A reader should call `get()` again on the event rather than trust `detail`, and
// treat a missing interface (MediaDeck absent, or a version without it) as nothing playing.
//
// Nothing here needs Steam: what plays comes in as `Playing` (session.ts), so this file runs as it is in the tests.
import type { Session } from './session';

export const GLOBAL = 'MediaDeckNowPlaying';
export const EVENT = 'mediadeck-now-playing';
export type Service = 'youtube' | 'twitch' | 'kick' | 'jellyfin' | '';
export type NowPlaying = { playing: true; title: string; channel: string; service: Service; live: boolean; mini: boolean; paused: boolean; pausedSince: number;
  shown: boolean; aside: boolean };
export type Recent = { title: string; channel: string; service: 'youtube' | 'jellyfin' | 'twitch' | 'kick'; thumb: string; position: number; duration: number; at: number; live?: true };
export type Playing = { get: () => Session | null; on: (f: (s: Session | null) => void) => () => void; expand: () => void; stop: () => void;
  // Each optional (an older caller): whether it really plays now, told on each change; a pause; what to resume
  isPlaying?: () => boolean; onPlaying?: (f: (p: boolean) => void) => () => void; pause?: () => void;
  recent?: () => Recent | null; onRecent?: (f: () => void) => () => void; openRecent?: (r: Recent) => void;
  // Optional too: the mini-player stepped aside for another plugin's screen, and when that changes
  stepAside?: (who: string) => () => void; isAside?: () => boolean; onAside?: (f: (on: boolean) => void) => () => void;
  isCovered?: () => boolean; onCover?: (f: (key: string) => void) => () => void };

const SERVICES: Service[] = ['youtube', 'twitch', 'kick', 'jellyfin'];

// What the interface gives: plain text and known words only, never the player's own objects.
export function snapshot(s: Session | null, clean: (t?: string) => string = (t) => t || '', pausedSince = 0, aside = false, covered = false): NowPlaying | null {
  if (!s?.source) return null;
  const src = s.source;
  const service = SERVICES.includes(src.service as Service) ? (src.service as Service) : '';
  const channel = src.channel ?? String(src.sub || '').split(' · ')[0];
  const away = !!s.audio || !!s.pip;                 // the sound alone during a game, or the picture over the game
  const isAside = !!aside && !!s.mini && !away;
  return { playing: true, title: clean(String(src.title || '')), channel: clean(String(channel || '')), service, live: !!src.live, mini: !!s.mini,
    paused: pausedSince > 0, pausedSince: pausedSince > 0 ? pausedSince : 0, shown: !away && !isAside && !(s.mini && covered), aside: isAside };
}

// Puts the interface in place and returns what takes it away (the plugin's unloading).
export function publish(playing: Playing, clean?: (t?: string) => string, scope: any = globalThis, now: () => number = Date.now): () => void {
  // since when nothing moves: set when a session stops moving (or starts without moving yet), 0 while it plays or when none
  let since = 0;
  const follow = () => {
    const moving = !playing.isPlaying || playing.isPlaying();
    if (!playing.get() || moving) since = 0;
    else if (!since) since = now();
  };
  const read = () => snapshot(playing.get(), clean, since, !!playing.isAside?.(), !!playing.isCovered?.());
  const send = () => {
    try { scope.dispatchEvent?.(new CustomEvent(EVENT, { detail: read() })); } catch { /* nobody listens */ }
  };
  const changed = () => { follow(); send(); };
  const face = Object.freeze({
    version: 1,
    get: read,
    expand: () => { if (playing.get()) playing.expand(); },
    stop: () => { if (playing.get()) playing.stop(); },
    pause: () => { if (playing.get() && (!playing.isPlaying || playing.isPlaying())) playing.pause?.(); },
    // nothing to resume while something plays: what plays is the thing to go back to
    recent: () => (playing.get() ? null : playing.recent?.() ?? null),
    openRecent: () => { const r = playing.get() ? null : playing.recent?.(); if (r) playing.openRecent?.(r); },
    // nothing plays, or an older session.ts: nothing to give back
    stepAside: (who?: unknown): (() => void) => {
      if (!playing.get() || !playing.stepAside) return () => undefined;
      try { const back = playing.stepAside(typeof who === 'string' ? who : '?'); return () => { try { back(); } catch { /* gone */ } }; } catch { return () => undefined; }
    },
  });
  scope[GLOBAL] = face;
  const offs = [playing.on(changed), playing.onPlaying?.(changed), playing.onRecent?.(send), playing.onAside?.(send), playing.onCover?.(send)];
  follow();
  send();
  return () => {
    offs.forEach((f) => f?.());
    if (scope[GLOBAL] === face) delete scope[GLOBAL];
    try { scope.dispatchEvent?.(new CustomEvent(EVENT, { detail: null })); } catch { /* nobody listens */ }
  };
}
