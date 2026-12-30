// Titles never cut, grids that never end on a lone tile — the idea of RecompLauncher (GPL: the
// idea only, written again here for MediaDeck's cards). Nothing here imports Steam, Decky or React: Node runs it as it is.
//
// A title is never clamped and never ends in « … ». After its first render it is measured once: when it needs more lines
// than its place has (two on a card), its size goes down — never under 16 px (the charter's floor), nor under three
// quarters of its own size — just enough for the text to fit, since a wrapped text's height goes as the square of its size.
// When even that is not enough, it keeps the smallest size and takes the lines it needs: the whole title is always read,
// and nothing moves (nothing to switch off under « Animations réduites »).

export const FLOOR = 16;

/** The smallest size a title of `base` px may take: three quarters of it, never under 16 px. */
export const minFor = (base: number): number => Math.max(FLOOR, Math.round((Number(base) || FLOOR) * 0.75));

/**
 * The size of a title from one measure: `natural`, its height with every line shown at `base` px, and `room`, the height
 * its place has (lines × line height). The ratio of the heights goes as the square of the sizes. Returns the size in px
 * (a whole number, `base` when it already fits) and whether the title fits at that size in its room.
 */
export function fitSize(base: number, natural: number, room: number, min: number = minFor(base)): { px: number; fits: boolean } {
  const b = Number(base) || FLOOR, lo = Math.min(b, Math.max(FLOOR, Number(min) || FLOOR));
  if (!(natural > 0) || !(room > 0) || natural <= room + 1) return { px: b, fits: true };
  const want = b * Math.sqrt(room / natural);
  if (want >= lo) return { px: Math.max(lo, Math.floor(want)), fits: true };
  return { px: lo, fits: false };
}

/**
 * How many columns a grid of `count` tiles takes when `fit` columns hold in its width: `fit`, unless the last line would
 * hold a lone tile; then one or two columns fewer when that ends the grid on two tiles or more (never under two columns).
 */
export function columnsFor(count: number, fit: number): number {
  const n = Math.max(1, Math.floor(Number(fit) || 1)), c = Math.max(0, Math.floor(Number(count) || 0));
  if (c <= n || n <= 2) return n;
  for (let k = n; k >= Math.max(2, n - 2); k--) if (c % k !== 1) return k;
  return n;
}

/** What a title was fitted for: the width of its box and the text size in force (the size drawn over the size asked). */
export type FitMeasure = { width: number; scale: number };

/**
 * Whether a title must be fitted again, from what it was fitted for and what it has now — its box got wider or
 * narrower (a window, a column, a panel that opens), or the console's text size changed. The height a title takes once
 * fitted is not a reason: its own new size would fit it again and again. Not fitted yet (or hidden): nothing to do.
 */
export function refit(last: FitMeasure | null, now: FitMeasure): boolean {
  if (!last || !(now.width > 0) || !(now.scale > 0)) return false;
  return Math.abs(now.width - last.width) >= 1 || Math.abs(now.scale - last.scale) >= 0.01;
}
