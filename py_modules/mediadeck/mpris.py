"""MediaDeck on the session bus as an MPRIS2 player: `org.mpris.MediaPlayer2.mediadeck`.

What plays (title, channel, picture, position, playing or paused, what follows) is seen by the console's other tools —
`playerctl`, a media plugin of Decky, a desktop's media keys — and they drive it: play, pause, next and previous (the
queue), stop, seek, volume, speed, « raise » (the player full screen).

The Python of Decky has no D-Bus module: the connection is the one awake.py opens by hand (its socket, its EXTERNAL
authentication, its reading of a message), and this file adds what a service needs on top of it — the marshalling of
every type MPRIS uses (variants, dictionaries, arrays), method returns, errors and signals.

Who does what:
- the interface says what plays (`update`), at most every 2 s while something plays and nothing otherwise; between
  two words, the position is counted on from the last one (rate, clock), as MPRIS clients do themselves;
- a reader thread answers the calls of the bus at once from what it knows (Introspect, Properties.Get/GetAll, Peer);
  the commands are answered and handed to `on_command(name, value)`, which sends them to the interface (event
  `mediadeck_mpris`); the interface applies them and says the new state;
- the name is taken when something starts playing and released when it stops, when the setting is turned off and
  when the plugin unloads; the bus drops it by itself if the connection closes (a plugin that died).
Nothing here reads anything but the bus, and nothing runs while nothing plays.
"""
import hashlib
import struct
import threading
import time

from . import awake

NAME = 'org.mpris.MediaPlayer2.mediadeck'
PATH = '/org/mpris/MediaPlayer2'
ROOT_IFACE = 'org.mpris.MediaPlayer2'
PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player'
PROPS_IFACE = 'org.freedesktop.DBus.Properties'
NO_TRACK = '/org/mpris/MediaPlayer2/TrackList/NoTrack'
TRACK_BASE = '/org/mpris/MediaPlayer2/mediadeck/track/'
LEASE = 60            # seconds « Playing » without word from the interface (it speaks every 2 s): let go
RETRY_AFTER = 60      # a bus that refused us is asked again only after this long
SEEK_SLACK = 2.5      # a position this far from the one counted on is a jump: Seeked is sent

METHOD_CALL, METHOD_RETURN, ERROR, SIGNAL = 1, 2, 3, 4
NO_REPLY_EXPECTED = 1

# ---- marshalling (little-endian out; either endianness in) ---------------------------------------------------------

ALIGN = {'y': 1, 'b': 4, 'n': 2, 'q': 2, 'i': 4, 'u': 4, 'x': 8, 't': 8, 'd': 8, 'h': 4, 's': 4, 'o': 4, 'g': 1, 'a': 4, '(': 8, '{': 8, 'v': 1}
FIXED = {'y': 'B', 'n': 'h', 'q': 'H', 'i': 'i', 'u': 'I', 'x': 'q', 't': 'Q', 'd': 'd', 'h': 'I'}


def _end(sig, i):
    """Where the complete type starting at `sig[i]` ends."""
    c = sig[i]
    if c == 'a':
        return _end(sig, i + 1)
    if c in '({':
        close, j = (')' if c == '(' else '}'), i + 1
        while sig[j] != close:
            j = _end(sig, j)
        return j + 1
    if c not in ALIGN:
        raise ValueError(f'type {c!r}')
    return i + 1


def types(sig):
    """'sa{sv}as' -> ['s', 'a{sv}', 'as']."""
    out, i = [], 0
    while i < len(sig):
        j = _end(sig, i)
        out.append(sig[i:j])
        i = j
    return out


class Writer:
    def __init__(self):
        self.buf = bytearray()

    def align(self, n):
        self.buf.extend(b'\0' * (-len(self.buf) % n))

    def write(self, sig, values):
        kinds = types(sig)
        if len(kinds) != len(values):
            raise ValueError('as many values as types')
        for kind, value in zip(kinds, values):
            self.one(kind, value)
        return self

    def one(self, t, v):
        c = t[0]
        self.align(ALIGN[c])
        if c in FIXED:
            self.buf.extend(struct.pack('<' + FIXED[c], float(v) if c == 'd' else int(v)))
        elif c == 'b':
            self.buf.extend(struct.pack('<I', 1 if v else 0))
        elif c in 'so':
            data = str(v).encode()
            self.buf.extend(struct.pack('<I', len(data)) + data + b'\0')
        elif c == 'g':
            data = str(v).encode()
            if len(data) > 255:
                raise ValueError('signature too long')
            self.buf.extend(bytes([len(data)]) + data + b'\0')
        elif c == 'v':
            inner, value = v
            if len(types(inner)) != 1:
                raise ValueError('a variant holds one complete type')
            self.one('g', inner)
            self.one(inner, value)
        elif c == 'a':
            elem = t[1:]
            at = len(self.buf)
            self.buf.extend(b'\0\0\0\0')
            self.align(ALIGN[elem[0]])
            start = len(self.buf)
            if elem[0] == '{':
                key, val = types(elem[1:-1])
                for k, x in (v.items() if isinstance(v, dict) else v):
                    self.align(8)
                    self.one(key, k)
                    self.one(val, x)
            else:
                for x in v:
                    self.one(elem, x)
            struct.pack_into('<I', self.buf, at, len(self.buf) - start)
        elif c == '(':
            inner = types(t[1:-1])
            if len(inner) != len(v):
                raise ValueError('struct size')
            for kind, x in zip(inner, v):
                self.one(kind, x)
        else:
            raise ValueError(f'type {c!r}')

    def bytes(self):
        return bytes(self.buf)


def marshal(sig, *values):
    """A body for `sig`, starting at an 8-aligned offset (as a body always does)."""
    return Writer().write(sig, list(values)).bytes() if sig else b''


class Reader:
    def __init__(self, data, endian='<'):
        self.data, self.endian, self.pos = data, endian, 0

    def align(self, n):
        self.pos += -self.pos % n

    def take(self, n):
        if self.pos + n > len(self.data):
            raise ValueError('message cut short')
        out = self.data[self.pos:self.pos + n]
        self.pos += n
        return out

    def read(self, sig):
        return [self.one(kind) for kind in types(sig)]

    def one(self, t, depth=0):
        if depth > 32:
            raise ValueError('nested too deep')
        c = t[0]
        self.align(ALIGN[c])
        if c in FIXED:
            fmt = self.endian + FIXED[c]
            return struct.unpack(fmt, self.take(struct.calcsize(fmt)))[0]
        if c == 'b':
            return struct.unpack(self.endian + 'I', self.take(4))[0] != 0
        if c in 'so':
            (n,) = struct.unpack(self.endian + 'I', self.take(4))
            out = self.take(n + 1)[:-1].decode(errors='replace')
            return out
        if c == 'g':
            n = self.take(1)[0]
            return self.take(n + 1)[:-1].decode(errors='replace')
        if c == 'v':
            inner = self.one('g')
            if len(types(inner)) != 1:
                raise ValueError('bad variant')
            return self.one(inner, depth + 1)
        if c == 'a':
            (n,) = struct.unpack(self.endian + 'I', self.take(4))
            if n > 1 << 20:
                raise ValueError('array too large')
            elem = t[1:]
            self.align(ALIGN[elem[0]])
            end = self.pos + n
            if elem[0] == '{':
                key, val = types(elem[1:-1])
                out = {}
                while self.pos < end:
                    self.align(8)
                    k = self.one(key, depth + 1)
                    out[k] = self.one(val, depth + 1)
                return out
            items = []
            while self.pos < end:
                items.append(self.one(elem, depth + 1))
            return items
        if c == '(':
            return tuple(self.one(kind, depth + 1) for kind in types(t[1:-1]))
        raise ValueError(f'type {c!r}')


def unmarshal(sig, data, endian='<'):
    return Reader(data, endian).read(sig) if sig else []


def message(kind, serial, fields, signature='', body=b'', flags=0):
    """A whole message: `fields` as [(code, (signature, value))], the body's signature added when there is one."""
    fields = list(fields) + ([(8, ('g', signature))] if signature else [])
    w = Writer().write('yyyyuua(yv)', [ord('l'), kind, flags, 1, len(body), serial, fields])
    w.align(8)
    return w.bytes() + body


# ---- what the bus is told ------------------------------------------------------------------------------------------

def track_path(key):
    """An object path for what plays (MPRIS's `mpris:trackid`), the same for the same video."""
    if not key:
        return NO_TRACK
    return TRACK_BASE + 't' + hashlib.sha1(str(key).encode()).hexdigest()[:16]


def _text(v, n=300):
    return str(v or '').replace('\0', '')[:n]


def clean_state(state):
    """What the interface says, kept within bounds; None when nothing usable is in it."""
    if not isinstance(state, dict):
        return None
    status = state.get('status')
    if status not in ('Playing', 'Paused', 'Stopped'):
        return None

    def num(key, low, high, fallback=0.0):
        v = state.get(key)
        if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v:
            return fallback
        return float(max(low, min(high, v)))
    art = _text(state.get('art'), 1000)
    live = bool(state.get('live'))
    length = 0.0 if live else num('length', 0, 7 * 86400)
    return {
        'status': status, 'id': _text(state.get('id'), 200), 'title': _text(state.get('title')), 'artist': _text(state.get('artist'), 200),
        'art': art if art.startswith(('https://', 'http://')) else '', 'service': _text(state.get('service'), 20),
        'length': length, 'position': num('position', 0, length or 7 * 86400), 'live': live,
        'rate': 1.0 if live else num('rate', 0.25, 4, 1.0), 'volume': num('volume', 0, 1, 1.0),
        'can_next': bool(state.get('canNext')), 'can_previous': bool(state.get('canPrevious')), 'can_seek': bool(state.get('canSeek')) and not live,
    }


def metadata(st):
    meta = {'mpris:trackid': ('o', track_path(st['id'] or st['title']))}
    if st['title']:
        meta['xesam:title'] = ('s', st['title'])
    if st['artist']:
        meta['xesam:artist'] = ('as', [st['artist']])
    if st['art']:
        meta['mpris:artUrl'] = ('s', st['art'])
    if st['length'] > 0:
        meta['mpris:length'] = ('x', int(st['length'] * 1e6))
    return meta


ROOT_PROPS = {'CanQuit': 'b', 'CanRaise': 'b', 'HasTrackList': 'b', 'Identity': 's', 'SupportedUriSchemes': 'as', 'SupportedMimeTypes': 'as'}
PLAYER_PROPS = {'PlaybackStatus': 's', 'Rate': 'd', 'Metadata': 'a{sv}', 'Volume': 'd', 'Position': 'x', 'MinimumRate': 'd', 'MaximumRate': 'd',
                'CanGoNext': 'b', 'CanGoPrevious': 'b', 'CanPlay': 'b', 'CanPause': 'b', 'CanSeek': 'b', 'CanControl': 'b'}
WRITABLE = ('Rate', 'Volume')
# Methods: name -> body signature
ROOT_METHODS = {'Raise': '', 'Quit': ''}
PLAYER_METHODS = {'Next': '', 'Previous': '', 'Pause': '', 'PlayPause': '', 'Stop': '', 'Play': '', 'Seek': 'x', 'SetPosition': 'ox', 'OpenUri': 's'}


def _iface_xml(name, methods, props, signals=()):
    out = [f' <interface name="{name}">']
    args = {'Seek': [('Offset', 'x')], 'SetPosition': [('TrackId', 'o'), ('Position', 'x')], 'OpenUri': [('Uri', 's')]}
    for m in methods:
        inner = ''.join(f'<arg name="{a}" type="{t}" direction="in"/>' for a, t in args.get(m, []))
        out.append(f'  <method name="{m}">{inner}</method>')
    for s, sig in signals:
        out.append(f'  <signal name="{s}">' + ''.join(f'<arg type="{t}"/>' for t in sig) + '</signal>')
    for p, t in props.items():
        out.append(f'  <property name="{p}" type="{t}" access="{"readwrite" if p in WRITABLE else "read"}"/>')
    out.append(' </interface>')
    return '\n'.join(out)


# Written by hand (no xml module in Decky's Python), from the same tables the calls are answered with.
INTROSPECTION = '\n'.join([
    '<!DOCTYPE node PUBLIC "-//freedesktop//DTD D-BUS Object Introspection 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/introspect.dtd">',
    '<node>',
    ' <interface name="org.freedesktop.DBus.Introspectable"><method name="Introspect"><arg name="xml_data" type="s" direction="out"/></method></interface>',
    ' <interface name="org.freedesktop.DBus.Peer"><method name="Ping"/><method name="GetMachineId"><arg name="machine_uuid" type="s" direction="out"/></method></interface>',
    ' <interface name="org.freedesktop.DBus.Properties">'
    '<method name="Get"><arg name="interface_name" type="s" direction="in"/><arg name="property_name" type="s" direction="in"/><arg name="value" type="v" direction="out"/></method>'
    '<method name="GetAll"><arg name="interface_name" type="s" direction="in"/><arg name="properties" type="a{sv}" direction="out"/></method>'
    '<method name="Set"><arg name="interface_name" type="s" direction="in"/><arg name="property_name" type="s" direction="in"/><arg name="value" type="v" direction="in"/></method>'
    '<signal name="PropertiesChanged"><arg type="s"/><arg type="a{sv}"/><arg type="as"/></signal></interface>',
    _iface_xml(ROOT_IFACE, ROOT_METHODS, ROOT_PROPS),
    _iface_xml(PLAYER_IFACE, PLAYER_METHODS, PLAYER_PROPS, [('Seeked', 'x')]),
    '</node>'])


def _parent_xml(path):
    """The nodes above ours (/, /org, /org/mpris), for the tools that walk the tree."""
    rest = PATH[len(path.rstrip('/')) + 1:].split('/')[0]
    return f'<node><node name="{rest}"/></node>'


class Error(Exception):
    def __init__(self, name, text=''):
        super().__init__(text or name)
        self.name, self.text = name, text or name


class Mpris:
    """The player on the bus. `on_command(name, value)` is called from the reader thread for each command received:
    'play', 'pause', 'toggle', 'stop', 'next', 'previous', 'raise', 'seek' (seconds, relative), 'position' (seconds),
    'volume' (0 … 1), 'rate'."""

    def __init__(self, on_command, connect=awake.connect_session, clock=time.monotonic, machine_id='/etc/machine-id'):
        self.on_command, self.connect, self.clock, self.machine_id = on_command, connect, clock, machine_id
        self.sock, self.thread, self.serial = None, None, 0
        self.state, self.anchor, self.touched, self.refused = None, (0.0, 0.0), 0.0, -1e9
        self.lock, self.send_lock = threading.Lock(), threading.Lock()

    # -- the connection ------------------------------------------------------------------------------------------------
    @property
    def alive(self):
        return self.sock is not None and self.thread is not None and self.thread.is_alive()

    def _next_serial(self):
        self.serial = self.serial % 0xFFFFFFF0 + 1
        return self.serial

    def _send(self, data):
        sock = self.sock
        if sock is None:
            return
        with self.send_lock:
            try:
                sock.sendall(data)
            except OSError:
                pass

    def _call_now(self, sock, member, signature='', *values):
        """A call to the bus itself before the reader starts, its reply read here."""
        serial = self._next_serial()
        sock.sendall(message(METHOD_CALL, serial, [(1, ('o', '/org/freedesktop/DBus')), (2, ('s', 'org.freedesktop.DBus')), (3, ('s', member)),
                                                   (6, ('s', 'org.freedesktop.DBus'))], signature, marshal(signature, *values)))
        for _ in range(64):                       # NameAcquired and other signals may come first
            kind, _flags, _serial, fields, data, endian = awake.read_frame(sock)
            if fields.get(5) != serial:
                continue
            if kind == ERROR:
                raise LookupError(fields.get(4) or 'error')
            return unmarshal(fields.get(8, ''), data, endian)
        raise OSError('no reply')

    def start(self):
        """Takes the name (once); False when there is no bus, or someone else holds the name."""
        if self.alive:
            return True
        if self.clock() - self.refused < RETRY_AFTER:
            return False
        self._drop()
        sock = None
        try:
            sock = self.connect()
            self._call_now(sock, 'Hello')
            (got,) = self._call_now(sock, 'RequestName', 'su', NAME, 4)    # DO_NOT_QUEUE
            if got not in (1, 4):                 # primary owner, or already it
                raise LookupError('name taken')
            sock.settimeout(None)
        except (OSError, ValueError, LookupError, struct.error):
            self.refused = self.clock()
            if sock is not None:
                try:
                    sock.close()
                except OSError:
                    pass
            return False
        self.sock = sock
        self.thread = threading.Thread(target=self._read, args=(sock,), name='mediadeck-mpris', daemon=True)
        self.thread.start()
        return True

    def _drop(self):
        sock, self.sock = self.sock, None
        if sock is not None:
            try:
                sock.close()
            except OSError:
                pass

    def stop(self):
        """Releases the name and closes the connection (the bus drops the name with it anyway)."""
        sock, thread = self.sock, self.thread
        if sock is not None:
            self._send(message(METHOD_CALL, self._next_serial(), [(1, ('o', '/org/freedesktop/DBus')), (2, ('s', 'org.freedesktop.DBus')),
                                                                    (3, ('s', 'ReleaseName')), (6, ('s', 'org.freedesktop.DBus'))], 's', marshal('s', NAME), NO_REPLY_EXPECTED))
            try:
                sock.shutdown(2)
            except OSError:
                pass
        self._drop()
        if thread is not None and thread is not threading.current_thread():
            thread.join(timeout=2)
        self.thread = None
        with self.lock:
            self.state = None
        return {'ok': True, 'active': False}

    def expired(self):
        st = self.state
        return self.alive and st is not None and st['status'] == 'Playing' and self.clock() - self.touched > LEASE

    # -- what plays ----------------------------------------------------------------------------------------------------
    def position(self):
        st = self.state
        if not st:
            return 0.0
        at, since = self.anchor
        if st['status'] == 'Playing':
            at += (self.clock() - since) * st['rate']
        return max(0.0, min(at, st['length'])) if st['length'] > 0 else max(0.0, at)

    def publish(self, state):
        """The interface's word: the name taken if needed, the changes told to the bus. True while on the bus."""
        new = clean_state(state)
        if new is None:
            self.stop()
            return False
        if not self.start():
            return False
        signals = []
        with self.lock:
            old = self.state
            props_old = self._player_props(old) if old else {}
            expected = self.position() if old else 0.0
            self.state, self.anchor, self.touched = new, (new['position'], self.clock()), self.clock()
            props_new = self._player_props(new)
            changed = {k: v for k, v in props_new.items() if k != 'Position' and props_old.get(k) != v}
            if changed and old is not None:       # the first word: clients read it all when the name appears
                signals.append(('PropertiesChanged', 'sa{sv}as', (PLAYER_IFACE, changed, [])))
            same_track = old is not None and old['id'] == new['id'] and old['title'] == new['title']
            if same_track and new['can_seek'] and abs(new['position'] - expected) > SEEK_SLACK:
                signals.append(('Seeked', 'x', (int(new['position'] * 1e6),)))
        for member, sig, values in signals:
            iface = PROPS_IFACE if member == 'PropertiesChanged' else PLAYER_IFACE
            self._send(message(SIGNAL, self._next_serial(), [(1, ('o', PATH)), (2, ('s', iface)), (3, ('s', member))], sig, marshal(sig, *values)))
        return True

    def _player_props(self, st):
        st = st or clean_state({'status': 'Stopped'})
        return {
            'PlaybackStatus': ('s', st['status']), 'Rate': ('d', st['rate']), 'Metadata': ('a{sv}', metadata(st)), 'Volume': ('d', st['volume']),
            'Position': ('x', int(self.position() * 1e6) if st is self.state else int(st['position'] * 1e6)),
            'MinimumRate': ('d', 1.0 if st['live'] else 0.5), 'MaximumRate': ('d', 1.0 if st['live'] else 2.0),
            'CanGoNext': ('b', st['can_next']), 'CanGoPrevious': ('b', st['can_previous']), 'CanPlay': ('b', True), 'CanPause': ('b', True),
            'CanSeek': ('b', st['can_seek']), 'CanControl': ('b', True),
        }

    @staticmethod
    def _root_props():
        return {'CanQuit': ('b', False), 'CanRaise': ('b', True), 'HasTrackList': ('b', False), 'Identity': ('s', 'MediaDeck'),
                'SupportedUriSchemes': ('as', []), 'SupportedMimeTypes': ('as', [])}

    def _props(self, iface):
        if iface == ROOT_IFACE:
            return self._root_props()
        if iface == PLAYER_IFACE:
            with self.lock:
                return self._player_props(self.state)
        raise Error('org.freedesktop.DBus.Error.UnknownInterface', f'No interface {iface}')

    # -- the calls of the bus --------------------------------------------------------------------------------------------
    def _read(self, sock):
        try:
            while True:
                kind, flags, serial, fields, data, endian = awake.read_frame(sock)
                if kind == METHOD_CALL:
                    self._answer(serial, flags, fields, data, endian)
        except (OSError, ValueError, struct.error):
            pass                                  # the connection ended (stop, or the bus went away)

    def _answer(self, serial, flags, fields, data, endian):
        sender = fields.get(7)
        try:
            sig, values = self.handle(fields.get(1, ''), fields.get(2), fields.get(3, ''), fields.get(8, ''), data, endian)
            if flags & NO_REPLY_EXPECTED:
                return
            reply = message(METHOD_RETURN, self._next_serial(), [(5, ('u', serial))] + ([(6, ('s', sender))] if sender else []), sig, marshal(sig, *values))
        except Error as exc:
            if flags & NO_REPLY_EXPECTED:
                return
            reply = message(ERROR, self._next_serial(), [(4, ('s', exc.name)), (5, ('u', serial))] + ([(6, ('s', sender))] if sender else []),
                            's', marshal('s', exc.text))
        except (ValueError, struct.error, KeyError, TypeError):
            if flags & NO_REPLY_EXPECTED:
                return
            reply = message(ERROR, self._next_serial(), [(4, ('s', 'org.freedesktop.DBus.Error.InvalidArgs')), (5, ('u', serial))]
                            + ([(6, ('s', sender))] if sender else []), 's', marshal('s', 'Invalid arguments'))
        self._send(reply)

    def _command(self, name, value=None):
        try:
            self.on_command(name, value)
        except Exception:  # noqa: BLE001 — a command lost is better than a reader thread dead
            pass

    def handle(self, path, iface, member, signature, data, endian='<'):
        """One call: (reply signature, values), or Error."""
        if path != PATH:
            if member == 'Introspect' and PATH.startswith(path.rstrip('/') + '/'):
                return 's', [_parent_xml(path)]
            raise Error('org.freedesktop.DBus.Error.UnknownObject', f'No object at {path}')
        args = unmarshal(signature, data, endian)
        if iface is None:                         # D-Bus allows a call without its interface: found by the member's name
            iface = PLAYER_IFACE if member in PLAYER_METHODS else ROOT_IFACE if member in ROOT_METHODS else {
                'Introspect': 'org.freedesktop.DBus.Introspectable', 'Get': PROPS_IFACE, 'GetAll': PROPS_IFACE, 'Set': PROPS_IFACE,
                'Ping': 'org.freedesktop.DBus.Peer', 'GetMachineId': 'org.freedesktop.DBus.Peer'}.get(member, '')
        want = {PLAYER_IFACE: PLAYER_METHODS, ROOT_IFACE: ROOT_METHODS}.get(iface, {}).get(member)
        if want is not None and signature != want:
            raise Error('org.freedesktop.DBus.Error.InvalidArgs', f'{member} takes ({want})')
        if iface == 'org.freedesktop.DBus.Introspectable' and member == 'Introspect':
            return 's', [INTROSPECTION]
        if iface == 'org.freedesktop.DBus.Peer' and member == 'Ping':
            return '', []
        if iface == 'org.freedesktop.DBus.Peer' and member == 'GetMachineId':
            try:
                with open(self.machine_id) as f:
                    return 's', [f.read().strip()[:64]]
            except OSError:
                raise Error('org.freedesktop.DBus.Error.Failed', 'No machine id') from None
        if iface == PROPS_IFACE and member == 'Get' and signature == 'ss':
            props = self._props(args[0])
            if args[1] not in props:
                raise Error('org.freedesktop.DBus.Error.UnknownProperty', f'No property {args[1]}')
            return 'v', [props[args[1]]]
        if iface == PROPS_IFACE and member == 'GetAll' and signature == 's':
            return 'a{sv}', [self._props(args[0])]
        if iface == PROPS_IFACE and member == 'Set' and signature == 'ssv':
            name, value = args[1], args[2]
            if args[0] != PLAYER_IFACE or name not in WRITABLE:
                raise Error('org.freedesktop.DBus.Error.PropertyReadOnly', f'{name} is read-only')
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise Error('org.freedesktop.DBus.Error.InvalidArgs', f'{name} is a number')
            if name == 'Volume':
                self._command('volume', max(0.0, min(1.0, float(value))))
            elif self.state and not self.state['live']:
                self._command('rate', max(0.5, min(2.0, float(value))))
            return '', []
        if iface == ROOT_IFACE:
            if member == 'Raise':
                self._command('raise')
            return '', []                         # Quit: CanQuit is false, nothing happens
        if iface == PLAYER_IFACE and want is not None:
            st = self.state
            if member in ('Play', 'Pause', 'PlayPause', 'Stop'):
                self._command({'Play': 'play', 'Pause': 'pause', 'PlayPause': 'toggle', 'Stop': 'stop'}[member])
            elif member == 'Next' and st and st['can_next']:
                self._command('next')
            elif member == 'Previous' and st and st['can_previous']:
                self._command('previous')
            elif member == 'Seek' and st and st['can_seek']:
                self._command('seek', args[0] / 1e6)
            elif member == 'SetPosition' and st and st['can_seek']:
                at = args[1] / 1e6
                if args[0] == track_path(st['id'] or st['title']) and 0 <= at <= (st['length'] or at):
                    self._command('position', at)
            elif member == 'OpenUri':
                raise Error('org.freedesktop.DBus.Error.NotSupported', 'MediaDeck opens nothing from outside')
            return '', []
        raise Error('org.freedesktop.DBus.Error.UnknownMethod', f'No method {member} on {iface}')
