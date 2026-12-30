// What Steam's browser decodes on this console. On a console whose graphics chip decodes no video (`vainfo` fails),
// Steam's browser still plays H.264, HEVC and AV1 — all by the processor (MediaCapabilities answers
// `powerEfficient: false` for each). What it does not decode is said here (a machine whose browser lacks H.264 plays no
// Twitch nor Kick: they only exist in H.264; YouTube also has VP9). Whether the graphics chip helps is asked apart
// (`hardware`), and the qualities stop at the output's height (screen.ts).
const can = (type: string) => { try { return !!(globalThis as any).MediaSource?.isTypeSupported?.(type); } catch { return false; } };
let known: { h264: boolean; hevc: boolean; vp9: boolean; av1: boolean } | null = null;
function probe() {
  return known ||= {
    h264: can('video/mp4; codecs="avc1.640028"') || can('video/mp4; codecs="avc1.4d401f"'),
    hevc: can('video/mp4; codecs="hvc1.1.6.L120.90"') || can('video/mp4; codecs="hev1.1.6.L120.90"'),
    vp9: can('video/webm; codecs="vp9"') || can('video/mp4; codecs="vp09.00.40.08"'),
    av1: can('video/mp4; codecs="av01.0.08M.08"'),
  };
}
export const h264 = () => probe().h264;
// The video codecs to prefer, in order: H.264 when it is decoded here (the cheapest), then VP9, then AV1.
export function preferred(): string[] {
  const p = probe();
  return [...(p.h264 ? ['avc1'] : []), ...(p.vp9 ? ['vp09', 'vp9'] : []), ...(p.av1 ? ['av01'] : [])];
}
// A rank for a variant's codec string (lower is better; what is not decoded here comes last).
export function rank(codecs: string | undefined) {
  const c = (codecs || '').toLowerCase();
  const i = preferred().findIndex((x) => c.includes(x));
  return i < 0 ? 99 : i;
}

// The video codecs this console decodes, named as Jellyfin names them, for its device profile (jellyfin.ts): the
// server then passes the video as it is (remuxed into HLS, fMP4) instead of converting everything to H.264.
export function jellyfinVideo(): string[] {
  const p = probe();
  return [...(p.h264 ? ['h264'] : []), ...(p.hevc ? ['hevc'] : []), ...(p.av1 ? ['av1'] : []), ...(p.vp9 ? ['vp9'] : [])];
}
// What to say in the settings: « H.264 · H.265 (HEVC) · AV1 · VP9 ».
export function decodedNames(): string[] {
  const p = probe();
  return [p.h264 && 'H.264', p.hevc && 'H.265 (HEVC)', p.av1 && 'AV1', p.vp9 && 'VP9'].filter(Boolean) as string[];
}

// Whether the graphics chip decodes the video, as Steam's browser says it (MediaCapabilities' `powerEfficient`
// for H.264 at 1080p); null when it cannot say. Asked once.
let hw: Promise<boolean | null> | null = null;
export function hardware(): Promise<boolean | null> {
  return hw ||= (async () => {
    try {
      const mc = (globalThis as any).navigator?.mediaCapabilities;
      if (!mc?.decodingInfo) return null;
      const r = await mc.decodingInfo({ type: 'media-source', video: { contentType: 'video/mp4; codecs="avc1.640028"', width: 1920, height: 1080, bitrate: 6e6, framerate: 30 } });
      return r?.supported ? !!r.powerEfficient : null;
    } catch { return null; }
  })();
}

// The channels of the console's audio output (Steam's own AudioContext: 2 on an HDMI stereo output), for
// Jellyfin's downmix (jellyfin.ts profile). Read once; 2 when it cannot be read.
let channels = 0;
export function outputChannels(): number {
  if (channels) return channels;
  try {
    const A = (globalThis as any).AudioContext;
    const a = A ? new A() : null;
    const n = Number(a?.destination?.maxChannelCount) || 2;
    try { a?.close?.(); } catch { /* closed */ }
    channels = Math.max(1, Math.min(8, n));
  } catch { channels = 2; }
  return channels;
}

/** The settings' « Lecture vidéo » line in one statement — what plays and by what (`hw`: decoded by the
 * graphics chip, by the processor, or not known yet), then what it means. Plain words in both languages (no tr here: Node
 * runs this file in the tests). */
export function decoderWords(h264ok: boolean, hw: boolean | null): { fr: string; en: string; detailFr: string; detailEn: string } {
  const cheap = { fr: 'Twitch, Kick et YouTube se lisent en H.264, le moins coûteux à décoder.', en: 'Twitch, Kick and YouTube play in H.264, the cheapest to decode.' };
  if (!h264ok) return { fr: 'sans H.264', en: 'no H.264',
    detailFr: 'Le navigateur de Steam ne lit pas le H.264 sur cette console : Twitch et Kick ne peuvent pas être lus ; YouTube passe en VP9 quand l’instance le propose (Invidious).',
    detailEn: 'Steam’s browser does not play H.264 on this console: Twitch and Kick cannot be played; YouTube switches to VP9 when the instance offers it (Invidious).' };
  if (hw === true) return { fr: 'par la puce graphique', en: 'by the graphics chip', detailFr: cheap.fr, detailEn: cheap.en };
  if (hw === false) return { fr: 'par le processeur', en: 'by the processor',
    detailFr: `Cette console n’a pas de décodage vidéo matériel : la qualité s’arrête à la définition de l’écran. ${cheap.fr}`,
    detailEn: `This console has no hardware video decoding: the quality stops at the screen’s resolution. ${cheap.en}` };
  return { fr: 'H.264 lu', en: 'H.264 played', detailFr: cheap.fr, detailEn: cheap.en };
}
