"""YouTube without an instance: what NewPipe and LibreTube do on a phone, done here by yt-dlp.

The aim: YouTube in MediaDeck works without a Piped or Invidious instance, and without
ads, as NewPipe and LibreTube do. Nothing is reinvented: the streams are read by **yt-dlp** (maintained, used by most
free players), run by the system's python3 in a subprocess. The flux it gives carries no ad; SponsorBlock stays.

- **Installed by MediaDeck itself**, in its own data folder, never with sudo: the zipapp ``yt-dlp`` of yt-dlp's latest
  GitHub release, checked against the ``SHA2-256SUMS`` of the same release. YouTube changes often: the copy is checked
  again after three days and replaced when a newer release exists (same checks).
- **A JavaScript runtime** is needed by recent yt-dlp for YouTube (wiki « EJS »: Deno 2.3+, Node 22+, QuickJS; the
  zipapp bundles the EJS scripts). The one already on the console is used (Node 22+ on CachyOS, Deno, QuickJS-NG);
  only when there is none is Deno installed the same way (its official release archive, checked against its
  ``.sha256sum``).
- **Streams**: the HLS manifest YouTube gives some clients (``manifest_url``) first, played by hls.js through the local
  relay (googlevideo does not answer Steam's browser's cross-origin requests); else the best progressive file up to the
  chosen height. **Lists**: search (``ytsearch``, flat), channels (flat), the followed channels' public RSS feeds (no
  key, fast). YouTube retired its « Trending » page in 2025: the home rows are this week's videos, by relevance, for a few
  searches (gaming, music, live…), and they say so.

Every call has a time limit; nothing runs while MediaDeck is not asked for something.
"""
from __future__ import annotations

import concurrent.futures
import hashlib
import html
import io
import json
import os
import re
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

from . import live
from .i18n import tr

YTDLP_RELEASE = 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest'
DENO_RELEASE = 'https://api.github.com/repos/denoland/deno/releases/latest'
DOWNLOAD_HOSTS = ('github.com', 'api.github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com')
MEDIA_HOSTS = ('.googlevideo.com',)            # what the relay may ask for on behalf of a local YouTube stream
CHECK_EVERY_S = 3 * 24 * 3600
DENO_EVERY_S = 30 * 24 * 3600   # MediaDeck's own Deno: some 50 MB, and YouTube seldom needs a newer one
AGAIN_S = 3600                  # GitHub asked again after a check that failed, or for a refusal of YouTube's: once an hour at most
SWAP_WAIT_S = 30                # a new yt-dlp waits for the runs of the one there (its archive is read as it runs), no longer
MAX_YTDLP = 64 * 1024 * 1024
MAX_DENO = 256 * 1024 * 1024
PYTHONS = ('/usr/bin/python3', '/usr/local/bin/python3', '/bin/python3')
NODE_MIN, DENO_MIN = 22, (2, 3)
ROWS_AT_ONCE, ASKED_AT_ONCE = 6, 3   # a whole home at once: two by two, it took 8.3 s to fill instead of 3.5
MAX_FEEDS = 600                # channels' feeds kept in memory (500 may be followed)
FEED_KEPT_S = 600              # a followed channel's feed, read again after that
FEED_ROUND_S = 20              # one round of the feeds at most; the channels left come first at the next one
FEED_URL = 'https://www.youtube.com/feeds/videos.xml?channel_id='
# YouTube's search filters (the « sp » parameter of its results page): uploaded this week, by relevance; live now.
# « This week by view count » fills a French home with the world's most viewed news in other languages; « this week by relevance », asked in the console's language, gives French channels.
THIS_WEEK, LIVE_NOW = 'EgIIAw%3D%3D', 'EgJAAQ%3D%3D'
CATEGORIES = {   # category -> (French query, English query, filter)
    '': ('actualités', 'news', THIS_WEEK),
    'gaming': ('jeux vidéo', 'gaming', THIS_WEEK),
    'music': ('musique clip officiel', 'official music video', THIS_WEEK),
    'live': ('en direct', 'live', LIVE_NOW),
    'podcasts': ('podcast', 'podcast', THIS_WEEK),
    'movies': ('bande annonce film', 'movie trailer', THIS_WEEK),
}
EXPIRES = re.compile(r'(?:[?&]expire=|/expire/)(\d{9,11})\b')   # when an address of YouTube's ends (seconds since the epoch)
EXPIRY_MARGIN_S = 600          # an address that ends sooner than this is not given again
VIDEO_ID = re.compile(r'^[A-Za-z0-9_-]{11}$')
CHANNEL_ID = re.compile(r'^(UC[A-Za-z0-9_-]{22}|@[A-Za-z0-9._-]{3,100})$')


class Unavailable(RuntimeError):
    """Said as it is to the interface (yt-dlp cannot run here, or YouTube refuses this video)."""


class Refused(Unavailable):
    """YouTube refused without a reason one can name: a yt-dlp it has outrun answers so."""


# ---- reading what yt-dlp gives (pure: tested without yt-dlp) ---------------------------------------------------------

def thumb(video_id: str) -> str:
    return f'https://i.ytimg.com/vi/{video_id}/mqdefault.jpg'


def card(entry: dict) -> dict | None:
    """A flat entry of a search or a channel, in the shape the interface reads (Piped's names)."""
    if not isinstance(entry, dict):
        return None
    vid = str(entry.get('id') or '')
    if entry.get('ie_key') in ('YoutubeTab',) or str(entry.get('url') or '').find('/channel/') >= 0:
        cid = str(entry.get('channel_id') or entry.get('id') or '')
        if not CHANNEL_ID.match(cid):
            return None
        thumbs = entry.get('thumbnails') or []
        return {'type': 'channel', 'url': '/channel/' + cid, 'name': entry.get('channel') or entry.get('title') or '',
                'thumbnail': _https((thumbs[-1] or {}).get('url', '')) if thumbs else '', 'subscribers': entry.get('channel_follower_count') or -1}
    if not VIDEO_ID.match(vid):
        return None
    live_now = entry.get('live_status') == 'is_live' or bool(entry.get('is_live'))
    return {'type': 'stream', 'url': '/watch?v=' + vid, 'title': entry.get('title') or '', 'thumbnail': thumb(vid),
            'uploaderName': entry.get('channel') or entry.get('uploader') or '', 'uploaderUrl': '/channel/' + str(entry.get('channel_id') or ''),
            'duration': -1 if live_now else int(entry.get('duration') or 0), 'views': int(entry.get('view_count') or 0),
            'uploaded': int(entry.get('timestamp') or 0) * 1000 if entry.get('timestamp') else -1, 'uploadedDate': ''}


def cards(info: dict) -> list:
    return [c for c in (card(e) for e in (info or {}).get('entries') or []) if c]


def _https(url: str) -> str:
    url = str(url or '')
    return 'https:' + url if url.startswith('//') else url


def _image(info: dict, ids: tuple) -> str:
    for t in info.get('thumbnails') or []:
        if isinstance(t, dict) and t.get('id') in ids and t.get('url'):
            return _https(t['url'])
    return ''


def channel_page(info: dict) -> dict:
    """A channel's page (yt-dlp's playlist of its videos, flat), in Piped's shape."""
    return {'name': info.get('channel') or info.get('uploader') or info.get('title') or '',
            'avatarUrl': _image(info, ('avatar_uncropped', 'avatar')), 'bannerUrl': _image(info, ('banner_uncropped', 'banner')),
            'description': info.get('description') or '', 'subscriberCount': int(info.get('channel_follower_count') or 0),
            'verified': False, 'relatedStreams': cards(info)}


def pick_stream(info: dict, height: int = 1080) -> dict:
    """The stream the player reads: YouTube's HLS manifest when a client gave one, else the best progressive file up to
    ``height`` (audio and video together). Raises Unavailable when there is neither."""
    formats = [f for f in info.get('formats') or [] if isinstance(f, dict)]
    hls = [f for f in formats if str(f.get('protocol') or '').startswith('m3u8') and f.get('manifest_url')]
    if hls:
        best = max(hls, key=lambda f: (f.get('height') or 0) <= height and (f.get('height') or 0))
        return {'kind': 'hls', 'url': best['manifest_url'], 'agent': (best.get('http_headers') or {}).get('User-Agent', '')}
    whole = [f for f in formats if f.get('url') and f.get('vcodec') not in (None, 'none') and f.get('acodec') not in (None, 'none')
             and str(f.get('protocol') or '') in ('https', 'http')]
    if whole:
        fit = [f for f in whole if (f.get('height') or 0) <= height] or whole
        best = max(fit, key=lambda f: ((f.get('height') or 0), f.get('tbr') or 0))
        return {'kind': 'progressive', 'url': best['url'], 'height': best.get('height') or 0,
                'agent': (best.get('http_headers') or {}).get('User-Agent', '')}
    raise Unavailable(tr('YouTube ne donne pas de flux lisible pour cette vidéo.', 'YouTube gives no playable stream for this video.'))


def pick_audio(info: dict) -> dict | None:
    """Sound alone while a game runs: the best audio-only file yt-dlp lists, AAC (m4a) first — what Steam's browser
    plays without a demuxer — then Opus. None when the video has none (a live stream: its HLS stays)."""
    formats = [f for f in info.get('formats') or [] if isinstance(f, dict)]
    audio = [f for f in formats if f.get('url') and f.get('vcodec') in (None, 'none') and f.get('acodec') not in (None, 'none')
             and str(f.get('protocol') or '') in ('https', 'http')]
    if not audio:
        return None
    best = max(audio, key=lambda f: (str(f.get('ext') or '') == 'm4a' or 'mp4a' in str(f.get('acodec') or ''), f.get('abr') or f.get('tbr') or 0))
    return {'kind': 'progressive', 'url': best['url'], 'height': 0, 'audio': True,
            'agent': (best.get('http_headers') or {}).get('User-Agent', '')}


def video_sheet(info: dict) -> dict:
    """A video's sheet, in Piped's shape (/streams), without the stream."""
    vid = str(info.get('id') or '')
    date = str(info.get('upload_date') or '')
    chapters = [{'start': int(c.get('start_time') or 0), 'title': str(c.get('title') or '')} for c in info.get('chapters') or [] if isinstance(c, dict)]
    return {'title': info.get('title') or '', 'description': info.get('description') or '', 'views': int(info.get('view_count') or 0),
            'likes': int(info.get('like_count') or 0), 'uploadDate': f'{date[:4]}-{date[4:6]}-{date[6:8]}' if len(date) == 8 else '',
            'uploader': info.get('channel') or info.get('uploader') or '', 'uploaderUrl': '/channel/' + str(info.get('channel_id') or ''),
            'uploaderAvatar': '', 'uploaderSubscriberCount': int(info.get('channel_follower_count') or 0), 'duration': int(info.get('duration') or 0),
            'livestream': info.get('live_status') == 'is_live' or bool(info.get('is_live')), 'thumbnailUrl': f'https://i.ytimg.com/vi/{vid}/hqdefault.jpg',
            'chapters': chapters, 'relatedStreams': []}


def _tag(block: str, name: str) -> str:
    m = re.search(r'<' + re.escape(name) + r'(?:\s[^>]*)?>(.*?)</' + re.escape(name) + r'>', block, re.S)
    return html.unescape(m.group(1).strip()) if m else ''


def parse_feed(text: str) -> list:
    """A channel's public RSS feed (its 15 latest videos), as cards.

    Read with regular expressions, not ``xml.etree``: Decky's own Python (the one that runs plugin backends) is built
    without the ``xml`` package, and importing it stopped MediaDeck from starting on the console. The
    feed is YouTube's fixed Atom shape; anything that does not look like it gives no card."""
    out = []
    text = str(text or '')
    if '<feed' not in text:
        return out
    head = text.split('<entry', 1)[0]
    author = _tag(_tag(head, 'author'), 'name') or _tag(head, 'title')
    cid = _tag(head, 'yt:channelId')
    for e in re.findall(r'<entry(?:\s[^>]*)?>(.*?)</entry>', text, re.S):
        vid = _tag(e, 'yt:videoId')
        if not VIDEO_ID.match(vid):
            continue
        published = _tag(e, 'published')
        try:
            from datetime import datetime
            when = int(datetime.fromisoformat(published.replace('Z', '+00:00')).timestamp() * 1000)
        except ValueError:
            when = -1
        views = re.search(r'<media:statistics[^>]*\bviews="(\d+)"', e)
        out.append({'type': 'stream', 'url': '/watch?v=' + vid, 'title': _tag(e, 'title'), 'thumbnail': thumb(vid),
                    'uploaderName': author, 'uploaderUrl': '/channel/' + cid, 'duration': 0,
                    'views': int(views.group(1)) if views else 0, 'uploaded': when, 'uploadedDate': ''})
    return out


def sums_for(text: str, name: str) -> str:
    """The SHA-256 a ``SHA2-256SUMS`` (or ``.sha256sum``) file gives for ``name``, or ''."""
    for line in str(text or '').splitlines():
        parts = line.strip().split()
        if len(parts) >= 2 and parts[-1].lstrip('*') == name and re.fullmatch(r'[0-9a-fA-F]{64}', parts[0]):
            return parts[0].lower()
        if len(parts) == 1 and re.fullmatch(r'[0-9a-fA-F]{64}', parts[0]):
            return parts[0].lower()
    return ''


def media_allowed(url: str) -> bool:
    try:
        parts = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    host = (parts.hostname or '').lower()
    return parts.scheme == 'https' and any(host.endswith(s) for s in MEDIA_HOSTS)


# ---- yt-dlp and its JavaScript runtime, installed and run --------------------------------------------------------------

def clean_env(home: str = '') -> dict:
    """The environment of the system's programs: Decky's backend is a PyInstaller program whose LD_LIBRARY_PATH points to
    its own libraries; the system's python3 or node must not load them (PyInstaller keeps the original aside)."""
    env = dict(os.environ)
    if 'LD_LIBRARY_PATH_ORIG' in env:
        env['LD_LIBRARY_PATH'] = env.pop('LD_LIBRARY_PATH_ORIG')
    else:
        env.pop('LD_LIBRARY_PATH', None)
    if home:
        env['HOME'] = home
    return env


def _version_of(argv, timeout=10) -> str:
    try:
        r = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, env=clean_env())
        return (r.stdout or r.stderr or '').strip() if r.returncode == 0 else ''
    except (OSError, subprocess.SubprocessError):
        return ''


class Tools:
    """yt-dlp and a JavaScript runtime in MediaDeck's data folder (``root``), installed and kept current by itself."""

    def __init__(self, root, opener=live.urlopen, run=subprocess.run, which=shutil.which, clock=time.time):
        self.root = Path(root)
        self.opener, self.run, self.which, self.clock = opener, run, which, clock
        self.lock = threading.Lock()
        self.state = {'state': 'idle', 'message': ''}
        self.worker, self.worker_lock = None, threading.Lock()   # the check in the background (keep_current)
        self.runs, self.quiet = 0, threading.Condition()         # yt-dlp's runs under way
        self.known = {}          # a program's (path, date, size) and question -> its answer (version), asked once
        # yt-dlp at once: the rows of a home, no more than one home's; what someone waits for (a video, a search, a channel) has its own
        self.turns = {False: threading.BoundedSemaphore(ROWS_AT_ONCE), True: threading.BoundedSemaphore(ASKED_AT_ONCE)}

    def _version(self, path, *args) -> str:
        """What a program answers, kept while its file does not change; no answer is asked again."""
        try:
            st = os.stat(path)
        except OSError:
            return _version_of([path, *args])
        key = (path, st.st_mtime_ns, st.st_size, st.st_ino, args)
        said = self.known.get(key) or _version_of([path, *args])
        if said and key not in self.known:
            if len(self.known) > 20:
                self.known.clear()
            self.known[key] = said
        return said

    def ready(self) -> bool:
        return self.ytdlp.exists() and bool(self.runtime()[0])

    # what is there
    @property
    def ytdlp(self) -> Path:
        return self.root / 'yt-dlp'

    def python(self) -> str:
        for p in (*PYTHONS, self.which('python3') or ''):
            if p and os.path.exists(p):
                v = self._version(p, '-c', 'import sys; print(sys.version_info[0] * 100 + sys.version_info[1])')
                if v.isdigit() and int(v) >= 310:
                    return p
        return ''

    def runtime(self) -> tuple:
        """(name, path) of a JavaScript runtime yt-dlp can use, or ('', '')."""
        for name in ('node', 'nodejs'):
            p = self.which(name)
            m = re.match(r'v?(\d+)\.', self._version(p, '--version')) if p else None
            if m and int(m.group(1)) >= NODE_MIN:
                return 'node', p
        for p in (self.which('deno'), str(self.root / 'deno' / 'deno')):
            m = re.search(r'deno (\d+)\.(\d+)', self._version(p, '--version')) if p and os.path.exists(p) else None
            if m and (int(m.group(1)), int(m.group(2))) >= DENO_MIN:
                return 'deno', p
        for name in ('qjs', 'quickjs'):
            p = self.which(name)
            if p:
                return 'quickjs', p
        return '', ''

    def status(self) -> dict:
        meta = self._meta()
        name, path = self.runtime()
        return {'ok': True, 'python': bool(self.python()), 'ytdlp': meta.get('ytdlp', '') if self.ytdlp.exists() else '',
                'runtime': name, 'runtime_own': bool(path and str(self.root) in path), **self.state}

    def _meta(self) -> dict:
        try:
            return json.loads((self.root / 'meta.json').read_text())
        except (OSError, ValueError):
            return {}

    def _save_meta(self, meta):
        self.root.mkdir(parents=True, exist_ok=True)
        tmp = self.root / 'meta.json.tmp'
        tmp.write_text(json.dumps(meta))
        os.replace(tmp, self.root / 'meta.json')

    # its own upkeep
    def _age(self, meta, key) -> float:
        """How long ago `key` was written in meta.json; inf when never, or when the clock was put back since."""
        try:
            age = self.clock() - float(meta.get(key) or 0)
        except (TypeError, ValueError):
            return float('inf')
        return age if age >= 0 else float('inf')

    def _own_deno(self) -> bool:
        name, path = self.runtime()
        return name == 'deno' and str(path).startswith(str(self.root))

    def due(self) -> bool:
        meta = self._meta()
        if self._age(meta, 'tried') < AGAIN_S:
            return False
        return self._age(meta, 'checked') > CHECK_EVERY_S or (self._own_deno() and self._age(meta, 'deno_checked') > DENO_EVERY_S)

    def busy(self) -> bool:
        return self.worker is not None and self.worker.is_alive()

    def keep_current(self) -> bool:
        """A check that is due done in the background, one at a time: what was asked of YouTube never waits for it."""
        with self.worker_lock:
            if self.busy() or not self.due():
                return False
            self.worker = threading.Thread(target=self.prepare, name='mediadeck-ytdlp', daemon=True)
            self.worker.start()
            return True

    def renew(self) -> bool:
        """After a refusal without a name (Refused): a check at once; whether a newer yt-dlp was just taken."""
        meta = self._meta()
        if min(self._age(meta, 'checked'), self._age(meta, 'tried')) < AGAIN_S:
            return False
        was = meta.get('ytdlp')
        self.prepare(True, deno=False)
        return self._meta().get('ytdlp') != was

    # downloads: GitHub only, size bounded, every file checked against its release's checksum
    def _get(self, url, limit, accept='') -> bytes:
        host = (urllib.parse.urlsplit(url).hostname or '').lower()
        if urllib.parse.urlsplit(url).scheme != 'https' or host not in DOWNLOAD_HOSTS:
            raise Unavailable(tr('Adresse de téléchargement refusée', 'Download address refused'))
        headers = {'User-Agent': live.UA, **({'Accept': accept} if accept else {})}
        with self.opener(urllib.request.Request(url, headers=headers), timeout=60) as r:
            final = (urllib.parse.urlsplit(r.geturl()).hostname or '').lower() if hasattr(r, 'geturl') else host
            if final not in DOWNLOAD_HOSTS:
                raise Unavailable(tr('Redirection de téléchargement refusée', 'Download redirect refused'))
            data = r.read(limit + 1)
        if len(data) > limit:
            raise Unavailable(tr('Fichier trop gros', 'File too large'))
        return data

    def _release(self, api) -> dict:
        rel = json.loads(self._get(api, 4 * 1024 * 1024, 'application/vnd.github+json'))
        return {'tag': str(rel.get('tag_name') or ''), 'assets': {a.get('name'): a.get('browser_download_url') for a in rel.get('assets') or [] if isinstance(a, dict)}}

    def install_ytdlp(self) -> str:
        rel = self._release(YTDLP_RELEASE)
        url, sums = rel['assets'].get('yt-dlp'), rel['assets'].get('SHA2-256SUMS')
        if not (url and sums and rel['tag']):
            raise Unavailable(tr('Publication de yt-dlp incomplète', 'Incomplete yt-dlp release'))
        want = sums_for(self._get(sums, 1024 * 1024).decode('utf-8', 'replace'), 'yt-dlp')
        data = self._get(url, MAX_YTDLP)
        if not want or hashlib.sha256(data).hexdigest() != want:
            raise Unavailable(tr('Empreinte de yt-dlp incorrecte : fichier refusé', 'Wrong yt-dlp checksum: file refused'))
        self.root.mkdir(parents=True, exist_ok=True)
        tmp = self.root / 'yt-dlp.new'
        tmp.write_bytes(data)
        tmp.chmod(0o755)
        with self.quiet:
            self.quiet.wait_for(lambda: self.runs == 0, timeout=SWAP_WAIT_S)
            os.replace(tmp, self.ytdlp)
        meta = self._meta()
        meta.update(ytdlp=rel['tag'], checked=self.clock())
        self._save_meta(meta)
        return rel['tag']

    def install_deno(self) -> str:
        arch = {'x86_64': 'x86_64', 'amd64': 'x86_64', 'aarch64': 'aarch64', 'arm64': 'aarch64'}.get(os.uname().machine)
        if not arch:
            raise Unavailable(tr('Processeur non pris en charge par Deno', 'Processor not supported by Deno'))
        name = f'deno-{arch}-unknown-linux-gnu.zip'
        rel = self._release(DENO_RELEASE)
        url, sums = rel['assets'].get(name), rel['assets'].get(name + '.sha256sum')
        if not (url and sums):
            raise Unavailable(tr('Publication de Deno incomplète', 'Incomplete Deno release'))
        want = sums_for(self._get(sums, 64 * 1024).decode('utf-8', 'replace'), name)
        data = self._get(url, MAX_DENO)
        if not want or hashlib.sha256(data).hexdigest() != want:
            raise Unavailable(tr('Empreinte de Deno incorrecte : fichier refusé', 'Wrong Deno checksum: file refused'))
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            if [i.filename for i in z.infolist()] != ['deno']:
                raise Unavailable(tr('Archive de Deno inattendue', 'Unexpected Deno archive'))
            body = z.read('deno')
        folder = self.root / 'deno'
        folder.mkdir(parents=True, exist_ok=True)
        tmp = folder / 'deno.new'
        tmp.write_bytes(body)
        tmp.chmod(0o755)
        os.replace(tmp, folder / 'deno')
        meta = self._meta()
        meta.update(deno=rel['tag'], deno_checked=self.clock())
        self._save_meta(meta)
        return rel['tag']

    def _check(self, api, key, install, what):
        """The release of `key` looked at, and installed when it is another one. GitHub that does not answer: the copy there
        keeps working, and it is asked again later (AGAIN_S)."""
        stamp = {'ytdlp': 'checked', 'deno': 'deno_checked'}[key]
        try:
            rel = self._release(api)
            if rel['tag'] and rel['tag'] != self._meta().get(key):
                self.state = {'state': 'busy', 'message': what}
                install()
            else:
                self._save_meta({**self._meta(), stamp: self.clock()})
        except (OSError, ValueError, Unavailable, zipfile.BadZipFile):
            try:
                self._save_meta({**self._meta(), 'tried': self.clock()})
            except OSError:
                pass

    def prepare(self, force_check=False, deno=True) -> dict:
        """Everything yt-dlp needs, installed or brought up to date. Returns status()."""
        with self.lock:
            try:
                if not self.python():
                    raise Unavailable(tr('python3 (3.10 ou plus) est introuvable sur cette console.', 'python3 (3.10 or later) is not found on this console.'))
                meta = self._meta()
                if not self.ytdlp.exists():
                    self.state = {'state': 'busy', 'message': tr('Installation de yt-dlp…', 'Installing yt-dlp…')}
                    self.install_ytdlp()
                elif force_check or self._age(meta, 'checked') > CHECK_EVERY_S:
                    self._check(YTDLP_RELEASE, 'ytdlp', self.install_ytdlp, tr('Mise à jour de yt-dlp…', 'Updating yt-dlp…'))
                if not self.runtime()[0]:
                    self.state = {'state': 'busy', 'message': tr('Installation de Deno (moteur JavaScript de yt-dlp)…', 'Installing Deno (yt-dlp’s JavaScript runtime)…')}
                    self.install_deno()
                elif deno and self._own_deno() and (force_check or self._age(meta, 'deno_checked') > DENO_EVERY_S):
                    self._check(DENO_RELEASE, 'deno', self.install_deno, tr('Mise à jour de Deno (moteur JavaScript de yt-dlp)…', 'Updating Deno (yt-dlp’s JavaScript runtime)…'))
                self.state = {'state': 'ready', 'message': ''}
            except Unavailable as exc:
                self.state = {'state': 'error', 'message': str(exc)}
            except (OSError, ValueError, zipfile.BadZipFile) as exc:
                self.state = {'state': 'error', 'message': tr('Téléchargement impossible', 'Download failed') + f' ({type(exc).__name__})'}
        return self.status()

    def argv(self, *args) -> list:
        py = self.python()
        name, path = self.runtime()
        if not (py and self.ytdlp.exists() and name):
            raise Unavailable(tr('YouTube sans instance n’est pas encore prêt (yt-dlp en préparation).', 'YouTube without an instance is not ready yet (yt-dlp being prepared).'))
        return [py, str(self.ytdlp), '--ignore-config', '--no-warnings', '--no-progress', '--socket-timeout', '15',
                '--cache-dir', str(self.root / 'cache'), '--js-runtimes', f'{name}:{path}', *args]

    def json(self, *args, timeout=60, row=False) -> dict:
        """``row``: a row of a home, that waits its turn; its time limit starts when it runs."""
        argv = self.argv('-J', *args)
        try:
            with self.turns[not row]:
                with self.quiet:
                    self.runs += 1
                try:
                    r = self.run(argv, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, env=clean_env(str(self.root)))
                finally:
                    with self.quiet:
                        self.runs -= 1
                        self.quiet.notify_all()
        except subprocess.TimeoutExpired as exc:
            raise Unavailable(tr('YouTube a mis trop de temps à répondre.', 'YouTube took too long to answer.')) from exc
        if r.returncode != 0:
            last = (r.stderr or '').strip().splitlines()[-1:] or ['']
            raise (Unavailable if _named(last[0]) else Refused)(_explain(last[0]))
        try:
            return json.loads(r.stdout)
        except ValueError as exc:
            raise Unavailable(tr('Réponse de yt-dlp illisible.', 'Unreadable yt-dlp answer.')) from exc


def _explain(line: str) -> str:
    return _named(line) or tr('YouTube a refusé la demande', 'YouTube refused the request') + (f' ({line[:160]})' if line else '')


def _named(line: str) -> str:
    """A refusal whose reason is known, in words; '' otherwise."""
    low = line.lower()
    if 'sign in to confirm' in low or 'not a bot' in low:
        return tr('YouTube demande de prouver qu’on n’est pas un robot depuis cette adresse. Une instance peut la lire, ou un nouvel essai plus tard.',
                  'YouTube asks to prove this address is not a bot: try again later, or use an instance.')
    if 'private video' in low or 'members-only' in low or 'join this channel' in low:
        return tr('Vidéo privée ou réservée aux membres.', 'Private or members-only video.')
    if 'age' in low and 'confirm' in low:
        return tr('Vidéo réservée aux adultes : elle demande un compte.', 'Age-restricted video: it needs an account.')
    if 'unavailable' in low:
        return tr('Vidéo indisponible.', 'Video unavailable.')
    return ''


def ends_at(info: dict) -> float:
    """When the first of a video's addresses ends, as they say it themselves; never (inf) when none does."""
    found = [int(m.group(1)) for f in info.get('formats') or [] if isinstance(f, dict)
             for u in (f.get('url'), f.get('manifest_url')) for m in [EXPIRES.search(str(u or ''))] if m]
    return min(found, default=float('inf'))


class YouTubeLocal:
    """The calls the interface makes, each one bounded, with a short cache (a video's addresses live six hours)."""

    def __init__(self, tools: Tools, opener=live.urlopen):
        self.tools, self.opener = tools, opener
        self.cache = {}
        self.feeds = {}          # channel id -> (when it answered, its cards)
        self.feeds_lock = threading.Lock()

    def _cached(self, key, ttl, fn):
        hit = self.cache.get(key)
        if hit and live.elapsed() - hit[0] < ttl:
            return hit[1]
        value = fn()
        self.cache[key] = (live.elapsed(), value)
        if len(self.cache) > 200:
            for k in list(self.cache)[:100]:
                self.cache.pop(k, None)
        return value

    def search(self, q: str, n: int = 30) -> list:
        q = str(q or '').strip()[:200]
        if not q:
            return []
        return self._cached(('s', q), 600, lambda: cards(self.tools.json('--flat-playlist', f'ytsearch{n}:{q}')))

    def results(self, query: str, sp: str, n: int = 24, french: bool = True) -> list:
        url = f'https://www.youtube.com/results?search_query={urllib.parse.quote_plus(query)}&sp={sp}'
        return cards(self.tools.json('--flat-playlist', '--playlist-end', str(n), '--extractor-args', f'youtube:lang={"fr" if french else "en"}', url, row=True))

    def trending(self, category: str = '', french: bool = True) -> list:
        fr, en, sp = CATEGORIES.get(category, CATEGORIES[''])
        query = fr if french else en
        return self._cached(('t', category, french), 1800, lambda: self.results(query, sp, french=french))

    def channel(self, cid: str, tab: str = 'videos', n: int = 30) -> dict:
        cid = str(cid or '')
        if not CHANNEL_ID.match(cid) or tab not in ('videos', 'streams', 'shorts', 'playlists'):
            raise Unavailable(tr('Chaîne inconnue', 'Unknown channel'))
        base = f'https://www.youtube.com/{cid}' if cid.startswith('@') else f'https://www.youtube.com/channel/{cid}'
        return self._cached(('c', cid, tab), 900, lambda: channel_page(self.tools.json('--flat-playlist', '--playlist-end', str(n), f'{base}/{tab}')))

    def video(self, vid: str, height: int = 1080, audio: bool = False, fresh: bool = False) -> dict:
        """``fresh``: the address given before is refused; YouTube is asked for another one."""
        vid = str(vid or '')
        if not VIDEO_ID.match(vid):
            raise Unavailable(tr('Vidéo inconnue', 'Unknown video'))
        kept = self.cache.get(('v', vid))
        if kept and (fresh or ends_at(kept[1]) - time.time() < EXPIRY_MARGIN_S):
            self.cache.pop(('v', vid), None)
        info = self._cached(('v', vid), 1800, lambda: self.tools.json('--no-playlist', f'https://www.youtube.com/watch?v={vid}', timeout=90))
        sheet = video_sheet(info)
        # ``audio`` — the sound alone (a game runs), when the video has an audio-only file; its picture otherwise
        sheet['stream'] = (pick_audio(info) if audio else None) or pick_stream(info, int(height or 1080))
        return sheet

    def feed_of(self, ids) -> dict:
        """The latest videos of every followed channel, newest first (60), and the channels whose feed is known now:
        ``{'cards', 'answered'}``. Eight at a time, a channel kept FEED_KEPT_S, FEED_ROUND_S in all: the channels a round
        had no time for (or that did not answer) keep the cards of before and are asked first at the next one."""
        ids = list(dict.fromkeys(i for i in (str(x) for x in ids or []) if re.match(r'^UC[A-Za-z0-9_-]{22}$', i)))
        started = live.elapsed()
        with self.feeds_lock:
            for gone in set(self.feeds) - set(ids) if len(self.feeds) > MAX_FEEDS else ():
                del self.feeds[gone]
            known = {i: self.feeds[i] for i in ids if i in self.feeds}
        due = sorted((i for i in ids if i not in known or started - known[i][0] >= FEED_KEPT_S), key=lambda i: known[i][0] if i in known else float('-inf'))
        answered = set(known) - set(due)

        def one(cid):
            if live.elapsed() - started > FEED_ROUND_S:
                return
            try:
                with self.opener(urllib.request.Request(FEED_URL + cid, headers={'User-Agent': live.UA}), timeout=10) as r:
                    got = parse_feed(r.read(2 * 1024 * 1024).decode('utf-8', 'replace'))
            except urllib.error.HTTPError as exc:
                if exc.code not in (404, 410) or cid in known:   # YouTube answers 404 now and then for a channel that is there
                    return
                got = []                      # a channel that is gone: an answer too
            except (OSError, ValueError):
                return
            with self.feeds_lock:
                self.feeds[cid] = (live.elapsed(), got)
            known[cid] = (live.elapsed(), got)
            answered.add(cid)
        if due:
            with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
                list(pool.map(one, due))
        if ids and not known:
            raise Unavailable(tr('YouTube ne répond pas : les vidéos des chaînes suivies n’ont pas pu être lues.', 'YouTube does not answer: the followed channels’ videos could not be read.'))
        out = sorted((c for i in ids if i in known for c in known[i][1]), key=lambda c: c.get('uploaded') or 0, reverse=True)[:60]
        return {'cards': out, 'answered': [i for i in ids if i in answered]}

    def feed(self, ids) -> list:
        return self.feed_of(ids)['cards']


__all__ = ['Tools', 'YouTubeLocal', 'Unavailable', 'card', 'cards', 'channel_page', 'pick_stream', 'video_sheet', 'parse_feed',
           'sums_for', 'media_allowed', 'CATEGORIES']
