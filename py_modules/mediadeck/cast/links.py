"""A link sent to the console, turned into what MediaDeck already plays — or refused with a clear message.

Recognised: YouTube (youtube.com, m.youtube.com, music.youtube.com, youtu.be, youtube-nocookie.com: videos, shorts, lives,
embeds, a start time, a playlist), the pages of a Piped or Invidious instance (``/watch?v=…``, ``/shorts/…``,
``/embed/…``), Twitch (a channel, live; a past broadcast ``/videos/…``), Kick (a channel, live; a video) and an item of the
Jellyfin server set in MediaDeck. Anything else is refused. Pure functions: nothing here touches the network.

A request is a small dict: {'service', 'kind', 'id', 'start' (seconds), 'list' (YouTube), 'label'}; ``queue_id`` and
``from_queue_id`` write it as one string for the play queue (src/castRules.ts reads the same form).
"""
import re
import urllib.parse

from ..i18n import tr

MAX_LINK = 2048
YT_ID = re.compile(r'^[A-Za-z0-9_-]{11}$')
YT_LIST = re.compile(r'^[A-Za-z0-9_-]{2,64}$')
YT_HOSTS = ('youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com',
            'www.youtube-nocookie.com', 'youtu.be', 'www.youtu.be')
TWITCH_HOSTS = ('twitch.tv', 'www.twitch.tv', 'm.twitch.tv', 'go.twitch.tv', 'player.twitch.tv')
KICK_HOSTS = ('kick.com', 'www.kick.com', 'm.kick.com')
TWITCH_LOGIN = re.compile(r'^[A-Za-z0-9_]{2,25}$')
KICK_SLUG = re.compile(r'^[A-Za-z0-9_-]{2,40}$')
UUID = re.compile(r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
JF_ID = re.compile(r'(?<![0-9a-fA-F])([0-9a-fA-F]{32}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?![0-9a-fA-F])')
# Twitch's and Kick's own pages, never a channel of that name
TWITCH_PAGES = {'directory', 'videos', 'settings', 'p', 'search', 'downloads', 'jobs', 'turbo', 'subscriptions', 'inventory',
                'wallet', 'friends', 'messages', 'login', 'signup', 'store', 'prime', 'drops', 'products', 'broadcast', 'moderator',
                'popout', 'embed', 'clips', 'clip', 'collections', 'u', 'user', 'team', 'activate', 'legal', 'privacy'}
KICK_PAGES = {'categories', 'category', 'browse', 'following', 'search', 'video', 'videos', 'clips', 'clip', 'dashboard',
              'settings', 'login', 'signup', 'terms-of-service', 'privacy-policy', 'community-guidelines', 'popout', 'embed', 'api'}
URL_IN_TEXT = re.compile(r'(?:https?://|\b(?:www\.|m\.)?(?:youtube\.com|youtu\.be|music\.youtube\.com|twitch\.tv|kick\.com)/)[^\s<>"\']+', re.I)


class LinkError(ValueError):
    """A link that is not played, with the sentence that says why (in the interface's language)."""


def _unsupported():
    return LinkError(tr('Lien non reconnu : YouTube, Twitch, Kick, une instance Piped ou Invidious, ou le serveur Jellyfin.',
                        'Link not recognized: YouTube, Twitch, Kick, a Piped or Invidious instance, or your Jellyfin server.'))


def find_link(*texts):
    """The first link found in what a phone shared (« Titre https://youtu.be/… » from the YouTube app, « Regarde … sur Twitch
    https://… »): a bare link, or one inside a sentence."""
    for text in texts:
        text = str(text or '').strip()[:4 * MAX_LINK]
        if not text:
            continue
        m = URL_IN_TEXT.search(text)
        if m:
            link = m.group(0).rstrip('.,;:!?)]}»')
            return link if '://' in link else 'https://' + link
    return ''


def seconds(value):
    """A start time as YouTube writes it: « 90 », « 90s », « 1m30s », « 1h2m3s », « 01:30 »; 0 when unreadable."""
    value = str(value or '').strip().lower()
    if not value or len(value) > 16:
        return 0
    if value.isdigit():
        return int(value)
    if re.fullmatch(r'\d+(:\d{1,2}){1,2}', value):
        total = 0
        for part in value.split(':'):
            total = total * 60 + int(part)
        return total
    m = re.fullmatch(r'(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?', value)
    if not m or not any(m.groups()):
        return 0
    h, mi, s = (int(x or 0) for x in m.groups())
    return h * 3600 + mi * 60 + s


def _split(link):
    link = str(link or '').strip()
    if not link or len(link) > MAX_LINK or any(c in link for c in '\r\n\t\0 '):
        raise _unsupported()
    if '://' not in link:
        link = 'https://' + link
    try:
        parts = urllib.parse.urlsplit(link)
        port = parts.port
    except ValueError:
        raise _unsupported() from None
    if parts.scheme not in ('http', 'https') or not parts.hostname or parts.username or parts.password:
        raise _unsupported()
    return parts, port


def _youtube_video(vid, query, fragment=''):
    if not YT_ID.match(vid or ''):
        raise LinkError(tr('Ce lien YouTube ne désigne pas de vidéo.', 'This YouTube link names no video.'))
    q = urllib.parse.parse_qs(query)
    start = seconds((q.get('t') or q.get('start') or q.get('time_continue') or [''])[0])
    if not start and fragment.startswith('t='):
        start = seconds(fragment[2:])
    out = {'service': 'youtube', 'kind': 'video', 'id': vid, 'start': start, 'label': 'YouTube'}
    lst = (q.get('list') or [''])[0]
    if YT_LIST.match(lst) and not lst.startswith('RD'):      # « RD… »: YouTube's endless mixes, not a list to play through
        out['list'] = lst
    return out


def _youtube(parts):
    path = [p for p in parts.path.split('/') if p]
    host = parts.hostname.lower()
    if host.endswith('youtu.be'):
        return _youtube_video(path[0] if path else '', parts.query, parts.fragment)
    if path[:1] == ['watch']:
        return _youtube_video((urllib.parse.parse_qs(parts.query).get('v') or [''])[0], parts.query, parts.fragment)
    if len(path) >= 2 and path[0] in ('shorts', 'live', 'embed', 'v', 'e'):
        return _youtube_video(path[1], parts.query, parts.fragment)
    if path[:1] == ['playlist']:
        lst = (urllib.parse.parse_qs(parts.query).get('list') or [''])[0]
        if YT_LIST.match(lst):
            return {'service': 'youtube', 'kind': 'playlist', 'id': lst, 'start': 0, 'label': 'YouTube'}
    if path and (path[0].startswith('@') or path[0] in ('channel', 'c', 'user')):
        raise LinkError(tr('Une chaîne YouTube ne se lit pas : partage une de ses vidéos.', 'A YouTube channel cannot be played: share one of its videos.'))
    raise LinkError(tr('Ce lien YouTube ne désigne pas de vidéo.', 'This YouTube link names no video.'))


def _instance(parts):
    """A page of a Piped or Invidious instance (any host): the video it shows, or None when it is not such a page."""
    path = [p for p in parts.path.split('/') if p]
    q = urllib.parse.parse_qs(parts.query)
    vid = ''
    if path[:1] == ['watch']:
        vid = (q.get('v') or [''])[0]
    elif len(path) == 2 and path[0] in ('shorts', 'embed', 'live', 'v'):
        vid = path[1]
    if not YT_ID.match(vid or ''):
        return None
    r = _youtube_video(vid, parts.query, parts.fragment)
    r['label'] = tr('YouTube (instance)', 'YouTube (instance)')
    return r


def _twitch(parts):
    path = [p for p in parts.path.split('/') if p]
    if parts.hostname.lower() == 'player.twitch.tv':
        q = urllib.parse.parse_qs(parts.query)
        if (q.get('video') or [''])[0].lstrip('v').isdigit():
            return {'service': 'twitch', 'kind': 'vod', 'id': q['video'][0].lstrip('v'), 'start': seconds((q.get('t') or [''])[0]), 'label': 'Twitch'}
        path = [(q.get('channel') or [''])[0]]
    if len(path) >= 2 and path[0] == 'videos' and path[1].isdigit():
        return {'service': 'twitch', 'kind': 'vod', 'id': path[1], 'start': seconds((urllib.parse.parse_qs(parts.query).get('t') or [''])[0]), 'label': 'Twitch'}
    if len(path) >= 3 and path[1] in ('video', 'v', 'videos') and path[2].isdigit():
        return {'service': 'twitch', 'kind': 'vod', 'id': path[2], 'start': 0, 'label': 'Twitch'}
    if len(path) >= 2 and path[1] in ('clip', 'clips'):
        raise LinkError(tr('Les clips Twitch ne se lisent pas encore : partage la chaîne ou la rediffusion.', 'Twitch clips cannot be played yet: share the channel or the past broadcast.'))
    if path and path[0].lower() not in TWITCH_PAGES and TWITCH_LOGIN.match(path[0]):
        return {'service': 'twitch', 'kind': 'live', 'id': path[0].lower(), 'start': 0, 'label': 'Twitch'}
    raise LinkError(tr('Ce lien Twitch ne désigne ni une chaîne ni une rediffusion.', 'This Twitch link names neither a channel nor a past broadcast.'))


def _kick(parts):
    path = [p for p in parts.path.split('/') if p]
    if 'clip' in urllib.parse.parse_qs(parts.query) or (len(path) >= 2 and path[1] in ('clip', 'clips')):
        raise LinkError(tr('Les clips Kick ne se lisent pas : partage la chaîne.', 'Kick clips cannot be played: share the channel.'))
    if len(path) >= 2 and path[0] == 'video' and UUID.match(path[1]):
        return {'service': 'kick', 'kind': 'video', 'id': path[1].lower(), 'start': 0, 'label': 'Kick'}
    if len(path) >= 3 and path[1] == 'videos' and UUID.match(path[2]) and KICK_SLUG.match(path[0]):
        return {'service': 'kick', 'kind': 'video', 'id': path[2].lower(), 'channel': path[0].lower(), 'start': 0, 'label': 'Kick'}
    if path and path[0].lower() not in KICK_PAGES and KICK_SLUG.match(path[0]):
        return {'service': 'kick', 'kind': 'live', 'id': path[0].lower(), 'start': 0, 'label': 'Kick'}
    raise LinkError(tr('Ce lien Kick ne désigne ni une chaîne ni une vidéo.', 'This Kick link names neither a channel nor a video.'))


def _origin(parts, port):
    default = 443 if parts.scheme == 'https' else 80
    return parts.scheme, parts.hostname.lower(), port or default


def _jellyfin(parts, port, server):
    """An item of the Jellyfin server set in MediaDeck (its web pages ``/web/#/details?id=…`` or an address ``/Items/<id>``);
    None when the link is not on that server."""
    try:
        sp = urllib.parse.urlsplit(server)
        if _origin(parts, port) != _origin(sp, sp.port):
            return None
    except (ValueError, AttributeError):
        return None
    base = sp.path.rstrip('/')
    if base and not parts.path.startswith(base + '/') and parts.path != base:
        return None
    frag_q = urllib.parse.parse_qs(parts.fragment.split('?', 1)[1]) if '?' in parts.fragment else {}
    q = urllib.parse.parse_qs(parts.query)
    for candidate in ((frag_q.get('id') or [''])[0], (q.get('id') or [''])[0], (q.get('ItemId') or q.get('itemId') or [''])[0]):
        if candidate and JF_ID.fullmatch(candidate):
            return {'service': 'jellyfin', 'kind': 'item', 'id': candidate.replace('-', '').lower(), 'start': 0, 'label': 'Jellyfin'}
    m = re.search(r'/(?:Items|Videos|Audio)/([^/]+)', parts.path, re.I)
    if m and JF_ID.fullmatch(m.group(1)):
        return {'service': 'jellyfin', 'kind': 'item', 'id': m.group(1).replace('-', '').lower(), 'start': 0, 'label': 'Jellyfin'}
    raise LinkError(tr('Ce lien Jellyfin ne désigne pas un film, un épisode ou un morceau.', 'This Jellyfin link names no film, episode or track.'))


def _looks_jellyfin(parts):
    return '/web/' in parts.path.lower() and ('details' in parts.fragment.lower() or 'id=' in parts.fragment.lower())


def convert(link, jellyfin_server=''):
    """The request for ``link``; raises LinkError (with its message) when MediaDeck does not play it."""
    parts, port = _split(link)
    host = parts.hostname.lower()
    if host in YT_HOSTS:
        return _youtube(parts)
    if host in TWITCH_HOSTS:
        return _twitch(parts)
    if host == 'clips.twitch.tv':
        raise LinkError(tr('Les clips Twitch ne se lisent pas encore : partage la chaîne ou la rediffusion.', 'Twitch clips cannot be played yet: share the channel or the past broadcast.'))
    if host in KICK_HOSTS:
        return _kick(parts)
    if jellyfin_server:
        r = _jellyfin(parts, port, jellyfin_server)
        if r:
            return r
    if _looks_jellyfin(parts):
        raise LinkError(tr('Ce lien vient d’un autre serveur Jellyfin que celui de la console.', 'This link comes from another Jellyfin server than the console’s.'))
    r = _instance(parts)
    if r:
        return r
    raise _unsupported()


def media_url(link):
    """A media address a UPnP control point hands over (http or https, no credentials, bounded): returned as it is, or
    LinkError."""
    parts, _ = _split(link)
    if parts.scheme not in ('http', 'https'):
        raise _unsupported()
    return urllib.parse.urlunsplit(parts)


def queue_id(req):
    """The play queue's id for a request: a YouTube video keeps its own id (as the rest of MediaDeck), anything else is
    ``cast:<service>:<kind>:<id>``."""
    if req.get('service') == 'youtube' and req.get('kind') == 'video':
        return req['id']
    return f"cast:{req.get('service')}:{req.get('kind')}:{req.get('id')}"


def from_queue_id(text):
    parts = str(text or '').split(':', 3)
    if len(parts) == 4 and parts[0] == 'cast':
        return {'service': parts[1], 'kind': parts[2], 'id': parts[3], 'start': 0}
    if YT_ID.match(str(text or '')):
        return {'service': 'youtube', 'kind': 'video', 'id': text, 'start': 0}
    return None


__all__ = ['LinkError', 'convert', 'find_link', 'from_queue_id', 'media_url', 'queue_id', 'seconds']
