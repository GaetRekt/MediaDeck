// What a YouTube instance's failure means, said in words, with the way out: another instance, or the other kind
// (Piped ↔ Invidious). Such an error carries `settings`, and the page shows a button to its Settings tab.
import { tr } from './i18n';

export type Instance = 'Piped' | 'Invidious';
export function instanceError(service: Instance, address: string, status: number | null, what: 'video' | 'list' | 'none') {
  const other = service === 'Piped' ? 'Invidious' : 'Piped';
  let host = address;
  try { host = new URL(address).hostname; } catch { /* kept as written */ }
  const text = what === 'none'
    ? tr(`Aucune instance ${service} n’est choisie. Son adresse se saisit dans l’onglet Paramètres.`, `No ${service} instance is set. Enter its address in the Settings tab.`)
    : what === 'video'
      ? tr(`Cette instance ${service} ne lit pas cette vidéo pour l’instant (YouTube la bloque souvent). Une autre instance ou ${other} peut la lire.`,
           `This ${service} instance cannot play this video right now (YouTube often blocks it). Try another instance or ${other}.`)
      : status
        ? tr(`L’instance ${service} (${host}) répond mal pour l’instant (erreur ${status}). Une autre instance ou ${other} peut prendre le relais.`,
             `The ${service} instance (${host}) is failing right now (error ${status}). Try another instance or ${other}.`)
        : tr(`L’instance ${service} (${host}) ne répond pas. Une autre instance ou ${other} peut prendre le relais.`,
             `The ${service} instance (${host}) does not answer. Try another instance or ${other}.`);
  return Object.assign(new Error(text), { settings: true, status });
}
// An error as the page shows it: its words, and whether the Settings tab is the way out.
export function explain(e: any): { text: string; settings: boolean } {
  return { text: String(e?.message || e), settings: !!e?.settings };
}
