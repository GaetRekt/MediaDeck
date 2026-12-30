"""« Envoyer à la console »: a small page on the local network where a phone pastes a link (or shares it from any app) and
the console plays it.

- ``/`` the page: a field « coller un lien », « Lire sur la console » and « Ajouter à la file »; pairing first, by the
  code of six digits shown on the console (its QR code carries it in the address's fragment, never sent to the network).
- ``/manifest.webmanifest`` a web app manifest with a ``share_target``: added to the phone's home screen, the page shows in
  the « Partager » menu of any app (YouTube, LibreTube, NewPipe, Twitch, Xtra, Kick, Jellyfin…). The share lands on
  ``/share?title=…&text=…&url=…``, the same page, which sends it with the token kept in the phone's browser.
- ``/api/pair`` (the code → a token), ``/api/cast`` (a link → played or queued; Bearer token), ``/api/result`` (how it
  went, told by the interface), ``/api/hello`` (is the token still good).

Requests are small JSON (4 KiB), read within 10 s, from the local network only, with a local Host (net.py). Commands need
``Authorization: Bearer``: a form of another site cannot send one (no cookie is ever set). Nothing is fetched from
outside; the page's script and style are inline.
"""
import json
import struct
import urllib.parse
import zlib
from html import escape

from . import links, net
from .. import phone_look
from ..i18n import french, tr

DEFAULT_PORT = 8796
MAX_BODY = 4096
HEADERS = (
    ('Cache-Control', 'no-store'),
    ('X-Content-Type-Options', 'nosniff'),
    ('Referrer-Policy', 'no-referrer'),
    ('X-Frame-Options', 'DENY'),
    ('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; "
                                "connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"),
)
_ICONS = {}


def icon_png(size):
    """MediaDeck's mark for the home screen: a « play » in the look's accent on its ink (phone_look.py; drawn here, no file
    shipped). Kept by size and colours: a new look draws a new one."""
    c = phone_look.colours()
    mark, ground = phone_look.rgb(c['accent']), phone_look.rgb(c['ink'])
    if (size, mark, ground) in _ICONS:
        return _ICONS[(size, mark, ground)]
    rows = bytearray()
    left, right, mid, half = 0.38 * size, 0.72 * size, 0.5 * size, 0.2 * size
    slope = half / (right - left)
    for y in range(size):
        rows.append(0)
        cy = y + 0.5
        for x in range(size):
            cx = x + 0.5
            inside = left <= cx <= right and abs(cy - mid) <= (right - cx) * slope
            rows.extend(mark if inside else ground)
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    png = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(bytes(rows), 9)) + chunk(b'IEND', b''))
    if len(_ICONS) > 8:
        _ICONS.clear()
    _ICONS[(size, mark, ground)] = png
    return png


def manifest(name):
    return json.dumps({
        'name': f'MediaDeck · {name}', 'short_name': 'MediaDeck', 'id': '/', 'start_url': '/', 'scope': '/', 'display': 'standalone',
        'background_color': phone_look.colours()['ink'], 'theme_color': phone_look.colours()['ink'], 'lang': 'fr' if french() else 'en',
        'description': tr('Envoyer une vidéo ou un direct à la console', 'Send a video or a live stream to the console'),
        'icons': [{'src': '/icon-192.png', 'sizes': '192x192', 'type': 'image/png', 'purpose': 'any maskable'},
                  {'src': '/icon-512.png', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'any maskable'}],
        'share_target': {'action': '/share', 'method': 'GET', 'params': {'title': 'title', 'text': 'text', 'url': 'url'}},
    }, ensure_ascii=False).encode()


SW = b"self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('fetch',()=>{});\n"


def page(name):
    raw = {
        'title': tr('Envoyer à la console', 'Send to the console'),
        'pair_hint': tr('Code à six chiffres affiché sur la console, dans Vidéos et directs › Paramètres › Cast.',
                        'Enter the six-digit code shown on the console (MediaDeck › Settings › Cast).'),
        'code': tr('Code', 'Code'), 'pair': tr('Associer', 'Pair'),
        'link': tr('Lien à lire', 'Link to play'), 'paste': tr('Lien YouTube, Twitch, Kick ou Jellyfin', 'A YouTube, Twitch, Kick or Jellyfin link'),
        'now': tr('Lire sur la console', 'Play on the console'), 'queue': tr('Ajouter à la file', 'Add to the queue'),
        'share_hint': tr('Pour l’avoir dans « Partager » : menu du navigateur › « Ajouter à l’écran d’accueil » (voir l’aide dans MediaDeck).',
                         'To have it in “Share”: browser menu › “Add to Home screen” (see the help in MediaDeck).'),
        'sent': tr('Envoyé', 'Sent'), 'playing': tr('Lecture lancée sur la console.', 'Playing on the console.'),
        'queued': tr('Ajouté à la file de la console.', 'Added to the console’s queue.'),
        'waiting': tr('La console prépare la lecture…', 'The console is getting it ready…'),
        'noanswer': tr('La console n’a pas répondu : MediaDeck est-il ouvert dans Steam ?', 'The console did not answer: is MediaDeck loaded in Steam?'),
        'badcode': tr('Code incorrect.', 'Wrong code.'), 'locked': tr('Trop d’essais : un nouveau code s’affiche dans 30 secondes.', 'Too many tries: wait 30 seconds for a new code.'),
        'unpaired': tr('Ce téléphone n’est plus associé : le code de la console est à saisir de nouveau.', 'This phone is no longer paired: enter the console’s code.'),
        'neterr': tr('Console injoignable sur le réseau local.', 'Console unreachable on the local network.'),
        'forget': tr('Dissocier ce téléphone', 'Unpair this phone'),
    }
    t = {k: escape(v) for k, v in raw.items()}
    console = escape(name)
    script_t = json.dumps(raw, ensure_ascii=False).replace('<', '\\u003c')
    c = phone_look.colours()   # the look MediaDeck draws with on the console (outside the f-string, as script_t)   # outside the f-string: Python 3.11 refuses a backslash there
    return f'''<!doctype html><html lang="{'fr' if french() else 'en'}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="{c['ink']}">
<link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon-192.png">
<title>MediaDeck · {console}</title><style>
:root{{color-scheme:dark}}*{{box-sizing:border-box}}
body{{font:17px/1.45 system-ui,sans-serif;background:{c['ink']};color:{c['text']};margin:0;padding:24px 18px 40px;max-width:560px}}
h1{{font-size:21px;margin:0 0 4px}}.sub{{color:{c['dim']};margin:0 0 22px;font-size:15px}}
label{{display:block;margin:0 0 6px;color:{c['dim']};font-size:15px}}
input,textarea{{width:100%;padding:13px;font:inherit;border-radius:10px;border:1px solid {c['line']};background:{c['raised']};color:{c['text']}}}
textarea{{min-height:92px;resize:vertical}}
.row{{display:flex;gap:10px;margin-top:14px;flex-wrap:wrap}}
button{{flex:1;min-width:140px;padding:14px;font:inherit;font-weight:700;border:0;border-radius:10px;background:{c['accent']};color:{c['onAccent']}}}
button.alt{{background:{c['raised']};color:{c['text']};box-shadow:inset 0 0 0 1px {c['line']}}}button:disabled{{opacity:.5}}
#say{{margin-top:18px;min-height:24px}}.ok{{color:{c['ok']}}}.err{{color:{c['error']}}}
.hint{{color:{c['dim']};font-size:14px;margin-top:26px}}a{{color:{c['dim']};font-size:14px}}
[hidden]{{display:none!important}}</style></head><body>
<h1>{t['title']}</h1><p class="sub">MediaDeck · {console}</p>
<section id="pair" hidden><label for="code">{t['code']}</label>
<input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000">
<p class="sub" style="margin-top:8px">{t['pair_hint']}</p><div class="row"><button id="go-pair">{t['pair']}</button></div></section>
<section id="send" hidden><label for="link">{t['link']}</label>
<textarea id="link" placeholder="{t['paste']}" autocapitalize="off" autocomplete="off" spellcheck="false"></textarea>
<div class="row"><button id="now">{t['now']}</button><button id="queue" class="alt">{t['queue']}</button></div>
<p class="hint">{t['share_hint']}</p><a href="#" id="forget">{t['forget']}</a></section>
<div id="say" role="status"></div>
<script>
const T={script_t};
const $=id=>document.getElementById(id),say=(m,c)=>{{const e=$('say');e.textContent=m;e.className=c||''}};
const store={{get(){{try{{return localStorage.getItem('md_cast')||''}}catch(e){{return ''}}}},set(v){{try{{v?localStorage.setItem('md_cast',v):localStorage.removeItem('md_cast')}}catch(e){{}}}}}};
const q=new URLSearchParams(location.search),shared=[q.get('url'),q.get('text'),q.get('title')].filter(Boolean).join(' ').trim();
if(shared)$('link').value=shared;
function show(paired){{$('pair').hidden=paired;$('send').hidden=!paired;if(!paired)$('code').focus()}}
async function api(path,body){{const h={{'Content-Type':'application/json'}},tok=store.get();if(tok)h.Authorization='Bearer '+tok;
  const r=await fetch(path,body?{{method:'POST',headers:h,body:JSON.stringify(body)}}:{{headers:h}});let d={{}};try{{d=await r.json()}}catch(e){{}}return [r.status,d]}}
async function pair(code){{try{{const [s,d]=await api('/api/pair',{{code}});
  if(s===200&&d.token){{store.set(d.token);history.replaceState(null,'',location.pathname+location.search);say('');show(true);return true}}
  say(d.error==='locked'?T.locked:T.badcode,'err');show(false)}}catch(e){{say(T.neterr,'err')}}return false}}
async function follow(id,mode){{for(let i=0;i<20;i++){{await new Promise(r=>setTimeout(r,1000));
  try{{const [s,d]=await api('/api/result?id='+encodeURIComponent(id));if(s!==200)break;
  if(d.state==='done'){{say(d.message||(mode==='queue'?T.queued:T.playing),'ok');return}}
  if(d.state==='error'){{say(d.message,'err');return}}}}catch(e){{break}}}}say(T.noanswer,'err')}}
async function send(mode){{const link=$('link').value.trim();if(!link)return;$('now').disabled=$('queue').disabled=true;
  try{{const [s,d]=await api('/api/cast',{{link,mode}});
  if(s===401){{store.set('');say(T.unpaired,'err');show(false);return}}
  if(s!==200){{say(d.message||T.neterr,'err');return}}
  say(T.sent+' · '+d.label+' — '+T.waiting);await follow(d.id,mode)}}catch(e){{say(T.neterr,'err')}}
  finally{{$('now').disabled=$('queue').disabled=false}}}}
$('go-pair').onclick=()=>pair($('code').value.trim());
$('code').onkeydown=e=>{{if(e.key==='Enter')pair($('code').value.trim())}};
$('now').onclick=()=>send('now');$('queue').onclick=()=>send('queue');
$('forget').onclick=e=>{{e.preventDefault();store.set('');show(false)}};
(async()=>{{const code=(location.hash||'').replace(/[^0-9]/g,'');
  if(code.length===6&&await pair(code))return;
  if(!store.get())return show(false);
  try{{const [s]=await api('/api/hello');if(s===401){{store.set('');return show(false)}}show(true);
    if(shared&&s===200)say('')}}catch(e){{show(true);say(T.neterr,'err')}}}})();
if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.register('/sw.js').catch(()=>{{}});
</script></body></html>'''.encode()


class SendServer:
    """``on_cast(request, mode)`` (async) hands a request to the console and returns its id; ``result(id)`` says how it
    went ({'state': 'waiting' | 'done' | 'error', 'message'}). ``jellyfin_server()`` the server set in MediaDeck."""

    def __init__(self, on_cast, result, jellyfin_server=lambda: '', pairing=None, name=net.console_name, peer_ok=net.allowed_peer):
        self.on_cast, self.result, self.jellyfin_server, self.name = on_cast, result, jellyfin_server, name
        self.pairing = pairing or net.Pairing()
        self.peer_ok = peer_ok          # « Réseau local seulement » (net.peer_ok), handed in by Cast
        self.lan = net.LanServer(self.respond, max_body=MAX_BODY, headers=HEADERS, peer_ok=peer_ok)

    async def respond(self, method, path, headers, body, peer):
        if not self.peer_ok(peer):
            return net.json_reply(403, {'error': 'lan_only'})
        if not net.host_ok(headers.get('host', '')):
            return net.json_reply(403, {'error': 'host'})
        parts = urllib.parse.urlsplit(path)
        route = parts.path
        if method in ('GET', 'HEAD'):
            if route in ('/', '/share', '/index.html'):
                return 200, 'text/html; charset=utf-8', page(self.name()), ()
            if route == '/manifest.webmanifest':
                return 200, 'application/manifest+json', manifest(self.name()), ()
            if route == '/sw.js':
                return 200, 'text/javascript; charset=utf-8', SW, (('Service-Worker-Allowed', '/'),)
            if route in ('/icon-192.png', '/icon-512.png'):
                return 200, 'image/png', icon_png(192 if '192' in route else 512), ()
        if not route.startswith('/api/'):
            return net.json_reply(404, {'error': 'not_found'})
        data = {}
        if method == 'POST':
            if headers.get('content-type', '').split(';')[0].strip() != 'application/json':
                return net.json_reply(415, {'error': 'json_only'})     # a form of another site cannot send JSON without asking
            try:
                data = json.loads(body.decode('utf-8') or '{}')
            except (UnicodeDecodeError, ValueError):
                return net.json_reply(400, {'error': 'json'})
            if not isinstance(data, dict):
                return net.json_reply(400, {'error': 'json'})
        elif method != 'GET':
            return net.json_reply(405, {'error': 'method'})
        if route == '/api/pair' and method == 'POST':
            token, why = self.pairing.pair(data.get('code'))
            if token:
                return net.json_reply(200, {'ok': True, 'token': token})
            return net.json_reply(429 if why == 'locked' else 403, {'error': why, 'retry': self.pairing.locked()})
        auth = headers.get('authorization', '')
        if not auth.startswith('Bearer ') or not self.pairing.check(auth[7:].strip()):
            return net.json_reply(401, {'error': 'token'})
        if route == '/api/hello':
            return net.json_reply(200, {'ok': True, 'name': self.name()})
        if route == '/api/result':
            rid = (urllib.parse.parse_qs(parts.query).get('id') or [''])[0][:40]
            return net.json_reply(200, {'ok': True, **self.result(rid)})
        if route == '/api/cast' and method == 'POST':
            link = links.find_link(data.get('link'), data.get('url'), data.get('text'))
            mode = 'queue' if data.get('mode') == 'queue' else 'now'
            try:
                req = links.convert(link or str(data.get('link') or ''), self.jellyfin_server())
            except links.LinkError as exc:
                return net.json_reply(422, {'error': 'unsupported', 'message': str(exc)})
            rid = await self.on_cast(dict(req, origin='send'), mode)
            if not rid:
                return net.json_reply(503, {'error': 'busy', 'message': tr('La console ne prend pas de cast pendant un jeu.', 'The console takes no cast during a game.')})
            return net.json_reply(200, {'ok': True, 'id': rid, 'label': req['label']})
        return net.json_reply(404, {'error': 'not_found'})

    async def start(self, port=DEFAULT_PORT):
        return await self.lan.start(port)

    def stop_now(self):
        self.lan.stop_now()           # The plugin's stop, without one await — Decky 3.3.1's listener spins without yielding once its socket is closed

    async def stop(self):
        await self.lan.stop()

    def running(self):
        return self.lan.running()

    def info(self, address=None):
        if not self.running():
            return {'running': False}
        address = address or net.lan_address()
        url = f'http://{address}:{self.lan.port}/'
        return {'running': True, 'url': url, 'qr': f'{url}#{self.pairing.code}', 'code': self.pairing.code,
                'phones': len(self.pairing.tokens), 'locked': self.pairing.locked(), 'port': self.lan.port}
