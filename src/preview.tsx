// The featured live stream plays in its banner, muted, once the banner has kept the focus a moment — the way TV apps
// show what is on before it is opened. The smallest picture of about 360 lines is taken: the banner is a strip, the
// decoding stays light (Steam's browser decodes video with the processor). It stops as soon as the focus leaves, after a
// minute without a press (a page left open plays to nobody; the next press brings it back), and never plays beside MediaDeck's
// own playback (the mini-player): two videos decoded at once, one of them for nothing.
import { useEffect, useRef, useState } from 'react';
import type HlsType from 'hls.js';
import { engines } from './engines';   // hls.js, loaded at the first playback or preview (players.ts)
import * as api from './api';
import { Card } from './api';
import { useGame } from './useGame';
import { dur } from './look';
import * as session from './session';
import { isActive, onPress, watchInput } from './activity';

const WAIT_MS = 1200;
export const LOOK_MS = 5000;

/** Whether the preview may play: someone at the screen (activity.ts), and nothing else of MediaDeck playing. */
function useWanted(el: { current: HTMLElement | null }): boolean {
  const [free, setFree] = useState(!session.get());
  const [here, setHere] = useState(true);
  useEffect(() => session.on((s) => setFree(!s)), []);
  useEffect(() => {
    const unwatch = watchInput(el.current?.ownerDocument?.defaultView);
    const off = onPress(() => setHere(true));
    return () => { off(); unwatch(); };
  }, []);
  useEffect(() => {
    if (!here || !free) return;                    // nothing plays: nothing to look at
    const id = setInterval(() => { if (!isActive(Date.now(), el.current?.ownerDocument)) setHere(false); }, LOOK_MS);
    return () => clearInterval(id);
  }, [here, free]);
  return free && here;
}

export function Preview({ card }: { card: Card }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [on, setOn] = useState(false);
  // No picture decoded under a game (a game started with the banner in focus): it stops, and starts again after.
  const gaming = useGame();
  const wanted = useWanted(ref);
  useEffect(() => {
    if (gaming || !wanted) { setOn(false); return; }
    let dead = false, hls: HlsType | null = null;
    const start = setTimeout(async () => {
      try {
        const [{ manifest }, { Hls }] = await Promise.all([api.liveManifest(card), engines()]);
        if (dead || !ref.current) return;
        hls = new Hls({ maxBufferLength: 6, maxMaxBufferLength: 12, liveSyncDurationCount: 2, backBufferLength: 0, capLevelToPlayerSize: false });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          const levels = hls!.levels.map((l, i) => ({ i, h: l.height || 0 })).filter((l) => l.h > 0).sort((a, b) => a.h - b.h);
          const pick = levels.find((l) => l.h >= 300) || levels[levels.length - 1];
          if (pick) { hls!.autoLevelCapping = pick.i; hls!.currentLevel = pick.i; }
          ref.current?.play().catch(() => {});
        });
        hls.on(Hls.Events.ERROR, (_e, d) => { if (d.fatal) { hls?.destroy(); hls = null; } });
        hls.loadSource(manifest);
        hls.attachMedia(ref.current);
      } catch { /* the picture stays */ }
    }, WAIT_MS);
    return () => { dead = true; clearTimeout(start); hls?.destroy(); };
  }, [card.kind + card.id, gaming, wanted]);
  return <video ref={ref} muted playsInline onPlaying={() => setOn(true)}
    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', borderRadius: 18, opacity: on ? 1 : 0, transition: `opacity ${dur(600)} ease` }} />;
}
