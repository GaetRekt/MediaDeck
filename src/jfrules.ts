// The rules MediaDeck follows with Jellyfin, without any import (the tests run this file with Node
// as it is): how the server sends a video (PlayMethod of the reports), the chapters of an item, the season a series
// opens on, and what the main button of a series says.

export type Method = 'DirectPlay' | 'DirectStream' | 'Transcode';
// How the server sends it, told in the reports as Jellyfin's own clients do (Playback Reporting, the dashboard,
// scrobblers): no transcoding address, the file as it is (DirectPlay); the video copied into the HLS segments, only remuxed
// (DirectStream: « VideoCodec=copy », or every reason given by the server about the container or the audio while the copy
// of the video is allowed); otherwise the server converts (Transcode).
const COPY_REASONS = /^(Container|Audio|SecondaryAudio|UnknownAudio)/;
export function playMethod(url?: string): Method {
  if (!url) return 'DirectPlay';
  const q = new URLSearchParams(url.split('?')[1] || '');
  const get = (k: string) => { for (const [n, v] of q) if (n.toLowerCase() === k.toLowerCase()) return v; return ''; };
  if (get('VideoCodec').toLowerCase() === 'copy') return 'DirectStream';
  const reasons = get('TranscodeReasons').split(',').map((r) => r.trim()).filter(Boolean);
  if (reasons.length && get('AllowVideoStreamCopy').toLowerCase() !== 'false' && reasons.every((r) => COPY_REASONS.test(r))) return 'DirectStream';
  return 'Transcode';
}

// The chapters of a film or an episode (Jellyfin's own, or those its plugins write), for the player's Chapters menu and
// its marks on the bar — two at least, else there is nothing to choose. `unnamed(i)`: the title of a chapter without one.
export function chaptersOf(item: any, unnamed: (i: number) => string): { start: number; title: string }[] {
  const list = (item?.Chapters || []).filter((c: any) => typeof c?.StartPositionTicks === 'number')
    .map((c: any, i: number) => ({ start: Math.max(0, c.StartPositionTicks / 1e7), title: String(c.Name || '').trim() || unnamed(i + 1) }))
    .sort((a: any, b: any) => a.start - b.start);
  return list.length > 1 ? list : [];
}

// The season a series sheet opens on: the one of the next episode to watch, else the first real season (index ≥ 1, not
// « Specials », season 0), else the first one listed.
export type Season = { id: string; name: string; index?: number };
export function defaultSeason(seasons: Season[], nextSeasonId?: string): string {
  if (nextSeasonId && seasons.some((x) => x.id === nextSeasonId)) return nextSeasonId;
  return (seasons.find((x) => (x.index ?? 1) >= 1) || seasons[0])?.id || '';
}

// The episode « Lire la suite » plays, and how its button says it: « Lire S2 É5 » when the series was started, « Commencer »
// otherwise. `tr(fr, en)`: the interface's language.
export type NextEpisode = { id: string; season?: number; episode?: number; seasonId?: string; started: boolean };
export function nextLabel(n: NextEpisode | null, tr: (fr: string, en: string) => string): string {
  if (!n) return tr('Lire la suite', 'Play next');
  if (!n.started) return tr('Commencer', 'Start');
  return n.season !== undefined && n.episode !== undefined ? tr(`Lire S${n.season} É${n.episode}`, `Play S${n.season} E${n.episode}`) : tr('Lire la suite', 'Play next');
}
