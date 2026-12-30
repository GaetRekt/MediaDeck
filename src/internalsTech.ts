// For the switch to Steam's new client (plan « steam-internals », d.4) — which client runs, which
// DFL Decky gives, and what the shared steamInternals found this load and how (global, export, scope, alias, none). Shown
// under Settings › « Détails techniques », one press away; never a word of it elsewhere.
import { clientKind, deckyDfl, status, type Env } from './ui/steamInternals';

export function internalsTech(env?: Env): string {
  try {
    const found = Object.entries(status(env)).map(([k, f]) => `${k} ${f.via}`).join(', ');
    return `${clientKind(env)} · DFL ${deckyDfl(env) || '—'}${found ? ` · ${found}` : ''}`;
  } catch { return '—'; }
}
