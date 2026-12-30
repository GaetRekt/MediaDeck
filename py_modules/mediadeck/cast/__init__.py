"""Sending to the console (« cast ») from the phone's apps, by four receivers, each behind its own setting:

- « Envoyer à la console » (send.py, `cast_send`, on): a page on the local network where a link is pasted or shared;
- Jellyfin (jellyfin.py, `cast_jellyfin`, on when an account is connected): the console among the devices of « Lire sur »;
- YouTube (lounge.py, `cast_youtube`, off): « Associer à la TV » with a code, for the official app;
- DLNA / UPnP (dlna.py, `cast_dlna`, off): a MediaRenderer for BubbleUPnP and the like.

Google Cast (the Chromecast button) is not among them: a Cast receiver must be an application registered and certified by
Google, and the apps only list devices that answer its authenticated protocol. Nothing here tries to pass for one.

Whatever a receiver gets becomes a request handed to the interface (event ``mediadeck_cast``: request, mode) or a command
for what plays (``mediadeck_cast_control``); the interface builds the stream with MediaDeck's own playback and says how it
went (``cast_done``), and while a cast plays what it plays (``cast_state``), told back to the receiver that started it.
Nothing listens when a receiver is off; during a game, nothing listens either unless « Accepter le cast pendant un jeu »
(`cast_in_game`, on) — then what is sent goes over the game as picture in picture, as anything started during a game.
The phone's ports (« Envoyer à la console » 8796, DLNA 8797 and SSDP) answer only the subnets of the console's
wired and Wi-Fi interfaces, never a VPN's, while « Réseau local seulement » (`cast_lan_only`, on) says so (net.peer_ok).
The phone portal: while « Envoyer à la console » listens, it is listed on ConsoleDeck's remote page, the
one address of the phone (phoneportal.py), with its pairing code in the link's fragment, as in its own QR code.
"""
import asyncio
import secrets
import time
import uuid

from . import dlna, jellyfin, links, lounge, net, send
from ..i18n import tr

MAX_REQUESTS = 32


class Cast:
    """``settings()`` the current settings; ``store(patch)`` (async) saves a patch; ``emit(event, *args)`` (async) tells the
    interface; ``relay`` the local relay (a DLNA media address is played through it)."""

    def __init__(self, settings, store, emit, relay, version, name=net.console_name, ssl_context=None, firewall=lambda: '',
                 portal=None):
        """`portal` MediaDeck's entries of the phone portal (phoneportal.Board), or None."""
        self.settings, self.store, self.emit, self.relay, self.version, self.name = settings, store, emit, relay, version, name
        self.firewall = firewall
        self.portal = portal
        self.in_game = False
        self.requests = {}
        self.errors = {}
        s = settings()
        self.pairing = net.Pairing(kept=s.get('cast_phones') or {}, on_change=self._phones_changed, on_code=self._to_portal)
        self.send = send.SendServer(self.hand_send, self.result, self._jf_server, self.pairing, name, peer_ok=self.peer_ok)
        self.jellyfin = jellyfin.JellyfinCast(lambda: self.settings().get('jellyfin') or {}, self.deliver, version, name, ssl_context=ssl_context)
        self.jf_account = ('', '')
        self.youtube = lounge.Lounge(s.get('cast_lounge') or {}, self._lounge_saved, self.deliver, name)
        udn = s.get('cast_dlna_uuid') or ''
        if not udn:
            udn = str(uuid.uuid4())
            self._later(self.store({'cast_dlna_uuid': udn}))
        self.dlna = dlna.Renderer(udn, self.deliver, name, version, self._jf_server, peer_ok=self.peer_ok)
        self.lock = asyncio.Lock()

    # ---- persistence -----------------------------------------------------------------------------------------------
    @staticmethod
    def _later(coro):
        try:
            asyncio.get_running_loop().create_task(coro)
        except RuntimeError:
            coro.close()

    def _phones_changed(self, kept):
        self._later(self.store({'cast_phones': kept}))

    def _lounge_saved(self, saved):
        self._later(self.store({'cast_lounge': saved}))

    def _to_portal(self):
        """« Envoyer à la console » on the phone portal while it listens, its code in the fragment (never sent to the network)."""
        if self.portal is None:
            return
        entry = None
        if self.send.running():
            entry = {'name': {'fr': 'Envoyer une vidéo', 'en': 'Send a video'},
                     'hint': {'fr': 'Un lien YouTube, Twitch, Kick ou Jellyfin', 'en': 'A YouTube, Twitch, Kick or Jellyfin link'},
                     'icon': 'cast', 'port': self.send.lan.port, 'path': f'/#{self.pairing.code}'}
        self.portal.set('send', entry)

    def peer_ok(self, address):
        """Who may reach the phone's ports: the local network, and with « Réseau local seulement » only a wired or Wi-Fi one."""
        return net.peer_ok(address, bool(self.settings().get('cast_lan_only', True)))

    def _jf_server(self):
        jf = self.settings().get('jellyfin') or {}
        return jf.get('server', '') if jf.get('token') else ''

    # ---- requests to the interface ---------------------------------------------------------------------------------
    def allowed(self):
        return not (self.in_game and not self.settings().get('cast_in_game', True))

    async def deliver(self, what, payload, mode):
        """A receiver's request ('play') or command ('control'); returns the request's id ('' when refused)."""
        if not self.allowed():
            return ''
        if what == 'play':
            return await self.hand(payload, mode)
        await self.emit('mediadeck_cast_control', payload)
        return ''

    async def hand_send(self, req, mode):
        return await self.deliver('play', req, mode)

    async def hand(self, req, mode):
        rid = secrets.token_hex(6)
        req = dict(req, castId=rid)
        if req.get('service') == 'url':     # a DLNA media address: through the local relay (127.0.0.1), as Steam's page needs
            await asyncio.to_thread(self.relay.start)
            self.relay.allow_cast(req['id'])
            req['manifest'] = self.relay.relay_url(req['id'])
        self.requests[rid] = {'state': 'waiting', 'message': '', 'origin': req.get('origin', ''), 'at': time.monotonic()}
        while len(self.requests) > MAX_REQUESTS:
            del self.requests[next(iter(self.requests))]
        await self.emit('mediadeck_cast', req, mode if mode in ('now', 'next', 'queue') else 'now')
        return rid

    def result(self, rid):
        r = self.requests.get(str(rid or ''))
        if not r:
            return {'state': 'error', 'message': tr('Demande inconnue.', 'Unknown request.')}
        return {'state': r['state'], 'message': r['message']}

    def done(self, rid, ok, message=''):
        r = self.requests.get(str(rid or ''))
        if r:
            r['state'], r['message'] = ('done' if ok else 'error'), str(message or '')[:300]
        return bool(r)

    async def state(self, cast_id, state):
        """What the console plays, from the interface (only while a cast plays, and once None when it stops)."""
        cast_id = str(cast_id or '')
        if self.youtube.running():
            try:
                await self.youtube.report(cast_id, state)
            except (OSError, ValueError):
                pass
        if self.dlna.running():
            await self.dlna.report(cast_id, state)

    async def next(self, cast_id):
        """The video after the one a YouTube remote started (its list), as a request with its own id; None otherwise."""
        if not (self.youtube.running() and cast_id and cast_id == self.youtube.cast_id):
            return None
        req = self.youtube.next_request(1)
        if not req:
            return None
        rid = secrets.token_hex(6)
        self.requests[rid] = {'state': 'waiting', 'message': '', 'origin': 'lounge', 'at': time.monotonic()}
        self.youtube.cast_id = rid
        try:
            await self.youtube.send([self.youtube._now_playing(lounge.STATES['loading'], 0), self.youtube._nav()])
        except (OSError, ValueError):
            pass
        return dict(req, castId=rid)

    # ---- the receivers, as the settings say --------------------------------------------------------------------------
    async def apply(self):
        async with self.lock:
            s = self.settings()
            ok = self.allowed()
            jf = s.get('jellyfin') or {}
            await self._one('send', ok and s.get('cast_send', True), lambda: self.send.start(send.DEFAULT_PORT), self.send.stop, self.send.running)
            account = (jf.get('server') or '', jf.get('token') or '')
            want_jf = ok and s.get('cast_jellyfin', True) and all(account)
            if self.jellyfin.running() and (not want_jf or account != self.jf_account):
                await self.jellyfin.stop()
            if want_jf and not self.jellyfin.running():
                self.jf_account = account
                self.jellyfin.start()
            want_yt = ok and s.get('cast_youtube', False)
            if self.youtube.running() and not want_yt:
                await self.youtube.stop()
            elif want_yt and not self.youtube.running():
                self.youtube.start()
            await self._one('dlna', ok and s.get('cast_dlna', False), lambda: self.dlna.start(dlna.DEFAULT_PORT), self.dlna.stop, self.dlna.running)
            if not s.get('cast_send', True) and self.pairing.tokens:
                self.pairing.forget()             # turned off: every phone forgotten, as ConsoleDeck's remote does
            self._to_portal()

    async def _one(self, key, want, start, stop, running):
        if want and not running():
            try:
                await start()
                self.errors.pop(key, None)
            except OSError as exc:
                self.errors[key] = 'port' if getattr(exc, 'errno', 0) in (98, 48, 10048) else type(exc).__name__
        elif not want and running():
            await stop()
            self.errors.pop(key, None)

    async def game(self, running):
        self.in_game = bool(running)
        await self.apply()

    def stop_now(self):
        """The plugin's stop, without one await — Decky 3.3.1's listener spins without yielding once its socket is closed: every receiver stopped, nothing awaited."""
        self.cut_now()
        try:
            self._to_portal()
        except Exception:  # noqa: BLE001 — the portal is a convenience
            pass

    def cut_now(self):
        """The receivers stopped in the event loop's thread, where their tasks, connections and listening sockets
        belong (asyncio's objects are not for other threads): cancels and closes only, nothing that can wait. The phone
        portal (a lock and a file) is not touched here: the plugin's stop clears it in a bounded thread."""
        for stop in (self.send.stop_now, self.jellyfin.stop_now, self.youtube.stop_now, self.dlna.stop_now):
            try:
                stop()
            except Exception:  # noqa: BLE001 — one receiver that fails never keeps the others listening
                pass

    async def stop(self):
        async with self.lock:
            await self.send.stop()
            self._to_portal()
            await self.jellyfin.stop()
            await self.youtube.stop()
            await self.dlna.stop()

    def forget_phones(self):
        self.pairing.forget()

    async def youtube_code(self):
        if not self.youtube.running():
            return ''
        try:
            return await self.youtube.pairing_code(time.monotonic())
        except (OSError, ValueError):
            return ''

    def status(self):
        s = self.settings()
        jf = s.get('jellyfin') or {}
        address = net.lan_address()
        paused = not self.allowed()
        return {
            'name': self.name(), 'label': jellyfin.device_label(self.name()), 'in_game': self.in_game, 'paused': paused, 'firewall': self.firewall(),
            'lan_only': bool(s.get('cast_lan_only', True)), 'lan': [str(n) for n in (net.LAN.get() or [])],
            'send': {'on': bool(s.get('cast_send', True)), **self.send.info(address), 'error': self.errors.get('send', '')},
            'jellyfin': {'on': bool(s.get('cast_jellyfin', True)), 'account': bool(jf.get('token')), **self.jellyfin.state},
            'youtube': {'on': bool(s.get('cast_youtube', False)), **self.youtube.state, 'remotes': self.youtube.remotes,
                        'code': self.youtube.code['code'] if self.youtube.code['until'] > time.monotonic() else ''},
            'dlna': {'on': bool(s.get('cast_dlna', False)), 'running': self.dlna.running(), 'port': self.dlna.lan.port if self.dlna.running() else 0,
                     'error': self.errors.get('dlna', '')},
        }


__all__ = ['Cast', 'links']
