// The notifications that wait, under « Ne pas déranger pendant un jeu » (setting `notify.quiet`,
// on by default). When ConsoleDeck runs, it holds every notification of the console (ui/novaNotify.ts) and
// notify.tsx makes `quiet` false here — only the player open holds them; without ConsoleDeck, MediaDeck's own rule.
//  - while MediaDeck's player is open, or while a game runs and the setting is on: they wait;
//  - once the console is free (the game over, the player closed): all of them, the newest first;
//  - the setting off: a notification shows over the game at once (urgent);
//  - nothing is dropped on the way: no expiry while they wait, a toast Steam refused (a game began meanwhile) waits again,
//    the same channel or video told twice keeps its newest notice only. A bound (MAX_HELD) keeps the memory small.
// Nothing here imports Steam, Decky or React: Node runs this file as it is in the tests.
export type Held = { key: string; at: number };
export const MAX_HELD = 100;

export type HoldDeps<T> = {
  /** Shows them (the newest first), over a game when `urgent`; gives back those that could not be shown. */
  show: (list: T[], urgent: boolean) => T[];
  /** « Ne pas déranger pendant un jeu ». */
  quiet: () => boolean;
  /** Whether a game runs now (game.ts). */
  inGame: () => boolean;
  /** Whether MediaDeck's player is open (nothing shows over what is watched). */
  playerOpen: () => boolean;
};

export function createHold<T extends Held>(deps: HoldDeps<T>) {
  let waiting: T[] = [];
  const keep = (list: T[]) => {
    const byKey = new Map<string, T>();
    for (const n of [...waiting, ...list]) {
      const was = byKey.get(n.key);
      if (!was || n.at >= was.at) byKey.set(n.key, n);
    }
    waiting = Array.from(byKey.values()).sort((a, b) => b.at - a.at).slice(0, MAX_HELD);
  };
  const free = () => !deps.playerOpen() && !(deps.inGame() && deps.quiet());
  return {
    /** Adds what is new, then shows everything that waits when the console is free. */
    deliver(fresh: T[] = []) {
      keep(fresh);
      if (!waiting.length || !free()) return;
      const out = waiting;
      waiting = [];
      let back: T[];
      try { back = deps.show(out, deps.inGame()); } catch { back = out; }
      if (back?.length) keep(back);
    },
    held: (): T[] => waiting.slice(),
    clear() { waiting = []; },
  };
}
