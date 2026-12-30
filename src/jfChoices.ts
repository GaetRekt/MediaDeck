// The ways to sign in to Jellyfin on the Jellyfin tab, the servers found on this network first
// (UDP 7359, py_modules/mediadeck/jfdiscover.py; idea of Guided, MIT, written again). A server is shown by its name, never
// its address: the backend keeps the address and the page only has a key.
import { tr } from './i18n';

export type FoundServer = { key: string; name: string; saved: boolean };
export type JfChoice = { id: string; kind: 'found' | 'quick' | 'qr' | 'search'; key?: string; label: string; hint: string };

/** What the sign-in page offers for Jellyfin: `near` (the servers found, under « Serveurs trouvés sur ce réseau ») and
 * `ways` (Quick Connect on the saved server, the phone, a new search). `found` null: not searched yet. */
export function jellyfinChoices(found: FoundServer[] | null, hasServer: boolean, searching: boolean): { near: JfChoice[]; ways: JfChoice[] } {
  const near: JfChoice[] = [];
  const seen = new Set<string>();
  for (const f of found || []) {
    if (!f || f.saved || typeof f.key !== 'string' || seen.has(f.key)) continue;
    seen.add(f.key);
    const name = String(f.name || '').trim() || tr('Serveur Jellyfin', 'Jellyfin server');
    near.push({ id: 'found-' + f.key, kind: 'found', key: f.key, label: name,
      hint: tr('Trouvé sur ce réseau · Quick Connect : un code à valider dans une appli Jellyfin déjà connectée.', 'Found on this network · Quick Connect: a code to confirm in a Jellyfin app already signed in.') });
  }
  const ways: JfChoice[] = [];
  if (hasServer) ways.push({ id: 'quick', kind: 'quick', label: 'Quick Connect', hint: tr('Un code à valider dans une appli Jellyfin déjà connectée.', 'A code to confirm in a Jellyfin app already signed in.') });
  ways.push({ id: 'qr', kind: 'qr', label: tr('Par QR code', 'By QR code'), hint: tr('Serveur, utilisateur et mot de passe tapés au téléphone.', 'Server, user and password typed on the phone.') });
  ways.push({ id: 'search', kind: 'search', label: tr('Rechercher sur ce réseau', 'Search this network'),
    hint: searching ? tr('Recherche en cours…', 'Searching…')
      : found && !near.length ? tr('Aucun autre serveur Jellyfin n’a répondu sur ce réseau.', 'No other Jellyfin server answered on this network.')
      : tr('Les serveurs Jellyfin de la maison, sans taper leur adresse.', 'The Jellyfin servers at home, without typing their address.') });
  return { near, ways };
}
