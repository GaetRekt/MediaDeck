// What plays while a game runs (MediaDeck driven from the quick access menu during a
// game, as SpotiDeck and SideTracks do; then the picture over the game too). Either the picture in a corner, drawn by a
// BrowserView over the game (pipView.tsx), or the sound alone: the player out of sight, on the stream's audio-only level
// when it has one (Twitch's « audio_only »), else its lightest one. Nothing here imports Steam, Decky or React: Node runs
// this file as it is in the tests.

export type InGame = 'pip' | 'audio' | 'stop';
export type Corner = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
export type MiniSize = 's' | 'm' | 'l';

/** What a game that starts does to what plays. The picture in a corner needs a stream the page of the picture reads
 * (HLS or one file): Invidious's DASH (Shaka) falls back to the sound alone. */
export function whenGameStarts(setting: InGame | undefined, source: { dash?: boolean; progressive?: boolean; audioOnly?: boolean } | null): InGame | 'none' {
  if (!source) return 'none';
  if (setting === 'stop' || setting === 'audio') return setting;
  return source.dash || source.audioOnly ? 'audio' : 'pip';
}

/** The status of the local relay's own refusal (REFUSED in py_modules/mediadeck/relay.py): no service sends it, so that it is
 * never said to be one's. */
export const RELAY_REFUSED = 470;

export type PipGeometry = { corner?: Corner; dx?: number; dy?: number; width?: number };
/** Small, medium, large: the width of the picture in % of the screen (the fine setting goes from 20 to 60). */
export const PIP_SIZES: Record<MiniSize, number> = { s: 22, m: 30, l: 40 };
export const CORNERS: Corner[] = ['top-right', 'top-left', 'bottom-right', 'bottom-left'];
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));

/** Where the picture goes over a game, in the window's pixels: its corner, then its shift (dx, dy: % of the screen, to
 * the right and down), its width (% of the screen, 20–60, 16:9), 2 % from the edges, never out of the screen. */
export function pipRect(g: PipGeometry | undefined, screen: { width: number; height: number; scale?: number }): { x: number; y: number; width: number; height: number } {
  const k = screen.scale && screen.scale > 0 ? screen.scale : 1, W = Math.round(screen.width * k), H = Math.round(screen.height * k);
  const corner: Corner = CORNERS.includes(g?.corner as Corner) ? g!.corner as Corner : 'top-right';
  const width = Math.round(W * clamp(Number(g?.width) || 30, 20, 60) / 100), height = Math.min(H, Math.round(width * 9 / 16)), m = Math.round(W * 0.02);
  const x0 = corner.endsWith('right') ? W - width - m : m, y0 = corner.startsWith('top') ? m : H - height - m;
  const dx = Math.round(W * clamp(Number(g?.dx) || 0, -50, 50) / 100), dy = Math.round(H * clamp(Number(g?.dy) || 0, -50, 50) / 100);
  return { x: clamp(x0 + dx, 0, Math.max(0, W - width)), y: clamp(y0 + dy, 0, Math.max(0, H - height)), width, height };
}

/** A move from the quick access menu: one step (5 % of the screen) in a direction, kept within −50 … 50. */
export function nudge(g: PipGeometry, dir: 'left' | 'right' | 'up' | 'down'): PipGeometry {
  const dx = Number(g.dx) || 0, dy = Number(g.dy) || 0;
  const step = (v: number, d: number) => clamp(v + d, -50, 50);
  return { ...g, dx: dir === 'left' ? step(dx, -5) : dir === 'right' ? step(dx, 5) : dx, dy: dir === 'up' ? step(dy, -5) : dir === 'down' ? step(dy, 5) : dy };
}

export type LevelLike = { height?: number; width?: number; bitrate?: number; videoCodec?: string; audioCodec?: string; name?: string; url?: string | string[] };

const looksAudio = (l: LevelLike) => {
  const name = `${l.name || ''} ${Array.isArray(l.url) ? l.url.join(' ') : l.url || ''}`.toLowerCase();
  return (!l.height && !l.width && !l.videoCodec) || /audio[_-]?only/.test(name);
};

/** The level to play out of sight: an audio-only one when the stream has it, else the lightest; -1 without levels. */
export function audioLevel(levels: LevelLike[]): { index: number; audioOnly: boolean } {
  if (!levels?.length) return { index: -1, audioOnly: false };
  const audio = levels.findIndex(looksAudio);
  if (audio >= 0) return { index: audio, audioOnly: true };
  let best = 0;
  levels.forEach((l, i) => {
    const a = levels[best];
    const lighter = (l.height || 0) < (a.height || 0) || ((l.height || 0) === (a.height || 0) && (l.bitrate || 0) < (a.bitrate || 0));
    if (lighter) best = i;
  });
  return { index: best, audioOnly: false };
}

/** The step of −/+ in the quick access menu: 30 s in something long (over 20 min) or heard without its picture, else 10 s. */
export function seekStep(duration: number, audioOnly: boolean): number {
  return audioOnly || duration > 20 * 60 ? 30 : 10;
}

/** MediaDeck's volume (0–100, the setting) as the <video> takes it (0–1). */
export function volumeOf(percent: number | undefined): number {
  const v = Number(percent);
  if (!Number.isFinite(v)) return 1;
  return Math.max(0, Math.min(100, v)) / 100;
}

/** « 12:05 / 45:00 », or « 12:05 » for a live stream or an unknown length. */
export function position(now: number, duration: number, live = false): string {
  const c = (s: number) => {
    const t = Math.max(0, Math.floor(s || 0)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
  };
  return live || !(duration > 0) ? c(now) : `${c(now)} / ${c(duration)}`;
}

/** The short lists of the quick access menu (« change what plays »): only what plays at once, no double, at most `max`. */
export function shortList<T extends { kind: string; id: string }>(cards: T[] | null | undefined, kinds: string[], max = 8): T[] {
  const seen = new Set<string>(), out: T[] = [];
  for (const c of cards || []) {
    if (!c || !kinds.includes(c.kind) || seen.has(c.kind + ':' + c.id)) continue;
    seen.add(c.kind + ':' + c.id); out.push(c);
    if (out.length >= max) break;
  }
  return out;
}

// ---- around playback -----------------------------------------------------------------------------------

/** A cut of the network or a fatal error of the stream, once it played: tried again after 1, 2, 4, 8, 16 s, then 30 s at
 * most (the same list as RETRY_DELAYS in py_modules/mediadeck/pip_page.py, for the picture over a game). */
export const RETRY_MAX = 6;
export function retryDelay(n: number): number {
  const k = Math.max(1, Math.min(RETRY_MAX, Math.floor(Number(n) || 1)));
  return Math.min(30, 2 ** (k - 1));
}
export const RETRY_DELAYS = Array.from({ length: RETRY_MAX }, (_, i) => retryDelay(i + 1));

/** The levels of the mini-player and of the picture while a game runs (Settings › Lecture), in %. */
export const GAME_LEVELS = [100, 70, 50, 35];
/** What the <video> takes (0–1): MediaDeck's volume (%), times the level chosen for a game while one runs, times the drop
 * asked while the game is loud (dB, 0 or below). Given back as it was once the game ends or the drop goes. */
export function effectiveVolume(percent: number | undefined, mix: { inGame?: boolean; gameLevel?: number; duckDb?: number } = {}): number {
  let v = volumeOf(percent);
  if (mix.inGame) v *= (GAME_LEVELS.includes(Number(mix.gameLevel)) ? Number(mix.gameLevel) : 100) / 100;
  const d = Number(mix.duckDb);
  if (Number.isFinite(d) && d < 0) v *= Math.pow(10, Math.max(-40, d) / 20);
  return Math.round(clamp(v, 0, 1) * 1000) / 1000;
}

/** What runs beside playback: the screen kept on while something really plays (never at the pause), and the listening to
 * the game (the drop) only during a game, while something plays, when it is switched on. */
export function guards(o: { keepAwake: boolean; duck: boolean; inGame: boolean; playing: boolean }): { awake: boolean; duck: boolean } {
  return { awake: !!(o.keepAwake && o.playing), duck: !!(o.duck && o.inGame && o.playing) };
}

export type Rect = { x: number; y: number; width: number; height: number };
export type Menus = { main: boolean; quick: boolean; keyboard: boolean };

const truth = (x: any): boolean => {
  try {
    if (typeof x === 'function') return !!x();
    if (x && typeof x === 'object') return 'value' in x ? !!x.value : 'Value' in x ? !!x.Value : false;
    return !!x;
  } catch { return false; }
};
/** Which of Steam's menus are open, read on its main window: the side menus (MenuStore: 1 the main menu, on the left; 2 the
 * quick access menu, on the right) and the on-screen keyboard (at the bottom). Anything unreadable counts as closed. */
export function menusOpen(win: any): Menus {
  let side = 0, keyboard = false;
  try { side = Number(win?.MenuStore?.m_eOpenSideMenu ?? win?.MenuStore?.m_eSideMenu ?? 0) || 0; } catch { side = 0; }
  try {
    const k = win?.VirtualKeyboardManager;
    keyboard = !!k && ['m_bIsVirtualKeyboardOpen', 'm_bIsInlineVirtualKeyboardOpen', 'IsShowingVirtualKeyboard', 'm_bVirtualKeyboardVisible'].some((n) => truth(k[n]));
  } catch { keyboard = false; }
  return { main: side === 1, quick: side === 2, keyboard };
}

const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
/** Where the picture goes while a menu or the keyboard is open: where it is when it covers none of them, else the free
 * corner nearest to it (same size, 2 % from the edges); when none is free, the one it covers least. The side menus take
 * about a third of the width, the keyboard a little under half of the height. */
export function avoidRect(r: Rect, screen: { width: number; height: number }, open: Menus, toast?: Rect): Rect {
  const W = screen.width, H = screen.height, side = Math.round(clamp(W * 0.34, 300, 560)), kb = Math.round(H * 0.45), m = Math.round(W * 0.02);
  const zones: Rect[] = [];
  if (open.main) zones.push({ x: 0, y: 0, width: side, height: H });
  if (open.quick) zones.push({ x: W - side, y: 0, width: side, height: H });
  if (open.keyboard) zones.push({ x: 0, y: H - kb, width: W, height: kb });
  if (toast) zones.push(toast);
  const covered = (c: Rect) => zones.reduce((n, z) => n + overlap(c, z), 0);
  if (!zones.length || covered(r) === 0) return r;
  const positions = [[m, m], [W - r.width - m, m], [m, H - r.height - m], [W - r.width - m, H - r.height - m]];
  if (toast) positions.push([r.x, Math.ceil(toast.y + toast.height) + 8], [r.x, Math.floor(toast.y) - r.height - 8],
    [Math.ceil(toast.x + toast.width) + 8, r.y], [Math.floor(toast.x) - r.width - 8, r.y]);
  const candidates = positions.map(([x, y]) => ({ x: clamp(x, 0, Math.max(0, W - r.width)),
    y: clamp(y, 0, Math.max(0, H - r.height)), width: r.width, height: r.height }));
  const far = (c: Rect) => Math.hypot(c.x - r.x, c.y - r.y);
  return candidates.sort((a, b) => covered(a) - covered(b) || far(a) - far(b))[0];
}

// ---- lighter timers during a game ----------------------------------------------------------------

/** Steam tells no event when its side menus or its on-screen keyboard open: the picture over a game looks at them twice a
 * second (it was four times), and only while it is there, shown, and asked to move aside (`pip_avoid`). */
export const MENUS_EVERY_MS = 500;
export function menusWatched(o: { ready: boolean; hidden: boolean; avoid: boolean }): boolean {
  return !!(o.ready && !o.hidden && o.avoid);
}

/** What the player does when Steam's word on the game is known (host.tsx, at Steam's events, when the player appears and
 * whenever what plays changes — there is no look every 3 s any more): 'start' a game runs and the player is still in
 * sight (it goes over the game, or stops); 'end' no game runs and the player is still over one (it comes back); else
 * nothing. */
export function gameStep(s: { audio?: boolean; pip?: unknown } | null | undefined, running: boolean): 'start' | 'end' | null {
  if (!s) return null;
  const away = !!(s.audio || s.pip);
  if (running && !away) return 'start';
  if (!running && away) return 'end';
  return null;
}
