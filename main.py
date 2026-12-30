"""MediaDeck — Decky backend: the settings, and the local relay for Twitch and Kick. Nothing runs while nothing plays."""
import asyncio
import json
import urllib.error
import os
import sys
from pathlib import Path
from threading import Lock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'py_modules'))

import decky  # noqa: E402

# The self-update first (standard library only, shared with ConsoleDeck and NovaHome): a release whose own
# modules are broken still starts this much, and is rolled back or offered back (see selfupdate.py).
from mediadeck.selfupdate import SelfUpdateRpc, SelfUpdater  # noqa: E402

try:
    from mediadeck import __version__, accounts, awake, duck, i18n, invidious, jfdiscover, live, mpris, piped, settings, ytlocal  # noqa: E402
    from mediadeck.i18n import tr  # noqa: E402
    from mediadeck.phone import PhoneEntry  # noqa: E402
    from mediadeck import phoneportal  # noqa: E402  (the phone portal: MediaDeck's pages listed on ConsoleDeck's remote page)
    from mediadeck import phone_look  # noqa: E402  (the colours of the pages for the phone: the look of the console)
    from mediadeck import stopping  # noqa: E402  (the stop, bounded under Decky's five seconds)
    from mediadeck.relay import Relay  # noqa: E402
    from mediadeck import cast as castmod  # noqa: E402
    from mediadeck.phone import firewall  # noqa: E402
    BROKEN = ''
except Exception as _exc:  # noqa: BLE001 — told to the updater, which puts the previous version back
    BROKEN = f'{type(_exc).__name__}: {_exc}'

# The default source of the updates: MediaDeck's public repository.
UPDATES = {'provider': 'github', 'server': '', 'owner': 'GaetRekt', 'repo': 'MediaDeck'}


async def _emit(payload):
    await decky.emit('selfupdate', payload)


class Plugin(SelfUpdateRpc):
    stop_begun = False                    # everything is let go once, by _unload or on SIGTERM (_let_go)
    twitch_lock = None                    # one renewal of the Twitch session at a time (_twitch_renew)

    async def _main(self):
        self.updater = SelfUpdater.for_plugin(decky, 'MediaDeck', UPDATES, required=('py_modules/mediadeck/selfupdate.py',))
        # Plugin._start(self): the same call whether Decky gives an instance or the class itself
        if await self.updater.start_plugin(lambda: Plugin._start(self), BROKEN, emit=_emit):
            # Decky's SIGTERM heard here rather than in the event loop, which may no longer run by then (stopping.py)
            stopping.on_sigterm(lambda: Plugin._stopped_by_signal(self), lambda: self.stop_begun, decky.logger.info)

    async def _start(self):
        i18n.set_language(i18n.from_registry(decky.DECKY_USER_HOME))
        self.path = Path(decky.DECKY_PLUGIN_SETTINGS_DIR) / 'settings.json'
        try:
            self.settings, said = settings.open_file(self.path)
            self.settings_read = True
        except OSError as exc:         # there, and not readable now: read again before anything is written (_base)
            self.settings, self.settings_read, said = settings.defaults(), False, f'settings not readable now ({exc}): nothing is written over them'
        if said:
            decky.logger.warning(said)
        self.settings_lock = Lock()
        self.stop_begun = False
        self.relay = Relay(block_ads=lambda: self.settings.get('twitch_ads', True))
        self.yt = ytlocal.YouTubeLocal(ytlocal.Tools(Path(decky.DECKY_PLUGIN_RUNTIME_DIR) / 'ytlocal'))   # YouTube without an instance
        self.phone = PhoneEntry()
        # the phone portal: MediaDeck's pages for the phone, listed on ConsoleDeck's remote page (phoneportal.py)
        self.portal = phoneportal.Board(decky.DECKY_USER_HOME, 'mediadeck', 'MediaDeck')
        self.phone.portal = lambda entry: self.portal.set('phone', entry)
        # « in use » while something plays (ConsoleDeck never restarts over it); the screen saver too, released
        # at the pause (awake.py); the volume lowered while the game is loud (duck.py, off by default)
        self.awake = awake.KeepAwake('MediaDeck')
        self.duck = duck.Ducker(lambda db: decky.emit('mediadeck_duck', db))
        self.watchdog = None
        # MediaDeck on the session bus as an MPRIS2 player, only while something plays (mpris.py)
        self.loop = asyncio.get_running_loop()
        self.mpris = mpris.Mpris(self._mpris_command)
        self.flow = {'kind': '', 'state': 'idle', 'message': ''}   # Quick Connect or Twitch device code under way
        self.flow_task = None
        self.twitch_lock = asyncio.Lock()
        # The Quick Connect codes asked and not given yet (their numbers); flow_stop gives them up too, so that B
        # pressed before the code came never leaves five minutes of polls behind
        self._qc_asked = set()
        self._qc_serial = 0
        self._jf_found = {}   # Key → address of the Jellyfin servers found on this network (never sent to the page)
        # cast: the receivers of « Envoyer à la console », Jellyfin, YouTube and DLNA (cast/), each behind its setting
        self.cast = castmod.Cast(lambda: self.settings, self._store_quiet, decky.emit, self.relay, __version__,
                                 ssl_context=live._context(), firewall=firewall, portal=self.portal)
        await self.cast.apply()
        decky.logger.info(f'MediaDeck {__version__} started')

    async def _unload(self):
        report = Plugin._let_go(self, watch=3.0, on_late=lambda where: decky.logger.warning('stop still running after 3 s, waiting in:\n' + where))
        if report is None:
            return                     # it never started, or it is stopped already
        line = stopping.summary(report)
        if line:
            decky.logger.info(line)
        stopping.watch_exit(1.0, decky.logger.warning)   # what still holds the process, if anything, after the stop

    def _stopped_by_signal(self):
        """The stop on SIGTERM, in a thread of its own (stopping.on_sigterm): the process leaves right after without waiting for
        its threads, so a setting being written is waited for first. Nothing is written in the log here (the code interrupted
        may hold it): the line for it is returned."""
        def written():
            with self.settings_lock:
                pass
        report = Plugin._let_go(self, budget=2.3, first=[('settings', written, 'thread', 0.8)])
        return stopping.summary(report) if report else ''

    def _let_go(self, budget=None, first=(), watch=None, on_late=None):
        """Everything MediaDeck holds let go, once; the report of stopping.stop_now, None when there is nothing to do."""
        if getattr(self, 'updater', None):
            self.updater.stop()
        if not hasattr(self, 'relay') or self.stop_begun:
            return None
        self.stop_begun = True
        # Decky kills a plugin still alive 5 s after the stop request, and once it has closed the plugin's socket its
        # listener spins without giving the event loop back (stopping.py): the stop awaits nothing. Each step is timed and
        # bounded, the essential ones first; a slow stop is told in the log.
        # Only cancels and closes of asyncio's own objects run in the event loop's thread (they cannot wait, and
        # asyncio's objects are not for other threads). Everything that can wait — a lock, a file, a server's sockets, a
        # process — runs in a daemon thread given its own limit: the limits add up to 3.2 s, under the budget of 3.5 s.
        steps = [
            *first,
            ('flow', lambda: self.flow_task and self.flow_task.cancel(), 'sync'),
            ('watchdog', lambda: self.watchdog and self.watchdog.cancel(), 'sync'),
            ('cast', self.cast.cut_now, 'sync') if hasattr(self, 'cast') else None,   # cast: nothing listens once the plugin goes
            ('duck', self.duck.cut_now, 'sync'),
            ('portal', self.portal.close, 'thread', 0.5) if hasattr(self, 'portal') else None,   # nothing left on the phone portal
            ('duck-process', self.duck.kill_cut, 'thread', 0.3),   # the measure's process does not outlive the plugin
            ('awake', self.awake.release, 'thread', 0.8),  # Nothing kept awake once the plugin goes
            ('relay', self.relay.stop, 'thread', 0.4),
            ('phone', self.phone.stop, 'thread', 0.4),
            ('mpris', self.mpris.stop, 'thread', 0.8),     # The name left on the bus
        ]
        return stopping.stop_now([x for x in steps if x], budget=budget, watch=watch, on_late=on_late)

    async def set_language(self, code):
        """The interface says which language Steam uses; the backend's messages and phone pages follow it."""
        return {'ok': True, 'lang': i18n.set_language(code)}

    async def set_phone_look(self, colours):
        """The interface says which colours MediaDeck draws with (Settings › Appearance, the place of the videos): the
        pages for the phone (typing, « Envoyer à la console ») and their icon wear them. Anything not a colour is refused."""
        return {'ok': phone_look.set_colours(colours)}

    async def trial_mark_left(self):
        """The interface found a test mark (MediaDeckTrial) still set when the plugin loaded, and took it
        away; said here so that the journal keeps it."""
        decky.logger.warning('trial mark MediaDeckTrial was still set when the plugin loaded: taken away')
        return {'ok': True}

    async def trial_mark_expired(self):
        """A test playback mark (MediaDeckTrial) outlived its bounded time (30 min, or the expiry it gave) and the
        interface took it away; said here so that the journal keeps it."""
        decky.logger.warning('trial mark MediaDeckTrial was over its time: taken away')
        return {'ok': True}

    async def get_settings(self):
        return {'ok': True, 'settings': settings.public(self.settings), 'version': __version__,
                'device': castmod.jellyfin.device_label(castmod.net.console_name())}   # cast: the name Jellyfin shows

    async def save_settings(self, patch):
        patch = {k: v for k, v in (patch or {}).items() if k not in ('piped_token', 'piped_user', 'twitch', 'cast_phones', 'cast_lounge', 'cast_dlna_uuid')}
        await self._store(patch)
        if not self.settings.get('mpris', True) and self.mpris.alive:
            await asyncio.to_thread(self.mpris.stop)   # Turned off, the name goes at once
        return {'ok': True, 'settings': settings.public(self.settings)}

    async def keep_place(self, key, position=None, leaving=False):
        """Where a video is while it plays (every 15 s), or None when nothing is kept of it any more. Only that is
        written, and nobody is told: the interface has it already. ``leaving``: folded into the settings, on the disk."""
        key = str(key or '')[:settings.RESUME_KEY]
        if not key:
            return {'ok': False}
        at = int(position) if isinstance(position, (int, float)) and not isinstance(position, bool) and position >= 0 else None
        await asyncio.to_thread(self._keep_place_now, key, at, bool(leaving))
        return {'ok': True}

    def _keep_place_now(self, key, at, leaving):
        with self.settings_lock:
            base = self._base()
            if leaving:
                updated = settings.with_place(base, key, at)
                settings.save(self.path, updated)
            else:
                updated = settings.keep_place(self.path, base, key, at)
            self.settings = updated

    def _base(self):
        """The settings a change starts from. Not readable when the plugin started: read again first (what they hold is
        never written over); still not: OSError, nothing is written."""
        if not getattr(self, 'settings_read', True):
            self.settings, _ = settings.open_file(self.path)
            self.settings_read = True
        return self.settings

    async def _store(self, patch):
        before = self._cast_part()
        await self._store_quiet(patch)
        # cast: a receiver turned on or off, a Jellyfin account connected or gone (or one that could not start, tried again)
        if getattr(self, 'cast', None) and (self.cast.errors or self._cast_part() != before):
            await self.cast.apply()

    def _cast_part(self):
        return {k: v for k, v in self.settings.items() if k == 'jellyfin' or k.startswith('cast_')}

    async def _store_quiet(self, patch):
        await asyncio.to_thread(self._save_now, patch)

    async def _piped(self, fn, *args):
        api, token = self.settings['piped_api'], self.settings['piped_token']
        if not api:
            return {'ok': False, 'error': tr('Aucune instance Piped : elle se règle dans Paramètres › Sources.', 'No Piped instance: set it in Settings › Sources.')}
        try:
            return {'ok': True, 'data': await asyncio.to_thread(fn, api, token, *args) if token or fn is piped.feed else None}
        except PermissionError as exc:
            return {'ok': False, 'error': str(exc), 'session': False}
        except (OSError, ValueError) as exc:
            return {'ok': False, 'error': tr('Piped ne répond pas', 'Piped does not answer') + f' ({type(exc).__name__})'}

    async def piped_subscriptions(self):
        return await self._piped(piped.subscriptions)

    async def piped_playlists(self):
        return await self._piped(piped.playlists)

    async def piped_subscribe(self, channel, on):
        return await self._piped(piped.subscribe, str(channel or ''), bool(on))

    async def piped_feed(self, ids):
        api = self.settings['piped_api']
        try:
            return {'ok': True, 'data': await asyncio.to_thread(piped.feed, api, [str(i) for i in (ids or [])][:1000])}
        except (OSError, ValueError) as exc:
            return {'ok': False, 'error': tr('Piped ne répond pas', 'Piped does not answer') + f' ({type(exc).__name__})'}

    # ---- signing in from the phone (QR) or the controller ------------------------------------------------------------
    def _save_now(self, patch):
        # Both controller RPCs and the phone's login thread can change settings.
        with self.settings_lock:
            before = self._base()
            updated = settings.merge(before, patch)
            settings.save(self.path, updated, copy_too=settings.forgotten(before, updated))
            self.settings = updated

    def _phone_login(self, kind, f):
        """Runs in the phone page's thread: the login itself, then the settings."""
        if kind == 'piped':
            api = settings._url(f.get('api')) or self.settings['piped_api']
            if not api:
                return False, tr('Il faut l’adresse de l’API de l’instance.', 'Enter the address of the instance’s API.')
            try:
                token = piped.login(api, f.get('user', ''), f.get('password', ''))
            except PermissionError as exc:
                return False, str(exc)
            self._save_now({'piped_api': api, 'piped_user': f.get('user', ''), 'piped_token': token})
            return True, tr('Compte Piped relié à la console.', 'Piped account linked to the console.')
        if kind == 'jellyfin':
            server = accounts.server_url(f.get('server'))
            if not server:
                return False, tr('Adresse du serveur invalide.', 'Invalid server address.')
            try:
                self._save_now({'jellyfin': accounts.jellyfin_login(server, f.get('user', ''), f.get('password', ''), __version__,
                                                                       castmod.jellyfin.device_to_sign_in(self.settings['jellyfin']))})
            except OSError:
                return False, tr('Serveur injoignable ou identifiants refusés.', 'Server unreachable or credentials refused.')
            return True, tr('Jellyfin relié à la console.', 'Jellyfin linked to the console.')
        if kind == 'invidious':
            token = f.get('token', '')
            if not token.startswith('{'):
                return False, tr('Autorisation refusée ou incomplète.', 'Authorization refused or incomplete.')
            self._save_now({'invidious_token': token})
            return True, tr('Compte Invidious relié à la console.', 'Invidious account linked to the console.')
        if kind == 'twitch':
            cid = f.get('client_id', '')
            if not (8 <= len(cid) <= 64 and cid.isalnum()):
                return False, tr('Client ID invalide.', 'Invalid Client ID.')
            self._save_now({'twitch': {'client_id': cid}})
            return True, tr('Client ID enregistré : « Se connecter à Twitch » est maintenant possible sur la console.', 'Client ID saved: start “Sign in to Twitch” on the console.')
        if kind == 'updates':     # The repository of the updates, pasted whole on the phone
            r = self.updater.configure({'url': f.get('url', '')})
            if not r.get('ok'):
                return False, r['error']['fr' if i18n.french() else 'en']
            return True, tr('Dépôt des mises à jour enregistré : « Vérifier maintenant » sur la console.', 'Update repository saved: “Check now” on the console.')
        return False, tr('Inconnu', 'Unknown')

    async def phone_start(self, kind):
        # with no server saved, the phone's page starts from the one server found on this network (if only one answered)
        near = list(self._jf_found.values())
        server = self.settings['jellyfin']['server'] or (near[0] if len(near) == 1 else '')
        prefill = {'api': self.settings['piped_api'], 'server': server, 'url': self.updater.status()['page']}
        if kind == 'invidious' and not self.settings['invidious_api']:
            return {'ok': False, 'error': tr('Il faut d’abord l’adresse de l’instance Invidious.', 'Set the Invidious instance first.')}
        try:
            info = await asyncio.to_thread(self.phone.start, kind, lambda f: self._phone_login(kind, f), prefill)
            if kind == 'invidious':   # the instance sends the token back to the page's own address
                self.phone.prefill['authorize'] = invidious.authorize_url(self.settings['invidious_api'], info['url'] + '/cb')
        except (OSError, ValueError) as exc:
            return {'ok': False, 'error': tr('Page impossible à ouvrir', 'Could not open the page') + f' ({type(exc).__name__})'}
        return {'ok': True, **info}

    async def phone_status(self):
        await self.cast.apply()          # a Jellyfin account linked from the phone page: its session can be driven
        return {'ok': True, **self.phone.status(), 'settings': settings.public(self.settings)}

    async def phone_stop(self):
        self.phone.stop()
        return {'ok': True}

    async def account_logout(self, service):
        if service == 'jellyfin':
            await self._store({'jellyfin': {'server': self.settings['jellyfin']['server'], 'user_id': '', 'user_name': '', 'token': ''}})
        elif service == 'twitch':
            await self._store({'twitch': {'token': '', 'refresh': '', 'user_id': '', 'login': ''}})
        elif service == 'piped':
            await self._store({'piped_user': '', 'piped_token': ''})
        elif service == 'invidious':
            await self._store({'invidious_token': ''})
        return {'ok': True, 'settings': settings.public(self.settings)}

    async def accounts_forget(self):
        """« Oublier tous les comptes »: every session kept on the console, in one write (the last good copy too). A sign-in
        still under way (the phone's page, a code waiting) is given up first: it must not bring an account back."""
        self.phone.stop()
        self._qc_asked.clear()
        task, self.flow_task = self.flow_task, None
        if task is not None and not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        self.flow = {'kind': '', 'state': 'idle', 'message': ''}
        await self._store({'jellyfin': {'user_id': '', 'user_name': '', 'token': ''},
                           'twitch': {'token': '', 'refresh': '', 'user_id': '', 'login': ''},
                           'piped_user': '', 'piped_token': '', 'invidious_token': ''})
        return {'ok': True, 'settings': settings.public(self.settings)}

    def _start_flow(self, kind, coro):
        if self.flow_task:
            self.flow_task.cancel()
        self.flow = {'kind': kind, 'state': 'waiting', 'message': ''}

        async def told():
            try:
                await coro
            except Exception as exc:  # noqa: BLE001 — said on the page, which would wait for ever otherwise
                decky.logger.warning(f'sign-in to {kind} stopped: {type(exc).__name__}')
                self.flow = {'kind': kind, 'state': 'error', 'message': tr('La connexion n’a pas abouti : recommencer.', 'The sign-in did not go through: start again.')}
        self.flow_task = asyncio.get_event_loop().create_task(told())
        self.flow_task.add_done_callback(lambda _t: coro.close())   # cancelled before its first step: never left half made

    # The Jellyfin servers of the home network (UDP 7359, jfdiscover.py), asked by the sign-in
    # page of the Jellyfin tab. The page gets a name and a key; the address stays here, used by jellyfin_quick_found.
    async def jellyfin_discover(self):
        found = await asyncio.to_thread(jfdiscover.discover)
        saved = accounts.server_url(self.settings['jellyfin']['server'])
        self._jf_found = {}
        servers = []
        for i, r in enumerate(found):
            key = f'jf{i}'
            self._jf_found[key] = r['address']
            servers.append({'key': key, 'name': r['name'] or tr('Serveur Jellyfin', 'Jellyfin server'), 'saved': r['address'] == saved})
        return {'ok': True, 'servers': servers}

    async def jellyfin_quick_found(self, key):
        server = self._jf_found.get(str(key or ''))
        if not server:
            return {'ok': False, 'error': tr('Ce serveur ne répond plus : chercher à nouveau.', 'This server no longer answers: search again.')}
        return await self.jellyfin_quick_start(server)

    async def jellyfin_quick_start(self, server):
        server = accounts.server_url(server) or self.settings['jellyfin']['server']
        if not server:
            return {'ok': False, 'error': tr('Il faut d’abord l’adresse du serveur Jellyfin.', 'Enter the Jellyfin server’s address first.')}
        self._qc_serial += 1
        mine = self._qc_serial
        self._qc_asked.add(mine)
        device = castmod.jellyfin.device_to_sign_in(self.settings['jellyfin'])
        try:
            qc = await asyncio.to_thread(accounts.jellyfin_quick_start, server, __version__, device)
        except LookupError as exc:
            return {'ok': False, 'error': str(exc)}
        except OSError:
            return {'ok': False, 'error': tr('Serveur Jellyfin injoignable.', 'Jellyfin server unreachable.')}
        finally:
            given_up = mine not in self._qc_asked
            self._qc_asked.discard(mine)
        if given_up:
            # The page was left (B) while the server was asked for the code: nothing waits, nothing is polled
            return {'ok': False, 'cancelled': True}
        # The server saved is replaced only by the session Quick Connect gives (it carries its server). Given up, code
        # expired, another way chosen or the plugin stopped: the server saved before (a public address, say) stays as it was.

        async def wait():
            for _ in range(150):               # five minutes, every two seconds
                await asyncio.sleep(2)
                try:
                    session = await asyncio.to_thread(accounts.jellyfin_quick_poll, server, qc['secret'], __version__, device)
                except (OSError, ValueError):
                    continue
                if session:
                    # Validated — leaving the page no longer cuts it (flow_stop cuts only a code still waiting)
                    self.flow = {'kind': 'jellyfin', 'state': 'saving', 'message': ''}
                    await self._store({'jellyfin': session})
                    self.flow = {'kind': 'jellyfin', 'state': 'done', 'message': tr('Connecté', 'Signed in') + tr(' : ', ': ') + session['user_name']}
                    return
            self.flow = {'kind': 'jellyfin', 'state': 'expired', 'message': tr('Code expiré : recommence.', 'Code expired: start again.')}
        self._start_flow('jellyfin', wait())
        return {'ok': True, 'code': qc['code'], 'server': server}

    async def twitch_device_start(self):
        cid = self.settings['twitch']['client_id']
        if not cid:
            return {'ok': False, 'error': 'client_id', 'message': tr('Il faut d’abord le Client ID d’une application Twitch.', 'Your Twitch application’s Client ID is needed first.')}
        try:
            dev = await asyncio.to_thread(accounts.twitch_device_start, cid)
        except OSError:
            return {'ok': False, 'error': tr('Twitch refuse ce Client ID (application « Public » ?).', 'Twitch refuses this Client ID (a “Public” application?).')}

        async def wait():
            loops = dev['expires_in'] // max(1, dev['interval'])
            for _ in range(loops):
                await asyncio.sleep(dev['interval'])
                try:
                    got = await asyncio.to_thread(accounts.twitch_device_poll, cid, dev['device_code'])
                except LookupError as exc:
                    self.flow = {'kind': 'twitch', 'state': 'expired', 'message': str(exc)}
                    return
                except (OSError, ValueError):
                    continue
                if got:
                    # kept at once: Twitch gives it one time. Whose it is comes after, now or at the next look (twitch_followed)
                    await self._store({'twitch': {**got, 'user_id': '', 'login': ''}})
                    name = ''
                    for again in (2, 4, 0):
                        try:
                            me = await self._twitch_profile(self.settings['twitch'])
                            name = me['name'] or me['login']
                            break
                        except (OSError, ValueError):
                            await asyncio.sleep(again)
                    self.flow = {'kind': 'twitch', 'state': 'done', 'message': tr('Connecté', 'Signed in') + (tr(' : ', ': ') + name if name else '')}
                    return
            self.flow = {'kind': 'twitch', 'state': 'expired', 'message': tr('Code expiré : recommence.', 'Code expired: start again.')}
        self._start_flow('twitch', wait())
        return {'ok': True, 'code': dev['user_code'], 'uri': dev['uri']}

    async def flow_stop(self, kind):
        """The sign-in page is left — a Jellyfin Quick Connect code still waiting is given up at once: its polls end and
        the server saved stays as it was, even if the code is confirmed later in another app. A code already confirmed (being
        saved) or a flow of another kind is left alone. A code asked and not given yet is given up too (B pressed
        before the code came): when the server answers, no wait starts."""
        if str(kind or '') != 'jellyfin':
            return {'ok': True, 'stopped': False}
        # A code asked and not given yet (B before it came) is given up as well: its wait is never started
        asked = bool(self._qc_asked)
        self._qc_asked.clear()
        if self.flow.get('kind') != 'jellyfin' or self.flow.get('state') != 'waiting':
            return {'ok': True, 'stopped': asked}
        task, self.flow_task = self.flow_task, None
        if task is not None and not task.done():
            task.cancel()
        self.flow = {'kind': '', 'state': 'idle', 'message': ''}
        return {'ok': True, 'stopped': True}

    async def flow_status(self):
        return {'ok': True, **self.flow, 'settings': settings.public(self.settings)}

    async def _twitch_profile(self, tw):
        """Whose session `tw` is, asked of Twitch and kept with it, unless it was signed out meanwhile."""
        me = await asyncio.to_thread(accounts.twitch_me, tw['client_id'], tw['token'])
        if self.settings['twitch']['token'] == tw['token']:
            await self._store({'twitch': {'user_id': me['id'], 'login': me['name'] or me['login']}})
        return me

    async def _twitch_renew(self, tw):
        """The session after `tw`, whose token is over; None when it was signed out meanwhile. One at a time: a public
        application's renewal is good for one use, and the page, the notifications and the quick access menu may ask
        together. PermissionError when Twitch says the session is over; its own trouble stays an OSError."""
        self.twitch_lock = self.twitch_lock or asyncio.Lock()
        async with self.twitch_lock:
            if self.settings['twitch']['refresh'] == tw['refresh']:
                try:
                    renewed = await asyncio.to_thread(accounts.twitch_refresh, tw['client_id'], tw['refresh'])
                except urllib.error.HTTPError as exc:
                    if exc.code in (400, 401):
                        raise PermissionError('twitch') from exc
                    raise
                if self.settings['twitch']['refresh'] == tw['refresh']:
                    await self._store({'twitch': renewed})
            return self.settings['twitch'] if self.settings['twitch']['token'] else None

    async def twitch_followed(self):
        tw = self.settings['twitch']
        if not tw['token']:
            return {'ok': True, 'data': []}
        over = {'ok': False, 'error': tr('Session Twitch expirée : le compte est à reconnecter.', 'Twitch session expired: sign in again.')}
        try:
            for attempt in (0, 1):
                try:
                    user = tw['user_id'] or (await self._twitch_profile(tw))['id']   # it did not come at the sign-in
                    return {'ok': True, 'data': await asyncio.to_thread(accounts.twitch_followed_live, tw['client_id'], tw['token'], user)}
                except urllib.error.HTTPError as exc:
                    if exc.code != 401:
                        raise
                    if attempt or not tw['refresh']:
                        return over
                    tw = await self._twitch_renew(tw)
                    if tw is None:
                        return {'ok': True, 'data': []}      # signed out meanwhile: the renewed session is dropped
        except PermissionError:
            return over
        except (OSError, ValueError, KeyError) as exc:
            return {'ok': False, 'error': tr('Twitch ne répond pas', 'Twitch does not answer') + f' ({type(exc).__name__})'}

    async def _invidious(self, fn, *args):
        api, token = self.settings['invidious_api'], self.settings['invidious_token']
        if not (api and token):
            return {'ok': True, 'data': None}
        try:
            return {'ok': True, 'data': await asyncio.to_thread(fn, api, token, *args)}
        except PermissionError as exc:
            return {'ok': False, 'error': str(exc)}
        except (OSError, ValueError) as exc:
            return {'ok': False, 'error': tr('Invidious ne répond pas', 'Invidious does not answer') + f' ({type(exc).__name__})'}

    async def invidious_subscriptions(self):
        return await self._invidious(invidious.subscriptions)

    async def invidious_feed(self):
        return await self._invidious(invidious.feed)

    async def invidious_playlists(self):
        return await self._invidious(invidious.playlists)

    async def invidious_subscribe(self, channel, on):
        return await self._invidious(invidious.subscribe, str(channel or ''), bool(on))

    async def relay_start(self):
        """The relay's address and token, started if needed (it stops by itself a minute after the last request)."""
        return {'ok': True, **await asyncio.to_thread(self.relay.start)}

    async def kick_live(self, language='fr', after='', category=0):
        try:
            return {'ok': True, 'data': await asyncio.to_thread(live.kick_live, language, after, None, category)}
        except (OSError, ValueError) as exc:
            return {'ok': False, 'error': tr('Kick ne répond pas', 'Kick does not answer') + f' ({type(exc).__name__})'}

    async def kick_categories(self):
        try:
            return {'ok': True, 'data': await asyncio.to_thread(live.kick_categories)}
        except (OSError, ValueError) as exc:
            return {'ok': False, 'error': tr('Kick ne répond pas', 'Kick does not answer') + f' ({type(exc).__name__})'}

    async def kick_profile(self, slug):
        try:
            return {'ok': True, 'data': await asyncio.to_thread(live.kick_profile, str(slug or ''))}
        except (OSError, ValueError) as exc:
            return {'ok': False, 'error': tr('Kick ne répond pas', 'Kick does not answer') + f' ({type(exc).__name__})'}

    async def kick_channel(self, slug):
        try:
            data = await asyncio.to_thread(live.kick_channel, slug)
        except (OSError, ValueError) as exc:
            return {'ok': False, 'error': tr('Kick ne répond pas', 'Kick does not answer') + f' ({type(exc).__name__})'}
        stream = (data.get('livestream') or {}) if isinstance(data, dict) else {}
        return {'ok': True, 'playback_url': data.get('playback_url') if stream else None,
                'title': stream.get('session_title') or '', 'user': (data.get('user') or {}).get('username') or slug,
                'chatroom': (data.get('chatroom') or {}).get('id') if isinstance(data.get('chatroom'), dict) else None}

    # ---- YouTube without an instance (ytlocal.py: yt-dlp, installed and kept current by MediaDeck)
    async def yt_local_status(self):
        return await asyncio.to_thread(self.yt.tools.status)

    async def yt_local_prepare(self, check=False):
        return await asyncio.to_thread(self.yt.tools.prepare, bool(check))

    async def _yt(self, fn, *args):
        try:
            if not await asyncio.to_thread(self.yt.tools.ready):   # programs are looked at: never in the plugin's own loop
                st = await asyncio.to_thread(self.yt.tools.prepare)
                if st.get('state') == 'error':
                    return {'ok': False, 'error': st.get('message') or tr('YouTube sans instance indisponible', 'YouTube without an instance unavailable')}
            else:
                await asyncio.to_thread(self.yt.tools.keep_current)   # a new yt-dlp looked for when it is time, in the background
            try:
                return {'ok': True, 'data': await asyncio.to_thread(fn, *args)}
            except ytlocal.Refused:
                if not await asyncio.to_thread(self.yt.tools.renew):
                    raise
                return {'ok': True, 'data': await asyncio.to_thread(fn, *args)}   # once, with the yt-dlp just taken
        except ytlocal.Unavailable as exc:
            return {'ok': False, 'error': str(exc)}
        except (OSError, ValueError) as exc:
            return {'ok': False, 'error': tr('YouTube ne répond pas', 'YouTube does not answer') + f' ({type(exc).__name__})'}

    async def yt_local_search(self, q):
        return await self._yt(self.yt.search, str(q or ''))

    async def yt_local_trending(self, category=''):
        return await self._yt(self.yt.trending, str(category or ''), i18n.french())

    async def yt_local_channel(self, cid, tab='videos'):
        return await self._yt(self.yt.channel, str(cid or ''), str(tab or 'videos'))

    async def yt_local_feed(self, ids):
        """The followed channels' latest videos; ``answered``: the channels whose feed is known now (the notifications
        learn and announce by channel, src/notify.tsx)."""
        r = await self._yt(self.yt.feed_of, list(ids or []))
        return {**r, 'data': r['data']['cards'], 'answered': r['data']['answered']} if r.get('ok') else r

    async def yt_local_video(self, vid, play=False, audio=False, fresh=False):
        """A video's sheet; with ``play``, its stream ready for the player (an HLS manifest through the relay);
        with ``audio``, the sound alone when the video has an audio-only file (a game runs); ``fresh``: the address given
        before is refused, another one is asked for."""
        r = await self._yt(self.yt.video, str(vid or ''), int(self.settings.get('quality') or 1080), bool(audio), bool(fresh))
        if not r.get('ok'):
            return r
        stream = r['data'].pop('stream', None) or {}
        if play:
            if stream.get('kind') == 'hls':
                await asyncio.to_thread(self.relay.start)
                self.relay.agent = stream.get('agent') or ''
                r['data']['hls'] = self.relay.relay_url(stream['url'])
            elif stream.get('kind') == 'progressive':
                r['data']['progressive'] = stream['url']
                r['data']['audioOnly'] = bool(stream.get('audio'))
        return r

    async def kick_video(self, vid):
        """Cast: a Kick video (a past broadcast) sent from the phone: its playlist through the relay, when Kick gives it."""
        try:
            data = await asyncio.to_thread(live.kick_video, str(vid or ''))
        except (OSError, ValueError, LookupError):
            return {'ok': False, 'error': tr('Kick ne donne pas l’adresse de cette vidéo : elle ne se lit pas encore.', 'Kick does not give this video’s address: it cannot be played yet.')}
        await asyncio.to_thread(self.relay.start)
        return {'ok': True, 'manifest': self.relay.relay_url(data['source']), 'title': data['title'], 'channel': data['channel'], 'thumb': data['thumb']}

    # ---- cast: sending to the console from the phone's apps (py_modules/mediadeck/cast/) ---------------
    async def cast_status(self):
        return {'ok': True, **await asyncio.to_thread(self.cast.status)}

    async def cast_done(self, cast_id, ok, message=''):
        """The interface says how a request went (the phone's page shows it)."""
        return {'ok': self.cast.done(cast_id, bool(ok), str(message or ''))}

    async def cast_state(self, cast_id, state=None):
        """What a cast plays, told back to the receiver that started it; None once it stops."""
        await self.cast.state(cast_id, state if isinstance(state, dict) else None)
        return {'ok': True}

    async def cast_next(self, cast_id):
        """The next video of a YouTube remote's list (its « next », or the end of the video)."""
        return {'ok': True, 'request': await self.cast.next(str(cast_id or ''))}

    async def cast_game(self, running):
        await self.cast.game(bool(running))
        return {'ok': True}

    async def cast_forget(self):
        self.cast.forget_phones()
        return {'ok': True}

    async def cast_youtube_code(self):
        return {'ok': True, 'code': await self.cast.youtube_code()}

    # ---- the picture in a corner while a game runs (pip_page.py, src/pipView.tsx)
    async def pip_open(self, src, kind='hls', at=0, volume=100, muted=False, live=False, gain=1.0, paused=False, speed=1.0):
        """The address of the picture-in-picture page (127.0.0.1, the relay's token) for what plays."""
        try:
            url = await asyncio.to_thread(self.relay.pip_open, str(src or ''), str(kind or 'hls'), float(at or 0),
                                          max(0.0, min(1.0, float(volume if volume is not None else 100) / 100)), bool(muted),
                                          bool(live), max(0.0, min(1.0, float(gain if gain is not None else 1.0))), bool(paused),
                                          max(0.25, min(4.0, float(speed or 1.0))))
        except (OSError, ValueError) as exc:
            return {'ok': False, 'error': type(exc).__name__}
        return {'ok': True, 'url': url}

    async def pip_command(self, command, value=None):
        try:
            self.relay.pip.push(str(command or ''), value)
        except ValueError:
            return {'ok': False, 'error': 'unknown command'}
        return {'ok': True}

    async def pip_state(self):
        return {'ok': True, **self.relay.pip.read()}

    async def pip_close(self):
        self.relay.pip_close()
        return {'ok': True}

    # ---- the console is in use while something plays; the screen stays on, released at the pause (awake.py).
    # The interface says it again every minute while it plays: without word for LEASE seconds, everything is let go.
    async def in_use(self, on, why=''):
        if not on:
            return await asyncio.to_thread(self.awake.release)
        r = await asyncio.to_thread(self.awake.hold, why or 'Lecture')
        self._guard()
        return r

    # ---- MediaDeck's volume lowered while the game is loud (duck.py); started and renewed by the interface
    async def duck_start(self, sensitivity='medium', depth=10):
        r = await self.duck.start(str(sensitivity or 'medium'), int(depth or 10) if not isinstance(depth, bool) else 10)
        self._guard()
        return r

    async def duck_stop(self):
        return await self.duck.stop()

    # ---- MPRIS2 (mpris.py). The interface says what plays, at most every 2 s while it plays, nothing otherwise, and
    # `None` when it stops; the commands of the bus go back to it as the event `mediadeck_mpris`.
    async def mpris_state(self, state=None):
        if not state or not self.settings.get('mpris', True):
            return await asyncio.to_thread(self.mpris.stop)
        active = await asyncio.to_thread(self.mpris.publish, state)
        self._guard()
        return {'ok': True, 'active': active}

    def _mpris_command(self, name, value=None):
        """Called from the bus's reader thread: handed to the interface on the plugin's loop."""
        try:
            asyncio.run_coroutine_threadsafe(decky.emit('mediadeck_mpris', name, value), self.loop)
        except RuntimeError:
            pass                       # the loop is closing: the plugin unloads

    def _guard(self):
        if self.watchdog is None or self.watchdog.done():
            self.watchdog = asyncio.get_event_loop().create_task(self._watch())

    async def _watch(self, every=30):
        """While something is held: what the interface stopped renewing is let go (a Steam restarted without a word)."""
        while self.awake.held or self.duck.running or self.mpris.alive:
            await asyncio.sleep(every)
            if self.mpris.expired():
                await asyncio.to_thread(self.mpris.stop)   # « Playing » with no word for a minute: a Steam that went away
            if self.awake.expired():
                await asyncio.to_thread(self.awake.release)
            if self.duck.expired():
                await self.duck.stop()


__all__ = ['Plugin', 'json']
