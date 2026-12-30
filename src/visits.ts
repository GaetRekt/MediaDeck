// Where MediaDeck opens again, and where B leaves it. Nothing here imports Steam, Decky or React: Node
// runs this file as it is in the tests.
//
// MediaDeck opens again on its tab's home, not on the last sheet (the stack lasted Steam's whole session: the
// dock's « Vidéos et directs » opened an old sheet), nor on the last search (a search typed days before). Kept only
// across the round trip to the player (B comes back to the sheet).
// « Ouvrir MediaDeck » of the quick access menu asks for a tab from outside. Marking the visit « kept » there would
// Overwrite « away » and bring the old search back. Asked from outside, the stack is the
// one asked for, and the search left on a visit that ended away is cleared as on any other opening.
// Opened from outside straight on a sheet (NovaHome's « Reprendre », a notification), B leaves MediaDeck at once —
// back where the player came from — instead of going through MediaDeck's home first (`base`: the depth B leaves at).

export type Visit<V = unknown> = { tab: string; stack: V[]; opened: string[]; search: Record<string, unknown>; base: number;
  /** The service left last: Settings is a place to go to, never where MediaDeck opens again. */ last?: string };
type Left = 'player' | 'away' | 'kept' | '';

export function visits<V>(memo: Visit<V>) {
  let left: Left = '';
  const home = () => (memo.tab && memo.tab !== 'settings' ? memo.tab : memo.last || '');
  const pick = (tab: string) => { if (tab === 'settings') memo.last = home(); memo.tab = tab; };
  return {
    /** The tab MediaDeck opens on by itself: the service left last ('': the first that is ready), never Settings. */
    home,
    /** Another tab: the service left for Settings is remembered. */
    pick,
    /** Whether this opening is a coming back from the player (read before `start`). */
    fromPlayer: () => left === 'player',
    /** The page opens (before it reads the stack): after a visit that ended away, the tab's home with no search. */
    start() {
      if (left === 'away') { memo.tab = home(); memo.stack = []; memo.opened = []; memo.search = {}; memo.base = 0; }
      left = '';
    },
    /** The page closes: to the player in full screen (B comes back to the sheet), or anywhere else. */
    leave(toPlayer: boolean) { left = toPlayer ? 'player' : 'away'; },
    /** Asked from outside (the quick access menu, a notification, NovaHome): this tab, this stack; B leaves at its depth. */
    enter(tab: string, stack: V[]) {
      if (left === 'away') memo.search = {};
      left = 'kept';
      pick(tab); memo.stack = stack; memo.opened = []; memo.base = stack.length;
    },
    /** The stack changes inside the page: B never leaves above where the player now is. */
    setStack(stack: V[]) { memo.stack = stack; memo.base = Math.min(memo.base, stack.length); },
    /** B with this stack: leave MediaDeck (true), or close the view on top (false). */
    backLeaves: (depth: number) => depth <= memo.base,
  };
}
