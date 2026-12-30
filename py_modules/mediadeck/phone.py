"""Typing on the phone: a page on the local network, opened from a QR code, for what is long to type with a controller
(a server address, a user name, a password, an application id).

It lives only while a connection is being made: one address with a one-time key, ten minutes at most, closed after the
form is sent. Ten seconds to read a request, 4 KiB of form at most, nothing written to any log. What is typed goes to
the callback given at start (a login), never to disk as such; the page then says how the login went.

The phone portal: while the page lives, it is listed on ConsoleDeck's remote page too, the one address of
the phone (`portal(entry)`, phoneportal.py): a phone already paired there opens it without scanning this QR code.
"""
import html
import secrets
import socket
import subprocess
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import phone_look
from .i18n import french, tr

LIFETIME_S = 600
MAX_FORM = 4096
KINDS = ('piped', 'jellyfin', 'twitch', 'invidious', 'updates')


def forms(kind):
    """(title, [(field, label, input type)]) of a page, in the interface's language."""
    user, password = ('user', tr('Utilisateur', 'User'), 'text'), ('password', tr('Mot de passe', 'Password'), 'password')
    return {
        'piped': (tr('Compte Piped', 'Piped account'), [('api', tr('Instance (adresse de l’API)', 'Instance (API address)'), 'url'), user, password]),
        'jellyfin': ('Jellyfin', [('server', tr('Serveur (https://…)', 'Server (https://…)'), 'url'), user, password]),
        'twitch': (tr('Application Twitch', 'Twitch application'), [('client_id', tr('Client ID de l’application (dev.twitch.tv)', 'Your application’s Client ID (dev.twitch.tv)'), 'text')]),
        'invidious': (tr('Compte Invidious', 'Invidious account'), []),
        # Where MediaDeck takes its updates from (Gitea or GitHub), pasted whole
        'updates': (tr('Dépôt des mises à jour', 'Update repository'), [('url', tr('Adresse du dépôt (https://serveur/compte/dépôt)', 'Repository address (https://server/owner/repository)'), 'url')]),   # no form: the instance's own authorisation page, which sends the token back here
    }[kind]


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


def page(title, body):
    """The form's page, in the colours of MediaDeck's look on the console (phone_look.py)."""
    c = phone_look.colours()
    return (f'<!doctype html><html lang="{"fr" if french() else "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            f'<meta name="theme-color" content="{c["ink"]}">'
            f'<title>MediaDeck</title><style>:root{{color-scheme:dark}}body{{font-family:system-ui,sans-serif;background:{c["ink"]};color:{c["text"]};margin:0;padding:24px;max-width:520px}}'
            f'h1{{font-size:22px}}label{{display:block;margin:14px 0 4px;color:{c["dim"]}}}input{{width:100%;box-sizing:border-box;padding:12px;font-size:17px;'
            f'border-radius:8px;border:1px solid {c["line"]};background:{c["raised"]};color:{c["text"]}}}button{{margin-top:20px;width:100%;padding:14px;font-size:17px;'
            f'border:0;border-radius:8px;background:{c["accent"]};color:{c["onAccent"]};font-weight:700}}p{{color:{c["dim"]};line-height:1.4}}</style></head>'
            f'<body><h1>MediaDeck · {html.escape(title)}</h1>{body}</body></html>').encode()


def firewall(run=subprocess.run):
    """The firewall running on this console ('firewalld' on Bazzite and Fedora, 'ufw' on some CachyOS), else ''.
    It may stop the phone from reaching the page: the page then says which port to allow."""
    for name in ('firewalld', 'ufw'):
        try:
            r = run(['systemctl', 'is-active', name], capture_output=True, text=True, timeout=5)
            if (r.stdout or '').strip() == 'active':
                return name
        except (OSError, subprocess.SubprocessError):
            continue
    return ''


class PhoneEntry:
    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.server = None
        self.key = ''
        self.kind = ''
        self.until = 0.0
        self.state = {'state': 'idle', 'message': ''}
        self.callback = None
        self.prefill = {}
        self.portal = None          # portal(entry | None): MediaDeck's entry on the phone portal (phoneportal.Board)

    def start(self, kind, callback, prefill=None):
        """Opens the page for ``kind`` ('piped', 'jellyfin', 'twitch'); ``callback(fields) -> (ok, message)`` does the login."""
        self.stop()
        if kind not in KINDS:
            raise ValueError(kind)
        self.kind, self.callback, self.prefill = kind, callback, dict(prefill or {})
        self.key = secrets.token_urlsafe(12)
        self.until = self.clock() + LIFETIME_S
        self.state = {'state': 'waiting', 'message': ''}
        owner = self

        class Handler(_Handler):
            entry = owner
        self.server = ThreadingHTTPServer(('0.0.0.0', 0), Handler)
        self.server.daemon_threads = True
        threading.Thread(target=self._serve, args=(self.server,), name='mediadeck-phone', daemon=True).start()
        self._to_portal({'name': forms(kind)[0], 'hint': {'fr': 'Saisie au téléphone', 'en': 'Typing on the phone'}, 'icon': 'keyboard',
                         'port': self.server.server_address[1], 'path': f'/{self.key}', 'expires': time.time() + LIFETIME_S,
                         'waiting': True})
        return {'url': f'http://{lan_address()}:{self.server.server_address[1]}/{self.key}', 'expires_in': LIFETIME_S,
                'firewall': firewall(), 'port': self.server.server_address[1]}

    def _serve(self, server):
        server.timeout = 2
        while self.server is server and self.clock() < self.until:
            server.handle_request()
        if self.server is server:
            if self.state['state'] == 'waiting':
                self.state = {'state': 'expired', 'message': tr('La page a expiré.', 'The page has expired.')}
            self.stop()

    def stop(self):
        server, self.server = self.server, None
        if server is not None:
            self._to_portal(None)
            try:
                server.server_close()
            except OSError:
                pass

    def _to_portal(self, entry):
        if self.portal is not None:
            try:
                self.portal(entry)
            except Exception:       # noqa: BLE001 — the portal is a convenience: the page works without it
                pass

    def status(self):
        return dict(self.state, kind=self.kind)


class _Handler(BaseHTTPRequestHandler):
    entry = None
    timeout = 10

    def log_message(self, *args):
        pass

    def _send(self, code, body):
        self.send_response(code)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.end_headers()
        self.wfile.write(body)

    def _mine(self, suffix=''):
        e = self.entry
        return e.server is not None and secrets.compare_digest(self.path.split('?')[0].strip('/'), e.key + suffix)

    def _invidious_back(self):
        """The instance sends the browser back here with ?token=…: handed to the login callback, never shown."""
        e = self.entry
        token = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query).get('token', [''])[0]
        e.state = {'state': 'working', 'message': ''}
        try:
            ok, message = e.callback({'token': token})
        except Exception as exc:
            ok, message = False, tr('Échec', 'Failed') + f' ({type(exc).__name__})'
        e.state = {'state': 'done' if ok else 'error', 'message': message}
        if ok:
            e.until = 0
        self._send(200, page(tr('C’est fait', 'Done') if ok else tr('Échec', 'Failed'), f'<p>{html.escape(message)}</p><p>{tr("Cette page peut être fermée.", "You can close this page.")}</p>'))

    def do_GET(self):
        if self.entry.kind == 'invidious' and self._mine('/cb'):
            return self._invidious_back()
        if not self._mine():
            return self._send(404, page(tr('Lien expiré', 'Link expired'), '<p>' + tr('Ce lien n’est plus valable : la connexion est à relancer depuis la console.', 'This link is no longer valid: start the sign-in again from the console.') + '</p>'))
        e = self.entry
        title, fields = forms(e.kind)
        rows = ''.join(f'<label for="{n}">{html.escape(label)}</label><input id="{n}" name="{n}" type="{kind}" '
                       f'value="{html.escape(e.prefill.get(n, "") if kind != "password" else "")}" autocomplete="off" autocapitalize="off" spellcheck="false">'
                       for n, label, kind in fields)
        if e.kind == 'invidious':
            go = html.escape(e.prefill.get('authorize', ''))
            return self._send(200, page(title, '<p>' + tr('L’instance va demander d’autoriser MediaDeck (abonnements, fil, listes de lecture), '
                                                      'après connexion si besoin ; elle renverra ensuite le jeton à la console.',
                                                      'Your instance will ask you to allow MediaDeck (subscriptions, feed, playlists), '
                                                      'after signing in if needed; it then sends the token back to the console.') + '</p>'
                                        f'<p><a href="{go}"><button type="button">{tr("Autoriser sur mon instance", "Allow on my instance")}</button></a></p>'))
        hint = (tr('<p>Créez une application sur <b>dev.twitch.tv</b> › Console › Applications : type « Public », adresse de redirection '
                   '<b>http://localhost</b>, puis collez ici son Client ID. Il ne sert qu’à cette console.</p>',
                   '<p>Create an application on <b>dev.twitch.tv</b> › Console › Applications: “Public” type, redirect address '
                   '<b>http://localhost</b>, then paste its Client ID here. It only serves your console.</p>') if e.kind == 'twitch' else
                tr('<p>Collez l’adresse du dépôt Gitea ou GitHub d’où MediaDeck prend ses mises à jour. Aucun mot de passe.</p>',
                   '<p>Paste the address of the Gitea or GitHub repository MediaDeck takes its updates from. No password.</p>') if e.kind == 'updates' else
                tr('<p>Le mot de passe sert à se connecter une fois ; il n’est pas gardé.</p>', '<p>The password is used to sign in once; it is not kept.</p>'))
        self._send(200, page(title, f'{hint}<form method="post">{rows}<button type="submit">{tr("Valider", "Confirm")}</button></form>'))

    def do_POST(self):
        if not self._mine():
            return self._send(404, page(tr('Lien expiré', 'Link expired'), '<p>' + tr('Ce lien n’est plus valable.', 'This link is no longer valid.') + '</p>'))
        e = self.entry
        length = int(self.headers.get('Content-Length') or 0)
        if not 0 < length <= MAX_FORM:
            return self._send(413, page(tr('Trop long', 'Too long'), '<p>' + tr('Formulaire refusé.', 'Form refused.') + '</p>'))
        fields = {k: v[0] for k, v in urllib.parse.parse_qs(self.rfile.read(length).decode('utf-8', 'replace')).items()}
        e.state = {'state': 'working', 'message': ''}
        try:
            ok, message = e.callback({k: fields.get(k, '').strip() for k, _, _ in forms(e.kind)[1]})
        except Exception as exc:   # a login that fails says so on both screens
            ok, message = False, tr('Échec', 'Failed') + f' ({type(exc).__name__})'
        e.state = {'state': 'done' if ok else 'error', 'message': message}
        if ok:
            e.until = 0     # one use: the page closes
        self._send(200, page(tr('C’est fait', 'Done') if ok else tr('Échec', 'Failed'), f'<p>{html.escape(message)}</p>'
                             + ('<p>' + (tr('Cette page peut être fermée.', 'You can close this page.') if ok else tr('Rechargez la page pour réessayer.', 'Reload the page to try again.')) + '</p>')))
