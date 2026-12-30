// A row of the settings that shows its value; A goes to the next one (left/right too), saved at once. Shared by the
// Settings tab (settings.tsx) and its Cast section (castSettings.tsx).
import { ReactNode } from 'react';
import { GamepadButton } from '@decky/ui';
import { tr } from './i18n';
import { CxRow, CxSwitchRow, cx } from './ui/console';
import { fs } from './look';

export const CARD = { padding: '16px 22px', borderRadius: 14, background: cx.surface } as const;

// The rows of the settings are the kit's lines (CxRow): the whole line takes the focus and the accent's fill, its icon
// and words in the colour the fill gives — one form for a choice, a switch and a row that opens a place. `md-choice`: the
// page's aims (page.tsx).
const ROW = 'md-choice cx-item';
// `top`: the first row of the tab — Up from it stays in MediaDeck (profiles.tsx holdTop).
const holdTop = (top?: boolean) => (top ? { onGamepadDirection: (e: any) => e?.detail?.button === GamepadButton.DIR_UP } : {});

export function Choice<T>({ icon, label, hint, value, options, onChange, top }: { icon: ReactNode; label: string; hint?: string; value: T;
  options: [T, string][]; onChange: (v: T) => void; top?: boolean }) {
  const i = Math.max(0, options.findIndex(([v]) => v === value));
  const step = (d: number) => onChange(options[(i + d + options.length) % options.length][0]);
  return (
    <CxRow className={ROW} icon={icon} label={label} description={hint} onActivate={() => step(1)} legend={{ ok: tr('Changer', 'Change') }}
      props={{ ...holdTop(top), onButtonDown: (e: any) => { const b = e.detail.button; if (b === GamepadButton.DIR_LEFT) step(-1); if (b === GamepadButton.DIR_RIGHT) step(1); } }}>
      <span style={{ fontSize: fs(17), fontWeight: 700, display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ opacity: 0.6 }}>‹</span>{options[i]?.[1]}<span style={{ opacity: 0.6 }}>›</span></span>
    </CxRow>
  );
}


// A setting that turns on or off is the kit's switch line (CxSwitchRow: the knob's place, the rail in the accent when on),
// never « ‹ Désactivé › » written beside it; A turns it over and the legend says which way (« Activer » / « Désactiver »).
// The same drawing with and without a theme. A choice between named values stays a Choice.

export function Switch({ icon, label, hint, on, onChange, top }: { icon: ReactNode; label: string; hint?: string; on: boolean;
  onChange: (v: boolean) => void; top?: boolean }) {
  return <CxSwitchRow className={`${ROW} md-switch`} icon={icon} label={label} description={hint} on={on} onChange={onChange} props={holdTop(top)} />;
}
