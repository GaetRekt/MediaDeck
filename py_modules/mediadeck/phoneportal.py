"""The phone portal's registry: one address and one QR code for all a phone does with the console.

ConsoleDeck's web remote (port 8795, paired, the real local network only) is the portal's home. The other plugins that
serve a page to the phone (MediaDeck's « Envoyer à la console », the one-time pages of MediaDeck and GameDeck: a long
entry, a human step, a diagnostic) say so here: each one keeps one small JSON file, <plugin>.json, in a directory of the
console user's runtime directory, /run/user/<uid>/console-portal (memory only, gone at the next boot, 0700, the user's
and root's alone). ConsoleDeck reads them and lists those pages to a paired phone, which opens them on the same host:
the servers stay as they are, each with its own checks; nothing new listens and nothing new reaches the Internet.

An entry: `id`, `name` and `hint` ({'fr', 'en'} or one text), an `icon` among ICONS (drawn by the portal itself), the TCP
`port` of its page and its `path`. The path may hold the page's one-time key, or its pairing code in the fragment: the
file is the user's alone, and ConsoleDeck hands the path to a paired phone only, never to a log. `expires` (wall clock,
0 = as long as the port listens), `waiting` (a step waits for the user). An entry whose port no longer listens on the
console, or past its time, is not shown: a plugin that stopped without a word leaves nothing behind on the phone.

This file is the same in ConsoleDeck, MediaDeck and GameDeck (standard library only, never an exception to the caller).
"""
import json
import os
import re
import stat
import threading
import time
from pathlib import Path

RUN = Path('/run/user')
FOLDER = 'console-portal'
VERSION = 1
ICONS = ('cast', 'keyboard', 'link', 'download', 'shield', 'user', 'remote')
MAX_FILE = 16 * 1024
MAX_FILES = 16
MAX_ENTRIES = 8
MAX_NAME, MAX_HINT, MAX_PATH, MAX_TITLE = 60, 140, 512, 30
_SLUG = re.compile(r'^[a-z0-9][a-z0-9-]{0,31}$')
_PATH = re.compile(r'^/(?!/)[A-Za-z0-9\-._~/?#=&%+]*$')
_TCP = ('/proc/net/tcp', '/proc/net/tcp6')


def _text(value, limit):
    """A text of the portal ({'fr', 'en'}, each `limit` characters at most, printable), or None."""
    def one(v):
        if not isinstance(v, str):
            return ''
        return ' '.join(''.join(ch if ch.isprintable() else ' ' for ch in v).split())[:limit]
    if isinstance(value, dict):
        fr, en = one(value.get('fr')), one(value.get('en'))
        fr, en = fr or en, en or fr
    else:
        fr = en = one(value)
    return {'fr': fr, 'en': en} if fr else None


def clean(entry, now=None):
    """An entry as the portal shows it, checked; None when anything is wrong with it or its time is over."""
    if not isinstance(entry, dict):
        return None
    eid, port, path = entry.get('id'), entry.get('port'), entry.get('path', '/')
    name = _text(entry.get('name'), MAX_NAME)
    if not (isinstance(eid, str) and _SLUG.match(eid)) or name is None:
        return None
    if isinstance(port, bool) or not isinstance(port, int) or not 1024 <= port <= 65535:
        return None
    if not isinstance(path, str) or len(path) > MAX_PATH or not _PATH.match(path):
        return None
    expires = entry.get('expires', 0)
    if isinstance(expires, bool) or not isinstance(expires, (int, float)) or expires < 0:
        return None
    if expires and expires <= (time.time() if now is None else now):
        return None
    icon = entry.get('icon')
    return {'id': eid, 'name': name, 'hint': _text(entry.get('hint'), MAX_HINT) or {'fr': '', 'en': ''},
            'icon': icon if icon in ICONS else 'link', 'port': port, 'path': path, 'expires': int(expires),
            'waiting': entry.get('waiting') is True}


def directory(home, run=None):
    """(the portal's directory, the console user's uid); (None, -1) when the user has no runtime directory."""
    try:
        uid = os.stat(home).st_uid
    except (OSError, TypeError, ValueError):
        return None, -1
    base = Path(RUN if run is None else run) / str(uid)      # RUN read at each call: tests move it
    try:
        st = os.lstat(base)
    except OSError:
        return None, -1
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != uid:
        return None, -1
    return base / FOLDER, uid


def _safe_dir(folder, uid, create):
    """The directory exists (made 0700 when `create`), is no link, and belongs to the user or to root."""
    if create:
        try:
            os.mkdir(folder, 0o700)
        except FileExistsError:
            pass
        except OSError:
            return False
    try:
        st = os.lstat(folder)
    except OSError:
        return False
    if not stat.S_ISDIR(st.st_mode) or st.st_uid not in (0, uid):
        return False
    if create and os.geteuid() == 0 and st.st_uid != uid:
        try:
            os.chown(folder, uid, os.lstat(folder.parent).st_gid)     # root made it: the user's, as its parent
        except OSError:
            return False
    if create and stat.S_IMODE(st.st_mode) != 0o700:
        try:
            os.chmod(folder, 0o700)
        except OSError:
            return False
    return True


def publish(home, plugin, entries, run=None, title=''):
    """Writes <plugin>.json with these entries (all checked; none: the file goes) and the plugin's `title` as the phone
    shows it. True when done."""
    if not isinstance(plugin, str) or not _SLUG.match(plugin):
        return False
    kept = [e for e in (clean(x) for x in list(entries or [])[:MAX_ENTRIES]) if e]
    if not kept:
        return clear(home, plugin, run)
    folder, uid = directory(home, run)
    if folder is None or not _safe_dir(folder, uid, True):
        return False
    shown = _text(title, MAX_TITLE)
    data = json.dumps({'v': VERSION, 'title': shown['en'] if shown else plugin, 'entries': kept}, ensure_ascii=False).encode('utf-8', 'replace')
    if len(data) > MAX_FILE:
        return False
    tmp = folder / f'.{plugin}.{os.getpid()}.{threading.get_ident()}.tmp'
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            os.write(fd, data)
            if os.geteuid() == 0:
                os.fchown(fd, uid, -1)
        finally:
            os.close(fd)
        os.replace(tmp, folder / f'{plugin}.json')
        return True
    except OSError:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        return False


def clear(home, plugin, run=None):
    """The plugin has no page for the phone any more."""
    if not isinstance(plugin, str) or not _SLUG.match(plugin):
        return False
    folder, _ = directory(home, run)
    if folder is None:
        return True
    try:
        os.unlink(folder / f'{plugin}.json')
    except FileNotFoundError:
        pass
    except OSError:
        return False
    return True


class Board:
    """A plugin's entries, set one at a time (`set(key, entry)`, None takes it away) and written together."""

    def __init__(self, home, plugin, title='', run=None):
        self.home, self.plugin, self.title, self.run = home, plugin, title, run
        self.entries = {}
        self.lock = threading.Lock()

    def set(self, key, entry):
        with self.lock:
            if entry:
                self.entries[key] = dict(entry, id=key)
            elif self.entries.pop(key, None) is None:
                return True
            return publish(self.home, self.plugin, list(self.entries.values()), self.run, self.title)

    def close(self):
        with self.lock:
            self.entries.clear()
            return clear(self.home, self.plugin, self.run)


def listening_ports(paths=_TCP):
    """The TCP ports something listens on, on this console (/proc/net/tcp and tcp6, state 0A); no connection made."""
    ports = set()
    for path in paths:
        try:
            with open(path, encoding='ascii', errors='replace') as f:
                next(f, None)
                for line in f:
                    parts = line.split()
                    if len(parts) > 3 and parts[3] == '0A':
                        try:
                            ports.add(int(parts[1].rsplit(':', 1)[1], 16))
                        except (IndexError, ValueError):
                            pass
        except OSError:
            continue
    return ports


def _read_file(folder, name, uid):
    """(title, entries) of one file: no link, a plain file of the user or root, 16 KiB at most."""
    try:
        fd = os.open(folder / name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError:
        return '', []
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid not in (0, uid) or st.st_size > MAX_FILE:
            return '', []
        data = json.loads(os.read(fd, MAX_FILE + 1).decode('utf-8'))
    except (OSError, UnicodeDecodeError, ValueError):
        return '', []
    finally:
        os.close(fd)
    if not isinstance(data, dict) or data.get('v') != VERSION or not isinstance(data.get('entries'), list):
        return '', []
    shown = _text(data.get('title'), MAX_TITLE)
    return (shown['en'] if shown else ''), data['entries'][:MAX_ENTRIES]


def read(home, run=None, now=None, ports=None, skip=()):
    """Every page offered to the phone: [{plugin, title, id, name, hint, icon, port, path, expires, waiting}], the steps that
    wait first. `ports` the ports that listen (read from /proc when None); `skip` ports never listed (the portal's own)."""
    folder, uid = directory(home, run)
    if folder is None or not _safe_dir(folder, uid, False):
        return []
    try:
        names = sorted(n for n in os.listdir(folder) if n.endswith('.json') and _SLUG.match(n[:-5]))[:MAX_FILES]
    except OSError:
        return []
    now = time.time() if now is None else now
    listening = listening_ports() if ports is None else set(ports)
    out, seen = [], set()
    for name in names:
        title, rows = _read_file(folder, name, uid)
        for raw in rows:
            entry = clean(raw, now)
            if entry and entry['port'] in listening and entry['port'] not in skip and (name, entry['id']) not in seen:
                seen.add((name, entry['id']))
                out.append(dict(entry, plugin=name[:-5], title=title or name[:-5]))
    out.sort(key=lambda e: (not e['waiting'], e['plugin'], e['id']))
    return out


__all__ = ['Board', 'ICONS', 'clean', 'clear', 'directory', 'listening_ports', 'publish', 'read']
