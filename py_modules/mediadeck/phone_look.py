"""The colours of MediaDeck's pages for the phone (phone.py, cast/send.py and its home-screen icon): those of the look
MediaDeck draws with on the console (Settings › Appearance), in the place of the videos. The interface tells them at load
and at each saved change (set_phone_look); until then, the default palette's own, exported from src/ui/palettes.ts into
look_default.json. No colour is written here: what is not a colour of that form is refused, the last good ones stay."""
import json
import re
from pathlib import Path

KEYS = ('ink', 'raised', 'text', 'dim', 'line', 'accent', 'onAccent', 'ok', 'error', 'surfaceSolid')
_HEX = re.compile(r'#[0-9a-fA-F]{6}')
_RGBA = re.compile(r'rgba\((\d{1,3}),(\d{1,3}),(\d{1,3}),(0|1|0?\.\d{1,4})\)')


def _valid(value):
    value = str(value or '').strip()
    if _HEX.fullmatch(value):
        return value.lower()
    m = _RGBA.fullmatch(value)
    if m and all(int(x) <= 255 for x in m.groups()[:3]):
        return value
    return None


def _load_default():
    raw = json.loads(Path(__file__).with_name('look_default.json').read_text(encoding='utf-8'))
    out = {k: _valid(raw.get(k)) for k in KEYS}
    assert all(out.values()), 'look_default.json: run tools/export_phone_look.mjs'
    return out


DEFAULT = _load_default()
_state = {'colours': dict(DEFAULT)}


def set_colours(raw):
    """The interface's colours: every key, each a « #rrggbb » or an « rgba(…) »; anything else is refused whole."""
    if not isinstance(raw, dict):
        return False
    got = {k: _valid(raw.get(k)) for k in KEYS}
    if not all(got.values()):
        return False
    _state['colours'] = got
    return True


def colours():
    return dict(_state['colours'])


def rgb(value):
    """« #rrggbb » as three bytes (the icon, drawn pixel by pixel)."""
    value = _valid(value) or DEFAULT['ink']
    if not value.startswith('#'):
        value = DEFAULT['ink']
    return tuple(int(value[i:i + 2], 16) for i in (1, 3, 5))
