// MediaDeck's sizes and motion follow the console's, and stand alone without it. Nothing here
// imports Steam, Decky or React: Node runs this file as it is in the tests.
//
// - « Taille du texte » and « Animations réduites » are the console's when ConsoleDeck runs: it writes --cx-text-scale and
//   --cx-motion on the root of every Steam window (a console theme defines both at 1). MediaDeck then writes no scale of its
//   own, and its own setting becomes a pointer to ConsoleDeck's (settings.tsx).
// - Without ConsoleDeck (or without the theme, or both), MediaDeck's own choice (Settings › Apparence, 100/115/130 %) is
//   --md-scale on its page and its player, and every duration runs at its normal speed: nothing breaks, nothing is empty.
// - 16 px at least in a full-screen page (ui/charter.ts CX_FONT): fs() never writes less, whatever it is asked; the pills alone
//   (chipFs) may be at 13 px.

export const FLOOR = 16;
export const CHIP = 13;
export const SCALES = [100, 115, 130] as const;
/** MediaDeck's own choice first (only written without ConsoleDeck), then the console's, then 1. */
export const SCALE = 'var(--md-scale, var(--cx-text-scale, 1))';
/** --cx-motion of the console: 1, or 0 under « Animations réduites ». */
export const MOTION = 'var(--cx-motion, 1)';

/** A font size of n px at 100 %, never under 16 px, times the text size in force. */
export const fs = (n: number) => `calc(${Math.max(FLOOR, Number(n) || FLOOR)}px * ${SCALE})`;
/** A pill's text (CxChip): 13 px at 100 % by default, the one exception to the floor. */
export const chipFs = (n: number = CHIP) => `calc(${Math.max(CHIP, Number(n) || CHIP)}px * ${SCALE})`;
/** A duration of `ms` at normal speed, 0 under « Animations réduites ». */
export const dur = (ms: number) => `calc(${Math.max(0, Number(ms) || 0)}ms * ${MOTION})`;

/** The variable to put on MediaDeck's roots: its own choice when no console rules the size, nothing when one does (the
 * console's --cx-text-scale is then read through). A value outside 100/115/130 counts as 100. */
export function scaleVar(pct: number | undefined, consoleRules: boolean): Record<string, string> {
  if (consoleRules) return {};
  const k = (SCALES as readonly number[]).includes(Number(pct)) ? Number(pct) / 100 : 1;
  // the kit's rows (CxRow, CxSwitchRow, CxButton) read --cx-text-scale: inside MediaDeck's roots, its own choice too
  return { '--md-scale': String(k), '--cx-text-scale': String(k) };
}
