"""Jellyfin: the console as a client the other Jellyfin apps can drive (« Lire sur » / « Play on »).

While a Jellyfin account is connected and the setting is on (`cast_jellyfin`, on by default), MediaDeck tells the server
its session can be driven (POST /Sessions/Capabilities/Full: SupportsMediaControl, PlayableMediaTypes Video and Audio,
the commands it takes) and keeps the server's session socket open (/socket). The official apps, Findroid and the others
then list « MediaDeck · <the console's name> » among the devices to play on. The session is the interface's own (same
DeviceId, same token): what plays is reported by the interface as before (src/jellyfin.ts), so the remote apps see it.

Messages taken: Play (ItemIds, StartIndex, StartPositionTicks; PlayNow, PlayNext, PlayLast), Playstate (Pause, Unpause,
PlayPause, Stop, Seek, NextTrack, PreviousTrack, Rewind, FastForward) and GeneralCommand (SetVolume, Mute, Unmute,
ToggleMute, VolumeUp, VolumeDown, DisplayMessage). Each becomes a request or a command for the interface (cast/__init__.py).

The token is in the socket's address and in a header: neither is ever logged, nor put in a message shown anywhere.
"""
import asyncio
import json
import re
import secrets
import urllib.error
import urllib.parse
import urllib.request

from .. import live
from . import ws

# The device of a session made before each console had its own (its settings say none). The interface sends the same one as
# the backend (src/api.ts jfDevice): one session for both.
DEVICE_ID = 'mediadeck-steam'
COMMANDS = ['VolumeUp', 'VolumeDown', 'Mute', 'Unmute', 'ToggleMute', 'SetVolume', 'DisplayMessage', 'Play', 'PlayState', 'PlayNext',
            'PlayMediaSource']
ITEM = re.compile(r'^[0-9a-fA-F]{32}$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
MAX_ITEMS = 50
BACKOFF = (5, 10, 30, 60, 120)
TICKS = 10_000_000


def device_label(name):
    return f'MediaDeck · {name}'


def device_of(account):
    """The device a saved session was made with: Jellyfin ties the two."""
    return (account or {}).get('device') or DEVICE_ID


def device_to_sign_in(account):
    """The device a sign-in is made with: this console's own, drawn once (saved with the session) and kept. Jellyfin ends the
    session a device had when it signs in again: shared by every console, linking one would sign the other out."""
    return (account or {}).get('device') or f'mediadeck-{secrets.token_hex(12)}'


def auth(version, name, token='', device_id=DEVICE_ID):
    """The header Jellyfin reads; the device's name is URL-encoded, as Jellyfin's own clients do (« · » is not ASCII)."""
    device = urllib.parse.quote(device_label(name), safe='')
    return (f'MediaBrowser Client="MediaDeck", Device="{device}", DeviceId="{device_id}", Version="{version}"'
            + (f', Token="{token}"' if token else ''))


def capabilities():
    return {'PlayableMediaTypes': ['Video', 'Audio'], 'SupportedCommands': COMMANDS, 'SupportsMediaControl': True,
            'SupportsPersistentIdentifier': True}


def socket_url(server, token, device_id=DEVICE_ID):
    parts = urllib.parse.urlsplit(server)
    scheme = 'wss' if parts.scheme == 'https' else 'ws'
    path = parts.path.rstrip('/') + '/socket'
    return urllib.parse.urlunsplit((scheme, parts.netloc, path, urllib.parse.urlencode({'api_key': token, 'deviceId': device_id}), ''))


def post_capabilities(server, header, opener=None):
    req = urllib.request.Request(server.rstrip('/') + '/Sessions/Capabilities/Full', data=json.dumps(capabilities()).encode(), method='POST',
                                 headers={'Authorization': header, 'Content-Type': 'application/json', 'User-Agent': live.UA})
    with (opener or live.urlopen)(req, timeout=live.TIMEOUT) as r:
        r.read(4096)


def _ids(value):
    if isinstance(value, str):
        value = value.split(',')
    return [str(i).replace('-', '').lower() for i in (value or []) if isinstance(i, str) and ITEM.match(i.strip())][:MAX_ITEMS]


def _num(value, default=0.0):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def translate(message):
    """A message of the server → [(what, payload, mode)]: ('play', request, 'now' | 'next' | 'queue') or ('control', command,
    None). Nothing for what MediaDeck does not take."""
    if not isinstance(message, dict):
        return []
    kind, data = message.get('MessageType'), message.get('Data')
    data = data if isinstance(data, dict) else {}
    if kind == 'Play':
        ids = _ids(data.get('ItemIds'))
        if not ids:
            return []
        command = data.get('PlayCommand') or 'PlayNow'
        start = max(0.0, _num(data.get('StartPositionTicks')) / TICKS)
        base = {'service': 'jellyfin', 'kind': 'item', 'origin': 'jellyfin', 'label': 'Jellyfin'}
        if command in ('PlayNext', 'PlayLast'):
            mode = 'next' if command == 'PlayNext' else 'queue'
            order = list(reversed(ids)) if mode == 'next' else ids    # « next » each go to the head: the first ends first
            return [('play', dict(base, id=i, start=0), mode) for i in order]
        at = int(_num(data.get('StartIndex'), 0))
        at = at if 0 <= at < len(ids) else 0
        first = dict(base, id=ids[at], start=start, decided=True)
        return [('play', first, 'now')] + [('play', dict(base, id=i, start=0), 'queue') for i in ids[at + 1:]]
    if kind == 'Playstate':
        c = data.get('Command')
        simple = {'Pause': 'pause', 'Unpause': 'play', 'PlayPause': 'toggle', 'Stop': 'stop', 'NextTrack': 'next', 'PreviousTrack': 'previous'}
        if c in simple:
            return [('control', {'do': simple[c]}, None)]
        if c == 'Seek':
            return [('control', {'do': 'seek_to', 'value': max(0.0, _num(data.get('SeekPositionTicks')) / TICKS)}, None)]
        if c == 'Rewind':
            return [('control', {'do': 'seek', 'value': -10}, None)]
        if c == 'FastForward':
            return [('control', {'do': 'seek', 'value': 30}, None)]
        return []
    if kind == 'GeneralCommand':
        name, args = data.get('Name'), data.get('Arguments') if isinstance(data.get('Arguments'), dict) else {}
        if name == 'SetVolume':
            return [('control', {'do': 'volume', 'value': int(max(0, min(100, _num(args.get('Volume'), 100))))}, None)]
        if name in ('Mute', 'Unmute', 'ToggleMute'):
            return [('control', {'do': {'Mute': 'mute', 'Unmute': 'unmute', 'ToggleMute': 'toggle_mute'}[name]}, None)]
        if name in ('VolumeUp', 'VolumeDown'):
            return [('control', {'do': 'volume_step', 'value': 5 if name == 'VolumeUp' else -5}, None)]
        if name == 'DisplayMessage':
            return [('control', {'do': 'message', 'header': str(args.get('Header') or 'Jellyfin')[:120],
                                 'text': str(args.get('Text') or '')[:500], 'timeout': int(max(1000, min(30000, _num(args.get('TimeoutMs'), 5000))))}, None)]
    return []


class JellyfinCast:
    """``account()`` gives {'server', 'token'} (empty when none); ``deliver(what, payload, mode)`` (async) hands a request or
    a command to the console. ``connect`` and ``post`` are the network (replaced by fakes in the tests)."""

    def __init__(self, account, deliver, version, name, connect=ws.WebSocket.connect, post=post_capabilities, sleep=asyncio.sleep,
                 ssl_context=None):
        self.account, self.deliver, self.version, self.name = account, deliver, version, name
        self.connect, self.post, self.sleep = connect, post, sleep
        self.ssl_context = ssl_context
        self.task = None
        self.sock = None
        self.state = {'state': 'off', 'message': ''}
        self.keep = 30.0

    def running(self):
        return self.task is not None and not self.task.done()

    def start(self):
        if not self.running():
            self.task = asyncio.get_event_loop().create_task(self._run())

    def stop_now(self):
        """The plugin's stop, without one await — Decky 3.3.1's listener spins without yielding once its socket is closed."""
        task, self.task = self.task, None
        if task:
            task.cancel()
        if self.sock:
            self.sock.close_now()
            self.sock = None
        self.state = {'state': 'off', 'message': ''}

    async def stop(self):
        task, self.task = self.task, None
        if task:
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        if self.sock:
            await self.sock.close()
            self.sock = None
        self.state = {'state': 'off', 'message': ''}

    async def _run(self):
        failures = 0
        while True:
            acc = self.account() or {}
            server, token = acc.get('server') or '', acc.get('token') or ''
            if not (server and token):
                self.state = {'state': 'off', 'message': ''}
                return
            self.state = {'state': 'connecting', 'message': ''}
            try:
                device = device_of(acc)
                header = auth(self.version, self.name(), token, device)
                await asyncio.to_thread(self.post, server, header)
                self.sock = await self.connect(socket_url(server, token, device), {'Authorization': header}, ssl_context=self.ssl_context)
                self.state = {'state': 'connected', 'message': ''}
                failures = 0
                await self._session(self.sock)
            except asyncio.CancelledError:
                raise
            except PermissionError:
                self.state = {'state': 'error', 'message': 'session'}
            except urllib.error.HTTPError as exc:
                self.state = {'state': 'error', 'message': 'session' if exc.code in (401, 403) else f'HTTP {exc.code}'}
            except (OSError, ValueError, ws.Closed) as exc:
                self.state = {'state': 'error', 'message': type(exc).__name__}
            finally:
                if self.sock:
                    await self.sock.close()
                    self.sock = None
            await self.sleep(BACKOFF[min(failures, len(BACKOFF) - 1)])
            failures += 1

    async def _session(self, sock):
        keeper = asyncio.get_event_loop().create_task(self._keepalive(sock))
        try:
            while True:
                text = await sock.recv()
                try:
                    message = json.loads(text)
                except ValueError:
                    continue
                if isinstance(message, dict) and message.get('MessageType') == 'ForceKeepAlive':
                    self.keep = max(5.0, min(120.0, _num(message.get('Data'), 60) / 2))
                    await sock.send(json.dumps({'MessageType': 'KeepAlive'}))
                    continue
                for what, payload, mode in translate(message):
                    try:
                        await self.deliver(what, payload, mode)
                    except Exception:    # one message that fails never closes the session
                        pass
        finally:
            keeper.cancel()

    async def _keepalive(self, sock):
        try:
            while True:
                await self.sleep(self.keep)
                await sock.send(json.dumps({'MessageType': 'KeepAlive'}))
        except (OSError, ws.Closed):
            pass                         # the reading side sees the socket close and starts again
