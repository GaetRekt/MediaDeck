import { callable } from '@decky/api';
import { bylineOf } from './byline';
import { NBSP, cxFrenchSpaces } from './ui/charter';

// The language of the interface: the one Steam's interface uses (French or English; English for every other language).
const steam = (globalThis as any).LocalizationManager?.m_rgLocalesToUse?.[0] || navigator.language || 'en';
export const french = String(steam).toLowerCase().startsWith('fr');
export const lang = french ? 'fr' : 'en';
// The locale of numbers and dates follows the region Steam's browser gives when it speaks the same
// language (fr-CA, en-GB…), else France for French and the United States for English — as ConsoleDeck and NovaHome
// (MediaDeck fixed en-GB before).
function region(language: string): string | undefined {
  try { return [...(navigator.languages || []), navigator.language].find((l) => !!l && l.toLowerCase().startsWith(language + '-')); } catch { return undefined; }
}
export const locale = french ? region('fr') || 'fr-FR' : region('en') || 'en-US';
// Every French text gets French typography where it is said — a no-break space inside « »
// and before « : », a narrow one before « ; ! ? % » (cxFrenchSpaces) — so a line never breaks between « and its word, at
// 130 % no more than at 100 %. The sources keep plain spaces; English is left as it is.
export const tr = (fr: string, en: string) => (french ? cxFrenchSpaces(fr) : en);
// « X et 4 autres » for YouTube's « X and 4 more » (byline.ts).
export const byline = (name?: string) => bylineOf(name, french);
// French puts a space before the colon and the percent sign; English does not. A no-break one (ui/charter.ts cxFrenchSpaces).
export const colon = french ? `${NBSP}: ` : ': ';
export const pct = (n: number | string) => french ? `${n}\u202f%` : `${n}%`;   // the charter's thin no-break space (cxFmt.percent)
// A playback speed: "×1,25" in French, "×1.25" in English.
export const speedLabel = (x: number) => `×${x.toLocaleString(locale, { maximumFractionDigits: 2 })}`;
// "1,2 k" / "1.2K": counts of views, subscribers and viewers (kept here so that invidious.ts needs nothing from api.ts).
export function compact(n?: number) {
  if (!n || n < 0) return '';
  return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}
// "1,2 k spectateurs" / "1.2K viewers", or nothing at all when the count is missing (never the word alone).
export function viewers(n?: number) {
  const c = compact(n);
  return c ? `${c} ${tr('spectateurs', 'viewers')}` : '';
}
// "1 234 spectateurs" / "1,234 viewers": the exact count, grouped as the language writes it (the mosaic's live line).
export function viewersExact(n?: number) {
  if (!n || n < 0) return '';
  return `${Math.round(n).toLocaleString(locale)} ${n === 1 ? tr('spectateur', 'viewer') : tr('spectateurs', 'viewers')}`;
}
// A title as shown: without its emoji. Steam's browser has no emoji font on every system (they showed as boxes on
// Ubuntu); symbols that ordinary fonts draw (♥, ★, ™) are kept.
const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|[\u{1F000}-\u{1FAFF}\u{E0020}-\u{E007F}\u200D\uFE0F\u20E3]/gu;
export function plain(text?: string) {
  if (!text) return text || '';
  const out = text.replace(EMOJI, '').replace(/\s{2,}/g, ' ').trim();
  return out || text;
}

// "il y a 3 jours" / "3 days ago", from a date in milliseconds: in full everywhere, the mosaic and the rows alike.
// Days are counted on the calendar: « hier » is the day before today, whatever the hour (37 hours rounded said « avant-hier »).
const midnight = (ms: number) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
export function ago(ms: number) {
  const s = (ms - Date.now()) / 1000;
  const f = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  for (const [u, n] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]] as [Intl.RelativeTimeFormatUnit, number][])
    if (Math.abs(s) >= n) return f.format(u === 'day' ? Math.round((midnight(ms) - midnight(Date.now())) / 86400000) : Math.round(s / n), u);
  return f.format(0, 'minute');
}

// The backend writes some messages itself (sign-in pages on the phone, errors): it follows the same language.
export function setBackendLanguage() { void callable<[string], any>('set_language')(lang).catch(() => undefined); }
