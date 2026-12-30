"""Twitch and Kick: what Steam's browser cannot ask for itself.

Twitch's playlists (usher, playlist hosts) answer 403 to a page whose origin is not twitch.tv, and Kick's API refuses
the page altogether; the relay (relay.py) asks for them from the plugin's process. Nothing here needs an account: Twitch
is read the way its own website reads it without a login, Kick through its public API.
"""
import json
import re
import time
import urllib.parse
import urllib.request

TWITCH_CLIENT = 'kimne78kx3ncx6brgo4mv6wki5h1ko'   # the client of twitch.tv's own website, used without a login
UA = 'Mozilla/5.0 (X11; Linux x86_64) MediaDeck'
TIMEOUT = 15
_TOKEN_QUERY = ('query PlaybackAccessToken_Template($login: String!, $isLive: Boolean!, $vodID: ID!, $isVod: Boolean!, '
                '$playerType: String!) { streamPlaybackAccessToken(channelName: $login, params: {platform: "web", '
                'playerBackend: "mediaplayer", playerType: $playerType}) @include(if: $isLive) { value signature } '
                'videoPlaybackAccessToken(id: $vodID, params: {platform: "web", playerBackend: "mediaplayer", '
                'playerType: $playerType}) @include(if: $isVod) { value signature } }')
_CTX = None


def elapsed():
    """Seconds that pass while the console sleeps too, whatever is done to its clock: how old a kept address is (`time.monotonic`
    stops during the sleep on Linux: an address of the evening would look a few minutes old in the morning)."""
    return time.clock_gettime(time.CLOCK_BOOTTIME) if hasattr(time, 'CLOCK_BOOTTIME') else time.monotonic()


def _context():
    """Decky's bundled Python carries no root certificates of its own: the system's bundle is used."""
    global _CTX
    if _CTX is None:
        import os
        import ssl
        bundle = next((p for p in ('/etc/ssl/certs/ca-certificates.crt', '/etc/pki/tls/certs/ca-bundle.crt', '/etc/ssl/cert.pem')
                       if os.path.exists(p)), None)
        _CTX = ssl.create_default_context(cafile=bundle) if bundle else ssl.create_default_context()
    return _CTX


def urlopen(req, timeout=None):
    return urllib.request.urlopen(req, timeout=timeout, context=_context())


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


_DIRECT = None


def direct(req, timeout=None):
    """As ``urlopen``, a redirection raised (HTTPError 3xx) instead of followed: the relay looks at where it leads first."""
    global _DIRECT
    if _DIRECT is None:
        _DIRECT = urllib.request.build_opener(urllib.request.HTTPSHandler(context=_context()), _NoRedirect)
    return _DIRECT.open(req, timeout=timeout)


ALLOWED = ('.ttvnw.net', '.twitch.tv', '.live-video.net', '.kick.com')


def allowed(url):
    """Only Twitch's and Kick's media hosts go through the relay: it is not an open proxy."""
    try:
        parts = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    host = (parts.hostname or '').lower()
    return parts.scheme == 'https' and any(host.endswith(s) or host == s.lstrip('.') for s in ALLOWED)


# A past broadcast is not on Twitch's own hosts but on a CDN shared with everybody (« <name>.cloudfront.net »): its host says
# nothing. Only the folders the playlist of that very broadcast names are taken (relay.py allow_vod), and only addresses
# written plainly: https, no port, no account, no « .. », nothing encoded, so that the folder read here is the one served.
_VOD_ADDRESS = re.compile(r'https://([a-z0-9-]+\.cloudfront\.net)((?:/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)+)(?:\?[\x21\x22\x24-\x7e]*)?')


def vod_folder(url):
    """The folder (« https://host/a/b/ ») of a past broadcast's address on Twitch's CDN; '' for any other address and for a
    file at the root of its host (its folder would be the whole host)."""
    m = _VOD_ADDRESS.fullmatch(str(url or ''))
    path = m.group(2).rpartition('/')[0] if m else ''
    return f'https://{m.group(1)}{path}/' if path else ''


def named(master, base):
    """Every address a master playlist names, absolute: its media playlists, and those of its audio or subtitle tracks."""
    out = []
    for line in master.splitlines():
        line = line.strip()
        uri = re.search(r'URI="([^"]*)"', line) if line.startswith('#') else None
        if uri or (line and not line.startswith('#')):
            out.append(urllib.parse.urljoin(base, uri.group(1) if uri else line))
    return out


def _open(url, data=None, headers=None, opener=None):
    req = urllib.request.Request(url, data=data, headers={'User-Agent': UA, **(headers or {})})
    return (opener or urlopen)(req, timeout=TIMEOUT)


def gql(payload, opener=None):
    with _open('https://gql.twitch.tv/gql', json.dumps(payload).encode(), {'Client-Id': TWITCH_CLIENT}, opener) as r:
        return json.load(r)


# Twitch stitches its ads into the playlist of the player that asks, and not into every player's at the same moment.
# A live stream is asked as the embedded player (the website's always opens on a 30-second ad); when an ad shows up
# all the same, relay.py takes the same segments from the pop-out player, then from the autoplay preview (360p only,
# for the length of the ad). Their sequence numbers are the same. A past broadcast keeps the website's player.
LIVE_PLAYERS = ('embed', 'popout', 'autoplay')


def twitch_playlist_url(kind, name, opener=None, player=None):
    """The master playlist of a live channel (``kind`` 'live', ``name`` its login) or of a past broadcast ('vod', id)."""
    live = kind == 'live'
    player = player or (LIVE_PLAYERS[0] if live else 'site')
    data = gql({'operationName': 'PlaybackAccessToken_Template', 'query': _TOKEN_QUERY,
                'variables': {'isLive': live, 'login': name if live else '', 'isVod': not live,
                              'vodID': '' if live else name, 'playerType': player}}, opener)
    token = (data.get('data') or {}).get('streamPlaybackAccessToken' if live else 'videoPlaybackAccessToken')
    if not token:
        raise LookupError('hors ligne' if live else 'rediffusion introuvable')
    # A live stream takes sig/token; a past broadcast nauthsig/nauth (usher answers 403 otherwise).
    names = ('sig', 'token') if live else ('nauthsig', 'nauth')
    query = urllib.parse.urlencode({'allow_source': 'true', 'allow_audio_only': 'true', 'fast_bread': 'true',
                                    names[0]: token['signature'], names[1]: token['value']})
    path = f'api/channel/hls/{urllib.parse.quote(name)}.m3u8' if live else f'vod/{urllib.parse.quote(name)}.m3u8'
    return f'https://usher.ttvnw.net/{path}?{query}'


def kick_live(language='fr', after='', opener=None, category=0):
    # Kick answers « Invalid request » without the sort order (StreamLane sends the same three parameters).
    q = urllib.parse.urlencode({k: v for k, v in (('limit', 24), ('sort', 'viewer_count_desc'), ('language', language), ('after', after),
                                                  ('category_id', int(category or 0))) if v})
    with _open(f'https://web.kick.com/api/v1/livestreams?{q}', opener=opener) as r:
        return json.load(r)


def kick_channel(slug, opener=None):
    with _open(f'https://kick.com/api/v2/channels/{urllib.parse.quote(slug)}', opener=opener) as r:
        return json.load(r)


def variants(master):
    """A master playlist's media playlists by their video group (« chunked », « 720p60 »…), to find the same picture
    in another player's playlist."""
    out, group = {}, ''
    for line in master.splitlines():
        if line.startswith('#EXT-X-STREAM-INF'):
            m = re.search(r'VIDEO="([^"]*)"', line)
            group = m.group(1) if m else line.partition('RESOLUTION=')[2].split(',')[0]
        elif line and not line.startswith('#') and group:
            out[group], group = line.strip(), ''
    return out


_SEGMENT_TAGS = ('#EXTINF', '#EXT-X-PROGRAM-DATE-TIME', '#EXT-X-DATERANGE', '#EXT-X-DISCONTINUITY', '#EXT-X-BYTERANGE', '#EXT-X-GAP')


def closest(groups, group):
    """The same picture in another player's playlist, or its best one (the autoplay preview only has 360p)."""
    if group in groups:
        return groups[group]
    height = lambda g: 10 ** 6 if g == 'chunked' else int(re.match(r'\d*', g).group() or 0)
    video = [g for g in groups if g != 'audio_only']
    return groups[max(video, key=height)] if video else None


def _segments(text):
    """The playlist cut into its head and its segments, each segment with the tags that come before it."""
    head, segs, cur, started = [], [], [], False
    for line in text.splitlines():
        if not line.strip():
            continue
        if line.split(':', 1)[0] in _SEGMENT_TAGS or (started and line.startswith('#')):
            started = True
            cur.append(line)
        elif not line.startswith('#'):
            if started:
                cur.append(line)
                segs.append(cur)
                cur = []
            else:
                head.append(line)
        else:
            head.append(line)
    return head, segs, cur


def _is_ad(seg):
    info = next((l for l in seg if l.startswith('#EXTINF')), '')
    title = info.partition(',')[2].strip()
    return bool(title) and not title.startswith('live')


def has_ads(text):
    """Twitch marks the ad it stitched in (a « twitch-stitched-ad » range, segments titled by the ad network instead
    of « live »)."""
    if 'twitch-stitched-ad' in text or 'X-TV-TWITCH-AD' in text:
        return True
    return any(_is_ad(s) for s in _segments(text)[1])


def strip_ads(text):
    """The playlist without its ad segments, or None when only ads are left. The sequence number moves on by the ads
    removed at the start, so the player keeps its place."""
    head, segs, tail = _segments(text)
    keep = [s for s in segs if not _is_ad(s)]
    if not keep:
        return None
    lead = next(i for i, s in enumerate(segs) if not _is_ad(s))
    out = []
    for line in head:
        if line.startswith('#EXT-X-MEDIA-SEQUENCE:') and lead:
            line = f'#EXT-X-MEDIA-SEQUENCE:{int(line.split(":", 1)[1]) + lead}'
        if line.startswith('#EXT-X-DATERANGE') and ('stitched-ad' in line or 'X-TV-TWITCH-AD' in line):
            continue
        out.append(line)
    for seg in keep:
        out.extend(l for l in seg if not (l.startswith('#EXT-X-DATERANGE') and ('stitched-ad' in l or 'X-TV-TWITCH-AD' in l)))
    out.extend(l for l in tail if not l.startswith('#EXT-X-TWITCH-PREFETCH'))
    return '\n'.join(out) + '\n'


def rewrite_playlist(text, base, relay):
    """Every address of an HLS playlist, absolute or relative, made to go through ``relay(url)``."""
    out = []
    for line in text.splitlines():
        stripped = line.strip()
        if stripped and not stripped.startswith('#'):
            out.append(relay(urllib.parse.urljoin(base, stripped)))
        elif 'URI="' in line:
            head, _, rest = line.partition('URI="')
            uri, _, tail = rest.partition('"')
            out.append(f'{head}URI="{relay(urllib.parse.urljoin(base, uri))}"{tail}')
        else:
            out.append(line)
    return '\n'.join(out) + '\n'


def kick_video(vid, opener=None):
    """Cast: a Kick video (``kick.com/<chaîne>/videos/<uuid>``) — its playlist, title, channel and picture. LookupError when
    Kick gives no playlist for it."""
    if not re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', vid or ''):
        raise ValueError('id')
    with _open(f'https://kick.com/api/v1/video/{vid}', opener=opener) as r:
        d = json.load(r) or {}
    source = d.get('source') or ''
    if not allowed(source):
        raise LookupError('no source')
    stream = d.get('livestream') or {}
    channel = (stream.get('channel') or {}) if isinstance(stream, dict) else {}
    return {'source': source, 'title': (stream.get('session_title') if isinstance(stream, dict) else '') or '',
            'channel': ((channel.get('user') or {}).get('username') if isinstance(channel.get('user'), dict) else '') or channel.get('slug') or '',
            'thumb': (stream.get('thumbnail') or '') if isinstance(stream, dict) and isinstance(stream.get('thumbnail'), str) else ''}


def kick_profile(slug, opener=None):
    """A Kick channel as its page shows it: name, picture, banner, bio, followers, the live stream if any."""
    d = kick_channel(slug, opener)
    user, stream = d.get('user') or {}, d.get('livestream') or {}
    return {'slug': d.get('slug') or slug, 'name': user.get('username') or slug, 'avatar': user.get('profile_pic') or '',
            'banner': (d.get('banner_image') or {}).get('url') if isinstance(d.get('banner_image'), dict) else (d.get('banner_image') or ''),
            'bio': user.get('bio') or '', 'followers': d.get('followers_count') or 0, 'verified': bool(d.get('verified')),
            'live': {'title': stream.get('session_title') or '', 'viewers': stream.get('viewer_count') or 0,
                     'category': ((stream.get('categories') or [{}])[0] or {}).get('name', ''),
                     'thumb': (stream.get('thumbnail') or {}).get('url', '') if isinstance(stream.get('thumbnail'), dict) else ''} if stream else None}


def kick_categories(opener=None):
    """Kick's categories, the most watched first, with their banner."""
    with _open('https://kick.com/api/v1/subcategories?limit=30', opener=opener) as r:
        rows = (json.load(r) or {}).get('data') or []
    return [{'id': c.get('id'), 'name': c.get('name') or '', 'viewers': c.get('viewers') or 0,
             'banner': (c.get('banner') or {}).get('url', '') if isinstance(c.get('banner'), dict) else (c.get('banner') or '')}
            for c in rows if isinstance(c, dict) and c.get('id')]

