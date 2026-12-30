// The queue: videos added from their sheet (« Ajouter à la file »), played one after the other
// at the end of what plays, before any suggestion; shown and driven from the quick access menu (next, previous, random
// order, remove). What is played leaves the queue for a short « previous » list, so that « Précédent » can go back.
// Pure functions on a value: nothing here imports Steam, Decky or React (Node runs this file as it is in the tests);
// playQueue.ts keeps the value, saves the list and starts the player.

export type QItem = { id: string; title: string; thumb?: string; author?: string };
/** `next`: the index of the item that follows (chosen once in a random order, so that « À suivre » says the truth), -1
 * when none; `current`: the item of the queue that plays now, if what plays came from it. */
export type Queue = { items: QItem[]; shuffle: boolean; next: number; current: QItem | null; previous: QItem[] };
export const MAX = 100;
const BACK = 20;
type Rand = () => number;

export const empty = (): Queue => ({ items: [], shuffle: false, next: -1, current: null, previous: [] });

/** The item that follows: the first one, or one picked at random (kept until the queue changes under it). */
export function plan(q: Queue, rand: Rand = Math.random, keep = true): Queue {
  const n = q.items.length;
  if (!n) return q.next === -1 ? q : { ...q, next: -1 };
  if (!q.shuffle) return q.next === 0 ? q : { ...q, next: 0 };
  if (keep && q.next >= 0 && q.next < n) return q;
  return { ...q, next: Math.min(n - 1, Math.floor(rand() * n)) };
}

/** The queue as saved in the settings (its list and its order), read back at start. */
export function restore(items: QItem[] | undefined, shuffle: boolean | undefined, rand: Rand = Math.random): Queue {
  const seen = new Set<string>(), list: QItem[] = [];
  for (const it of items || []) if (it?.id && !seen.has(it.id) && list.length < MAX) { seen.add(it.id); list.push(it); }
  return plan({ ...empty(), items: list, shuffle: !!shuffle }, rand, false);
}

export const has = (q: Queue, id: string) => q.items.some((x) => x.id === id);
export const upcoming = (q: Queue): QItem | null => (q.next >= 0 ? q.items[q.next] || null : null);

/** At the end of the queue; never twice, never over MAX. */
export function add(q: Queue, it: QItem, rand: Rand = Math.random): Queue {
  if (!it?.id || has(q, it.id) || q.items.length >= MAX) return q;
  return plan({ ...q, items: [...q.items, it] }, rand);
}

/** Cast: at the head of the queue (« Lire ensuite » from a Jellyfin app): what follows now; never twice, never over MAX. */
export function addNext(q: Queue, it: QItem, rand: Rand = Math.random): Queue {
  if (!it?.id || q.items.length >= MAX) return q;
  return plan({ ...q, items: [it, ...q.items.filter((x) => x.id !== it.id)], next: -1, shuffle: q.shuffle }, rand, false);
}

export function remove(q: Queue, index: number, rand: Rand = Math.random): Queue {
  if (!(index >= 0 && index < q.items.length)) return q;
  const next = q.next === index ? -1 : index < q.next ? q.next - 1 : q.next;
  return plan({ ...q, items: q.items.filter((_, i) => i !== index), next }, rand);
}
export const removeId = (q: Queue, id: string, rand: Rand = Math.random) => remove(q, q.items.findIndex((x) => x.id === id), rand);

export function setShuffle(q: Queue, on: boolean, rand: Rand = Math.random): Queue {
  return plan({ ...q, shuffle: !!on, next: -1 }, rand, false);
}

export function clear(q: Queue): Queue { return { ...q, items: [], next: -1 }; }

/** Plays item `index` (by default the one that follows): it leaves the queue, what played goes to « previous ». */
export function take(q: Queue, index: number = q.next, rand: Rand = Math.random): { q: Queue; item: QItem | null } {
  const item = index >= 0 ? q.items[index] || null : null;
  if (!item) return { q, item: null };
  const previous = q.current ? [...q.previous, q.current].slice(-BACK) : q.previous;
  return { q: plan({ ...q, items: q.items.filter((_, i) => i !== index), previous, current: item, next: -1 }, rand, false), item };
}

/** The items `ids` at the end of the queue (they did not load), the others as they were. */
export function toEnd(q: Queue, ids: string[], rand: Rand = Math.random): Queue {
  const late = q.items.filter((x) => ids.includes(x.id));
  if (!late.length) return q;
  return plan({ ...q, items: [...q.items.filter((x) => !ids.includes(x.id)), ...late], next: -1 }, rand, false);
}

/** Back to what played before: the item of the queue that plays goes back at its head. */
export function back(q: Queue, rand: Rand = Math.random): { q: Queue; item: QItem | null } {
  if (!q.previous.length) return { q, item: null };
  const item = q.previous[q.previous.length - 1];
  const items = q.current && !has(q, q.current.id) ? [q.current, ...q.items].slice(0, MAX) : q.items;
  return { q: plan({ ...q, items, previous: q.previous.slice(0, -1), current: item, next: -1 }, rand, false), item };
}

/** Something that does not come from the queue plays, or nothing: the queue no longer has a current item. */
export function leave(q: Queue): Queue { return q.current ? { ...q, current: null, previous: [...q.previous, q.current].slice(-BACK) } : q; }
