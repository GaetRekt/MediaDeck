// YouTube names a video made by several channels « X and 4 more », in English whatever the language. Said
// in the interface's language (i18n.ts byline). Nothing here imports Steam or Decky: Node runs this file in the tests.
export function bylineOf(name: string | undefined, french: boolean): string {
  const m = /^(.*\S)\s+and\s+(\d+)\s+more$/i.exec((name || '').trim());
  if (!m) return name || '';
  const n = Number(m[2]);
  return french ? `${m[1]} et ${n} ${n > 1 ? 'autres' : 'autre'}` : `${m[1]} and ${n} more`;
}
