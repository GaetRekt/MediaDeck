import { CxQamPanel, CxStyle } from './console';
/* The plugin's own tab in Steam's Quick Access menu, beside Decky's (setting `quick_access_tab`, on by default). The same
 * file in MediaDeck and ConsoleDeck (src/ui/quickTab.tsx). Its content is drawn only while the menu is shown — nothing polls behind a closed menu, nor
 * during a game — and the tab goes away with the plugin (`stop()` in onDismount) or when its setting is turned off. */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Focusable, NavEntryPositionPreferences, staticClasses } from '@decky/ui';
import { tabsHook, useQuickAccessVisible } from '@decky/api';
import { deckyTabsHook, registerTab, type TabStatus } from './deckyTabs';
import { deckyTabs, steamClass } from './steamInternals';

/** A title of the Quick Access menu in Steam's own style (DFL's staticClasses.Title), its class found through
 * steamInternals on both clients — its table's key on the old one, its hash in the menu's own document on the new one —
 * before the menu is painted; DFL's name for it until then, and nothing when neither knows it (the text stays). */
export function CxQamTitle({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  const [cls, setCls] = useState('');
  useLayoutEffect(() => {
    const found = steamClass('quickaccessmenu_Title', ref.current?.ownerDocument);
    if (found) setCls(found);
  }, []);
  let fallback = '';
  try { fallback = typeof staticClasses?.Title === 'string' ? staticClasses.Title : ''; } catch { fallback = ''; }
  return <div ref={ref} className={cls || fallback || undefined} style={style}>{children}</div>;
}

function TabBody({ title, children }: { title: string; children: ReactNode }) {
  const visible = useQuickAccessVisible();
  // The title and the content begin where a section's own content does, not under Steam's tab column.
  // Drawn in CxQamPanel — the console's focus and sentence-case titles without a theme, in every quick tab
  return <div data-cx-quick-tab={title} style={{ width: '100%', padding: '8px 14px', boxSizing: 'border-box' }}><CxStyle />
    <CxQamTitle style={{ padding: '0 16px', marginBottom: 8 }}>{title}</CxQamTitle>
    {visible && <CxQamPanel><Focusable flow-children="column" navEntryPreferPosition={NavEntryPositionPreferences.FIRST}>{children}</Focusable></CxQamPanel>}
  </div>;
}

export type CxQuickTab = { sync: (on: boolean) => void; stop: () => void; status: () => TabStatus };
/** `id`: a number of the plugin's own, away from Steam's tabs (GameDeck takes 0x47444b). */
export function cxQuickTab(id: number, title: string, icon: ReactNode, content: ReactNode): CxQuickTab {
  const status: TabStatus = { supported: false, registered: false, failures: 0, reason: 'not_started' };
  let handle: { remove: () => void } | null = null;
  const registration = { id, title: null, content: <TabBody title={title}>{content}</TabBody>, icon };
  return {
    sync(on: boolean) {
      // the same hook on both Deckys: @decky/api's tabsHook (Decky 4), else window.__TABS_HOOK_INSTANCE (steamInternals.deckyTabs)
      if (on && !handle) handle = registerTab(deckyTabs(tabsHook)?.hook ?? deckyTabsHook(), registration, status, (e) => console.warn(`[${title}] quick access tab`, e));
      else if (!on && handle) { handle.remove(); handle = null; }
    },
    stop() { handle?.remove(); handle = null; },
    status: () => ({ ...status }),
  };
}
