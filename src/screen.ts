// The qualities MediaDeck offers stop at what the console sends to the screen. When the
// output is 1080p (gamescope's mode) and nothing is decoded by the graphics chip (vainfo
// fails), 1440p and 2160p cost the processor four times the work of 1080p for no visible gain. The output's height is
// read from Steam's window (its CSS height times the device pixel ratio: 844 × 1.28 on a 1080p TV); 1080p is marked as
// the advised choice. The mini-player asks for 540 lines at most (pictureAsk). Nothing here imports Steam, Decky or
// React: Node runs this file as it is in the tests.

export const HEIGHTS = [480, 720, 1080, 1440, 2160] as const;
export const ADVISED = 1080;

/** The output's height in pixels, rounded to the usual one it is (1080, 1440, 2160…); 1080 when it cannot be read. */
export function outputHeight(cssHeight: number, ratio: number): number {
  const h = Math.round((Number(cssHeight) || 0) * (Number(ratio) > 0 ? Number(ratio) : 1));
  if (!(h > 200)) return ADVISED;
  return [...HEIGHTS].reverse().find((x) => h >= x * 0.97) ?? HEIGHTS[0];
}

/** The highest quality worth asking for on this output: its height, never under 720p. */
export const qualityCap = (output: number) => Math.max(720, outputHeight(output, 1));

/** The choices of « Qualité maximale », up to the cap; 1080p « conseillé » when the output reaches it. Without `advised`,
 * the heights alone (the quick access menu leaves 64 px to the choice, « 1080p (conseillé) » came out « 1080p … »;
 * the advice goes under the menu there, `advisedNote`). */
export function qualityChoices(cap: number, advised?: string): [number, string][] {
  return HEIGHTS.filter((q) => q <= cap).map((q) => [q, q === ADVISED && advised ? `${q}p (${advised})` : `${q}p`]);
}

/** The advice said under the quick access menu's choice (« 1080p conseillé »), '' when the output stays under 1080p. */
export const advisedNote = (cap: number, advised: string) => (cap >= ADVISED ? `${ADVISED}p ${advised}` : '');

/** What is really asked for: the setting, never above the cap (a 2160p chosen before stays saved, and plays at the cap). */
export const effectiveQuality = (setting: number | undefined, cap: number) => Math.min(Number(setting) || ADVISED, cap);

/** The mini-player's ceiling: its picture is 416 × 234 (544 × 306 at most, 392 lines on a 1080p TV), so 540 lines are
 * enough there; 1080p decoded by the processor for a corner of the screen would slow Steam down under it. */
export const MINI_HEIGHT = 540;
/** The sound alone of a game: the stream's smallest picture. */
export const AUDIO_HEIGHT = 144;

/** What the player asks of the stream now: the highest picture, and the height chosen by hand (« auto » when none holds).
 * Full screen: the setting under the screen's cap, and the hand's choice. The mini-player: never above MINI_HEIGHT,
 * automatic (the hand's choice comes back with the full screen). The sound alone of a game: AUDIO_HEIGHT, automatic. */
export function pictureAsk(o: { setting?: number; cap: number; mini?: boolean; audio?: boolean; hand?: string }): { maxHeight: number; hand: string } {
  if (o.audio) return { maxHeight: AUDIO_HEIGHT, hand: 'auto' };
  const height = effectiveQuality(o.setting, o.cap);
  if (o.mini) return { maxHeight: Math.min(height, MINI_HEIGHT), hand: 'auto' };
  return { maxHeight: height, hand: o.hand || 'auto' };
}

/** hls.js's `autoLevelCapping` for `maxHeight`: the highest level of the family kept (H.264 alone when `avcOnly`) at or
 * under it. When none is that small: the family's smallest under the mini-player's ceiling (`smallest`), else null (the
 * capping is left as it is). `levels` in hls.js's order (by bitrate). */
export function levelCap(levels: { height: number; avc: boolean }[], maxHeight: number, avcOnly: boolean, smallest = false): number | null {
  const family = levels.map((l, i) => ({ i, h: Number(l.height) || 0, avc: !!l.avc })).filter((l) => !avcOnly || l.avc);
  const allowed = family.filter((l) => l.h <= maxHeight);
  if (allowed.length) return Math.max(...allowed.map((l) => l.i));
  if (!smallest || !family.length) return null;
  const low = Math.min(...family.map((l) => l.h));
  return Math.max(...family.filter((l) => l.h === low).map((l) => l.i));
}

/** Among a stream's heights, those worth offering in the player's menu: up to the cap (the stream's lowest always). */
export function offeredHeights(heights: number[], cap: number): number[] {
  const sorted = [...new Set(heights.filter((h) => h > 0))].sort((a, b) => b - a);
  const kept = sorted.filter((h) => h <= cap + 8);   // 1088-line encodes are 1080p
  return kept.length ? kept : sorted.slice(-1);
}

/** The console's output, read from Steam's main window (Decky's findSP; the plugins' own window is 1 × 1; on a 1080p TV
 * Steam's window is 843 × 1.28). */
export function screenCap(win?: any): number {
  try {
    const w: any = win ?? (globalThis as any).DFL?.findSP?.() ?? globalThis;
    return qualityCap(outputHeight(w?.screen?.height || w?.innerHeight || 0, w?.devicePixelRatio || 1));
  } catch { return ADVISED; }
}
