// A row of cards melts into the edge (96 px, cards.tsx CARD_CSS) on each side that still has cards, instead
// of a card cut short. Nothing here imports Steam or Decky: Node runs this file in the tests.

/** Which edges of a row fade: 'l' once scrolled from its start, 'r' while cards remain to the right (a pixel of rounding
 * is no card). */
export function fadeOf(left: number, width: number, full: number): '' | 'l' | 'r' | 'lr' {
  const l = left > 1, r = left + width < full - 1;
  return l && r ? 'lr' : l ? 'l' : r ? 'r' : '';
}

/** The width of the right edge's fade, as wide as what remains to the right, between 24 and 96 px. */
export function fadeWidth(left: number, width: number, full: number): number {
  return Math.round(Math.max(24, Math.min(96, full - left - width)));
}
