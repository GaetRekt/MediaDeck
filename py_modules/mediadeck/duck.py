"""The volume of what plays goes down when the game is loud (« ducking »; off by default).

How: the sound of the game alone is listened to — never the whole output, which carries MediaDeck's own sound too (the
player lives in Steam's browser, on the same output): `pactl -f json list sink-inputs` names the streams, Steam's own
are left out, and the first stream of the game is recorded from its monitor (`parec --monitor-stream=<index>`, else
`pw-record --target=<serial>`), mono, 8 kHz, 16 bits: 16 kB a second. Its level is read every 100 ms (RMS, in dB
below full scale) and an envelope decides the drop: down within 200 ms when the game stays over the threshold, back up
slowly (about 3 s) after a second of calm.

What is lowered: the player's own volume, in the interface (`decky.emit('mediadeck_duck', dB)`), not a stream of the
system. Steam's browser plays everything of Steam (its sounds, the player, the picture over a game) through one or two
streams of its own, which cannot be told apart from outside; lowering them would lower Steam too, and a crash would
leave them low. The interface multiplies its volume by the drop instead, and gets 0 dB back whenever this stops.

Nothing runs out of a game or of playback: the interface starts it then and stops it otherwise; the backend stops it
by itself when told nothing for `LEASE` seconds, and when the plugin unloads. A recorder whose plugin died dies on
its next write (its pipe is closed).
"""
import array
import asyncio
import json
import math
import shutil
import sys
import time

from .awake import LEASE, PATH, _env

RATE = 8000
BLOCK = RATE // 10                      # samples in 100 ms
FLOOR = -96.0
SENSITIVITY = {'low': -16.0, 'medium': -24.0, 'high': -32.0}   # the game's level (dBFS) over which MediaDeck goes down
DEPTHS = (6, 10, 15, 20)
# Streams that are not the game's: Steam's own (its browser plays MediaDeck too), and the recorders themselves.
NOT_GAMES = {'steam', 'steamwebhelper', 'steam web helper', 'chromium', 'chrome', 'cef', 'gamescope', 'parec', 'pw-record', 'pw-cat', 'mediadeck'}


def level_db(block):
    """The RMS level of a block of signed 16-bit little-endian mono samples, in dB below full scale (FLOOR for silence)."""
    n = len(block) // 2
    if n == 0:
        return FLOOR
    samples = array.array('h')
    samples.frombytes(bytes(block[:n * 2]))
    if sys.byteorder == 'big':
        samples.byteswap()
    rms = math.sqrt(sum(x * x for x in samples) / n)
    return max(FLOOR, 20 * math.log10(rms / 32768)) if rms > 0 else FLOOR


class Envelope:
    """From the game's level, block after block, to the drop of MediaDeck's volume (0 … −depth dB)."""

    def __init__(self, threshold, depth, trigger=2, hold=10, attack=2, release=30):
        self.threshold, self.depth = float(threshold), abs(float(depth))
        self.trigger, self.hold = trigger, hold           # blocks over the threshold to go down; of calm before going up
        self.down, self.up = self.depth / max(1, attack), self.depth / max(1, release)
        self.gain, self.loud, self.calm = 0.0, 0, hold

    def feed(self, db):
        if db > self.threshold:
            self.loud, self.calm = self.loud + 1, 0
        else:
            self.loud, self.calm = 0, self.calm + 1
        if self.loud >= self.trigger:
            self.gain = max(-self.depth, self.gain - self.down)
        elif self.calm >= self.hold:
            self.gain = min(0.0, self.gain + self.up)
        return round(self.gain, 2)


def _name(value):
    return str(value or '').strip().lower()


def game_streams(listing):
    """The streams of `pactl -f json list sink-inputs` that may be the game: playing, and not Steam's own."""
    out = []
    for s in listing if isinstance(listing, list) else []:
        if not isinstance(s, dict) or s.get('corked'):
            continue
        props = s.get('properties') if isinstance(s.get('properties'), dict) else {}
        names = {_name(props.get(k)) for k in ('application.process.binary', 'application.name', 'node.name')}
        if names & NOT_GAMES:
            continue
        try:
            index = int(s.get('index'))
        except (TypeError, ValueError):
            continue
        out.append({'index': index, 'serial': str(props.get('object.serial') or ''), 'name': str(props.get('application.name') or '')})
    return out


def recorder(stream, which=shutil.which):
    """The command that records one stream's sound (mono, 8 kHz, s16le on its output), or None."""
    parec = which('parec', path=PATH)
    if parec:
        return [parec, f'--monitor-stream={stream["index"]}', '--raw', '--format=s16le', f'--rate={RATE}', '--channels=1', '--latency-msec=100']
    record = which('pw-record', path=PATH)
    if record and stream.get('serial'):
        return [record, f'--target={stream["serial"]}', '--raw', f'--rate={RATE}', '--channels=1', '--format=s16', '-']
    return None


class Ducker:
    """Listens to the game and tells the interface the drop, while asked (and renewed within LEASE seconds)."""

    def __init__(self, emit, run=asyncio.create_subprocess_exec, which=shutil.which, clock=time.monotonic, rescan=5.0):
        self.emit, self.run, self.which, self.clock, self.rescan = emit, run, which, clock, rescan
        self.task, self.proc, self.params, self.sent, self.touched = None, None, None, 0.0, 0.0
        self._cut = None          # The process set aside by cut_now, killed by kill_cut
        self.state = 'off'                # 'off', 'waiting' (no game stream yet), 'listening', 'unavailable'

    @property
    def running(self):
        return self.task is not None and not self.task.done()

    def expired(self):
        return self.running and self.clock() - self.touched > LEASE

    async def start(self, sensitivity='medium', depth=10):
        sensitivity = sensitivity if sensitivity in SENSITIVITY else 'medium'
        depth = depth if depth in DEPTHS else 10
        self.touched = self.clock()
        if self.running and self.params == (sensitivity, depth):
            return {'ok': True, 'state': self.state}
        await self.stop()
        if not self.which('pactl', path=PATH) or not (self.which('parec', path=PATH) or self.which('pw-record', path=PATH)):
            self.state = 'unavailable'
            return {'ok': False, 'state': self.state}
        self.params, self.state = (sensitivity, depth), 'waiting'
        self.task = asyncio.get_event_loop().create_task(self._listen(Envelope(SENSITIVITY[sensitivity], depth)))
        return {'ok': True, 'state': self.state}

    def stop_now(self):
        """The plugin's stop, without one await — Decky 3.3.1's listener spins without yielding once its socket is closed: the measure cancelled and its process killed; the page puts the volume back itself when it goes."""
        self.cut_now()
        self.kill_cut()

    def cut_now(self):
        """The part of the stop that belongs to the event loop's thread — the measure cancelled, its process set
        aside; nothing here can wait. The process is killed by kill_cut, which the plugin's stop runs in a bounded thread."""
        task, self.task = self.task, None
        if task is not None and not task.done():
            task.cancel()
        proc, self.proc = self.proc, None
        if proc is not None and proc.returncode is None:
            self._cut = proc
        self.params, self.state = None, 'off'

    def kill_cut(self):
        """The process set aside by cut_now killed (a signal sent to it: Popen's kill touches no event loop)."""
        proc, self._cut = self._cut, None
        if proc is not None:
            try:
                proc.kill()
            except (OSError, ProcessLookupError, RuntimeError):   # RuntimeError: its transport already closed
                pass

    async def stop(self):
        task, self.task = self.task, None
        if task is not None and not task.done():
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001 — stopping never fails
                pass
        self._kill()
        self.params, self.state = None, 'off'
        await self._tell(0.0)
        return {'ok': True}

    def _kill(self):
        proc, self.proc = self.proc, None
        if proc is not None and proc.returncode is None:
            try:
                proc.kill()
            except (OSError, ProcessLookupError):
                pass

    async def _tell(self, db):
        if db == self.sent:
            return
        self.sent = db
        try:
            await self.emit(db)
        except Exception:  # noqa: BLE001 — the interface gone: nothing to lower
            pass

    async def _streams(self):
        try:
            proc = await self.run(self.which('pactl', path=PATH) or 'pactl', '-f', 'json', 'list', 'sink-inputs',
                                  stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL, env=_env())
            out, _ = await asyncio.wait_for(proc.communicate(), 5)
            return game_streams(json.loads(out or b'[]'))
        except (OSError, ValueError, asyncio.TimeoutError):
            return []

    async def _listen(self, env):
        try:
            while True:
                streams = await self._streams()
                cmd = recorder(streams[0], self.which) if streams else None
                if not cmd:
                    self.state = 'waiting'
                    await self._tell(0.0)
                    await asyncio.sleep(self.rescan)
                    continue
                try:
                    self.proc = await self.run(*cmd, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
                                               stderr=asyncio.subprocess.DEVNULL, env=_env())
                except OSError:
                    self.state = 'unavailable'
                    return
                self.state = 'listening'
                try:
                    while True:
                        block = await self.proc.stdout.readexactly(BLOCK * 2)
                        db = env.feed(level_db(block))
                        if abs(db - self.sent) >= 0.5 or (db in (0.0, -env.depth) and db != self.sent):
                            await self._tell(db)
                except asyncio.IncompleteReadError:
                    pass                          # the stream ended (the game closed it): looked for again
                finally:
                    self._kill()
                env.gain, env.loud, env.calm = 0.0, 0, env.hold
                await self._tell(0.0)
                await asyncio.sleep(1)
        finally:
            self._kill()
