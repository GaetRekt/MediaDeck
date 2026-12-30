// Text subtitles beside the stream. Jellyfin gives the chosen text subtitle as WebVTT (DeliveryMethod External,
// jellyfin.ts) instead of burning it into the picture, which forced a full conversion of the video and cancelled what
// H.265/AV1 passed as they are. The player reads the file once and shows its cues through the <video>'s own text track
// (styled by ::cue in the player). No import here: the tests run this file with Node.
export type Subtitle = { url: string; lang: string };
export type Cue = { start: number; end: number; text: string };

/** The address of a subtitle file the server delivers apart, with the token as the stream's (ApiKey). */
export function deliveryUrl(server: string, path: string, token: string): string {
  let url = String(path || '').replace(/([?&])api_key=/i, '$1ApiKey=');
  if (!/^https?:/i.test(url)) url = server.replace(/\/+$/, '') + (url.startsWith('/') ? '' : '/') + url;
  if (!/[?&]ApiKey=/i.test(url)) url += `${url.includes('?') ? '&' : '?'}ApiKey=${token}`;
  return url;
}

const stamp = (s: string): number => {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(s.trim());
  if (!m) return NaN;
  return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;
};

/** The cues of a WebVTT (or SRT-like) file: times, and the text without its tags. Bad blocks are skipped. */
export function parseVtt(text: string, limit = 20000): Cue[] {
  const out: Cue[] = [];
  const blocks = String(text || '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = lines[at].split('-->');
    const start = stamp(a), end = stamp(String(b || '').trim().split(/\s+/)[0] || '');
    const body = lines.slice(at + 1).join('\n').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').trim();
    if (!(end > start) || !body) continue;
    out.push({ start, end, text: body });
    if (out.length >= limit) break;
  }
  return out;
}
