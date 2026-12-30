// The time of the player and of a film's « fin à », on 12 or 24 hours as Steam shows its own clock (the same reading as
// NovaHome and ConsoleDeck; the language alone put the player on « 02:00 PM » while the rest of the console said 14:00):
//  1. the clock of Steam's top bar, in its main window, even hidden behind the picture: « 2:00 PM » says 12 h, « 14:00 » 24 h;
//  2. a 24-hour setting Steam exposes (its settings store, or the « b24HourClock » of its friends settings);
//  3. what the language does by default (24 h in French, 12 h in American English).
import { locale } from './i18n';
import { mainWindow, steamClass } from './ui/steamInternals';

const yes = (v: any): boolean | undefined =>
  v === undefined || v === null || typeof v === 'object' || typeof v === 'function' ? undefined : v === true || v === 1 || v === '1' || v === 'true';
const KEYS = /^(b24HourClock|bTwentyFourHourClock|b24Hour|hours_?24|use_?24_?hour_?clock)$/i;
function settingIn(o: any, depth = 1): boolean | undefined {
  if (!o || typeof o !== 'object') return undefined;
  try {
    for (const k of Object.keys(o)) if (KEYS.test(k)) { const v = yes(o[k]); if (v !== undefined) return v; }
    if (depth > 0) for (const k of Object.keys(o)) { const v = settingIn(o[k], depth - 1); if (v !== undefined) return v; }
  } catch { /* unreadable */ }
  return undefined;
}

let friends: boolean | undefined;
let seen: { at: number; h12: boolean } | undefined;
/** Steam's friends settings come as JSON through a callback: listened to while the plugin runs. */
export function followSteamClock(): () => void {
  try {
    const handle = (globalThis as any).SteamClient?.FriendSettings?.RegisterForSettingsChanges?.((json: any) => {
      try { const v = yes((typeof json === 'string' ? JSON.parse(json) : json)?.b24HourClock); if (v !== undefined) { friends = v; seen = undefined; } } catch { /* the last known form */ }
    });
    return () => { try { handle?.unregister?.(); } catch { /* already gone */ } };
  } catch { return () => undefined; }
}

function fromBar(): boolean | undefined {
  try {
    const w = mainWindow(), doc = (w?.BrowserWindow || w?.m_BrowserWindow)?.document;
    const bar = doc ? steamClass('header_Header', doc) : '';
    if (!bar) return undefined;
    for (const el of Array.from(doc.querySelectorAll(`.${bar}`)) as HTMLElement[]) {
      const t = el.textContent || '';
      if (/\d{1,2}:[0-5]\d\s*[AaPp]\.?\s?[Mm]\b/.test(t)) return true;
      if (/(^|[^\d:])([01]?\d|2[0-3]):[0-5]\d(?![\d:])/.test(t)) return false;
    }
  } catch { /* no bar */ }
  return undefined;
}

/** Whether Steam shows 12 hours; read again at most every 5 s (the player draws the time at each second). */
export function twelveHours(): boolean {
  const now = Date.now();
  if (seen && now - seen.at < 5000 && now >= seen.at) return seen.h12;
  let h12 = fromBar();
  if (h12 === undefined) { const set = settingIn((globalThis as any).settingsStore) ?? friends; if (set !== undefined) h12 = !set; }
  if (h12 === undefined) { try { h12 = !!new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hour12; } catch { h12 = false; } }
  seen = { at: now, h12 };
  return h12;
}

/** « 14:00 » or « 2:00 PM ». */
export const hourOf = (ms: number) => new Date(ms).toLocaleTimeString(locale, twelveHours()
  ? { hour: 'numeric', minute: '2-digit', hourCycle: 'h12' } : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
