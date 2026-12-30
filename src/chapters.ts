// Video chapters: given by Piped, or read from the description the way YouTube reads them.
export type Chapter = { start: number; title: string };
// Chapters written in a description (« 0:00 Intro », « 12:34 - Le boss »), as YouTube itself reads them: at least
// three, the first at 0:00, in order.
export function chaptersFrom(text: string): Chapter[] {
  const out: Chapter[] = [];
  for (const line of (text || '').split(/\n|<br\s*\/?>/)) {
    const m = line.replace(/<[^>]+>/g, '').match(/^\s*[\[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?\s*[-–—:|.]?\s*(.{1,100})$/);
    if (!m) continue;
    const start = m[1].split(':').reduce((a, x) => a * 60 + Number(x), 0);
    if (out.length && start <= out[out.length - 1].start) continue;
    out.push({ start, title: m[2].trim() });
  }
  return out.length >= 3 && out[0].start === 0 ? out : [];
}
