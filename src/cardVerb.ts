// What A does on a card, in words: the same on a banner, in the mosaic and in a row, since the page opens each kind of card
// the same way wherever it is (page.tsx `open`). A video, a live stream, a film open their page, where the main button
// plays; only a past broadcast plays at once.
import type { Card } from './api';
import { tr } from './i18n';

export function cardVerb(card?: Pick<Card, 'kind'> | null): string {
  switch (card?.kind) {
    case undefined: return '';
    case 'live': case 'kick': case 'channel': return tr('Voir la chaîne', 'View channel');
    case 'video': return tr('Voir la vidéo', 'View video');
    case 'jellyfin': case 'seerr': return tr('Voir la fiche', 'View details');
    case 'vod': return tr('Lire', 'Play');
    default: return tr('Ouvrir', 'Open');       // a game's streams, a folder, a playlist, a person
  }
}

/** Whether A starts the playback at once: the only card that may carry ▶ beside its verb. */
export const playsAtOnce = (card?: Pick<Card, 'kind'> | null): boolean => card?.kind === 'vod';
