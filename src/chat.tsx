// The chat of a live stream, read only, beside the picture (Y shows or hides it). Twitch's through its public IRC
// socket as an anonymous viewer (justinfan), with Twitch's own emotes and the channel's 7TV, BetterTTV and FrankerFaceZ
// ones; Kick's through the Pusher socket its website uses. Nothing is ever sent: no account, no message.
// When a Twitch chat opens, its last messages are shown at once (recent-messages.robotty.de, the history service
// third-party Twitch apps use), set apart by their words in the dim colour, their names never faded: the panel is not
// empty for the first minute. Bots and « !commands » can be left out, and the panel comes in three sizes (settings).
import { memo, useEffect, useRef, useState } from 'react';
import { colon, tr } from './i18n';
import { cx, cxMix } from './ui/console';
import { fs } from './look';
import { CHAT_DEFAULT, CHAT_LOOK, chatLine, inkOf, readable } from './contrast';

export type ChatSource = { kind: 'twitch'; login: string } | { kind: 'kick'; room: number };
export type ChatLook = { size: 'small' | 'medium' | 'large'; bots: boolean; place?: 'side' | 'right' | 'left' };
type Piece = string | { emote: string; name: string };
type Line = { id: number; name: string; color: string; parts: Piece[]; old?: boolean };

// The chat's usual helpers: their lines say nothing of the stream.
const BOTS = new Set(['nightbot', 'streamelements', 'streamlabs', 'moobot', 'fossabot', 'wizebot', 'botrixoficial', 'sery_bot', 'soundalerts',
  'kofistreambot', 'pokemoncommunitygame', 'kickbot', 'botrix', 'own3d', 'commanderroot', 'streamstickers', 'blerp', 'tangiabot']);
export function isNoise(name: string, parts: Piece[]): boolean {
  const first = typeof parts[0] === 'string' ? (parts[0] as string).trimStart() : '';
  return BOTS.has(name.toLowerCase()) || first.startsWith('!');
}
// 16, 18 and 21 px (13, 15 and 18 before), « Grand » by default (contrast.ts)
const LOOK = CHAT_LOOK;
export const chatWidth = (size: ChatLook['size']) => (LOOK[size] || LOOK[CHAT_DEFAULT]).width;

const MAX = 60;
// Kick's public Pusher app (rotated in October 2026: the former key now answers 4001 on every cluster).
const KICK_PUSHER = 'wss://ws-us2.pusher.com/app/34bf7a0ff419a2a775b9?protocol=7&client=js&version=8.4.0&flash=false';
let seq = 0;

async function get(url: string): Promise<any> {
  try { const r = await fetch(url); return r.ok ? r.json() : null; } catch { return null; }
}

// The third-party emotes of a Twitch channel (and the global ones): name → picture.
async function extraEmotes(roomId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const seven = (set: any) => (set?.emotes || []).forEach((e: any) => e?.data?.host?.url && out.set(e.name, `https:${e.data.host.url}/1x.webp`));
  const bttv = (list: any[]) => (list || []).forEach((e: any) => out.set(e.code, `https://cdn.betterttv.net/emote/${e.id}/1x`));
  const ffz = (list: any[]) => (list || []).forEach((e: any) => e?.images?.['1x'] && out.set(e.code, e.images['1x']));
  const [g7, gb, gf, u7, ub, uf] = await Promise.all([
    get('https://7tv.io/v3/emote-sets/global'), get('https://api.betterttv.net/3/cached/emotes/global'),
    get('https://api.betterttv.net/3/cached/frankerfacez/emotes/global'), get(`https://7tv.io/v3/users/twitch/${roomId}`),
    get(`https://api.betterttv.net/3/cached/users/twitch/${roomId}`), get(`https://api.betterttv.net/3/cached/frankerfacez/users/twitch/${roomId}`)]);
  seven(g7); bttv(gb); ffz(gf); seven(u7?.emote_set); bttv([...(ub?.channelEmotes || []), ...(ub?.sharedEmotes || [])]); ffz(uf);
  return out;
}

function words(text: string, extra: Map<string, string>): Piece[] {
  const out: Piece[] = [];
  for (const w of text.split(/(\s+)/)) {
    const url = extra.get(w);
    if (url) out.push({ emote: url, name: w });
    else if (typeof out[out.length - 1] === 'string') out[out.length - 1] += w;
    else out.push(w);
  }
  return out;
}

// A Twitch message: its emotes are given as positions (« 25:0-4,12-16/1902:6-10 »), counted in code points.
function twitchParts(text: string, emotes: string, extra: Map<string, string>): Piece[] {
  const chars = Array.from(text);
  const spots: { from: number; to: number; id: string }[] = [];
  for (const e of (emotes || '').split('/').filter(Boolean)) {
    const [id, where] = e.split(':');
    for (const r of (where || '').split(',')) { const [a, b] = r.split('-').map(Number); spots.push({ from: a, to: b, id }); }
  }
  spots.sort((a, b) => a.from - b.from);
  const out: Piece[] = [];
  let at = 0;
  for (const s of spots) {
    if (s.from > at) out.push(...words(chars.slice(at, s.from).join(''), extra));
    out.push({ emote: `https://static-cdn.jtvnw.net/emoticons/v2/${s.id}/default/dark/1.0`, name: chars.slice(s.from, s.to + 1).join('') });
    at = s.to + 1;
  }
  if (at < chars.length) out.push(...words(chars.slice(at).join(''), extra));
  return out;
}

function tags(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const kv of raw.slice(1).split(';')) { const i = kv.indexOf('='); out[kv.slice(0, i)] = kv.slice(i + 1).replace(/\\s/g, ' '); }
  return out;
}

// `redo`: the lines read before the channel's 7TV, BetterTTV and FrankerFaceZ emotes came (the history, the first
// messages) are read again once they are there — « KEKW » becomes its picture.
function connectTwitch(login: string, add: (l: Line) => void, state: (s: string) => void, redo: (fix: (l: Line) => Line) => void): () => void {
  let ws: WebSocket | null = null, dead = false, extra = new Map<string, string>(), tries = 0, asked = false, known = false;
  const early = new Map<number, { text: string; emotes: string }>();
  const said = (line: string, old: boolean) => {
    const m = line.match(/^(@\S+) :(\S+?)!\S+ PRIVMSG #\S+ :(.*)$/);
    if (!m) return false;
    const t = tags(m[1]), text = m[3].replace(/^\x01ACTION (.*)\x01$/, '$1'), id = ++seq;
    if (!known) { early.set(id, { text, emotes: t.emotes }); if (early.size > MAX) early.delete(early.keys().next().value as number); }
    add({ id, name: t['display-name'] || m[2], color: t.color || '', parts: twitchParts(text, t.emotes, extra), old });
    return true;
  };
  // Asked once per chat: when every service fails, a new ROOMSTATE (each reconnection) does not ask the six again.
  const emotesOf = (room: string) => {
    asked = true;
    extraEmotes(room).then((e) => {
      if (dead) return;
      extra = e; known = true;
      if (e.size && early.size) { const was = new Map(early); redo((l) => { const r = was.get(l.id); return r ? { ...l, parts: twitchParts(r.text, r.emotes, e) } : l; }); }
      early.clear();
    });
  };
  // The last messages before joining, once.
  get(`https://recent-messages.robotty.de/api/v2/recent-messages/${encodeURIComponent(login.toLowerCase())}?limit=30&hide_moderation_messages=true`)
    .then((r) => { if (!dead) for (const line of (r?.messages || []).slice(-30)) said(String(line).replace(/\r?\n$/, ''), true); });
  const open = () => {
    ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
    ws.onopen = () => {
      tries = 0;
      ws!.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      ws!.send('PASS SCHMOOPIIE'); ws!.send(`NICK justinfan${10000 + Math.floor(Math.random() * 80000)}`);
      ws!.send(`JOIN #${login.toLowerCase()}`);
      state('');
    };
    ws.onmessage = (ev) => {
      for (const line of String(ev.data).split('\r\n')) {
        if (!line) continue;
        if (line.startsWith('PING')) { ws?.send('PONG :tmi.twitch.tv'); continue; }
        if (said(line, false)) continue;
        const room = line.match(/^@\S*room-id=(\d+)\S* :tmi\.twitch\.tv ROOMSTATE/);
        if (room && !asked) emotesOf(room[1]);
      }
    };
    ws.onclose = () => { if (dead) return; state(tr('Reconnexion au chat…', 'Reconnecting to the chat…')); setTimeout(() => !dead && open(), Math.min(30000, 2000 * ++tries)); };
  };
  open();
  return () => { dead = true; ws?.close(); };
}

function connectKick(room: number, add: (l: Line) => void, state: (s: string) => void): () => void {
  let ws: WebSocket | null = null, dead = false, tries = 0;
  const open = () => {
    ws = new WebSocket(KICK_PUSHER);
    ws.onopen = () => { tries = 0; ws!.send(JSON.stringify({ event: 'pusher:subscribe', data: { auth: '', channel: `chatrooms.${room}.v2` } })); state(''); };
    ws.onmessage = (ev) => {
      let msg: any; try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (msg.event === 'pusher:ping') return ws?.send(JSON.stringify({ event: 'pusher:pong', data: {} }));
      if (msg.event !== 'App\\Events\\ChatMessageEvent') return;
      let d: any; try { d = typeof msg.data === 'string' ? JSON.parse(msg.data) : msg.data; } catch { return; }
      const parts: Piece[] = [];
      for (const bit of String(d.content || '').split(/(\[emote:\d+:[^\]]*\])/)) {
        const e = bit.match(/^\[emote:(\d+):([^\]]*)\]$/);
        if (e) parts.push({ emote: `https://files.kick.com/emotes/${e[1]}/fullsize`, name: e[2] });
        else if (bit) parts.push(bit);
      }
      add({ id: ++seq, name: d.sender?.username || '?', color: d.sender?.identity?.color || '', parts });
    };
    ws.onclose = (ev) => {
      if (dead) return;
      // 4001: the app key changed again — said once, not retried every few seconds.
      if (ev.code === 4001) return state(tr('Le chat de Kick a changé : il reviendra avec une mise à jour.', 'Kick’s chat changed: it will come back with an update.'));
      state(tr('Reconnexion au chat…', 'Reconnecting to the chat…')); setTimeout(() => !dead && open(), Math.min(30000, 2000 * ++tries));
    };
  };
  open();
  return () => { dead = true; ws?.close(); };
}

// Names keep their colour (the one each viewer chose on Twitch or Kick), made light enough for 4.5:1 on the ink
// (contrast.ts); without one, the accent of the console.
const INK = inkOf(cx.ink) || '';
const nameColour = (color: string) => readable(color, cx.accent, INK);

// Drawn again for its own messages and its look, never for each beat of the video beside it
export const Chat = memo(function Chat({ source, look, lift = 0 }: { source: ChatSource; look: ChatLook; lift?: number }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [status, setStatus] = useState(tr('Connexion au chat…', 'Connecting to the chat…'));
  const pending = useRef<Line[]>([]);
  const lookRef = useRef(look);
  lookRef.current = look;
  const z = LOOK[look.size] || LOOK[CHAT_DEFAULT];
  useEffect(() => {
    // Messages are added four times a second at most: a busy chat does not redraw the page on every line.
    const flush = setInterval(() => {
      if (!pending.current.length) return;
      const add = pending.current; pending.current = [];
      setLines((l) => [...l, ...add].slice(-MAX));
    }, 250);
    const add = (l: Line) => {
      if (lookRef.current.bots && isNoise(l.name, l.parts)) return;
      pending.current.push(l); if (pending.current.length > MAX) pending.current.splice(0, pending.current.length - MAX);
    };
    const redo = (fix: (l: Line) => Line) => { pending.current = pending.current.map(fix); setLines((l) => l.map(fix)); };
    const stop = source.kind === 'twitch' ? connectTwitch(source.login, add, setStatus, redo) : connectKick(source.room, add, setStatus);
    return () => { clearInterval(flush); stop(); };
  }, [source.kind === 'twitch' ? source.login : source.room]);
  return (
    <div style={look.place === 'right' || look.place === 'left'
      // Over the picture, which keeps the whole width; a light veil and a shadow keep the words readable
      ? { position: 'absolute', top: '18%', bottom: 118 + lift, [look.place]: 0, width: z.width, zIndex: 1,
          background: `linear-gradient(${look.place === 'right' ? 90 : 270}deg, transparent, ${cxMix(cx.ink, 42)} 35%)`, textShadow: `0 1px 3px ${cxMix(cx.shade, 95)}`,
          WebkitMaskImage: `linear-gradient(to bottom, transparent 0%, ${cx.shade} 22%)`,
          display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', padding: '24px 22px 12px', boxSizing: 'border-box', overflow: 'hidden', color: cx.text }
      : { position: 'absolute', top: 0, right: 0, bottom: 0, width: z.width, zIndex: 1, background: `linear-gradient(90deg, ${cxMix(cx.ink, 55)}, ${cxMix(cx.ink, 86)} 18%)`,
      display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', padding: `24px 22px ${120 + lift}px`, boxSizing: 'border-box', overflow: 'hidden', color: cx.text }}>
      {status && <div style={{ color: cx.dim, fontSize: fs(16), marginBottom: 8 }}>{status}</div>}
      {!status && !lines.length && <div style={{ color: cx.dim, fontSize: fs(16) }}>{tr('Chat calme pour l’instant…', 'The chat is quiet for now…')}</div>}
      {lines.map((l) => {
        // the history (before joining) set apart by its words in the dim colour and its emotes a little faded — never an
        // opacity on the whole line: .78 brought the names under 4.5:1 (3.25–3.6:1). The names keep readable()'s colour.
        const k = chatLine(!!l.old);
        return <div key={l.id} style={{ fontSize: fs(z.font), lineHeight: 1.45, padding: '3px 0', wordBreak: 'break-word', color: k.words === 'dim' ? cx.dim : undefined }}>
          <span style={{ color: nameColour(l.color), fontWeight: 700 }}>{l.name}</span><span style={{ color: cx.dim }}>{colon}</span>
          {l.parts.map((p, i) => typeof p === 'string' ? <span key={i}>{p}</span>
            : <img key={i} src={p.emote} alt={p.name} style={{ height: z.emote, verticalAlign: 'middle', margin: '0 1px', opacity: k.emotes }} />)}
        </div>;
      })}
    </div>
  );
});
