// Whether someone is at the screen now. The Jellyfin banner (cards.tsx Spotlight)
// turned every 9 s for as long as its page stayed open, a TV left on MediaDeck for an hour included — an endless animation
// a console must not keep running at rest. Now it turns only while the screen is active: a button of the controller (or a key) within
// the last ACTIVE_MS, and Steam's window shown. At rest it keeps its picture; the next button wakes it.
// The buttons are read on the window that shows the page (Steam's Big Picture window, never the plugins' shared context:
// the caller gives it, `el.ownerDocument.defaultView`), where Steam sends them (`vgp_onbuttondown`), while one reader at
// least listens; MediaDeck's page also says each press it gets (page.tsx onButtonDown).
// Nothing here imports Steam, Decky or React: Node runs this file as it is in the tests.

export const ACTIVE_MS = 60 * 1000;
export const INPUT_EVENTS = ['vgp_onbuttondown', 'keydown', 'pointerdown', 'wheel'] as const;
let last = 0;
const pressed = new Set<() => void>();
/** A press now (or at `now`). */
export function noteInput(now = Date.now()) { last = now; pressed.forEach((f) => f()); }
/** Told of each press heard (watchInput listens for them); what it gives back stops it. */
export function onPress(f: () => void): () => void { pressed.add(f); return () => { pressed.delete(f); }; }
/** Whether the screen is active at `now`: a press within ACTIVE_MS, and the window not hidden. */
export function isActive(now = Date.now(), doc: any = (globalThis as any).document): boolean {
  try { if (doc?.hidden) return false; } catch { /* a document that cannot be read hides nothing */ }
  return last > 0 && now - last < ACTIVE_MS;
}
const readers = new Map<any, number>();
const heard = () => noteInput();
/** Listens to the presses on `target` (a window) while the caller needs it (one listener per window for every caller);
 * counts as a press now (a page opened is someone at the screen). Gives back the function that stops listening. */
export function watchInput(target: any): () => void {
  noteInput();
  if (!target) return () => {};
  const n = readers.get(target) || 0;
  readers.set(target, n + 1);
  if (n === 0) for (const t of INPUT_EVENTS) { try { target.addEventListener?.(t, heard, true); } catch { /* nothing to listen to */ } }
  let done = false;
  return () => {
    if (done) return; done = true;
    const left = (readers.get(target) || 1) - 1;
    if (left > 0) { readers.set(target, left); return; }
    readers.delete(target);
    for (const t of INPUT_EVENTS) { try { target.removeEventListener?.(t, heard, true); } catch { /* already gone */ } }
  };
}
