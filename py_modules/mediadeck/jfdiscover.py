"""The Jellyfin servers of the home network, found without typing their address.

Jellyfin answers a UDP broadcast on port 7359: « who is JellyfinServer? » gets back a small JSON object
({"Address": "http://…:8096", "Id": "…", "Name": "…", "EndpointAddress": null}). The idea comes from Guided (MIT,
jellyfin.py:89-114); this is written again, shorter, with the console's own bounds:
  - one broadcast, answers read for about 1.8 s, never more than 4 KiB per answer and 8 servers kept;
  - only an http(s) address is kept, and it stays in the backend: the page is given a server's name and a key, never its
    address (nothing of the home network on screen);
  - nothing is sent anywhere else, nothing is written, nothing runs by itself (asked by the sign-in page of the Jellyfin tab).
"""
import json
import socket
import time
import unicodedata

PORT = 7359
ASK = b'who is JellyfinServer?'
MAX_REPLY = 4096
MAX_SERVERS = 8
WAIT_S = 1.8


def _name(value):
    """The server's name as it may be shown: printable characters only, at most 60, '' when there is none."""
    text = ''.join(c for c in str(value or '') if unicodedata.category(c)[0] != 'C').strip()
    return text[:60].rstrip()


def parse_reply(data):
    """One answer of a server → {'id', 'name', 'address'}, or None when it is not a usable answer of Jellyfin."""
    if not isinstance(data, (bytes, bytearray)) or not data or len(data) > MAX_REPLY:
        return None
    try:
        obj = json.loads(bytes(data).decode('utf-8'))
    except (UnicodeDecodeError, ValueError):
        return None
    if not isinstance(obj, dict):
        return None
    address = obj.get('Address')
    if not isinstance(address, str):
        return None
    address = address.strip().rstrip('/')
    if not address.startswith(('http://', 'https://')) or len(address) > 200 or any(c.isspace() for c in address):
        return None
    sid = obj.get('Id') if isinstance(obj.get('Id'), str) else ''
    return {'id': sid[:64], 'name': _name(obj.get('Name')), 'address': address}


def collect(replies):
    """The answers kept, in order: one per server (by its id, else its address), at most MAX_SERVERS."""
    out, seen = [], set()
    for data in replies:
        r = parse_reply(data)
        if not r:
            continue
        key = r['id'] or r['address']
        if key in seen:
            continue
        seen.add(key)
        out.append(r)
        if len(out) >= MAX_SERVERS:
            break
    return out


def discover(wait=WAIT_S, port=PORT, sock_factory=None, clock=time.monotonic):
    """Broadcasts the question once and reads the answers for `wait` seconds. Never raises: [] when nothing answers or the
    network refuses (no route, no broadcast)."""
    replies = []
    try:
        sock = (sock_factory or (lambda: socket.socket(socket.AF_INET, socket.SOCK_DGRAM)))()
    except OSError:
        return []
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.sendto(ASK, ('255.255.255.255', port))
        end = clock() + wait
        while len(replies) < MAX_SERVERS * 4:
            left = end - clock()
            if left <= 0:
                break
            sock.settimeout(left)
            try:
                data, _ = sock.recvfrom(MAX_REPLY + 1)
            except socket.timeout:
                break
            replies.append(data)
    except OSError:
        pass
    finally:
        try:
            sock.close()
        except OSError:
            pass
    return collect(replies)
