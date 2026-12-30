"""The screen stays on while something plays: no dimming, no sleep, released at the pause.

Steam's client has no call to keep the screen on (SteamClient.System only reads its idle settings), so the backend
asks the system, in two ways, each one optional:

- an « idle » lock of systemd-logind (`systemd-inhibit --what=idle --mode=block`): ConsoleDeck and anything that
  respects logind never put the console to sleep over it. Here the lock holds a
  `cat` reading a pipe of the plugin: if the plugin dies, the pipe closes, `cat` ends and the lock with it;
- an inhibition of the session's screen saver (D-Bus `org.freedesktop.ScreenSaver.Inhibit`), the one video players
  ask for: kept on a connection of our own to the session bus (a few lines of the D-Bus protocol below, the Python
  of Decky has no D-Bus module), and dropped by the bus as soon as that connection closes.

Both are released at the pause, at the stop, when the plugin unloads, and by themselves when the interface has not
said for `LEASE` seconds that something still plays (a Steam that restarted without telling). Nothing here waits on
the network; nothing runs while nothing plays.
"""
import os
import shutil
import socket
import struct
import subprocess
import threading
import time

LEASE = 150          # seconds without word from the interface before everything is let go (it renews every minute)
PATH = '/usr/bin:/bin'


def _env():
    env = {'PATH': PATH}
    runtime = os.environ.get('XDG_RUNTIME_DIR') or f'/run/user/{os.getuid()}'
    if os.path.isdir(runtime):
        env['XDG_RUNTIME_DIR'] = runtime
    return env


class LogindIdle:
    """systemd-logind's « idle » lock, held by `systemd-inhibit … cat` while the plugin keeps `cat`'s input open."""

    def __init__(self, who, start=subprocess.Popen, which=shutil.which):
        self.who, self.start, self.which = str(who), start, which
        self.proc = None
        self.lock = threading.Lock()

    @property
    def held(self):
        return self.proc is not None and self.proc.poll() is None

    def hold(self, why):
        with self.lock:
            if self.held:
                return True
            exe, cat = self.which('systemd-inhibit', path=PATH), self.which('cat', path=PATH)
            if not exe or not cat:
                return False
            try:
                self.proc = self.start([exe, '--what=idle', f'--who={self.who}', f'--why={str(why)[:80]}', '--mode=block', cat],
                                       stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=_env())
                return True
            except OSError:
                self.proc = None
                return False

    def release(self):
        with self.lock:
            proc, self.proc = self.proc, None
        if proc is None:
            return
        try:
            if proc.stdin:
                proc.stdin.close()            # `cat` reads the end of its input and stops: the lock goes with it
        except OSError:
            pass
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.terminate()
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                proc.kill()


# ---- the few pieces of the D-Bus protocol the screen saver needs (method calls, their replies) ------------------------

def bus_address(env=None):
    """The session bus's socket: DBUS_SESSION_BUS_ADDRESS (unix:path= or unix:abstract=), else $XDG_RUNTIME_DIR/bus."""
    env = os.environ if env is None else env
    for part in str(env.get('DBUS_SESSION_BUS_ADDRESS') or '').split(';'):
        if part.startswith('unix:'):
            keys = dict(x.split('=', 1) for x in part[5:].split(',') if '=' in x)
            if keys.get('path'):
                return keys['path']
            if keys.get('abstract'):
                return '\0' + keys['abstract']
    return os.path.join(env.get('XDG_RUNTIME_DIR') or f'/run/user/{os.getuid()}', 'bus')


def _pad(buf, n):
    buf.extend(b'\0' * (-len(buf) % n))


def _string(buf, text):
    _pad(buf, 4)
    data = str(text).encode()
    buf.extend(struct.pack('<I', len(data)) + data + b'\0')


def _signature(buf, text):
    data = str(text).encode()
    buf.extend(bytes([len(data)]) + data + b'\0')


def body(signature, *values):
    """A message's body for the signatures used here: strings (s) and unsigned integers (u)."""
    out = bytearray()
    for kind, value in zip(signature, values):
        if kind == 's':
            _string(out, value)
        elif kind == 'u':
            _pad(out, 4)
            out.extend(struct.pack('<I', int(value)))
        else:
            raise ValueError(kind)
    return bytes(out)


def call(serial, destination, path, interface, member, signature='', payload=b''):
    """A METHOD_CALL message, little-endian. The header's fields start at byte 16: aligning within them is aligning
    within the message."""
    fields = bytearray()

    def field(code, kind, value):
        _pad(fields, 8)
        fields.append(code)
        _signature(fields, kind)
        if kind in 'so':
            _string(fields, value)
        else:
            _signature(fields, value)
    field(1, 'o', path)
    field(2, 's', interface)
    field(3, 's', member)
    field(6, 's', destination)
    if signature:
        field(8, 'g', signature)
    head = bytearray(struct.pack('<4sIII', b'l\x01\x00\x01', len(payload), serial, len(fields)) + bytes(fields))
    _pad(head, 8)
    return bytes(head) + payload


def header_fields(data, endian='<'):
    """The header fields of a message as {code: value} (strings, signatures, unsigned integers)."""
    out, i = {}, 0
    while i < len(data):
        i += -i % 8
        if i + 3 > len(data):
            break
        code, size = data[i], data[i + 1]
        kind = data[i + 2:i + 2 + size].decode()
        i += 3 + size
        if kind in ('s', 'o'):
            i += -i % 4
            (n,) = struct.unpack(endian + 'I', data[i:i + 4])
            value, i = data[i + 4:i + 4 + n].decode(errors='replace'), i + 5 + n
        elif kind == 'g':
            n = data[i]
            value, i = data[i + 1:i + 1 + n].decode(), i + 2 + n
        elif kind == 'u':
            i += -i % 4
            (value,) = struct.unpack(endian + 'I', data[i:i + 4])
            i += 4
        else:
            break
        out[code] = value
    return out


def _exactly(sock, n):
    out = bytearray()
    while len(out) < n:
        chunk = sock.recv(n - len(out))
        if not chunk:
            raise OSError('the bus closed the connection')
        out.extend(chunk)
    return bytes(out)


def read_frame(sock):
    """(type, flags, serial, header fields, body, endianness) of the next message on the connection. The flags
    and the serial too, which a service needs to answer a call (mpris.py)."""
    fixed = _exactly(sock, 16)
    endian = '<' if fixed[:1] == b'l' else '>'
    size, serial, fields = struct.unpack(endian + 'III', fixed[4:16])
    if size > 1 << 20 or fields > 1 << 16:
        raise ValueError('message too large')
    rest = _exactly(sock, fields + (-(16 + fields) % 8) + size)
    return fixed[1], fixed[2], serial, header_fields(rest[:fields], endian), rest[len(rest) - size:] if size else b'', endian


def read_message(sock):
    """(type, header fields, body, endianness) of the next message on the connection."""
    kind, _flags, _serial, fields, data, endian = read_frame(sock)
    return kind, fields, data, endian


def authenticate(sock, uid=None):
    sock.sendall(b'\0AUTH EXTERNAL ' + str(os.getuid() if uid is None else uid).encode().hex().encode() + b'\r\n')
    line = bytearray()
    while not line.endswith(b'\r\n'):
        ch = sock.recv(1)
        if not ch or len(line) > 512:
            raise OSError('no answer from the bus')
        line.extend(ch)
    if not line.startswith(b'OK '):
        raise PermissionError('the bus refused us')
    sock.sendall(b'BEGIN\r\n')


class Bus:
    """One connection to the session bus, for method calls and their replies only."""

    def __init__(self, sock):
        self.sock, self.serial = sock, 0

    def call(self, destination, path, interface, member, signature='', *values):
        self.serial += 1
        mine = self.serial
        self.sock.sendall(call(mine, destination, path, interface, member, signature, body(signature, *values)))
        for _ in range(64):                       # a signal or two (NameAcquired) may come first
            kind, fields, data, endian = read_message(self.sock)
            if fields.get(5) != mine:
                continue
            if kind == 3:
                raise LookupError(fields.get(4) or 'error')
            return data, endian
        raise OSError('no reply')

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


def connect_session(timeout=3.0):
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    sock.settimeout(timeout)
    try:
        sock.connect(bus_address())
        authenticate(sock)
    except BaseException:
        sock.close()
        raise
    return sock


class ScreenSaver:
    """org.freedesktop.ScreenSaver's inhibition, held as long as our connection to the bus stays open."""
    NAME = 'org.freedesktop.ScreenSaver'
    PATHS = ('/org/freedesktop/ScreenSaver', '/ScreenSaver')

    def __init__(self, who, connect=connect_session):
        self.who, self.connect = str(who), connect
        self.bus, self.cookie, self.path = None, None, ''
        self.lock = threading.Lock()

    @property
    def held(self):
        return self.cookie is not None

    def inhibit(self, why):
        with self.lock:
            if self.cookie is not None:
                return True
            bus = None
            try:
                bus = Bus(self.connect())
                bus.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'Hello')
                for path in self.PATHS:
                    try:
                        data, endian = bus.call(self.NAME, path, self.NAME, 'Inhibit', 'ss', self.who, str(why)[:80])
                    except LookupError:
                        continue                  # no such object here: the other usual path
                    (self.cookie,) = struct.unpack(endian + 'I', data[:4])
                    self.bus, self.path = bus, path
                    return True
            except (OSError, ValueError, struct.error):
                pass
            if bus:
                bus.close()
            return False

    def release(self):
        with self.lock:
            bus, cookie, self.bus, self.cookie = self.bus, self.cookie, None, None
        if bus is None:
            return
        try:
            bus.sock.settimeout(1.0)
            bus.call(self.NAME, self.path, self.NAME, 'UnInhibit', 'u', cookie)
        except (OSError, ValueError, LookupError, struct.error):
            pass                                  # the connection's end below drops it anyway
        bus.close()


class KeepAwake:
    """Both together, and the lease: `hold` again within LEASE seconds, or everything is let go (`expired`)."""

    def __init__(self, who, logind=None, screensaver=None, clock=time.monotonic):
        self.logind = logind or LogindIdle(who)
        self.screensaver = screensaver or ScreenSaver(who)
        self.clock, self.touched = clock, 0.0

    @property
    def held(self):
        return self.logind.held or self.screensaver.held

    def hold(self, why):
        self.touched = self.clock()
        return {'ok': True, 'logind': bool(self.logind.hold(why)), 'screensaver': bool(self.screensaver.inhibit(why))}

    def expired(self):
        return self.held and self.clock() - self.touched > LEASE

    def release(self):
        try:
            self.screensaver.release()
        finally:
            self.logind.release()
        return {'ok': True, 'held': False}
