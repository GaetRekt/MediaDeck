// What runs beside playback, decided in one place (background.ts `guards`):
//  - the screen kept on and the console awake while something really plays (full screen, mini-player, sound alone or
//    picture over a game), never at the pause, after an error or the stop (setting `keep_awake`, on by default). The
//    backend holds a logind « idle » lock and the screen saver's inhibition (awake.py); it is let go 3 s after playback
//    stops (one video after the other, a seek, keep it held);
//  - the drop of MediaDeck's volume while the game is loud, only during a game while something plays (setting `duck`, off
//    by default): the backend listens to the game (duck.py) and tells the drop (event `mediadeck_duck`), which the
//    player and the picture apply to their own volume.
// Both are said again every minute while they last: the backend lets go of what is not renewed within 2½ minutes (a
// Steam that restarted without unloading the plugin). Everything is let go when the plugin unloads.
import { addEventListener, callable, removeEventListener } from '@decky/api';
import * as api from './api';
import * as session from './session';
import { onGameActivity, playing as gameRuns } from './game';
import { guards } from './background';
import { holdSteamIdle, releaseSteamIdle } from './steamIdle';

const inUse = callable<[boolean, string], any>('in_use');
const duckStart = callable<[string, number], any>('duck_start');
const duckStop = callable<[], any>('duck_stop');

export function startGuards(): () => void {
  let s: api.Settings | null = null, awake = false, ducking = '', letGo: any = 0, renew: any = 0, gone = false;
  // Steam's own screen saver too (steamIdle.ts), which the logind lock does not hold back.
  const holdAwake = () => { holdSteamIdle(); void inUse(true, 'MediaDeck').catch(() => undefined); };
  const letAwakeGo = () => { releaseSteamIdle(); void inUse(false, '').catch(() => undefined); };
  const duckKey = () => `${s?.duck_sensitivity || 'medium'}:${s?.duck_depth || 10}`;
  const startDuck = () => void duckStart(s?.duck_sensitivity || 'medium', s?.duck_depth || 10).catch(() => undefined);
  const apply = () => {
    if (gone) return;
    const want = guards({ keepAwake: s?.keep_awake !== false, duck: !!s?.duck, inGame: gameRuns(), playing: !!session.get() && session.isPlaying() });
    if (want.awake) {
      clearTimeout(letGo); letGo = 0;
      if (!awake) { awake = true; holdAwake(); }
    } else if (awake && !letGo) {
      letGo = setTimeout(() => { letGo = 0; awake = false; letAwakeGo(); tidy(); }, 3000);
    }
    if (want.duck && ducking !== duckKey()) { ducking = duckKey(); startDuck(); }
    else if (!want.duck && ducking) { ducking = ''; void duckStop().catch(() => undefined); session.setDuck(0); }
    tidy();
  };
  // Renewed every minute while something is held; nothing runs otherwise.
  const tidy = () => {
    if ((awake || ducking) && !renew) renew = setInterval(() => { if (awake) holdAwake(); if (ducking) startDuck(); }, 60000);
    else if (!awake && !ducking && renew) { clearInterval(renew); renew = 0; }
  };
  const onDuck = (db: number) => { if (ducking) session.setDuck(Number(db) || 0); };
  addEventListener('mediadeck_duck', onDuck);
  releaseSteamIdle();               // delays left off by a Steam or a plugin that stopped during playback: given back
  api.settings().then((x) => { s = x; apply(); }).catch(() => undefined);
  const offs = [api.onSettings((x: api.Settings) => { s = x; apply(); }), session.on(apply), session.onPlaying(apply), onGameActivity(apply)];
  return () => {
    gone = true;
    offs.forEach((f) => f());
    removeEventListener('mediadeck_duck', onDuck);
    clearTimeout(letGo); clearInterval(renew);
    if (awake) letAwakeGo(); else releaseSteamIdle();
    if (ducking) void duckStop().catch(() => undefined);
    awake = false; ducking = ''; session.setDuck(0);
  };
}
