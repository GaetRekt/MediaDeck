"""The Piped account, from the backend: Piped refuses Steam's browser for its POST and authenticated calls (CORS), and
this way the session token never leaves the plugin's settings file (readable by its owner only)."""
import json
import urllib.error
import urllib.request

from . import live

from .i18n import tr

FEED_BATCH, FEED_MAX = 100, 300


def _call(api, path, body=None, token='', opener=None):
    headers = {'Accept': 'application/json', 'User-Agent': live.UA}
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers['Content-Type'] = 'application/json'
    if token:
        headers['Authorization'] = token
        headers['Cache-Control'] = 'no-store'
    req = urllib.request.Request(api.rstrip('/') + '/' + path.lstrip('/'), data=data, headers=headers,
                                 method='POST' if body is not None else 'GET')
    try:
        with (opener or live.urlopen)(req, timeout=live.TIMEOUT) as r:
            return json.load(r)
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            raise PermissionError(tr('Session Piped refusée : le compte est à reconnecter.', 'Piped session refused: sign in again.')) from exc
        raise


def login(api, username, password, opener=None):
    token = (_call(api, 'login', {'username': username, 'password': password}, opener=opener) or {}).get('token')
    if not token:
        raise PermissionError(tr('Identifiants Piped refusés.', 'Piped credentials refused.'))
    return token


def channel_id(url):
    return (url or '').rstrip('/').split('/')[-1]


def subscriptions(api, token, opener=None):
    rows = _call(api, 'subscriptions', token=token, opener=opener) or []
    return [{'id': channel_id(s.get('url')), 'name': s.get('name') or '', 'avatar': s.get('avatar') or ''}
            for s in rows if isinstance(s, dict) and s.get('url')]


def feed(api, ids, opener=None):
    """The latest videos of these channels, newest first: Piped's feed rebuilt from channel ids (no session in a URL)."""
    seen, videos = set(), []
    for start in range(0, len(ids), FEED_BATCH):
        batch = [i for i in ids[start:start + FEED_BATCH] if i]
        if not batch:
            continue
        for video in _call(api, 'feed/unauthenticated', batch, opener=opener) or []:
            if isinstance(video, dict) and video.get('url') not in seen:
                seen.add(video.get('url'))
                videos.append(video)
    videos.sort(key=lambda v: v.get('uploaded') or 0, reverse=True)
    return videos[:FEED_MAX]


def playlists(api, token, opener=None):
    rows = _call(api, 'user/playlists', token=token, opener=opener) or []
    return [{'id': p.get('id'), 'name': p.get('name') or '', 'thumbnail': p.get('thumbnail') or '', 'videos': p.get('videos') or 0}
            for p in rows if isinstance(p, dict) and p.get('id')]


def subscribe(api, token, channel, on, opener=None):
    _call(api, 'subscribe' if on else 'unsubscribe', {'channelId': channel}, token=token, opener=opener)
    return True
