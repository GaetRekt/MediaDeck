"""MediaDeck's settings: one JSON file, readable by its owner only (it holds the Jellyfin session)."""
import json
import os
import re
import time
from pathlib import Path
from tempfile import NamedTemporaryFile

DEFAULTS = {
    'piped_api': '',                # the Piped instance's API, e.g. https://pipedapi.example.org (none is shipped)
    'invidious_api': '',            # an Invidious instance, e.g. https://invidious.example.org (none is shipped)
    'yt_provider': 'local',         # 'local' (yt-dlp on the console, no instance), 'piped' or 'invidious'
    'yt_fallback': True,            # An instance that does not answer: the same thing without it (local)
    'invidious_token': '',          # the Invidious account's token: kept by the backend, never sent to the interface
    'region': 'FR',
    'sponsorblock': {'mode': 'skip', 'categories': ['sponsor', 'selfpromo', 'interaction', 'intro', 'outro']},
    'quality': 1080,                # highest picture height asked for
    'twitch_language': 'fr',
    'jellyfin': {'server': '', 'user_id': '', 'user_name': '', 'token': '', 'device': ''},   # `device`: this console's own identity for the server, drawn at its first sign-in ('': the one before each had its own)
    'piped_user': '',               # the Piped account, when one is connected
    'piped_token': '',              # its session: kept by the backend, never sent to the interface
    'twitch': {'client_id': '', 'token': '', 'refresh': '', 'user_id': '', 'login': ''},   # tokens never sent to the interface
    'subscriptions': [],            # YouTube channels followed from MediaDeck: [{'id', 'name', 'avatar'}]
    'twitch_follows': [],           # Twitch channels followed on the console (Twitch's API no longer lets an app follow)
    'kick_follows': [],             # Kick channels followed on the console
    'resume': {},                   # video id -> seconds, the 200 latest
    'notify': {'live': False, 'videos': False, 'requests': True, 'quiet': True},   # A Seerr request that became available; `quiet`, « Ne pas déranger pendant un jeu » (they wait for its end)
    'twitch_ads': True,             # Twitch's ads left out of live streams (relay.py)
    'live_chat': False,             # the chat beside a live stream (Y in the player)
    'chat_size': 'large',           # the chat panel: 'small', 'medium', 'large' (16, 18, 21 px; « Grand » by default)
    'chat_place': 'side',           # 'side' (beside the picture), 'right' or 'left' (over the picture)
    'chat_bots': True,              # bots (Nightbot, StreamElements…) and « !commands » left out of the chat
    'preview': True,                # the featured live stream plays, muted, in its banner while it has the focus
    'speed': 1.0,                   # playback speed of videos, kept from one to the next (never for live streams)
    'after': 'next',                # at the end of a video: 'next' (the next episode or the first suggestion), 'repeat', 'stop'
    'history': [],                  # videos watched from MediaDeck, the latest first: [{'id', 'title', 'thumb', 'author'}]
    'later': [],                    # « watch later » list kept on the console
    'history_shown': True,          # The history shown (YouTube's row, the quick access menu, NovaHome's « Reprendre »)
    'quick_access_tab': True,       # MediaDeck's own tab in the quick access menu (on by default, as GameDeck's)
    'steam_menu': True,             # « Vidéos et directs » in Steam's main menu
    'jf_direct': True,              # Jellyfin's video passed as it is when this console decodes it (H.264, HEVC, AV1, VP9)
    'text_scale': 100,              # Size of the text of the cards, banners and player, in % (100, 115, 130)
    'mini_corner': 'top-right',     # The corner of the mini-player
    'mini_size': 'm',               # Its size, 's' (320 × 180), 'm' (416 × 234), 'l' (544 × 306)
    'in_game': 'pip',               # A game starts while something plays: 'pip' (the picture in a corner over the game), 'audio' (the sound alone) or 'stop'
    'volume': 100,                  # MediaDeck's own volume, in % (set from the quick access menu, during a game too)
    'pip': {'corner': 'top-right', 'dx': 0, 'dy': 0, 'width': 30},   # The picture over a game: corner, shift (% of the screen, steps of 5), width (% of the screen, 20–60)
    # Playback around the game
    'keep_awake': True,             # the screen stays on and the console awake while something plays (released at the pause)
    'auto_reconnect': True,         # a cut or a fatal error of the stream: tried again (1, 2, 4, 8, 16, 30 s), from where it was
    'queue': [],                    # the queue of videos to play next: [{'id', 'title', 'thumb', 'author'}]
    'queue_shuffle': False,         # the queue in a random order
    'pip_avoid': True,              # the picture over a game moves aside while the quick access menu, the main menu or the keyboard is open
    'game_volume': 100,             # the volume of the mini-player and of the picture while a game runs, in % (100, 70, 50, 35)
    'duck': False,                  # MediaDeck's volume goes down while the game is loud (off by default)
    'duck_sensitivity': 'medium',   # 'low', 'medium', 'high': how quiet a game may be and still lower MediaDeck
    'duck_depth': 10,               # how far it goes down, in dB (6, 10, 15, 20)
    # Session bus and resuming
    'mpris': True,                  # MediaDeck on the session bus as an MPRIS2 player while something plays (mpris.py)
    'resume_mode': 'ask',           # a video started before (YouTube's position kept here, Jellyfin's on the server): 'ask', 'resume' or 'start'
    # cast: sending to the console from the phone's apps (cast/)
    'cast_send': True,              # « Envoyer à la console »: the page on the local network (paste or share a link)
    'cast_jellyfin': True,          # the console among Jellyfin's « Lire sur » devices, while an account is connected
    'cast_youtube': False,          # YouTube's « Associer à la TV » (the lounge protocol)
    'cast_dlna': False,             # a DLNA / UPnP MediaRenderer (BubbleUPnP…)
    'cast_in_game': True,           # a cast during a game goes over it (picture in picture); off: nothing listens during a game
    'cast_phones': {},              # the phones paired with « Envoyer à la console »: SHA-256 digests only, never sent to the interface
    'cast_lounge': {},              # YouTube's screen ({'screen_id', 'device_id'}), so that a linked phone stays linked
    'cast_dlna_uuid': '',           # the renderer's UPnP identity, stable across restarts
    # Homes
    'mosaic': True,                 # the « à la une » mosaic (one large card, four small) at the top of each home; off: the banner of before
    # Local network
    'cast_lan_only': True,          # « Réseau local seulement »: the phone's ports (8796, 8797, SSDP) answer only the subnets of a wired or Wi-Fi interface, never a VPN's
}
PRIVATE = ('piped_token', 'twitch', 'invidious_token', 'cast_phones', 'cast_lounge')
MODES = ('skip', 'ask', 'off')
CATEGORIES = ('sponsor', 'selfpromo', 'interaction', 'intro', 'outro', 'preview', 'music_offtopic', 'filler')
MAX_SUBSCRIPTIONS, MAX_RESUME, MAX_HISTORY = 500, 200, 100
RESUME_KEY = 64                 # the longest key of a place kept: « kick:<uuid> » has 41 characters
SPEEDS = (0.5, 0.75, 1, 1.0, 1.25, 1.5, 1.75, 2, 2.0)
# The look of MediaDeck (Settings › Appearance), each key with the values it may take
LOOK = {'text_scale': (100, 115, 130), 'mini_corner': ('top-right', 'top-left', 'bottom-right', 'bottom-left'), 'mini_size': ('s', 'm', 'l')}
# The choices of the playback settings, each key with the values it may take
CHOICES = {'game_volume': (100, 70, 50, 35), 'duck_sensitivity': ('low', 'medium', 'high'), 'duck_depth': (6, 10, 15, 20),
           'resume_mode': ('ask', 'resume', 'start')}
MAX_QUEUE = 100


def _url(value):
    value = str(value or '').strip().rstrip('/')
    return value if value.startswith(('https://', 'http://')) and len(value) < 300 else ''


PIP_CORNERS = ('top-right', 'top-left', 'bottom-right', 'bottom-left')


def pip_geometry(value, current=None):
    """The picture over a game — a corner, a shift in steps of 5 % of the screen (−50 to 50), a width of 20 to 60 %."""
    base = dict(DEFAULTS['pip'])
    base.update(current if isinstance(current, dict) else {})

    def step(v, low, high, fallback):
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            return fallback
        return int(max(low, min(high, 5 * round(v / 5))))
    corner = value.get('corner', base['corner'])
    return {'corner': corner if corner in PIP_CORNERS else base['corner'],
            'dx': step(value.get('dx', base['dx']), -50, 50, base['dx']), 'dy': step(value.get('dy', base['dy']), -50, 50, base['dy']),
            'width': step(value.get('width', base['width']), 20, 60, base['width'])}


def merge(current, patch):
    out = json.loads(json.dumps(current))
    for key, value in (patch or {}).items():
        if key in ('piped_api', 'invidious_api'):
            out[key] = _url(value)
        elif key == 'yt_provider' and value in ('piped', 'invidious', 'local'):
            out[key] = value
        elif key == 'region' and isinstance(value, str) and len(value) == 2 and value.isalpha():
            out[key] = value.upper()
        elif key == 'quality' and value in (360, 480, 720, 1080, 1440, 2160):
            out[key] = value
        elif key == 'twitch_language' and isinstance(value, str) and len(value) <= 5:
            out[key] = value.lower()
        elif key == 'sponsorblock' and isinstance(value, dict):
            mode = value.get('mode', out['sponsorblock']['mode'])
            cats = [c for c in value.get('categories', out['sponsorblock']['categories']) if c in CATEGORIES]
            out[key] = {'mode': mode if mode in MODES else 'skip', 'categories': cats}
        elif key in ('piped_user', 'piped_token'):
            out[key] = str(value or '')[:300]
        elif key == 'invidious_token':
            out[key] = str(value or '')[:2000]
        elif key == 'twitch' and isinstance(value, dict):
            tw = dict(out['twitch'])
            for k in ('client_id', 'token', 'refresh', 'user_id', 'login'):
                if k in value:
                    tw[k] = str(value[k] or '')[:300]
            out[key] = tw
        elif key == 'jellyfin' and isinstance(value, dict):
            jf = dict(out['jellyfin'])
            for k in ('server', 'user_id', 'user_name', 'token'):
                if k in value:
                    jf[k] = _url(value[k]) if k == 'server' else str(value[k] or '')[:200]
            if isinstance(value.get('device'), str) and re.fullmatch(r'[A-Za-z0-9-]{1,64}', value['device']):
                jf['device'] = value['device']
            out[key] = jf
        elif key in ('subscriptions', 'twitch_follows', 'kick_follows') and isinstance(value, list):
            out[key] = [{'id': str(s.get('id'))[:64], 'name': str(s.get('name') or '')[:120], 'avatar': str(s.get('avatar') or '')[:500]}
                        for s in value if isinstance(s, dict) and s.get('id')][:MAX_SUBSCRIPTIONS]
        elif key == 'notify' and isinstance(value, dict):
            out[key] = {k: bool(value.get(k, out[key].get(k, k in ('requests', 'quiet')))) for k in ('live', 'videos', 'requests', 'quiet')}
        elif key in ('twitch_ads', 'live_chat', 'chat_bots', 'preview', 'quick_access_tab', 'steam_menu', 'jf_direct', 'yt_fallback',
                     'keep_awake', 'auto_reconnect', 'queue_shuffle', 'pip_avoid', 'duck', 'mpris',
                     'cast_send', 'cast_jellyfin', 'cast_youtube', 'cast_dlna', 'cast_in_game', 'mosaic', 'cast_lan_only', 'history_shown'):
            out[key] = bool(value)
        elif key == 'chat_size' and value in ('small', 'medium', 'large'):
            out[key] = value
        elif key == 'chat_place' and value in ('side', 'right', 'left'):
            out[key] = value
        elif key == 'speed' and value in SPEEDS:
            out[key] = float(value)
        elif key in LOOK and value in LOOK[key] and not isinstance(value, bool):
            out[key] = value
        elif key in CHOICES and value in CHOICES[key] and not isinstance(value, bool):
            out[key] = value
        elif key == 'queue' and isinstance(value, list):
            out[key] = [{k: str(v.get(k) or '')[:500 if k == 'thumb' else 200] for k in ('id', 'title', 'thumb', 'author')}
                        for v in value if isinstance(v, dict) and v.get('id')][:MAX_QUEUE]
        elif key == 'pip' and isinstance(value, dict):
            out[key] = pip_geometry(value, out.get(key))
        elif key == 'in_game' and value in ('pip', 'audio', 'stop'):
            out[key] = value
        elif key == 'volume' and isinstance(value, (int, float)) and not isinstance(value, bool) and 0 <= value <= 100:
            out[key] = int(round(value))
        elif key == 'after' and value in ('next', 'repeat', 'stop'):
            out[key] = value
        elif key in ('history', 'later') and isinstance(value, list):
            out[key] = [{**{k: str(v.get(k) or '')[:500 if k == 'thumb' else 200] for k in ('id', 'title', 'thumb', 'author', 'kind')},
                         **({'duration': int(v['duration'])} if isinstance(v.get('duration'), (int, float)) and not isinstance(v.get('duration'), bool)
                            and 0 < v['duration'] < 10 ** 6 else {}),
                         # When a video of the History was watched (ms since the epoch), for « Reprendre » rebuilt from it
                         **({'at': int(v['at'])} if isinstance(v.get('at'), (int, float)) and not isinstance(v.get('at'), bool)
                            and 10 ** 12 < v['at'] < 10 ** 14 else {})}
                        for v in value if isinstance(v, dict) and v.get('id')][:MAX_HISTORY]
        elif key == 'cast_phones' and isinstance(value, dict):
            kept = [(str(k), float(v)) for k, v in value.items() if isinstance(k, str) and len(k) == 64 and all(c in '0123456789abcdef' for c in k)
                    and isinstance(v, (int, float)) and not isinstance(v, bool)]
            out[key] = dict(kept[-8:])
        elif key == 'cast_lounge' and isinstance(value, dict):
            out[key] = {k: str(value.get(k) or '')[:200] for k in ('screen_id', 'device_id') if value.get(k)}
        elif key == 'cast_dlna_uuid' and isinstance(value, str) and re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', value):
            out[key] = value
        elif key == 'resume' and isinstance(value, dict):
            items = [(str(k)[:RESUME_KEY], int(v)) for k, v in value.items() if isinstance(v, (int, float)) and v >= 0]
            out[key] = dict(items[-MAX_RESUME:])
    return out


def public(data):
    """What the interface sees: everything but the Piped session, replaced by whether there is one."""
    out = {k: v for k, v in data.items() if k not in PRIVATE}
    out['invidious_account'] = bool(data.get('invidious_token'))
    out['piped_account'] = bool(data.get('piped_token'))
    tw = data.get('twitch') or {}
    out['twitch'] = {'client_id': tw.get('client_id', ''), 'login': tw.get('login', ''), 'account': bool(tw.get('token'))}
    return out


def defaults():
    """The settings of a first start: trending and streams of France in French, of the United States in English."""
    from .i18n import french
    return merge(DEFAULTS, {} if french() else {'region': 'US', 'twitch_language': 'en'})


class Unreadable(OSError):
    """The file is there and cannot be read now (a disk error, not a damaged content): nothing may be written over it."""


def _read(path):
    """The dictionary of a JSON file; None when there is no such file. ValueError: damaged. OSError: not readable now."""
    try:
        data = json.loads(Path(path).read_bytes().decode('utf-8'))
    except FileNotFoundError:
        return None
    if not isinstance(data, dict):
        raise ValueError('not an object')
    return data


def last_good(path):
    """The copy kept beside the settings: the file as it was the last time MediaDeck started with it readable."""
    return Path(path).with_name(Path(path).name + '.bak')


def _aside(path, now=None):
    """The damaged file kept under another name (« settings.json.illisible-20261224 »), never written over; its new path."""
    path = Path(path)
    stamp = time.strftime('%Y%m%d', time.localtime(now))
    for end in ('', *(f'-{n}' for n in range(2, 100))):
        to = path.with_name(f'{path.name}.illisible-{stamp}{end}')
        if not to.exists():
            os.rename(path, to)
            return to
    raise Unreadable('too many damaged copies')


def places_file(path):
    return Path(path).with_name('places.json')


def _places(path):
    """The places kept since the settings were last written whole (keep_place), {} when there are none or they are damaged
    (a cut while they were written: those of the settings stay)."""
    try:
        data = _read(places_file(path)) or {}
    except (OSError, ValueError):
        return {}
    return {str(k)[:RESUME_KEY]: (int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 0 else None) for k, v in data.items()}


def with_place(data, key, pos):
    """The settings with the place of one video: moved last (the latest), or taken away (``pos`` None); MAX_RESUME at most."""
    resume = {k: v for k, v in (data.get('resume') or {}).items() if k != key}
    if pos is not None:
        resume[key] = int(pos)
    return {**data, 'resume': dict(list(resume.items())[-MAX_RESUME:])}


def open_file(path):
    """(settings, what to say in the log or ''). A damaged file is put aside and the last good copy taken, else the defaults;
    Unreadable when it is there and cannot be read: the caller then writes nothing."""
    note = ''
    try:
        data = _read(path)
        if data is None and last_good(path).exists():
            note = 'settings missing'       # stopped between the two steps below, or the file lost
    except ValueError:
        data, note = None, f'settings unreadable: put aside as {_aside(path).name}'
    except OSError as exc:
        raise Unreadable(f'{type(exc).__name__}') from exc
    if note:
        try:
            data = _read(last_good(path))
        except (OSError, ValueError):
            data = None
        note += ', the last good copy is used' if data is not None else ', the defaults are used'
        if data is not None:
            try:
                save(path, merge(defaults(), data), keep_places=True)
            except OSError:
                pass                       # used all the same; written at the next change
    elif data is not None:
        try:
            raw, copy = Path(path).read_bytes(), last_good(path)
            if not copy.exists() or copy.read_bytes() != raw:
                _write(copy, raw)
        except OSError:
            pass                           # without its copy, the settings still work
    out = merge(defaults(), data or {})
    for key, pos in _places(path).items():
        out = with_place(out, key, pos)
    return out, note


def load(path):
    try:
        return open_file(path)[0]
    except OSError:
        return defaults()


def _write(path, raw, sync=True):
    """Written beside then put in its place; ``sync``: on the disk before it takes the place of the other (a power cut
    leaves the one before or the new one, never an empty file)."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode='wb', dir=path.parent, prefix=f'.{path.name}.', delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(raw)
            f.flush()
            if sync:
                os.fsync(f.fileno())
            f.close()
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def _sessions(data):
    """What signs in, by account and by paired phone."""
    out = {(k, data.get(k)) for k in ('piped_token', 'invidious_token')}
    out |= {(k, (data.get(k) or {}).get(f)) for k, f in (('jellyfin', 'token'), ('twitch', 'token'), ('twitch', 'refresh'))}
    return {x for x in out if x[1]} | {('phone', p) for p in data.get('cast_phones') or {}}


def forgotten(before, after):
    """Whether something was taken away on purpose: the history cleared, an account signed out, a phone forgotten."""
    return bool(before.get('history') and not after.get('history')) or bool(_sessions(before) - _sessions(after))


def save(path, data, keep_places=False, copy_too=False):
    """The whole settings; the places kept apart are in them from now on. ``copy_too``: the last good copy as well — it
    must not hold what was just forgotten."""
    raw = json.dumps(data, ensure_ascii=False, indent=1).encode('utf-8')
    _write(path, raw)
    if copy_too:
        _write(last_good(path), raw)
    if not keep_places:
        places_file(path).unlink(missing_ok=True)


def keep_place(path, data, key, pos):
    """Where a video is, kept while it plays (every 15 s): a small file of its own rather than the whole settings; folded
    into them at their next save (or at the next start). Gives the settings with it."""
    kept = {k: v for k, v in _places(path).items() if k != key}
    _write(places_file(path), json.dumps({**kept, key: pos}).encode('utf-8'), sync=False)
    return with_place(data, key, pos)
