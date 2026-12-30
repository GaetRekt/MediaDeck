"""YouTube: « Associer à la TV » / « Link with TV code » — the console as a screen the official YouTube app (and YouTube
Music, where it lists linked screens) can cast to.

This is the public protocol of YouTube's TV screens, the « lounge » API, as two free projects document it:
yt-cast-receiver (Patrick Kan, MIT, https://github.com/patrickkfkan/yt-cast-receiver) and iSponsorBlockTV (dmunozv04,
GPL-3.0, https://github.com/dmunozv04/iSponsorBlockTV). Nothing of theirs is copied; their code was read for exactness.

1. A screen id (``/api/lounge/pairing/generate_screen_id``), kept in the settings so that a linked phone stays linked.
2. A lounge token for it (``get_lounge_token_batch``), renewed before it expires.
3. A session (``/api/lounge/bc/bind``, a BrowserChannel): its SID and gsessionid, then a long poll that brings the
   remotes' messages: setPlaylist, play, pause, seekTo, next, previous, setVolume, stopVideo, getNowPlaying…
4. A pairing code of twelve digits (``get_pairing_code``), shown on the console, typed in the app's « Link with TV code »;
   asked only while the Cast settings show it.
What the console plays is told back: nowPlaying, onStateChange, onVolumeChanged, onHasPreviousNextChanged.

The video itself is never played by YouTube's player: it goes to MediaDeck's own YouTube (yt-dlp on the console, Piped or
Invidious, as set). Every request goes to www.youtube.com only, as the official app's do; no Google account, no change of
any ad on YouTube's side.
"""
import asyncio
import json
import random
import secrets
import threading
import urllib.error
import urllib.parse
import urllib.request
import uuid

from .. import live
from . import links

BASE = 'https://www.youtube.com/api/lounge'
APP = 'mediadeck'
MAX_READ = 512 * 1024
POLL_TIMEOUT = 90
CODE_TTL = 300                  # a pairing code is good for five minutes
STATES = {'idle': -1, 'ended': 0, 'playing': 1, 'paused': 2, 'loading': 3}
BACKOFF = (5, 10, 30, 60, 300)


def http(method, url, form=None):
    """(status, text) of one request to YouTube (no redirect elsewhere is taken)."""
    if not url.startswith('https://www.youtube.com/'):
        raise ValueError('host')
    data = urllib.parse.urlencode(form).encode() if form is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={'User-Agent': live.UA, 'Origin': 'https://www.youtube.com',
                                 **({'Content-Type': 'application/x-www-form-urlencoded'} if data is not None else {})})
    try:
        with live.urlopen(req, timeout=live.TIMEOUT) as r:
            return r.status, r.read(MAX_READ).decode('utf-8', 'replace')
    except urllib.error.HTTPError as exc:
        return exc.code, (exc.read(4096) or b'').decode('utf-8', 'replace')


def open_stream(url):
    if not url.startswith('https://www.youtube.com/'):
        raise ValueError('host')
    return live.urlopen(urllib.request.Request(url, headers={'User-Agent': live.UA, 'Origin': 'https://www.youtube.com'}), timeout=POLL_TIMEOUT)


class Chunks:
    """BrowserChannel's answer: « length\\n[json array] » again and again, cut anywhere by the network. Each array is read
    whole by the JSON decoder (the length is only a hint, counted in UTF-16 units)."""

    def __init__(self):
        self.buf = ''
        self.decoder = json.JSONDecoder()

    def feed(self, text):
        self.buf += text
        out = []
        while True:
            s = self.buf.lstrip()
            head = s.split('\n', 1)
            if len(head) < 2 or not head[0].strip().isdigit():
                if s and not s[:1].isdigit():
                    s = ''           # not this protocol: dropped
                self.buf = s
                break
            try:
                value, end = self.decoder.raw_decode(head[1].lstrip())
            except ValueError:
                self.buf = s if len(s) < MAX_READ else ''
                break
            self.buf = head[1].lstrip()[end:]
            if isinstance(value, list):
                out.extend(value)
        return out


def messages(entries):
    """[[aid, [name, payload…]], …] → [(aid, name, payload)]."""
    out = []
    for e in entries:
        if isinstance(e, list) and len(e) == 2 and isinstance(e[0], int) and isinstance(e[1], list) and e[1] and isinstance(e[1][0], str):
            rest = e[1][1:]
            out.append((e[0], e[1][0], rest[0] if len(rest) == 1 else rest))
    return out


def pretty_code(code):
    digits = ''.join(c for c in str(code or '') if c.isdigit())
    return ' '.join(digits[i:i + 3] for i in range(0, len(digits), 3))


class Lounge:
    """``saved`` the screen kept in the settings ({'screen_id', 'device_id'}), ``save(saved)`` keeps it again;
    ``deliver(what, payload, mode)`` (async) hands a request or a command to the console; ``name()`` the console's name.
    ``http`` and ``open_stream`` are the network (fakes in the tests)."""

    def __init__(self, saved, save, deliver, name, http=http, open_stream=open_stream, sleep=asyncio.sleep):
        self.saved = dict(saved or {})
        self.save, self.deliver, self.name = save, deliver, name
        self.http, self.open_stream, self.sleep = http, open_stream, sleep
        self.task = None
        self.state = {'state': 'off', 'message': ''}
        self.code = {'code': '', 'until': 0.0}
        self.remotes = 0
        self.reset()

    def reset(self):
        self.token = ''
        self.sid = self.gsession = ''
        self.rid = random.randint(41000, 49999)
        self.aid = 0
        self.ofs = 0
        self.playlist, self.index, self.video, self.cpn = [], -1, '', ''
        self.list_id = ''
        self.cast_id = ''
        self.told = {'state': None, 'position': 0.0}
        self.volume, self.muted = 100, False

    # ---- the screen and its session ----------------------------------------------------------------------------------
    def _params(self, kind):
        common = {'device': 'LOUNGE_SCREEN', 'id': self.saved['device_id'], 'obfuscatedGaiaId': '', 'name': f'MediaDeck · {self.name()}',
                  'app': APP, 'theme': 'cl', 'capabilities': 'dsp,mic,dpa,ntb', 'cst': 'm', 'mdxVersion': 2, 'loungeIdToken': self.token,
                  'VER': 8, 'v': 2, 'zx': secrets.token_hex(6), 't': 1}
        info = json.dumps({'brand': 'MediaDeck', 'model': 'Steam', 'year': 0, 'os': 'Linux', 'osVersion': '', 'chipset': '',
                           'clientName': 'TVHTML5', 'dialAdditionalDataSupportLevel': 'unsupported', 'mdxDialServerType': 'MDX_DIAL_SERVER_TYPE_UNKNOWN'})
        if kind == 'init':
            p = {**common, 'deviceInfo': info, 'RID': self.rid, 'CVER': 1}
            self.rid += 1
        elif kind == 'send':
            p = {**common, 'deviceInfo': info, 'SID': self.sid, 'RID': self.rid, 'AID': self.aid, 'gsessionid': self.gsession}
            self.rid += 1
        else:
            p = {**common, 'RID': 'rpc', 'SID': self.sid, 'CI': 0, 'AID': self.aid, 'gsessionid': self.gsession, 'TYPE': 'xmlhttp'}
        return urllib.parse.urlencode(p)

    async def _call(self, method, url, form=None):
        return await asyncio.to_thread(self.http, method, url, form)

    async def _screen(self):
        changed = False
        if not self.saved.get('device_id'):
            self.saved['device_id'] = str(uuid.uuid4())
            changed = True
        if not self.saved.get('screen_id'):
            status, text = await self._call('GET', f'{BASE}/pairing/generate_screen_id')
            if status != 200 or not text.strip() or len(text.strip()) > 200:
                raise ConnectionError(f'screen {status}')
            self.saved['screen_id'] = text.strip()
            changed = True
        if changed:
            self.save(dict(self.saved))

    async def _lounge_token(self):
        """The screen's token. LookupError only when YouTube says it does not know the screen (an answer without a token for it,
        or 400, 404, 410): a new screen unlinks every phone. Anything else (a server error, too many requests, a page that is
        not its answer) is a ConnectionError, tried again later with the same screen."""
        status, text = await self._call('POST', f'{BASE}/pairing/get_lounge_token_batch', {'screen_ids': self.saved['screen_id']})
        if status in (400, 404, 410):
            raise LookupError(f'token {status}')
        try:
            screens = json.loads(text)['screens'] if status == 200 else None
            screen = screens[0] if screens else {}
            token = screen.get('loungeToken')
        except (ValueError, TypeError, KeyError, AttributeError):
            screens = None
        if not isinstance(screens, list):
            raise ConnectionError(f'token {status}')
        if not token:
            raise LookupError(f'token {status}')
        self.token = screen['loungeToken']
        return max(3600, int(screen.get('refreshIntervalInMillis') or 0) // 1000 or 12 * 24 * 3600)

    async def _bind(self):
        status, text = await self._call('POST', f'{BASE}/bc/bind?{self._params("init")}', {'count': '0'})
        if status != 200:
            raise ConnectionError(f'bind {status}')
        for aid, name, payload in messages(Chunks().feed(text)):
            await self.handle(aid, name, payload)
        if not (self.sid and self.gsession):
            raise ConnectionError('bind')

    async def start_session(self):
        """Screen, token, session: what the long poll needs. Returns the token's lifetime in seconds."""
        await self._screen()
        try:
            life = await self._lounge_token()
        except LookupError:
            self.saved['screen_id'] = ''          # a screen YouTube forgot: a new one (the phones link again)
            await self._screen()
            life = await self._lounge_token()
        self.sid = self.gsession = ''
        self.aid = self.ofs = 0        # both count within a session: the former one's would hide the first messages of this one
        await self._bind()
        return life

    def running(self):
        return self.task is not None and not self.task.done()

    def start(self):
        if not self.running():
            self.task = asyncio.get_event_loop().create_task(self._run())

    def stop_now(self):
        """The plugin's stop, without one await — Decky 3.3.1's listener spins without yielding once its socket is closed: the remotes are not told (that is a request on the network); they see the screen go."""
        task, self.task = self.task, None
        if task:
            task.cancel()
        self.reset()
        self.code = {'code': '', 'until': 0.0}
        self.remotes = 0
        self.state = {'state': 'off', 'message': ''}

    async def stop(self):
        task, self.task = self.task, None
        if task:
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        if self.sid:
            try:
                await self.send([('loungeScreenDisconnected', {})])
            except (OSError, ValueError):
                pass
        self.reset()
        self.code = {'code': '', 'until': 0.0}
        self.remotes = 0
        self.state = {'state': 'off', 'message': ''}

    async def _run(self):
        failures = 0
        loop = asyncio.get_event_loop()
        while True:
            self.state = {'state': 'connecting', 'message': ''}
            try:
                life = await self.start_session()
                self.state = {'state': 'ready', 'message': ''}
                failures = 0
                until = loop.time() + life
                while loop.time() < until:
                    if not await self.poll_once():
                        await self.sleep(2)
                        break               # the session ended: a new one
            except asyncio.CancelledError:
                raise
            except (OSError, ValueError, LookupError) as exc:
                self.state = {'state': 'error', 'message': type(exc).__name__}
                await self.sleep(BACKOFF[min(failures, len(BACKOFF) - 1)])
                failures += 1

    async def poll_once(self):
        """One long poll, its messages handled as they come; False when YouTube ended the session."""
        url = f'{BASE}/bc/bind?{self._params("rpc")}'
        loop = asyncio.get_event_loop()
        queue = asyncio.Queue()
        stopped = threading.Event()

        def read():
            chunks = Chunks()
            try:
                resp = self.open_stream(url)
            except urllib.error.HTTPError as exc:
                loop.call_soon_threadsafe(queue.put_nowait, ('end', exc.code))
                return
            except (OSError, ValueError):
                loop.call_soon_threadsafe(queue.put_nowait, ('end', 0))
                return
            try:
                while not stopped.is_set():
                    line = resp.readline(MAX_READ)
                    if not line:
                        break
                    got = messages(chunks.feed(line.decode('utf-8', 'replace') if isinstance(line, bytes) else line))
                    if got:
                        loop.call_soon_threadsafe(queue.put_nowait, ('messages', got))
            except (OSError, ValueError):
                pass
            finally:
                try:
                    resp.close()
                except Exception:
                    pass
                loop.call_soon_threadsafe(queue.put_nowait, ('end', 200))

        thread = threading.Thread(target=read, name='mediadeck-lounge', daemon=True)
        thread.start()
        try:
            while True:
                kind, value = await queue.get()
                if kind == 'end':
                    return value == 200
                for aid, name, payload in value:
                    await self.handle(aid, name, payload)
        finally:
            stopped.set()

    async def send(self, items):
        """Messages from the screen: [(name, {key: value})]."""
        if not (self.sid and self.gsession):
            return False
        form = {'count': len(items), 'ofs': self.ofs}
        for i, (name, payload) in enumerate(items):
            form[f'req{i}__sc'] = name
            for k, v in (payload or {}).items():
                form[f'req{i}_{k}'] = 'true' if v is True else 'false' if v is False else v
        self.ofs += len(items)
        status, _ = await self._call('POST', f'{BASE}/bc/bind?{self._params("send")}', form)
        return status == 200

    # ---- the pairing code ---------------------------------------------------------------------------------------------
    async def pairing_code(self, now):
        """The code to type in the app (« 123 456 789 012 »), asked again when it is older than five minutes."""
        if self.code['code'] and now < self.code['until']:
            return self.code['code']
        if not (self.token and self.saved.get('screen_id')):
            return ''
        status, text = await self._call('POST', f'{BASE}/pairing/get_pairing_code?ctx=pair', {
            'access_type': 'permanent', 'app': APP, 'lounge_token': self.token, 'screen_id': self.saved['screen_id'],
            'screen_name': f'MediaDeck · {self.name()}', 'device_id': self.saved['device_id']})
        digits = ''.join(c for c in text if c.isdigit())
        if status != 200 or len(digits) != 12:
            return ''
        self.code = {'code': pretty_code(digits), 'until': now + CODE_TTL - 15}
        return self.code['code']

    # ---- what the remotes say -----------------------------------------------------------------------------------------
    def _now_playing(self, state=None, position=None, duration=0.0):
        if not self.video:
            return ('nowPlaying', {})
        st = STATES['loading'] if state is None else state
        pos = self.told['position'] if position is None else position
        out = {'videoId': self.video, 'currentTime': round(pos, 3), 'duration': round(duration, 3), 'cpn': self.cpn,
               'loadedTime': round(duration, 3), 'state': st, 'seekableStartTime': 0, 'seekableEndTime': round(duration, 3)}
        if self.list_id:
            out['listId'] = self.list_id
        if self.index >= 0:
            out['currentIndex'] = self.index
        return ('nowPlaying', out)

    def _nav(self):
        return ('onHasPreviousNextChanged', {'hasPrevious': self.index > 0, 'hasNext': 0 <= self.index < len(self.playlist) - 1})

    def _request(self, video, start=0.0):
        self.video, self.cpn = video, secrets.token_urlsafe(12)[:16]
        self.cast_id = ''
        self.told = {'state': STATES['loading'], 'position': float(start)}
        return {'service': 'youtube', 'kind': 'video', 'id': video, 'start': int(start), 'decided': True, 'origin': 'lounge', 'label': 'YouTube'}

    def next_request(self, step=1):
        """The video before or after in the remote's list (``step`` ±1), as a request; None at either end."""
        i = self.index + step
        if not (0 <= i < len(self.playlist)):
            return None
        self.index = i
        return self._request(self.playlist[i])

    async def handle(self, aid, name, payload):
        self.aid = max(self.aid, aid)
        p = payload if isinstance(payload, dict) else {}
        if name == 'c' and isinstance(payload, list) and payload:
            self.sid = str(payload[0])
        elif name == 'S':
            self.gsession = str(payload if isinstance(payload, str) else (payload[0] if payload else ''))
        elif name == 'loungeStatus':
            try:
                devices = json.loads(p.get('devices') or '[]')
            except ValueError:
                devices = []
            self.remotes = sum(1 for d in devices if isinstance(d, dict) and d.get('type') == 'REMOTE_CONTROL')
            await self.send([self._nav(), self._now_playing(self.told['state']), ('onAutoplayModeChanged', {'autoplayMode': 'UNSUPPORTED'})])
        elif name == 'remoteConnected':
            self.remotes += 1
            await self.send([self._nav(), self._now_playing(self.told['state']), ('onVolumeChanged', {'volume': self.volume, 'muted': self.muted})])
        elif name == 'remoteDisconnected':
            self.remotes = max(0, self.remotes - 1)
        elif name == 'getNowPlaying':
            await self.send([self._now_playing(self.told['state'])])
        elif name == 'getVolume':
            await self.send([('onVolumeChanged', {'volume': self.volume, 'muted': self.muted})])
        elif name == 'setAutoplayMode':
            await self.send([('onAutoplayModeChanged', {'autoplayMode': 'UNSUPPORTED'})])
        elif name in ('setPlaylist', 'setVideo'):
            video = str(p.get('videoId') or '')
            if not links.YT_ID.match(video):
                return
            ids = [v for v in str(p.get('videoIds') or video).split(',') if links.YT_ID.match(v)][:200] or [video]
            try:
                index = int(p.get('currentIndex'))
            except (TypeError, ValueError):
                index = -1
            self.playlist = ids
            self.index = index if 0 <= index < len(ids) and ids[index] == video else (ids.index(video) if video in ids else 0)
            self.list_id = str(p.get('listId') or '')[:80]
            req = self._request(video, links.seconds(str(p.get('currentTime') or '0').split('.')[0]))
            await self.send([self._now_playing(STATES['loading'], req['start']), self._nav()])
            self.cast_id = await self.deliver('play', req, 'now') or ''
        elif name == 'updatePlaylist':
            ids = [v for v in str(p.get('videoIds') or '').split(',') if links.YT_ID.match(v)][:200]
            self.playlist = ids
            self.index = ids.index(self.video) if self.video in ids else -1
            await self.send([self._nav()])
        elif name in ('next', 'previous'):
            req = self.next_request(1 if name == 'next' else -1)
            if req:
                await self.send([self._now_playing(STATES['loading'], 0), self._nav()])
                self.cast_id = await self.deliver('play', req, 'now') or ''
        elif name == 'play':
            await self.deliver('control', {'do': 'play'}, None)
        elif name == 'pause':
            await self.deliver('control', {'do': 'pause'}, None)
        elif name == 'stopVideo':
            await self.deliver('control', {'do': 'stop'}, None)
        elif name == 'seekTo':
            try:
                to = max(0.0, float(p.get('newTime')))
            except (TypeError, ValueError):
                return
            await self.deliver('control', {'do': 'seek_to', 'value': to}, None)
        elif name == 'setVolume':
            try:
                self.volume = int(max(0, min(100, float(p.get('volume', self.volume)))))
            except (TypeError, ValueError):
                pass
            muted = p.get('muted')
            self.muted = str(muted).lower() == 'true' if muted is not None else self.muted
            await self.deliver('control', {'do': 'volume', 'value': 0 if self.muted else self.volume}, None)
            await self.send([('onVolumeChanged', {'volume': self.volume, 'muted': self.muted})])

    # ---- what the console plays, told back ----------------------------------------------------------------------------
    async def report(self, cast_id, state):
        """``state``: the interface's {'status': 'Playing' | 'Paused' | 'Stopped', 'position', 'length', 'ended'}; None when
        nothing plays. Told only for the video this screen started (``cast_id``)."""
        if not self.video or not self.sid:
            return
        if cast_id != self.cast_id or state is None:
            if self.told['state'] != STATES['idle']:
                self.video, self.told = '', {'state': STATES['idle'], 'position': 0.0}
                await self.send([('onStateChange', {'state': STATES['idle'], 'currentTime': 0, 'duration': 0, 'cpn': self.cpn}), ('nowPlaying', {})])
            return
        st = STATES['ended'] if state.get('ended') else STATES['playing'] if state.get('status') == 'Playing' else STATES['paused']
        pos, length = float(state.get('position') or 0), float(state.get('length') or 0)
        if st == self.told['state'] and abs(pos - self.told['position']) < 5 and st != STATES['playing']:
            return
        first = self.told['state'] == STATES['loading']
        self.told = {'state': st, 'position': pos}
        out = [('onStateChange', {'state': st, 'currentTime': round(pos, 3), 'duration': round(length, 3), 'cpn': self.cpn,
                                  'loadedTime': round(length, 3), 'seekableStartTime': 0, 'seekableEndTime': round(length, 3)})]
        if first:
            out.append(self._now_playing(st, pos, length))
        await self.send(out)
