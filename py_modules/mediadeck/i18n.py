"""The language of the messages: Steam's own, French or English (English for every other language).

Read at start from Steam's registry file, then set by the panel from the language Steam's interface is really using,
so a change of language in Steam's settings is followed without restarting anything.
"""
import os
import re

_state = {'fr': False}


def from_registry(home):
    """The language Steam keeps in ~/.steam/registry.vdf ('french', 'english'…), or '' when unreadable."""
    try:
        with open(os.path.join(home, '.steam', 'registry.vdf'), encoding='utf-8', errors='replace') as f:
            m = re.search(r'"language"\s+"([^"]+)"', f.read())
        return m.group(1) if m else ''
    except OSError:
        return ''


def set_language(code):
    """'fr', 'fr-FR' or 'french' give French; anything else English."""
    _state['fr'] = str(code or '').lower().startswith('fr')
    return 'fr' if _state['fr'] else 'en'


def french():
    return _state['fr']


NBSP = '\u00a0'    # before « : » and inside « » in French
NNBSP = '\u202f'   # before « ; ! ? % » in French


def french_spaces(text):
    """French typography on a text, as cxFrenchSpaces of the charter (src/ui/charter.ts): a no-break space before « : » and inside « »,
    a narrow one before « ; ! ? % ». Spaces already there are replaced, none is added where the text had none (a time
    « 04:16 », an address « https:// »)."""
    text = re.sub(r' +:(?=\s|$)', NBSP + ':', str(text))
    text = re.sub(r' +([;!?%])', NNBSP + r'\1', text)
    text = re.sub(r'« +', '«' + NBSP, text)
    return re.sub(r' +»', NBSP + '»', text)


def tr(fr, en):
    """The text in the language of the messages; French with its typography."""
    return french_spaces(fr) if _state['fr'] else en
