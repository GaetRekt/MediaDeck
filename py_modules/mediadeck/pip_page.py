"""The picture in a corner while a game runs (picture-in-picture).

Steam's main window opens a BrowserView over the game (src/pipView.tsx); the page it loads comes from the local relay
(127.0.0.1 only, the relay's token on every request): a <video>, hls.js from MediaDeck's own package (pip/hls.min.js,
never a CDN), and a short script. Once a second while it plays, the page asks the relay for the quick access menu's
commands (play/pause, seek, volume, stop) and leaves its position; nothing runs when no picture is shown.

A cut of the network or a fatal error of the stream is tried again, as in the player (src/player.tsx,
src/background.ts): after 1, 2, 4, 8, 16 and 30 s, from where it was (a video) or at the live edge (a live stream); three
times only before the first picture. The page says how far it got (`retry`, `failed`): once `failed`, the interface takes the
picture away and says it (src/pipView.tsx). The volume is the one chosen times a `gain` (the level while a game runs, the
drop while the game is loud), so that the quick access menu keeps showing the chosen one.
"""
import html
import json
import threading
from pathlib import Path

HLS_JS = Path(__file__).resolve().parent / 'pip' / 'hls.min.js'
COMMANDS = ('toggle', 'play', 'pause', 'seek', 'volume', 'gain', 'speed', 'stop')
RETRY_DELAYS = (1, 2, 4, 8, 16, 30)   # seconds before each new try, as RETRY_DELAYS in src/background.ts
FIRST_TRIES = 3                       # the new tries of a stream that never played (the first three delays)
CSP = ("default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; media-src 'self' blob: https: http://127.0.0.1:*; "
       "connect-src 'self' https: http://127.0.0.1:*; worker-src blob:; img-src 'none'; base-uri 'none'; form-action 'none'")


class PipState:
    """The commands waiting for the page and the last position it told; shared by the relay's threads."""

    def __init__(self):
        self.lock = threading.Lock()
        self.commands = []
        self.state = {}

    def push(self, command, value=None):
        if command not in COMMANDS:
            raise ValueError(command)
        with self.lock:
            self.commands = (self.commands + [{'c': command, 'v': value}])[-20:]

    def take(self):
        with self.lock:
            out, self.commands = self.commands, []
        return out

    def report(self, query):
        def num(key):
            try:
                return float(query.get(key, 0) or 0)
            except ValueError:
                return 0.0
        with self.lock:
            self.state = {'now': num('now'), 'duration': num('dur'), 'paused': query.get('paused') == '1',
                          'volume': num('vol'), 'speed': num('rate') or 1.0, 'ended': query.get('ended') == '1',
                          'retry': int(num('retry')), 'failed': query.get('failed') == '1'}

    def read(self):
        with self.lock:
            return dict(self.state)

    def clear(self):
        with self.lock:
            self.commands, self.state = [], {}


def page(token, source, kind, at=0.0, volume=1.0, muted=False, live=False, gain=1.0, paused=False, speed=1.0):
    """The page of the picture: everything it needs is in it, or on the relay with the token."""
    config = {'t': token, 'src': str(source or ''), 'kind': 'hls' if kind == 'hls' else 'file',
              'at': max(0.0, float(at or 0)), 'vol': max(0.0, min(1.0, float(volume))), 'muted': bool(muted),
              'live': bool(live), 'gain': max(0.0, min(1.0, float(gain if gain is not None else 1.0))),
              'paused': bool(paused), 'rate': 1.0 if live else max(0.25, min(4.0, float(speed or 1.0))), 'delays': list(RETRY_DELAYS),
              'first': FIRST_TRIES}
    data = html.escape(json.dumps(config), quote=True)
    return f'''<!doctype html><html><head><meta charset="utf-8"><title>MediaDeck</title>
<style>html,body{{margin:0;height:100%;background:#000;overflow:hidden}}video{{width:100%;height:100%;object-fit:contain;background:#000}}</style>
</head><body><video id="v" playsinline></video><div id="c" data-config="{data}" hidden></div>
<script src="/pip/hls.js?t={html.escape(token, quote=True)}"></script>
<script>
(function () {{
  var c = JSON.parse(document.getElementById('c').getAttribute('data-config')), v = document.getElementById('v'), q = '?t=' + encodeURIComponent(c.t);
  var base = c.vol, gain = c.gain, h = null, cuts = 0, played = false, failed = false, okAt = 0, wait = 0, triedAt = 0, held = c.paused;
  var loud = function () {{ v.volume = Math.max(0, Math.min(1, base * gain)); }};
  loud(); v.muted = c.muted;
  // the speed chosen in the player: the default rate too, so that a stream built again (a cut) keeps it
  v.defaultPlaybackRate = c.rate; v.playbackRate = c.rate;
  var go = function () {{ if (held) return; var p = v.play(); if (p && p.catch) p.catch(function () {{}}); }};
  // The stream, from `at` (a video) or at the live edge (a live stream); built again after a cut.
  var load = function (at) {{
    if (h) {{ try {{ h.destroy(); }} catch (e) {{}} h = null; }}
    if (c.kind === 'hls' && window.Hls && window.Hls.isSupported()) {{
      h = new window.Hls({{ maxBufferLength: 20, backBufferLength: 10, startPosition: at > 1 ? at : -1, capLevelToPlayerSize: true }});
      h.on(window.Hls.Events.MANIFEST_PARSED, go);
      h.on(window.Hls.Events.ERROR, function (e, d) {{ if (d && d.fatal) cut(); }});
      h.loadSource(c.src); h.attachMedia(v);
    }} else {{
      v.src = c.src;
      v.addEventListener('loadedmetadata', function () {{ if (at > 1) {{ try {{ v.currentTime = at; }} catch (e) {{}} }} go(); }}, {{ once: true }});
      v.load();
    }}
  }};
  // A cut or a fatal error: tried again after 1, 2, 4, 8, 16, 30 s (three times when it never played); then said (failed).
  var cut = function () {{
    if (wait || failed) return;
    if (cuts >= (played ? c.delays.length : c.first)) {{ failed = true; return; }}
    var at = c.live ? -1 : (v.currentTime || c.at);
    triedAt = Date.now();
    wait = setTimeout(function () {{ wait = 0; load(at); }}, c.delays[cuts++] * 1000);
  }};
  v.addEventListener('playing', function () {{ played = true; okAt = Date.now(); }});
  v.addEventListener('error', function () {{ if (!h) cut(); }});
  load(c.at);
  // The first play() of the view may be refused (the view is still hidden), which would leave the picture paused on its
  // First frame until « Lire ». It is asked again every second for 15 s, unless the player was paused on purpose.
  var tries = 0, retry = setInterval(function () {{
    if (held || ++tries > 15) {{ clearInterval(retry); return; }}
    if (v.paused && v.readyState >= 2) {{ var p = v.play(); if (p && p.catch) p.catch(function () {{}}); }}
  }}, 1000);
  var apply = function (k) {{
    if (k.c === 'toggle') {{ if (v.paused) {{ held = false; go(); }} else {{ held = true; v.pause(); }} }}
    else if (k.c === 'play') {{ held = false; go(); }} else if (k.c === 'pause') {{ held = true; v.pause(); }}
    else if (k.c === 'seek') {{ v.currentTime = Math.max(0, Math.min((v.duration || 0) - 1, v.currentTime + Number(k.v || 0))); }}
    else if (k.c === 'volume') {{ base = Math.max(0, Math.min(1, Number(k.v) / 100)); loud(); v.muted = false; }}
    else if (k.c === 'gain') {{ gain = Math.max(0, Math.min(1, Number(k.v))); if (isFinite(gain)) loud(); else gain = 1; }}
    else if (k.c === 'speed') {{ v.defaultPlaybackRate = Number(k.v) || 1; v.playbackRate = v.defaultPlaybackRate; }}
    else if (k.c === 'stop') {{ failed = true; clearTimeout(wait); if (h) {{ try {{ h.destroy(); }} catch (e) {{}} h = null; }} v.pause(); v.removeAttribute('src'); v.load(); }}
  }};
  var round = function () {{
    if (cuts && !wait && !v.paused && okAt > triedAt && Date.now() - okAt > 10000) cuts = 0;   // it plays again for 10 s: a new cut starts over
    var s = '&now=' + (v.currentTime || 0).toFixed(1) + '&dur=' + (isFinite(v.duration) ? v.duration.toFixed(1) : '0') + '&paused=' + (v.paused ? 1 : 0)
      + '&vol=' + Math.round(base * 100) + '&rate=' + v.playbackRate + '&ended=' + (v.ended ? 1 : 0) + '&retry=' + (okAt < triedAt ? cuts : 0) + '&failed=' + (failed ? 1 : 0);
    fetch('/pip/state' + q + s).catch(function () {{}});
    fetch('/pip/cmd' + q).then(function (r) {{ return r.json(); }}).then(function (list) {{ (list || []).forEach(apply); }}).catch(function () {{}});
  }};
  setInterval(round, 1000);
}})();
</script></body></html>'''
