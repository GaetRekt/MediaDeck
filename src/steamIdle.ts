// Steam's own screen saver while something plays. Steam starts its screen
// saver after « Démarrer l'écran de veille après » (5 min) without a controller input, in a game too when « Afficher les
// écrans de veille en cours de jeu » is on, and neither logind's « idle » lock nor org.freedesktop.ScreenSaver (awake.py)
// holds it back. So, while MediaDeck really plays and `keep_awake` is on, the two delays (AC and battery) are set to 0,
// which Steam shows as « Désactivé », through Steam's own writer of its settings (the function its Settings pages use:
// one key, one value, serialized then `SteamClient.Settings.SetSetting`). The values found are kept in localStorage first,
// and given back when playback stops, when the plugin unloads, and at the next start if Steam or the plugin stopped
// meanwhile. A value the player changed in the meantime (not 0 any more) is left as it is.
// When ConsoleDeck runs, it holds the one lease on these
// delays (contract v1, Symbol.for('consoledeck.steamIdleLease')) and MediaDeck is one of its named holders — the delays
// come back only when the last holder leaves, so ConsoleDeck's remote no longer gives them back in the middle of a film.
// The lease is looked for at each call (ConsoleDeck may load after MediaDeck); MediaDeck's own key is the way without it.
// Steam's writer and its settings on both clients, through the shared steamInternals (the export on the
// old client, the module's scope under Decky 4; settingsStore.m_ClientSettings, a global of both).
import { clientSettingWriter, clientSettings } from './ui/steamInternals';

export const LEASE = Symbol.for('consoledeck.steamIdleLease');
export const OWNER = 'mediadeck';
export const LEASE_MS = 150000;   // renewed every minute by guards.ts
type Lease = { version: number; hold: (owner: string, ttlMs?: number) => boolean; release: (owner: string) => void };
/** ConsoleDeck's lease when it is there (version 1 or later), else null. */
export function lease(scope: any = globalThis): Lease | null {
  try {
    const l = scope?.[LEASE];
    return l && typeof l === 'object' && Number(l.version) >= 1 && typeof l.hold === 'function' && typeof l.release === 'function' ? l : null;
  } catch { return null; }
}

const KEY = 'mediadeck-steam-idle-saved';
export const DELAYS = ['system_idle_screensaver_ac_sec', 'system_idle_screensaver_battery_sec'] as const;
type Saved = Partial<Record<(typeof DELAYS)[number], number>>;

function write(key: string, value: number): boolean {
  const writer = clientSettingWriter();
  if (!writer) return false;
  try { writer(key, value); return true; } catch { return false; }
}

function current(): Saved | null {
  try {
    const s = clientSettings();
    if (!s) return null;
    const out: Saved = {};
    for (const k of DELAYS) if (typeof s[k] === 'number') out[k] = s[k];
    return out;
  } catch { return null; }
}

function saved(): Saved | null {
  try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

/** What to set and what to keep: only the delays that are not already off. */
export function plan(now: Saved | null): { keep: Saved; off: string[] } {
  const keep: Saved = {}, off: string[] = [];
  for (const k of DELAYS) { const v = now?.[k]; if (typeof v === 'number' && v > 0) { keep[k] = v; off.push(k); } }
  return { keep, off };
}

/** What to give back: the kept value, only where the delay is still the 0 MediaDeck put. */
export function giveBack(kept: Saved | null, now: Saved | null): [string, number][] {
  const out: [string, number][] = [];
  for (const k of DELAYS) { const v = kept?.[k]; if (typeof v === 'number' && v > 0 && (now?.[k] ?? 0) === 0) out.push([k, v]); }
  return out;
}

/** Steam's screen saver off while MediaDeck plays. Returns whether something was changed (or is held). */
export function holdSteamIdle(): boolean {
  const l = lease();
  if (l) { try { return l.hold(OWNER, LEASE_MS) === true; } catch { return false; } }
  if (saved()) return true;                       // already held (or held before a restart: still ours)
  const { keep, off } = plan(current());
  if (!off.length) return false;
  try { localStorage.setItem(KEY, JSON.stringify(keep)); } catch { return false; }  // nothing changed without a way back
  let any = false;
  for (const k of off) any = write(k, 0) || any;
  if (!any) { try { localStorage.removeItem(KEY); } catch { /* */ } }
  return any;
}

/** The player's delays given back. Safe to call any time: does nothing when nothing is held. */
export function releaseSteamIdle(): void {
  const l = lease();
  if (l) { try { l.release(OWNER); } catch { /* ConsoleDeck's own deadline gives them back */ } return; }
  const kept = saved();
  if (!kept) return;
  for (const [k, v] of giveBack(kept, current())) write(k, v);
  try { localStorage.removeItem(KEY); } catch { /* */ }
}
