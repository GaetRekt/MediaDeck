"""Signing in without typing much: Jellyfin (password or Quick Connect) and Twitch (device code, like a TV).

Jellyfin's Quick Connect shows a six-digit code on the console, approved in any Jellyfin app already signed in. Twitch's
device flow shows a code and twitch.tv/activate; it needs an application id the user declares once (dev.twitch.tv,
public client), since Twitch gives none to such tools. Sessions are kept by the backend only.
"""
import json
import urllib.error
import urllib.parse
import urllib.request

from . import live

from .i18n import tr

TWITCH_SCOPES = 'user:read:follows'


def _json(url, data=None, headers=None, form=False, opener=None):
    body = None
    h = {'Accept': 'application/json', 'User-Agent': live.UA, **(headers or {})}
    if data is not None:
        body = urllib.parse.urlencode(data).encode() if form else json.dumps(data).encode()
        h['Content-Type'] = 'application/x-www-form-urlencoded' if form else 'application/json'
    req = urllib.request.Request(url, data=body, headers=h, method='POST' if data is not None else 'GET')
    with (opener or live.urlopen)(req, timeout=live.TIMEOUT) as r:
        raw = r.read()
        return json.loads(raw) if raw else {}


def server_url(value):
    value = str(value or '').strip().rstrip('/')
    if value and '://' not in value:
        value = 'https://' + value
    return value if value.startswith(('https://', 'http://')) else ''


# ---- Jellyfin ---------------------------------------------------------------------------------------------------------
# `device`: the console's own identity (cast/jellyfin.py device_to_sign_in), the same from the code to the session it gives,
# and kept with that session.
def jellyfin_auth(version, device):
    # cast: the device's name is the one Jellyfin's « Lire sur » shows (« MediaDeck · <the console's name> »), URL-encoded
    from .cast import jellyfin as jf_cast, net
    return jf_cast.auth(version, net.console_name(), device_id=device)


def jellyfin_login(server, user, password, version, device, opener=None):
    r = _json(f'{server}/Users/AuthenticateByName', {'Username': user, 'Pw': password},
              {'Authorization': jellyfin_auth(version, device)}, opener=opener)
    return {'server': server, 'user_id': r['User']['Id'], 'user_name': r['User']['Name'], 'token': r['AccessToken'], 'device': device}


def jellyfin_quick_start(server, version, device, opener=None):
    """Quick Connect: a code to approve in a signed-in Jellyfin app. Raises LookupError when the server has it off."""
    try:
        r = _json(f'{server}/QuickConnect/Initiate', {}, {'Authorization': jellyfin_auth(version, device)}, opener=opener)
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403, 404):
            raise LookupError(tr('Quick Connect est désactivé sur ce serveur (Tableau de bord › Général).', 'Quick Connect is off on this server (Dashboard › General).')) from exc
        raise
    return {'code': r['Code'], 'secret': r['Secret']}


def jellyfin_quick_poll(server, secret, version, device, opener=None):
    """None while waiting; the session once approved."""
    r = _json(f'{server}/QuickConnect/Connect?secret={urllib.parse.quote(secret)}', headers={'Authorization': jellyfin_auth(version, device)}, opener=opener)
    if not r.get('Authenticated'):
        return None
    a = _json(f'{server}/Users/AuthenticateWithQuickConnect', {'Secret': secret}, {'Authorization': jellyfin_auth(version, device)}, opener=opener)
    return {'server': server, 'user_id': a['User']['Id'], 'user_name': a['User']['Name'], 'token': a['AccessToken'], 'device': device}


# ---- Twitch -----------------------------------------------------------------------------------------------------------
def twitch_device_start(client_id, opener=None):
    r = _json('https://id.twitch.tv/oauth2/device', {'client_id': client_id, 'scopes': TWITCH_SCOPES}, form=True, opener=opener)
    return {'device_code': r['device_code'], 'user_code': r['user_code'], 'uri': r['verification_uri'],
            'interval': int(r.get('interval') or 5), 'expires_in': int(r.get('expires_in') or 1800)}


def twitch_device_poll(client_id, device_code, opener=None):
    """None while the code waits for approval; the tokens once approved. Raises LookupError when Twitch says it expired or was
    refused (400, 401); its own trouble (a 503) is an OSError, the code is still good."""
    try:
        r = _json('https://id.twitch.tv/oauth2/token', {'client_id': client_id, 'scopes': TWITCH_SCOPES, 'device_code': device_code,
                  'grant_type': 'urn:ietf:params:oauth:grant-type:device_code'}, form=True, opener=opener)
    except urllib.error.HTTPError as exc:
        try:
            message = json.loads(exc.read() or b'{}').get('message', '')
        except ValueError:
            message = ''
        if exc.code == 400 and message in ('authorization_pending', 'slow_down'):
            return None
        if exc.code not in (400, 401):
            raise
        raise LookupError(tr('Code expiré ou refusé : recommence.', 'Code expired or refused: start again.')) from exc
    if not r.get('access_token'):
        raise ValueError('no token in the answer')
    return {'token': r['access_token'], 'refresh': r.get('refresh_token', '')}


def twitch_refresh(client_id, refresh, opener=None):
    r = _json('https://id.twitch.tv/oauth2/token', {'client_id': client_id, 'grant_type': 'refresh_token', 'refresh_token': refresh},
              form=True, opener=opener)
    return {'token': r['access_token'], 'refresh': r.get('refresh_token', refresh)}


def helix(path, client_id, token, opener=None):
    return _json(f'https://api.twitch.tv/helix/{path}', headers={'Client-Id': client_id, 'Authorization': f'Bearer {token}'}, opener=opener)


def twitch_me(client_id, token, opener=None):
    u = (helix('users', client_id, token, opener).get('data') or [{}])[0]
    return {'id': u.get('id', ''), 'login': u.get('login', ''), 'name': u.get('display_name', '')}


def twitch_followed_live(client_id, token, user_id, opener=None):
    rows = helix(f'streams/followed?user_id={urllib.parse.quote(user_id)}&first=100', client_id, token, opener).get('data') or []
    return [{'login': s.get('user_login'), 'name': s.get('user_name'), 'title': s.get('title'), 'game': s.get('game_name'),
             'viewers': s.get('viewer_count'), 'thumb': (s.get('thumbnail_url') or '').replace('{width}', '440').replace('{height}', '248')}
            for s in rows]
