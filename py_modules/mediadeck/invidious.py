"""The Invidious account, from the backend: its token (granted on the instance's own authorisation page, opened from
the console's QR) never leaves the plugin's settings file."""
import json
import urllib.error
import urllib.parse
import urllib.request

from . import live

from .i18n import tr

SCOPES = ':feed,:subscriptions*,:playlists*'


def authorize_url(api, callback):
    return f"{api.rstrip('/')}/authorize_token?" + urllib.parse.urlencode({'scopes': SCOPES, 'callback_url': callback})


def _call(api, path, token, method='GET', opener=None):
    req = urllib.request.Request(api.rstrip('/') + path, method=method,
                                 headers={'Accept': 'application/json', 'User-Agent': live.UA, 'Authorization': f'Bearer {token}'})
    try:
        with (opener or live.urlopen)(req, timeout=live.TIMEOUT) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            raise PermissionError(tr('Session Invidious refusée : le compte est à reconnecter.', 'Invidious session refused: sign in again.')) from exc
        raise


def subscriptions(api, token, opener=None):
    return [{'id': s.get('authorId'), 'name': s.get('author') or '', 'avatar': ''} for s in _call(api, '/api/v1/auth/subscriptions', token, opener=opener) or []
            if isinstance(s, dict) and s.get('authorId')]


def feed(api, token, opener=None):
    r = _call(api, '/api/v1/auth/feed?max_results=60', token, opener=opener) or {}
    return (r.get('notifications') or []) + (r.get('videos') or [])


def playlists(api, token, opener=None):
    return _call(api, '/api/v1/auth/playlists', token, opener=opener) or []


def subscribe(api, token, channel, on, opener=None):
    _call(api, f'/api/v1/auth/subscriptions/{urllib.parse.quote(channel)}', token, 'POST' if on else 'DELETE', opener)
    return True
