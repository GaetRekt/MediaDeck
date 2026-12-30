/* A tab of our own in Steam's Quick Access menu, by Decky's tabs hook (window.__TABS_HOOK_INSTANCE). The same file in
 * MediaDeck and ConsoleDeck (src/ui/deckyTabs.ts). The hook is internal to Decky and may go with a
 * Steam or Decky update: a failure leaves the plugin's usual entry in Decky's list, nothing else. No React here, so that
 * Node runs it as it is in the tests. */
type Tab = { id?: number; key?: number; decky?: boolean; [key: string]: any };
export type TabsHook = { add?: (tab: any) => void; removeById?: (id: number) => void; tabs?: Tab[]; render?: (...args: any[]) => any };
export type TabStatus = { supported: boolean; registered: boolean; failures: number; reason: string };

/* Decky's render of the tabs only ever appends: once a tab is removed, its stale
 * copy would stay. Only Decky's own entries are put right; Steam's tabs and the other plugins' keep their identity. The
 * mark is GameDeck's on purpose: GameDeck, MediaDeck and ConsoleDeck share one wrapper, each holding a lease on it, and
 * the last to leave puts Decky's render back (unless another plugin wrapped it since). */
const MARK = Symbol.for('GameDeck.deckyTabsCompatibility');
type State = { leases: number; release: () => void };
function once(fn: () => void) { let active = true; return () => { if (active) { active = false; fn(); } }; }
export function protectDeckyTabs(hook: TabsHook): () => void {
  // DeckyHub wraps Decky's render too. Once it sits above ours, a plugin reloaded hot would no longer find our state on
  // the render it sees, and its source is no longer Decky's: no protection, and every hot update would leave a stale copy
  // of a tab. The state is now kept on the hook as well: while our wrapper stays in the chain (someone
  // wrapped it), the next plugin takes a lease on it again.
  const render = hook.render as any, installed = (render?.[MARK] || (hook as any)[MARK]) as State | undefined;
  if (installed) { installed.leases++; return once(() => { installed.leases--; installed.release(); }); }
  if (typeof render !== 'function' || !Array.isArray(hook.tabs)) return () => {};
  const source = Function.prototype.toString.call(render);
  // DeckyHub may load before our plugins and wraps Decky's render with a reconciler of its own,
  // which calls Decky's through `previous.call(this, strip, …)`. Ours goes around it: it only takes out stale copies of
  // tabs no plugin registers any more, which DeckyHub's leaves (it looks after its own tab and duplicates).
  const deckyRender = source.includes('deckyTabAmount') && source.includes('existingTabs.push(tab)');
  const passThrough = /\bprevious\.call\(this,\s*strip\b/.test(source);
  if (!deckyRender && !passThrough) return () => {};
  const arrays = new Map<Tab[], Map<number, Tab>>();
  const initial = new Map((hook.tabs || []).map((tab) => [tab.id!, tab]));
  const known = new Set(initial.keys());
  const reconcile = (tabs: Tab[], previous?: Map<number, Tab>) => {
    const registry = new Map((hook.tabs || []).map((tab) => [tab.id!, tab])), seen = new Set<number>();
    for (const id of registry.keys()) known.add(id);
    for (let i = 0; i < tabs.length;) {
      const tab = tabs[i], key = tab?.key;
      if (tab?.decky === true && key !== undefined && known.has(key) && (!registry.has(key) || seen.has(key)
          || (previous?.has(key) && previous.get(key) !== registry.get(key)))) { tabs.splice(i, 1); continue; }
      if (tab?.decky === true && key !== undefined) seen.add(key);
      i++;
    }
    return registry;
  };
  const state: State = { leases: 1, release: () => {
    if (state.leases > 0) return;
    for (const tabs of arrays.keys()) reconcile(tabs);
    arrays.clear();
    // another plugin may have wrapped us: never undo its patch, and keep the state where the next lease finds it
    if (hook.render === wrapped) { hook.render = render; delete (hook as any)[MARK]; }
  } };
  function wrapped(this: TabsHook, ...args: any[]) {
    const tabs = args[0];
    if (state.leases === 0 || !Array.isArray(tabs) || !Array.isArray(hook.tabs)) return render.apply(this, args);
    const registry = reconcile(tabs, arrays.get(tabs) || initial);
    const result = render.apply(this, args);
    reconcile(tabs);
    if (state.leases > 0) {
      if (!arrays.has(tabs) && arrays.size >= 4) arrays.delete(arrays.keys().next().value!);
      arrays.set(tabs, registry);
    }
    return result;
  }
  (wrapped as any)[MARK] = state; (hook as any)[MARK] = state; hook.render = wrapped;
  return once(() => { state.leases--; state.release(); });
}

/** Adds the tab; `remove()` takes it away and gives the wrapper back. Null when Decky has no tabs hook (or it refused). */
export function registerTab(hook: TabsHook | null | undefined, registration: { id: number; title: null; content: any; icon: any }, status: TabStatus,
  warn: (error: unknown) => void = () => {}): { remove: () => void } | null {
  if (typeof hook?.add !== 'function' || typeof hook.removeById !== 'function') {
    Object.assign(status, { supported: false, registered: false, reason: 'decky_tabs_hook_unavailable' });
    return null;
  }
  status.supported = true;
  const release = protectDeckyTabs(hook);
  try {
    hook.removeById(registration.id);   // no tab twice after a reload of the plugin
    hook.add(registration);
    Object.assign(status, { registered: true, reason: 'registered' });
    return { remove: once(() => {
      try { if (!Array.isArray(hook.tabs) || hook.tabs.includes(registration)) hook.removeById?.(registration.id); } catch { /* gone with Decky */ }
      release();
      Object.assign(status, { registered: false, reason: 'removed' });
    }) };
  } catch (error) {
    release();
    Object.assign(status, { registered: false, failures: status.failures + 1, reason: 'registration_failed' });
    warn(error);
    return null;
  }
}

/** Decky's tabs hook, when this Decky has one. */
export const deckyTabsHook = (): TabsHook | null => (typeof window === 'undefined' ? null : (window as any).__TABS_HOOK_INSTANCE || null);
