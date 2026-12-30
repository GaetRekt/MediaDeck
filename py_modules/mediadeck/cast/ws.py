"""A small WebSocket client (RFC 6455) over asyncio's streams, for Jellyfin's session socket: text messages only, masked as
a client must, pings answered, messages of 1 MiB at most. Standard library only.

The address carries the Jellyfin token: it is never written to any log, nor put in an exception's message.
"""
import asyncio
import base64
import hashlib
import os
import ssl as _ssl
import struct
import urllib.parse

GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
MAX_MESSAGE = 1024 * 1024
MAX_HEAD = 16 * 1024


class Closed(ConnectionError):
    """The socket was closed (by either side)."""


def accept_key(key):
    return base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()


def frame(opcode, payload, mask=None):
    """One frame, FIN set, masked (``mask``: 4 bytes, drawn when not given)."""
    mask = mask if mask is not None else os.urandom(4)
    head = bytes([0x80 | opcode])
    n = len(payload)
    if n < 126:
        head += bytes([0x80 | n])
    elif n < 1 << 16:
        head += bytes([0x80 | 126]) + struct.pack('>H', n)
    else:
        head += bytes([0x80 | 127]) + struct.pack('>Q', n)
    return head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(payload))


class WebSocket:
    def __init__(self, reader, writer):
        self.reader, self.writer = reader, writer
        self.closed = False

    @classmethod
    async def connect(cls, url, headers=None, timeout=15, ssl_context=None):
        parts = urllib.parse.urlsplit(url)
        if parts.scheme not in ('ws', 'wss') or not parts.hostname:
            raise ValueError('scheme')
        secure = parts.scheme == 'wss'
        port = parts.port or (443 if secure else 80)
        ctx = (ssl_context or _ssl.create_default_context()) if secure else None
        reader, writer = await asyncio.wait_for(asyncio.open_connection(parts.hostname, port, ssl=ctx,
                                                                         server_hostname=parts.hostname if secure else None,
                                                                         limit=MAX_HEAD), timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        target = (parts.path or '/') + (f'?{parts.query}' if parts.query else '')
        host = parts.hostname if (parts.port is None) else f'{parts.hostname}:{parts.port}'
        lines = [f'GET {target} HTTP/1.1', f'Host: {host}', 'Upgrade: websocket', 'Connection: Upgrade',
                 f'Sec-WebSocket-Key: {key}', 'Sec-WebSocket-Version: 13', *(f'{k}: {v}' for k, v in (headers or {}).items())]
        writer.write(('\r\n'.join(lines) + '\r\n\r\n').encode('latin-1'))
        try:
            head = await asyncio.wait_for(reader.readuntil(b'\r\n\r\n'), timeout)
        except (asyncio.IncompleteReadError, asyncio.LimitOverrunError) as exc:
            writer.close()
            raise ConnectionError('handshake') from exc
        status = head.split(b'\r\n', 1)[0].split(b' ')
        got = {}
        for line in head.decode('latin-1').split('\r\n')[1:]:
            name, sep, value = line.partition(':')
            if sep:
                got[name.strip().lower()] = value.strip()
        if len(status) < 2 or status[1] != b'101' or got.get('sec-websocket-accept') != accept_key(key):
            writer.close()
            code = status[1].decode('latin-1', 'replace') if len(status) > 1 else '?'
            raise PermissionError(f'handshake {code}') if code in ('401', '403') else ConnectionError(f'handshake {code}')
        return cls(reader, writer)

    async def _send(self, opcode, payload):
        if self.closed:
            raise Closed('closed')
        self.writer.write(frame(opcode, payload))
        await self.writer.drain()

    async def send(self, text):
        await self._send(0x1, text.encode())

    async def _frame(self):
        b1, b2 = await self.reader.readexactly(2)
        n = b2 & 0x7f
        if n == 126:
            n = struct.unpack('>H', await self.reader.readexactly(2))[0]
        elif n == 127:
            n = struct.unpack('>Q', await self.reader.readexactly(8))[0]
        if n > MAX_MESSAGE:
            raise Closed('too long')
        mask = await self.reader.readexactly(4) if b2 & 0x80 else None
        data = await self.reader.readexactly(n) if n else b''
        if mask:
            data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
        return bool(b1 & 0x80), b1 & 0x0f, data

    async def recv(self):
        """The next text message; raises Closed when the socket closes."""
        parts, total = [], 0
        try:
            while True:
                fin, opcode, data = await self._frame()
                if opcode == 0x9:                        # ping: answered at once
                    await self._send(0xA, data)
                    continue
                if opcode == 0xA:
                    continue
                if opcode == 0x8:
                    await self.close()
                    raise Closed('closed by the server')
                if opcode in (0x1, 0x2, 0x0):
                    parts.append(data)
                    total += len(data)
                    if total > MAX_MESSAGE:
                        raise Closed('too long')
                    if fin:
                        return b''.join(parts).decode('utf-8', 'replace')
        except (asyncio.IncompleteReadError, ConnectionError, OSError) as exc:
            self.closed = True
            raise Closed('lost') from exc

    def close_now(self):
        """The plugin's stop, without one await — Decky 3.3.1's listener spins without yielding once its socket is closed: the connection dropped at once (the server sees it close)."""
        self.closed = True
        try:
            self.writer.transport.abort()
        except Exception:  # noqa: BLE001 — already gone
            pass

    async def close(self):
        if self.closed:
            return
        try:
            self.writer.write(frame(0x8, struct.pack('>H', 1000)))
            await self.writer.drain()
        except (ConnectionError, OSError):
            pass
        self.closed = True
        try:
            self.writer.close()
        except Exception:
            pass
