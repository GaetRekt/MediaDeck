"""What every receiver of the cast shares: the local network only, small requests read within a few seconds, and a tiny
HTTP/1.1 server over asyncio's streams (standard library only: Decky's aiohttp is not something a plugin can count on).

The protections are ConsoleDeck's web remote's (py_modules/consoledeck/remote.py), taken as they are:
- a peer outside the private ranges (RFC 1918, loopback, link-local, IPv6 ULA and link-local) gets 403 before its request
  is read further;
- « Réseau local seulement » (`cast_lan_only`, on): a private address is not enough — 10/8 and 172.16/12 are
  also a VPN's (WireGuard, OpenVPN, a NetBird set on a private range; 100.64/10, NetBird's and Tailscale's usual one, is
  outside the private ranges and was never answered). The peer must be in the subnet of a wired or Wi-Fi interface of the
  console (one with a device under /sys/class/net, and not named as a tunnel), read from /proc/net/route (IPv4) and
  /proc/net/if_inet6 (IPv6), again every few seconds; the console itself (loopback) always passes;
- the `Host` header must be an address of the local network or a local name, so that a page of the Internet cannot reach
  the console through a name it controls (DNS rebinding);
- a head of 8 KiB at most, a body bounded by each server, everything read within 10 s, one request per connection;
- pairing by a code of six digits shown on the console; five wrong codes in a row draw a new code and lock it for 30 s.

One difference with ConsoleDeck: a phone paired with « Envoyer à la console » stays paired across restarts (a shortcut on
its home screen, the « Partager » menu), so the tokens are kept — as SHA-256 digests only, never the token itself — and
forgotten after 30 days without use, when the receiver is turned off, or with « Oublier les téléphones ».
"""
import asyncio
import hashlib
import hmac
import ipaddress
import json
import secrets
import os
import socket
import time

LAN_NETWORKS = tuple(ipaddress.ip_network(n) for n in (
    '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16',
    '::1/128', 'fc00::/7', 'fe80::/10'))
LOCAL_SUFFIXES = ('.local', '.lan', '.home.arpa', '.internal')
CODE_DIGITS = 6
MAX_FAILURES = 5
LOCK_S = 30
TOKEN_TTL_S = 30 * 24 * 3600
MAX_TOKENS = 8
MAX_HEAD = 8192
READ_TIMEOUT_S = 10
REASONS = {200: 'OK', 204: 'No Content', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found',
           405: 'Method Not Allowed', 408: 'Request Timeout', 412: 'Precondition Failed', 413: 'Payload Too Large',
           415: 'Unsupported Media Type', 422: 'Unprocessable Entity', 429: 'Too Many Requests', 500: 'Internal Server Error',
           503: 'Service Unavailable'}


def allowed_peer(address):
    """True for an address of the local network (IPv4-mapped IPv6 included); False for anything else or garbage."""
    try:
        ip = ipaddress.ip_address(str(address).split('%', 1)[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return any(ip in net for net in LAN_NETWORKS if net.version == ip.version)


# ---- the subnets of the console's wired and Wi-Fi interfaces --------------------------------------------------------

SYS_NET = '/sys/class/net'
PROC_ROUTE = '/proc/net/route'
PROC_INET6 = '/proc/net/if_inet6'
# Tunnels and virtual links, even should one carry a device link: WireGuard, tun/tap (OpenVPN), NetBird (wt0), Tailscale,
# ZeroTier, PPP, containers and bridges of virtual machines.
VIRTUAL_PREFIXES = ('lo', 'wg', 'tun', 'tap', 'wt', 'netbird', 'tailscale', 'zt', 'ppp', 'docker', 'br-', 'virbr', 'veth', 'vnet', 'nm-')
LAN_TTL_S = 5


def physical(name, sys_net=SYS_NET):
    """An Ethernet or Wi-Fi interface: backed by a device (a VPN's interface has none), and not named as a tunnel."""
    name = str(name or '')
    if not name or name.startswith(VIRTUAL_PREFIXES) or '/' in name:
        return False
    return os.path.exists(os.path.join(sys_net, name, 'device'))


def parse_routes(text):
    """The IPv4 subnets reached without a gateway (the interface's own link), as [(interface, network)], from the text of
    /proc/net/route (addresses in hexadecimal, the host's byte order: little-endian on x86)."""
    def to_ip(v):
        return ipaddress.IPv4Address(int.from_bytes(v.to_bytes(4, 'little'), 'big'))
    out = []
    for line in str(text or '').splitlines()[1:]:
        f = line.split()
        if len(f) < 8:
            continue
        try:
            dest, gateway, flags, mask = int(f[1], 16), int(f[2], 16), int(f[3], 16), int(f[7], 16)
        except ValueError:
            continue
        if gateway or not flags & 1 or not mask:
            continue                                  # through a router, down, or the default route
        try:
            out.append((f[0], ipaddress.ip_network(f'{to_ip(dest)}/{to_ip(mask)}', strict=False)))
        except ValueError:
            continue
    return out


def parse_inet6(text):
    """The IPv6 subnets of each interface's addresses, as [(interface, network)], from the text of /proc/net/if_inet6."""
    out = []
    for line in str(text or '').splitlines():
        f = line.split()
        if len(f) < 6 or len(f[0]) != 32:
            continue
        try:
            ip = ipaddress.IPv6Address(int(f[0], 16))
            out.append((f[5], ipaddress.ip_network(f'{ip}/{int(f[2], 16)}', strict=False)))
        except ValueError:
            continue
    return out


def _read(path):
    try:
        with open(path, encoding='ascii', errors='replace') as f:
            return f.read()
    except OSError:
        return None


def lan_networks(sys_net=SYS_NET, route=PROC_ROUTE, inet6=PROC_INET6, is_physical=None):
    """The subnets of the console's wired and Wi-Fi interfaces; None when the routes cannot be read at all."""
    v4 = _read(route)
    if v4 is None:
        return None
    is_physical = is_physical or (lambda name: physical(name, sys_net))
    found = parse_routes(v4) + parse_inet6(_read(inet6) or '')
    seen, out = set(), []
    for name, network in found:
        if network not in seen and is_physical(name):
            seen.add(network)
            out.append(network)
    return out


class LanNetworks:
    """`lan_networks()` kept for a few seconds: read at most once per LAN_TTL_S, whatever the number of requests."""

    def __init__(self, read=lan_networks, clock=time.monotonic, ttl=LAN_TTL_S):
        self.read, self.clock, self.ttl = read, clock, ttl
        self.at, self.value = None, None

    def get(self):
        now = self.clock()
        if self.at is None or now - self.at >= self.ttl:
            try:
                self.value = self.read()
            except OSError:
                self.value = None
            self.at = now
        return self.value


LAN = LanNetworks()


def peer_ok(address, lan_only=True, networks=None):
    """The peer of the phone's ports. Always within the private ranges (allowed_peer); with `lan_only`, also within a
    subnet of a wired or Wi-Fi interface (`networks`, read from the system when None) — the console itself always
    passes. When the system's routes cannot be read at all, the private ranges stay the rule."""
    if not allowed_peer(address):
        return False
    if not lan_only:
        return True
    ip = ipaddress.ip_address(str(address).split('%', 1)[0])
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    if ip.is_loopback:
        return True
    nets = LAN.get() if networks is None else networks
    if nets is None:
        return True
    return any(ip in n for n in nets if n.version == ip.version)


def host_ok(host):
    """The Host header: an address of the local network, `localhost`, a one-word name or a local suffix (.local…)."""
    host = str(host or '').strip().lower()
    if not host:
        return False
    if host.startswith('['):
        name = host[1:].split(']', 1)[0]
    else:
        name = host.rsplit(':', 1)[0] if host.count(':') == 1 else host
    if allowed_peer(name):
        return True
    if not all(part and all(c.isalnum() or c == '-' for c in part) for part in name.split('.')):
        return False
    try:
        ipaddress.ip_address(name)
        return False        # an address outside the local network
    except ValueError:
        pass
    return name == 'localhost' or '.' not in name or name.endswith(LOCAL_SUFFIXES)


def lan_address():
    """The console's address on the local network (no packet is sent: a UDP socket only picks its route)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('10.255.255.255', 1))
        return s.getsockname()[0]
    except OSError:
        return '127.0.0.1'
    finally:
        s.close()


CONSOLE_NAME = 'BC250 Console'


def console_name():
    """What names the console on the other devices (« MediaDeck · BC250 Console »): the one place to change it. The host name
    is not read: renaming the machine would need root."""
    return CONSOLE_NAME


def new_code():
    return f'{secrets.randbelow(10 ** CODE_DIGITS):0{CODE_DIGITS}d}'


def digest(token):
    return hashlib.sha256(str(token or '').encode()).hexdigest()


class Pairing:
    """The code shown on the console and the phones paired with it. `kept` is what was saved ({digest: last use, wall
    clock}); `on_change(kept)` saves it again (the digests only)."""

    def __init__(self, clock=time.monotonic, wall=time.time, code=None, kept=None, on_change=None, on_code=None):
        self.clock, self.wall = clock, wall
        self.code = code or new_code()
        self.failures = 0
        self.locked_until = 0.0
        self.on_change = on_change
        self.on_code = on_code          # the phone portal: the code in its link follows a new code (phoneportal.py)
        self.tokens = {}
        for h, used in dict(kept or {}).items():
            if isinstance(h, str) and len(h) == 64 and isinstance(used, (int, float)) and wall() - used < TOKEN_TTL_S:
                self.tokens[h] = float(used)

    def _changed(self):
        if self.on_change:
            self.on_change(dict(self.tokens))

    def _new_code(self):
        self.code = new_code()
        if self.on_code:
            self.on_code()

    def locked(self):
        return max(0, int(self.locked_until - self.clock() + 0.999))

    def pair(self, code):
        """(token, '') when the code is right, else (None, 'code' | 'locked')."""
        if self.locked():
            return None, 'locked'
        given = ''.join(ch for ch in str(code or '') if ch.isdigit())
        if len(given) != CODE_DIGITS or not hmac.compare_digest(given, self.code):
            self.failures += 1
            if self.failures >= MAX_FAILURES:
                self.failures = 0
                self._new_code()
                self.locked_until = self.clock() + LOCK_S
                return None, 'locked'
            return None, 'code'
        self.failures = 0
        token = secrets.token_urlsafe(24)
        self.tokens[digest(token)] = self.wall()
        while len(self.tokens) > MAX_TOKENS:
            del self.tokens[min(self.tokens, key=self.tokens.get)]
        self._changed()
        return token, ''

    def check(self, token):
        """True for a known token used within TOKEN_TTL_S (its use is noted, saved at most once an hour)."""
        now = self.wall()
        gone = [h for h, used in self.tokens.items() if now - used > TOKEN_TTL_S]
        for h in gone:
            del self.tokens[h]
        want = digest(token)
        match = next((h for h in self.tokens if hmac.compare_digest(h, want)), None) if token else None
        if match is None:
            if gone:
                self._changed()
            return False
        stale = now - self.tokens[match] > 3600
        self.tokens[match] = now
        if stale or gone:
            self._changed()
        return True

    def forget(self):
        self.tokens.clear()
        self._new_code()
        self._changed()


def json_reply(status, data, extra=()):
    return status, 'application/json', json.dumps(data, ensure_ascii=False).encode(), tuple(extra)


async def read_request(reader, max_body):
    """(method, path, headers with lower-case names, body) — body None when longer than ``max_body``."""
    head = await reader.readuntil(b'\r\n\r\n')
    if len(head) > MAX_HEAD:
        raise ValueError('head')
    lines = head.decode('latin-1').split('\r\n')
    method, path, _ = (lines[0].split(' ') + ['', '', ''])[:3]
    headers = {}
    for line in lines[1:]:
        name, sep, value = line.partition(':')
        if sep:
            headers[name.strip().lower()] = value.strip()
    if 'chunked' in headers.get('transfer-encoding', '').lower():
        return method, path, headers, None          # never needed here: refused as too long
    try:
        length = int(headers.get('content-length') or 0)
    except ValueError:
        length = -1
    if not 0 <= length <= max_body:
        return method, path, headers, None
    body = await reader.readexactly(length) if length else b''
    return method, path, headers, body


class LanServer:
    """One TCP port on every interface, answering the local network only. ``respond(method, path, headers, body, peer)``
    (async) gives (status, content type, body bytes, extra headers)."""

    def __init__(self, respond, max_body=4096, headers=(), check_host=True, peer_ok=allowed_peer):
        self.respond, self.max_body, self.headers, self.check_host = respond, max_body, tuple(headers), check_host
        self.peer_ok = peer_ok
        self.server = None
        self.port = 0

    async def _client(self, reader, writer):
        peer = (writer.get_extra_info('peername') or ('',))[0]
        method = ''
        try:
            if not self.peer_ok(peer):
                status, kind, body, extra = json_reply(403, {'error': 'lan_only'})
            else:
                try:
                    method, path, headers, body = await asyncio.wait_for(read_request(reader, self.max_body), READ_TIMEOUT_S)
                    if body is None:
                        status, kind, body, extra = json_reply(413, {'error': 'too_long'})
                    elif self.check_host and not host_ok(headers.get('host', '')):
                        status, kind, body, extra = json_reply(403, {'error': 'host'})
                    else:
                        status, kind, body, extra = await self.respond(method, path, headers, body, peer)
                except (asyncio.TimeoutError, asyncio.IncompleteReadError, asyncio.LimitOverrunError, ValueError):
                    status, kind, body, extra = json_reply(400, {'error': 'request'})
            head = [f'HTTP/1.1 {status} {REASONS.get(status, "OK")}', f'Content-Length: {len(body)}', 'Connection: close',
                    *([f'Content-Type: {kind}'] if kind else []), *(f'{k}: {v}' for k, v in self.headers), *(f'{k}: {v}' for k, v in extra)]
            writer.write(('\r\n'.join(head) + '\r\n\r\n').encode('latin-1') + (b'' if method == 'HEAD' else body))
            await writer.drain()
        except (ConnectionError, OSError):
            pass
        finally:
            try:
                writer.close()
            except Exception:
                pass

    async def start(self, port, host='0.0.0.0'):
        await self.stop()
        self.server = await asyncio.start_server(self._client, host=host, port=port, reuse_address=True, limit=MAX_HEAD)
        self.port = self.server.sockets[0].getsockname()[1]
        return self.port

    def stop_now(self):
        """The plugin's stop, without one await — Decky 3.3.1's listener spins without yielding once its socket is closed (stopping.py): the listening socket closed, nothing waited for."""
        server, self.server = self.server, None
        if server is not None:
            try:
                server.close()
            except Exception:  # noqa: BLE001 — stopping never fails
                pass

    async def stop(self):
        server, self.server = self.server, None
        if server is not None:
            server.close()
            try:
                await asyncio.wait_for(server.wait_closed(), 3)
            except (asyncio.TimeoutError, Exception):
                pass

    def running(self):
        return self.server is not None
