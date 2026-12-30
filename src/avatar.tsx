// The picture of a notification (a channel's avatar). Steam's toaster, or ConsoleDeck's queue when it draws
// Steam's toast, shows it as it is: an address that does not answer any more (a renamed channel, a CDN that changed) left an
// empty broken image in the toast. It now gives way to MediaDeck's own icon, as a card's picture does (cards.tsx).
import { useState } from 'react';
import { FaPlayCircle } from 'react-icons/fa';

const ROUND = { width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover' } as const;

/** The avatar, or MediaDeck's icon when there is none or it does not load. */
export function NoticeAvatar({ src }: { src?: string }) {
  const [broken, setBroken] = useState('');
  if (!src || broken === src) return <FaPlayCircle style={{ width: '100%', height: '100%' }} />;
  return <img src={src} style={ROUND} onError={() => setBroken(src)} />;
}
