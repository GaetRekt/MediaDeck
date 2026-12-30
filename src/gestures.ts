// One gesture for each verb in the full-screen player, as everywhere on the console.
//   Y  « Arrêter »   stops what plays, in every state of the player (the resume question, « À suivre », the options, an
//                    error) — as on MediaDeck's pages and NovaHome's home while something plays in its corner;
//   ≡  « Options »   opens the options (quality, speed, chapters…), and closes them again;
//   X  the context   skips the segment offered, or moves a live stream's chat — never destructive;
//   View             nothing any more (it stopped, Y did something else, and X opened the options).
// Pure functions: the player asks them what a button means and what Steam's legend says.
import { GamepadButton } from '@decky/ui';
import { tr } from './i18n';

export type PlayerState = {
  ask: boolean; upNext: boolean; menu: boolean; error: boolean; paused: boolean;
  /** A segment is offered (SponsorBlock, Jellyfin's intro): X skips it. */
  offered: boolean;
  /** The stream has a chat: X moves it. */
  chat: boolean;
  /** B puts the picture in a corner (else B goes back). */
  minimize: boolean;
  /** What « Options » says: « Options », or the one group and its choice (« Qualité · 1080p (HD) »). */
  optionsHint: string;
};

export type PlayerAct = 'stop' | 'options' | 'close-options' | 'context' | null;

/** What a button of the controller means in the player now (A, B and the D-pad stay with the player). */
export function playerButton(st: PlayerState, button: number): PlayerAct {
  if (button === GamepadButton.OPTIONS) return 'stop';
  if (button === GamepadButton.START) return st.menu ? 'close-options' : st.ask || st.upNext || st.error ? null : 'options';
  if (button === GamepadButton.SECONDARY) return !st.ask && !st.upNext && !st.menu && !st.error && (st.offered || st.chat) ? 'context' : null;
  return null;
}

export type PlayerLegend = { ok?: string; cancel?: string; x?: string; y?: string; menu?: string };

/** What Steam's legend at the bottom says of each button in the player now. */
export function playerLegend(st: PlayerState): PlayerLegend {
  const stop = tr('Arrêter', 'Stop');
  if (st.ask) return { ok: tr('Valider', 'Select'), cancel: tr('Annuler', 'Cancel'), y: stop };
  if (st.upNext) return { ok: tr('Lancer', 'Play now'), cancel: tr('Annuler', 'Cancel'), y: stop };
  if (st.menu) return { ok: tr('Valider', 'Select'), cancel: tr('Retour', 'Back'), menu: tr('Fermer', 'Close'), y: stop };
  if (st.error) return { ok: '', cancel: tr('Revenir', 'Go back'), y: stop };
  return { ok: st.paused ? tr('Lecture', 'Play') : tr('Pause', 'Pause'), menu: st.optionsHint,
    ...(st.offered ? { x: tr('Passer le segment', 'Skip the segment') } : st.chat ? { x: tr('Place du chat', 'Chat placement') } : {}),
    cancel: st.minimize ? tr('Réduire', 'Minimize') : tr('Retour', 'Back'), y: stop };
}
