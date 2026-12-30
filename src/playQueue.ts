// The queue of the whole plugin (queue.ts holds its rules): kept here, saved in the settings
// (its list and its order), and turned into something the player takes. The player asks it first at the end of a video
// (player.tsx, pipView.tsx); the quick access menu shows and drives it (quickPanel.tsx); a video's sheet adds to it.
import * as api from './api';
import * as gate from './userGate';
import type { Who } from './userGate';
import * as session from './session';
import * as Q from './queue';
import { ytSource } from './listen';
import type { Source } from './player';
import { castSource } from './castSource';
import { fromQueueId } from './castRules';
import { failure } from './notify';
import { tr } from './i18n';

let q: Q.Queue = Q.empty();
const listeners = new Set<(q: Q.Queue) => void>();

// The queue's one setter, behind the barrier of the user's data (userGate.ts) for `who`, the playback a change
// belongs to: refused, nothing changes — no item taken, none added or removed, nothing saved. A trial never moves the
// User's queue nor empties it, whatever the way (its end, « Suivant », an item, a phone, the media keys).
function set(next: Q.Queue, who?: Who): boolean {
  if (next === q) return true;
  if (!gate.allows('queue', who)) return false;
  const save = next.items !== q.items || next.shuffle !== q.shuffle;
  q = next;
  listeners.forEach((f) => f(q));
  if (save) void api.saveSettings({ queue: q.items, queue_shuffle: q.shuffle }, who).catch(() => undefined);
  return true;
}

export const get = () => q;
export function on(f: (q: Q.Queue) => void) { listeners.add(f); return () => { listeners.delete(f); }; }
export const upcoming = () => Q.upcoming(q);
/** What follows in the queue for playback `who` — nothing for a trial: a trial's end, its « À suivre » and its « Suivant »
 * never reach the user's queue (userGate.ts). */
export const upcomingFor = (who: Who) => (gate.permits('queue', who) ? Q.upcoming(q) : null);
export const has = (id: string) => Q.has(q, id);
export const add = (it: Q.QItem) => set(Q.add(q, it));
export const addNext = (it: Q.QItem) => set(Q.addNext(q, it));   // cast: « Lire ensuite »
export const remove = (index: number) => set(Q.remove(q, index));
export const removeId = (id: string) => set(Q.removeId(q, id));
export const shuffle = (on: boolean) => set(Q.setShuffle(q, on));
export const clear = () => set(Q.clear(q));

async function build(item: Q.QItem, audio: boolean): Promise<Source | null> {
  const cast = item.id.startsWith('cast:') ? fromQueueId(item.id) : null;   // cast: a Twitch, Kick or Jellyfin item sent from a phone
  if (cast) return { ...await castSource(cast, audio), queueId: item.id };
  const src = await ytSource(item.id, audio);
  // The History is written by the session when it plays, and only when it is no trial (session.ts)
  const history = src.live ? undefined : { id: item.id, title: src.title || item.title, thumb: item.thumb || '', author: src.sub || item.author || '' };
  return { ...src, history, queueId: item.id };
}
// An item leaves the queue only once it is open: one that does not load (the service refuses, the network is down) stays in
// it, on the disk too. `who`, the playback that takes it (the player's own source); none for a gesture of the quick access
// menu, a phone, the media keys. Refused by the barrier: null, nothing asked, and the queue stays as it was.
export const TRIES = 3;                   // items opened at most when the ones that follow do not load
const opening = new Set<string>();       // being opened: « Suivant » twice in a row opens two items, not twice the same
async function open(item: Q.QItem, audio: boolean): Promise<Source | null> {
  opening.add(item.id);
  try { return await build(item, audio); } finally { opening.delete(item.id); }
}
/** `item` taken out of the queue as it is now (it may have changed meanwhile; taken away by hand, nothing more to take). */
function without(item: Q.QItem): Q.Queue {
  const at = q.items.findIndex((x) => x.id === item.id);
  return at < 0 ? q : Q.take(q, at).q;
}
/** The item that follows, as the player takes it (it leaves the queue); null when the queue is empty. One that does not
 * load is passed over for the next (TRIES at most), said, and kept at the end of the queue; none loads: the first one's
 * error, the queue as it was. */
export async function advance(audio = false, who?: Who): Promise<Source | null> {
  if (!gate.allows('queue', who)) return null;
  const failed: { item: Q.QItem; why: unknown }[] = [];
  const free = (x: Q.QItem | null) => (x && !opening.has(x.id) && !failed.some((f) => f.item.id === x.id) ? x : null);
  while (failed.length < TRIES) {
    const item = free(Q.upcoming(q)) || q.items.find((x) => free(x));
    if (!item) break;
    let src: Source | null;
    try { src = await open(item, audio); } catch (why) { failed.push({ item, why }); continue; }
    if (!gate.allows('queue', who) || !set(Q.toEnd(without(item), failed.map((f) => f.item.id)), who)) return null;
    for (const f of failed) failure(f.item.title, String((f.why as any)?.message || f.why), tr('Vidéo de la file passée', 'Queue video skipped'));
    return src;
  }
  if (failed.length) throw failed[0].why;
  return null;
}
/** Item `index` of the queue, now: that one, or its error. */
export async function playAt(index: number, audio = false): Promise<Source | null> {
  const item = q.items[index];
  if (!item || !gate.allows('queue')) return null;
  const src = await open(item, audio);
  return gate.allows('queue') && set(without(item)) ? src : null;
}
/** What played before, again. */
export async function back(audio = false): Promise<Source | null> {
  const item = q.previous[q.previous.length - 1];
  if (!item || !gate.allows('queue')) return null;
  const src = await open(item, audio);
  const r = Q.back(q);
  return gate.allows('queue') && set(r.item?.id === item.id ? r.q : q) ? src : null;
}

/** Once, when the plugin loads: the saved queue, and what plays followed (something else than the queue's item: the queue
 * no longer has one). Returns what stops it. */
export function startQueue(): () => void {
  let gone = false;
  api.settings().then((s) => { if (!gone && !q.items.length) { q = Q.restore(s.queue, s.queue_shuffle); listeners.forEach((f) => f(q)); } }).catch(() => undefined);
  const off = session.on((s) => { if (!s || !s.source.queueId || s.source.queueId !== q.current?.id) set(Q.leave(q), s?.source); });
  return () => { gone = true; off(); };
}
