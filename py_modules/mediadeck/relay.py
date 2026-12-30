"""The local relay: Twitch's and Kick's playlists and segments for Steam's browser, on 127.0.0.1 only.

It starts when something is played and stops after a minute without a request, so nothing runs while MediaDeck is
not in use. Started again, it keeps its port and its token: the address a paused player holds is good again (the player
asks for the relay when it plays on, src/player.tsx). Every request carries the token drawn once for the plugin's life
(another page on the machine cannot use it), and only
Twitch's and Kick's media hosts are relayed (``live.allowed``), YouTube's when it is played without an instance, and the
folders a past broadcast's own playlist names (``Relay.allow_vod``); a redirection is followed only to such an address.
What the relay itself refuses is answered with ``REFUSED``, which no service sends: the player never takes it for the
service's own refusal (403). Segments are copied through as they arrive, 64 KiB at a
time; playlists are rewritten so that their addresses come back here.

Twitch's ads: a live stream is asked as the embedded player, which comes without the opening ad. Should an ad show up
in a media playlist all the same (``block_ads`` on), the same segments are taken from another player's playlist (pop-out,
then the autoplay preview); if every one has its ad, the ad segments are cut out, and when nothing else is left the
last playlist without an ad is served again (the picture waits on the last live image). Only as a last resort, at the
very start of a stream with nothing served yet, does the ad go through as it is.
"""
import http.client
import json
import secrets
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import live, pip_page, ytlocal

IDLE_S = 60
CHUNK = 64 * 1024
MAX_UNSIZED = 32 * 1024 * 1024
PLAYLIST_TYPES = ('mpegurl', 'm3u8')
REFUSED = 470            # the relay's own refusal (RELAY_REFUSED in src/background.ts); a service's 4xx is never this one
REDIRECTS = 5
VOD_TTL = 12 * 3600      # a past broadcast's folder, after its last use: past it, its playlist is asked again and names it anew
VOD_FOLDERS = 64         # about nine past broadcasts, the latest used


BACKUP_TTL = 300


def cast_origin(url):
    try:
        parts = urllib.parse.urlsplit(str(url or ''))
        port = parts.port
    except ValueError:
        return None
    if parts.scheme not in ('http', 'https') or not parts.hostname or parts.username or parts.password:
        return None
    return parts.scheme, parts.hostname.lower(), port or (443 if parts.scheme == 'https' else 80)


class Refused(Exception):
    """An address the relay does not take."""


class Relay:
    def __init__(self, opener=live.direct, clock=time.monotonic, block_ads=lambda: True):
        self.opener, self.clock, self.block_ads = opener, clock, block_ads
        self.variants = {}    # media playlist address -> (login, video group), for live Twitch streams
        self.backups = {}     # (login, player) -> (when, {group: address}) from the other players
        self.clean = {}       # media playlist address -> the last playlist served without an ad
        self.ads_cut = 0
        self.server = None
        self.thread = None
        self.token = secrets.token_urlsafe(18)
        self.home = 0        # the port of the first start, asked for again at each later one
        self.last = 0.0
        self.lock = threading.Lock()
        self.agent = ''      # The User-Agent of the YouTube client whose stream plays (ytlocal.py)
        self.pip = pip_page.PipState()   # The picture in a corner during a game (pip_page.py)
        self.pip_source = None           # what its page plays: {'src', 'kind', 'at', 'volume', 'muted'}
        self.vods = {}                   # folder of a past broadcast -> when it was last used
        self.cast_origins = {}           # cast: the origins of media addresses a UPnP control point handed over (cast/dlna.py)

    @property
    def port(self):
        return self.server.server_address[1] if self.server else 0

    def base(self):
        return f'http://127.0.0.1:{self.port}'

    def relay_url(self, url):
        return f'{self.base()}/p?t={self.token}&u={urllib.parse.quote(url, safe="")}'

    def start(self):
        """Starts the relay if it is not running; returns its base address and token."""
        with self.lock:
            self.last = self.clock()
            if self.server is None:
                relay = self

                class Handler(_Handler):
                    owner = relay
                try:
                    self.server = ThreadingHTTPServer(('127.0.0.1', self.home), Handler)
                except OSError:        # another program took the port meanwhile: any other one
                    self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
                self.home = self.server.server_address[1]
                self.server.daemon_threads = True
                self.thread = threading.Thread(target=self._serve, name='mediadeck-relay', daemon=True)
                self.thread.start()
            return {'base': self.base(), 'key': self.token}

    def _serve(self):
        server = self.server
        server.timeout = 5
        while self.server is server:
            try:
                server.handle_request()
            except (OSError, ValueError):   # closed under it (stop)
                if self.server is server:
                    self.stop()
                return
            with self.lock:                 # looked at with start(): never closed just after it was asked for
                if self.server is server and self.clock() - self.last > IDLE_S:
                    self._close()

    def stop(self):
        with self.lock:
            self._close()

    def _close(self):
        """The port given back before the lock is: the next start finds it free."""
        server, self.server = self.server, None
        if server is None:
            return
        try:
            server.socket.shutdown(socket.SHUT_RDWR)   # wakes the thread that listens, which would hold the port up to 5 s
        except OSError:
            pass
        try:
            server.server_close()
        except OSError:
            pass

    def touch(self):
        self.last = self.clock()

    def allow_cast(self, url):
        """Cast: the origin (scheme, host, port) of a media address sent by a UPnP control point may go through the relay
        — that address and what its playlist names on the same origin, nothing else. The last eight are kept."""
        origin = cast_origin(url)
        if origin:
            self.cast_origins.pop(origin, None)
            self.cast_origins[origin] = True
            while len(self.cast_origins) > 8:
                del self.cast_origins[next(iter(self.cast_origins))]

    def cast_ok(self, url):
        origin = cast_origin(url)
        return bool(origin) and origin in self.cast_origins

    def allow_vod(self, master, base):
        """The folders a past broadcast's master playlist names may go through the relay: its media playlists, their segments,
        nothing else of their host. Kept while they are used (the relay may stop and start meanwhile), the latest only."""
        folders = [f for f in map(live.vod_folder, live.named(master, base)[:VOD_FOLDERS]) if f]
        with self.lock:
            for folder in folders:
                self.vods.pop(folder, None)
                self.vods[folder] = self.clock()
            while len(self.vods) > VOD_FOLDERS:
                del self.vods[next(iter(self.vods))]

    def vod_ok(self, url):
        folder = live.vod_folder(url)
        with self.lock:
            when = self.vods.pop(folder, None) if folder else None
            if when is None or self.clock() - when > VOD_TTL:
                return False
            self.vods[folder] = self.clock()
            return True

    def permitted(self, url):
        return bool(live.allowed(url) or ytlocal.media_allowed(url) or self.vod_ok(url) or self.cast_ok(url))

    def fetch(self, url, headers):
        """The answer of a permitted address, a redirection followed only to another one (what a control point hands over may
        move elsewhere on the network: that answer only, its new place is not kept)."""
        moved = False
        for _ in range(REDIRECTS + 1):
            if not (moved or self.permitted(url)):
                raise Refused(url)
            cast = moved or self.cast_ok(url)
            try:
                return self.opener(urllib.request.Request(url, headers=headers), timeout=live.TIMEOUT)
            except urllib.error.HTTPError as exc:
                where = exc.headers.get('Location') if exc.code in (301, 302, 303, 307, 308) and exc.headers else None
                if not where:
                    raise
                exc.close()
                url = urllib.parse.urljoin(url, where)
                moved = cast and bool(cast_origin(url))
        raise OSError('too many redirections')

    def pip_open(self, src, kind, at=0.0, volume=1.0, muted=False, live=False, gain=1.0, paused=False, speed=1.0):
        """The address of the picture-in-picture page for ``src`` (started if needed); the stream stays on the relay.
        ``live`` (a cut goes back to the live edge) and ``gain`` (the level while a game runs, times the drop)."""
        started = self.start()
        self.pip.clear()
        self.pip_source = {'src': str(src or ''), 'kind': 'hls' if kind == 'hls' else 'file', 'at': float(at or 0),
                           'volume': float(volume if volume is not None else 1.0), 'muted': bool(muted), 'live': bool(live),
                           'gain': float(gain if gain is not None else 1.0), 'paused': bool(paused), 'speed': float(speed or 1.0)}
        return f"{started['base']}/pip?t={self.token}"

    def pip_close(self):
        self.pip_source = None
        self.pip.clear()

    def remember(self, login, master):
        for group, url in live.variants(master).items():
            self.variants[url] = (login, group)
        if len(self.variants) > 200:
            self.variants = dict(list(self.variants.items())[-100:])

    def _get(self, url):
        with self.fetch(url, {'User-Agent': live.UA}) as up:
            return up.read(4 * 1024 * 1024).decode('utf-8', 'replace'), up.geturl()

    def without_ads(self, url, text, base):
        """The media playlist to serve for ``url``: as it is, from another player, or with its ads cut out."""
        if url not in self.variants or not self.block_ads() or not live.has_ads(text):
            if url in self.variants:
                self.clean[url] = (text, base)
                while len(self.clean) > 200:     # bounded as `variants`
                    del self.clean[next(iter(self.clean))]
            return text, base
        login, group = self.variants[url]
        for player in live.LIVE_PLAYERS[1:]:
            try:
                when, groups = self.backups.get((login, player), (0, {}))   # its age: the hours asleep too
                if live.elapsed() - when > BACKUP_TTL or not groups:
                    master, _ = self._get(live.twitch_playlist_url('live', login, self.opener, player))
                    groups = live.variants(master)
                    self.backups[(login, player)] = (live.elapsed(), groups)
                other = live.closest(groups, group)
                if other:
                    text2, base2 = self._get(other)
                    if not live.has_ads(text2):
                        self.ads_cut += 1
                        return text2, base2
            except (OSError, ValueError, LookupError, Refused):
                continue
        cut = live.strip_ads(text)
        self.ads_cut += 1
        if cut is not None:
            return cut, base
        return self.clean.get(url, (text, base))


class _Handler(BaseHTTPRequestHandler):
    owner = None
    protocol_version = 'HTTP/1.1'
    timeout = 20

    def _send(self, body, kind, extra=()):
        self.send_response(200)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        for name, value in extra:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def _pip(self, relay, path, query):
        """The picture-in-picture page, its hls.js, the commands it takes and the position it leaves."""
        if path == '/pip':
            src = relay.pip_source
            if not src:
                return self._fail(404)
            body = pip_page.page(relay.token, src['src'], src['kind'], src['at'], src['volume'], src['muted'],
                                 src.get('live', False), src.get('gain', 1.0), src.get('paused', False), src.get('speed', 1.0)).encode()
            return self._send(body, 'text/html; charset=utf-8', (('Content-Security-Policy', pip_page.CSP), ('Referrer-Policy', 'no-referrer'),
                                                                  ('X-Content-Type-Options', 'nosniff')))
        if path == '/pip/hls.js':
            try:
                body = pip_page.HLS_JS.read_bytes()
            except OSError:
                return self._fail(404)
            return self._send(body, 'text/javascript; charset=utf-8', (('X-Content-Type-Options', 'nosniff'),))
        if path == '/pip/cmd':
            return self._send(json.dumps(relay.pip.take()).encode(), 'application/json')
        if path == '/pip/state':
            relay.pip.report(query)
            return self._send(b'{}', 'application/json')
        return self._fail(404)

    def log_message(self, *args):   # addresses carry tokens: never written anywhere
        pass

    def _fail(self, code, text=''):
        body = text.encode()
        self.send_response(code)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Content-Type', 'text/plain; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Range')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_GET(self):
        relay = self.owner
        parts = urllib.parse.urlsplit(self.path)
        query = dict(urllib.parse.parse_qsl(parts.query))
        if not secrets.compare_digest(query.get('t', ''), relay.token or '-'):
            return self._fail(REFUSED)
        relay.touch()
        if parts.path.startswith('/pip'):
            return self._pip(relay, parts.path, query)
        sent = False   # the head of the answer is gone: a later failure can only close the connection
        try:
            login, replay = '', False
            if parts.path.startswith('/twitch/'):          # /twitch/live/<login>.m3u8, /twitch/vod/<id>.m3u8
                _, _, kind, name = parts.path.split('/', 3)
                upstream = live.twitch_playlist_url(kind, name.removesuffix('.m3u8'), relay.opener)
                login, replay = name.removesuffix('.m3u8') if kind == 'live' else '', kind == 'vod'
            elif parts.path == '/p':
                upstream = query.get('u', '')
            else:
                return self._fail(404)
            youtube = ytlocal.media_allowed(upstream)   # A local YouTube stream (googlevideo)
            headers = {'User-Agent': relay.agent if youtube and relay.agent else live.UA}
            if self.headers.get('Range'):
                headers['Range'] = self.headers['Range']
            with relay.fetch(upstream, headers) as up:
                kind = (up.headers.get('Content-Type') or '').lower()
                if any(t in kind for t in PLAYLIST_TYPES) or upstream.split('?')[0].endswith('.m3u8'):
                    text, base = up.read(4 * 1024 * 1024).decode('utf-8', 'replace'), up.geturl()
                    if login:
                        relay.remember(login, text)
                    elif replay:
                        relay.allow_vod(text, base)
                    elif upstream in relay.variants:
                        text, base = relay.without_ads(upstream, text, base)
                    body = live.rewrite_playlist(text, base, relay.relay_url).encode()
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/vnd.apple.mpegurl')
                    self.send_header('Content-Length', str(len(body)))
                    self.send_header('Cache-Control', 'no-store')
                    self.send_header('Access-Control-Allow-Origin', '*')
                    self.end_headers()
                    self.wfile.write(body)
                    return
                # A response without its length kept the browser waiting for the connection to close (20 s per
                # Twitch segment): such a segment — a few MB — is read whole and sent with its length.
                length = up.headers.get('Content-Length')
                body = None if length else up.read(MAX_UNSIZED)
                self.send_response(getattr(up, 'status', 200))
                for name in ('Content-Type', 'Content-Range', 'Accept-Ranges'):
                    if up.headers.get(name):
                        self.send_header(name, up.headers[name])
                self.send_header('Content-Length', length or str(len(body)))
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                sent = True
                if body is not None:
                    self.wfile.write(body)
                    return
                while True:
                    chunk = up.read(CHUNK)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    relay.touch()
        except Exception as exc:
            known = isinstance(exc, (Refused, LookupError, OSError, ValueError, http.client.HTTPException))
            if known and not sent:
                return self._answer_failure(exc)
            if sent:
                # The source stopped in the middle of a segment: a second answer written into the body would be read as
                # bytes of the segment, and the browser would wait for the rest of the announced length. The connection
                # is closed instead: the player sees a cut at once and asks for the segment again.
                self.close_connection = True
            if not known:
                raise

    def _answer_failure(self, exc):
        if isinstance(exc, Refused):
            code, text = REFUSED, 'address not allowed'
        elif isinstance(exc, LookupError):
            code, text = 404, str(exc)
        elif isinstance(exc, urllib.error.HTTPError):   # Twitch's own refusal (a replay it reserves) is passed on as it is
            code, text = (exc.code if exc.code in (401, 403, 404, 410) else 502), 'refused by the service'
        else:
            code, text = 502, type(exc).__name__
        try:
            self._fail(code, text)
        except OSError:
            pass
