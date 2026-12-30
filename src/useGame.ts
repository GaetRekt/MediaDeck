// A game runs (game.ts), for the components: read again when they mount, then told by Steam's events.
import { useEffect, useState } from 'react';
import { onGameActivity, playing, refresh } from './game';

export function useGame(): boolean {
  const [g, setG] = useState(playing);
  useEffect(() => { setG(refresh()); return onGameActivity(setG); }, []);
  return g;
}
