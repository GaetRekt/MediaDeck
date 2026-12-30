"""DLNA / UPnP: the console as a MediaRenderer (setting `cast_dlna`, off by default), for BubbleUPnP and the apps that
« cast » over UPnP.

- SSDP on the local network (239.255.255.250:1900): answers M-SEARCH from private addresses, says « alive » when it
  starts and every 15 minutes, « byebye » when it stops.
- HTTP (its own port, local network only, net.py): the device's description, the three services' descriptions, their SOAP
  control (AVTransport: SetAVTransportURI, Play, Pause, Stop, Seek, GetPositionInfo, GetTransportInfo, GetMediaInfo…;
  RenderingControl: volume and mute; ConnectionManager) and their events (GENA: SUBSCRIBE, LastChange NOTIFY).
- An http(s) media address is played by MediaDeck's own player through its local relay (hls.js for a playlist, the video
  element for a file); the address of a YouTube, Twitch or Kick page goes through the same conversion as « Envoyer à la
  console » (links.py).

Python's ``xml`` module is not in Decky's Python: the answers are written by hand (every value escaped), the requests read
with bounded regular expressions (64 KiB of body at most, within 10 s).
"""
import asyncio
import html
import random
import re
import socket
import struct
import time
import urllib.parse
import uuid as _uuid

from . import links, net

DEFAULT_PORT = 8797
MAX_BODY = 64 * 1024
SSDP_ADDR, SSDP_PORT = '239.255.255.250', 1900
MAX_AGE = 1800
NOTIFY_EVERY = 900
MAX_SUBS = 16
SUB_TIMEOUT = 1800
EVENT_S = 2                    # a phone told of a change: that long at most, all of them at once
EVENT_MISSES = 2               # events in a row a phone did not take: it left without a word, forgotten
ADDRESS_EVERY = 60             # the address looked at again (no packet is sent)
NO_NETWORK_EVERY = 15          # without a network yet, the address is looked at again that often
DEVICE_TYPE = 'urn:schemas-upnp-org:device:MediaRenderer:1'
SERVICES = {
    'AVTransport': 'urn:schemas-upnp-org:service:AVTransport:1',
    'RenderingControl': 'urn:schemas-upnp-org:service:RenderingControl:1',
    'ConnectionManager': 'urn:schemas-upnp-org:service:ConnectionManager:1',
}
SINK = ','.join(f'http-get:*:{m}:*' for m in (
    'video/mp4', 'video/webm', 'video/x-matroska', 'video/quicktime', 'video/mp2t', 'application/vnd.apple.mpegurl', 'application/x-mpegURL',
    'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/flac', 'audio/x-flac', 'audio/wav', 'audio/webm'))
X = html.escape


# ---- descriptions ------------------------------------------------------------------------------------------------------

def description(name, udn, version):
    services = ''.join(
        f'<service><serviceType>{t}</serviceType><serviceId>urn:upnp-org:serviceId:{s}</serviceId><SCPDURL>/dlna/{s}.xml</SCPDURL>'
        f'<controlURL>/dlna/ctl/{s}</controlURL><eventSubURL>/dlna/evt/{s}</eventSubURL></service>' for s, t in SERVICES.items())
    return ('<?xml version="1.0" encoding="utf-8"?>\n<root xmlns="urn:schemas-upnp-org:device-1-0" xmlns:dlna="urn:schemas-dlna-org:device-1-0">'
            '<specVersion><major>1</major><minor>0</minor></specVersion><device>'
            f'<deviceType>{DEVICE_TYPE}</deviceType><friendlyName>{X(f"MediaDeck · {name}")}</friendlyName>'
            '<manufacturer>MediaDeck</manufacturer><manufacturerURL>https://github.com/GaetRekt/MediaDeck</manufacturerURL>'
            f'<modelDescription>MediaDeck media renderer</modelDescription><modelName>MediaDeck</modelName><modelNumber>{X(version)}</modelNumber>'
            f'<UDN>uuid:{X(udn)}</UDN><dlna:X_DLNADOC>DMR-1.50</dlna:X_DLNADOC><serviceList>{services}</serviceList></device></root>').encode()


def _scpd(actions, variables):
    acts = ''.join('<action><name>{}</name><argumentList>{}</argumentList></action>'.format(
        n, ''.join(f'<argument><name>{a}</name><direction>{d}</direction><relatedStateVariable>{v}</relatedStateVariable></argument>' for a, d, v in args))
        for n, args in actions)
    vs = ''.join('<stateVariable sendEvents="{}"><name>{}</name><dataType>{}</dataType>{}</stateVariable>'.format(
        'yes' if ev else 'no', n, t, ''.join(f'<allowedValueList>{"".join(f"<allowedValue>{a}</allowedValue>" for a in allowed)}</allowedValueList>' if allowed else ''))
        for n, t, ev, allowed in variables)
    return ('<?xml version="1.0" encoding="utf-8"?>\n<scpd xmlns="urn:schemas-upnp-org:service-1-0"><specVersion><major>1</major><minor>0</minor></specVersion>'
            f'<actionList>{acts}</actionList><serviceStateTable>{vs}</serviceStateTable></scpd>').encode()


I = ('InstanceID', 'in', 'A_ARG_TYPE_InstanceID')
SCPD = {
    'AVTransport': _scpd([
        ('SetAVTransportURI', [I, ('CurrentURI', 'in', 'AVTransportURI'), ('CurrentURIMetaData', 'in', 'AVTransportURIMetaData')]),
        ('SetNextAVTransportURI', [I, ('NextURI', 'in', 'NextAVTransportURI'), ('NextURIMetaData', 'in', 'NextAVTransportURIMetaData')]),
        ('Play', [I, ('Speed', 'in', 'TransportPlaySpeed')]), ('Pause', [I]), ('Stop', [I]),
        ('Seek', [I, ('Unit', 'in', 'A_ARG_TYPE_SeekMode'), ('Target', 'in', 'A_ARG_TYPE_SeekTarget')]),
        ('Next', [I]), ('Previous', [I]),
        ('GetPositionInfo', [I, ('Track', 'out', 'CurrentTrack'), ('TrackDuration', 'out', 'CurrentTrackDuration'),
                             ('TrackMetaData', 'out', 'CurrentTrackMetaData'), ('TrackURI', 'out', 'CurrentTrackURI'),
                             ('RelTime', 'out', 'RelativeTimePosition'), ('AbsTime', 'out', 'AbsoluteTimePosition'),
                             ('RelCount', 'out', 'RelativeCounterPosition'), ('AbsCount', 'out', 'AbsoluteCounterPosition')]),
        ('GetTransportInfo', [I, ('CurrentTransportState', 'out', 'TransportState'), ('CurrentTransportStatus', 'out', 'TransportStatus'),
                              ('CurrentSpeed', 'out', 'TransportPlaySpeed')]),
        ('GetMediaInfo', [I, ('NrTracks', 'out', 'NumberOfTracks'), ('MediaDuration', 'out', 'CurrentMediaDuration'), ('CurrentURI', 'out', 'AVTransportURI'),
                          ('CurrentURIMetaData', 'out', 'AVTransportURIMetaData'), ('NextURI', 'out', 'NextAVTransportURI'),
                          ('NextURIMetaData', 'out', 'NextAVTransportURIMetaData'), ('PlayMedium', 'out', 'PlaybackStorageMedium'),
                          ('RecordMedium', 'out', 'RecordStorageMedium'), ('WriteStatus', 'out', 'RecordMediumWriteStatus')]),
        ('GetTransportSettings', [I, ('PlayMode', 'out', 'CurrentPlayMode'), ('RecQualityMode', 'out', 'CurrentRecordQualityMode')]),
        ('GetCurrentTransportActions', [I, ('Actions', 'out', 'CurrentTransportActions')]),
        ('GetDeviceCapabilities', [I, ('PlayMedia', 'out', 'PossiblePlaybackStorageMedia'), ('RecMedia', 'out', 'PossibleRecordStorageMedia'),
                                   ('RecQualityModes', 'out', 'PossibleRecordQualityModes')]),
    ], [
        ('TransportState', 'string', False, ('STOPPED', 'PLAYING', 'PAUSED_PLAYBACK', 'TRANSITIONING', 'NO_MEDIA_PRESENT')),
        ('TransportStatus', 'string', False, ('OK', 'ERROR_OCCURRED')), ('TransportPlaySpeed', 'string', False, ('1',)),
        ('AVTransportURI', 'string', False, ()), ('AVTransportURIMetaData', 'string', False, ()), ('NextAVTransportURI', 'string', False, ()),
        ('NextAVTransportURIMetaData', 'string', False, ()), ('CurrentTrack', 'ui4', False, ()), ('CurrentTrackDuration', 'string', False, ()),
        ('CurrentTrackMetaData', 'string', False, ()), ('CurrentTrackURI', 'string', False, ()), ('RelativeTimePosition', 'string', False, ()),
        ('AbsoluteTimePosition', 'string', False, ()), ('RelativeCounterPosition', 'i4', False, ()), ('AbsoluteCounterPosition', 'i4', False, ()),
        ('NumberOfTracks', 'ui4', False, ()), ('CurrentMediaDuration', 'string', False, ()), ('PlaybackStorageMedium', 'string', False, ()),
        ('RecordStorageMedium', 'string', False, ()), ('RecordMediumWriteStatus', 'string', False, ()), ('CurrentPlayMode', 'string', False, ('NORMAL',)),
        ('CurrentRecordQualityMode', 'string', False, ()), ('CurrentTransportActions', 'string', False, ()),
        ('PossiblePlaybackStorageMedia', 'string', False, ()), ('PossibleRecordStorageMedia', 'string', False, ()),
        ('PossibleRecordQualityModes', 'string', False, ()), ('LastChange', 'string', True, ()),
        ('A_ARG_TYPE_InstanceID', 'ui4', False, ()), ('A_ARG_TYPE_SeekMode', 'string', False, ('REL_TIME', 'ABS_TIME', 'TRACK_NR')),
        ('A_ARG_TYPE_SeekTarget', 'string', False, ()),
    ]),
    'RenderingControl': _scpd([
        ('GetVolume', [I, ('Channel', 'in', 'A_ARG_TYPE_Channel'), ('CurrentVolume', 'out', 'Volume')]),
        ('SetVolume', [I, ('Channel', 'in', 'A_ARG_TYPE_Channel'), ('DesiredVolume', 'in', 'Volume')]),
        ('GetMute', [I, ('Channel', 'in', 'A_ARG_TYPE_Channel'), ('CurrentMute', 'out', 'Mute')]),
        ('SetMute', [I, ('Channel', 'in', 'A_ARG_TYPE_Channel'), ('DesiredMute', 'in', 'Mute')]),
        ('ListPresets', [I, ('CurrentPresetNameList', 'out', 'PresetNameList')]),
        ('SelectPreset', [I, ('PresetName', 'in', 'A_ARG_TYPE_PresetName')]),
    ], [
        ('Volume', 'ui2', False, ()), ('Mute', 'boolean', False, ()), ('PresetNameList', 'string', False, ()), ('LastChange', 'string', True, ()),
        ('A_ARG_TYPE_InstanceID', 'ui4', False, ()), ('A_ARG_TYPE_Channel', 'string', False, ('Master',)),
        ('A_ARG_TYPE_PresetName', 'string', False, ('FactoryDefaults',)),
    ]),
    'ConnectionManager': _scpd([
        ('GetProtocolInfo', [('Source', 'out', 'SourceProtocolInfo'), ('Sink', 'out', 'SinkProtocolInfo')]),
        ('GetCurrentConnectionIDs', [('ConnectionIDs', 'out', 'CurrentConnectionIDs')]),
        ('GetCurrentConnectionInfo', [('ConnectionID', 'in', 'A_ARG_TYPE_ConnectionID'), ('RcsID', 'out', 'A_ARG_TYPE_RcsID'),
                                      ('AVTransportID', 'out', 'A_ARG_TYPE_AVTransportID'), ('ProtocolInfo', 'out', 'A_ARG_TYPE_ProtocolInfo'),
                                      ('PeerConnectionManager', 'out', 'A_ARG_TYPE_ConnectionManager'), ('PeerConnectionID', 'out', 'A_ARG_TYPE_ConnectionID'),
                                      ('Direction', 'out', 'A_ARG_TYPE_Direction'), ('Status', 'out', 'A_ARG_TYPE_ConnectionStatus')]),
    ], [
        ('SourceProtocolInfo', 'string', True, ()), ('SinkProtocolInfo', 'string', True, ()), ('CurrentConnectionIDs', 'string', True, ()),
        ('A_ARG_TYPE_ConnectionStatus', 'string', False, ('OK', 'ContentFormatMismatch', 'InsufficientBandwidth', 'UnreliableChannel', 'Unknown')),
        ('A_ARG_TYPE_ConnectionManager', 'string', False, ()), ('A_ARG_TYPE_Direction', 'string', False, ('Input', 'Output')),
        ('A_ARG_TYPE_ProtocolInfo', 'string', False, ()), ('A_ARG_TYPE_ConnectionID', 'i4', False, ()),
        ('A_ARG_TYPE_AVTransportID', 'i4', False, ()), ('A_ARG_TYPE_RcsID', 'i4', False, ()),
    ]),
}


# ---- SOAP --------------------------------------------------------------------------------------------------------------

def soap_action(header):
    """« "urn:schemas-upnp-org:service:AVTransport:1#Play" » → (service type, action)."""
    value = str(header or '').strip().strip('"')
    service, sep, action = value.rpartition('#')
    return (service, action) if sep and re.fullmatch(r'[A-Za-z]{1,40}', action) else ('', '')


def soap_arg(body, name):
    """The text of element ``name`` (any namespace prefix) in a SOAP body, unescaped; '' when absent."""
    # The opening tag, then its end from there, once each: an opening tag never closed costs one reading of the body, not
    # one per tag (any device of the network may send it).
    prefix = r'(?:[A-Za-z_][\w.-]{0,30}:)?' + re.escape(name)
    start = re.search('<' + prefix + r'(?:\s[^>]{0,400})?>|<' + prefix + '/>', body)
    if not start or start.group(0).endswith('/>'):
        return ''
    end = re.compile('</' + prefix + r'\s{0,40}>').search(body, start.end())
    return html.unescape(body[start.end():end.start()]) if end else ''


def soap_reply(service, action, values=()):
    args = ''.join(f'<{k}>{X(str(v))}</{k}>' for k, v in values)
    return ('<?xml version="1.0" encoding="utf-8"?>\n<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" '
            's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>'
            f'<u:{action}Response xmlns:u="{service}">{args}</u:{action}Response></s:Body></s:Envelope>').encode()


def soap_fault(code, text):
    return ('<?xml version="1.0" encoding="utf-8"?>\n<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" '
            's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><s:Fault><faultcode>s:Client</faultcode>'
            '<faultstring>UPnPError</faultstring><detail><UPnPError xmlns="urn:schemas-upnp-org:control-1-0">'
            f'<errorCode>{int(code)}</errorCode><errorDescription>{X(text)}</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>').encode()


def clock(seconds):
    s = max(0, int(seconds or 0))
    return f'{s // 3600}:{s // 60 % 60:02d}:{s % 60:02d}'


def parse_clock(text):
    m = re.fullmatch(r'\s*(\d{1,4}):(\d{1,2}):(\d{1,2})(?:\.\d+)?\s*', str(text or ''))
    if not m:
        m2 = re.fullmatch(r'\s*(\d{1,6})(?:\.\d+)?\s*', str(text or ''))
        return int(m2.group(1)) if m2 else None
    h, mi, s = (int(x) for x in m.groups())
    return h * 3600 + mi * 60 + s


def didl_title(meta):
    m = re.search(r'<dc:title>(.{0,500}?)</dc:title>', html.unescape(meta or '') if '&lt;' in (meta or '') else (meta or ''), re.S)
    return html.unescape(m.group(1)).strip()[:200] if m else ''


def is_playlist(url, meta=''):
    path = urllib.parse.urlsplit(url).path.lower()
    return path.endswith(('.m3u8', '.m3u')) or 'mpegurl' in (meta or '').lower()


# ---- SSDP --------------------------------------------------------------------------------------------------------------

def search_targets(udn):
    return ['upnp:rootdevice', f'uuid:{udn}', DEVICE_TYPE, *SERVICES.values()]


def _usn(udn, st):
    return f'uuid:{udn}' if st == f'uuid:{udn}' else f'uuid:{udn}::{st}'


def ssdp_replies(datagram, udn, location, server):
    """The answers to one datagram: none unless it is an M-SEARCH (ssdp:discover) for something this device is."""
    try:
        text = datagram[:2048].decode('utf-8', 'replace')
    except AttributeError:
        return []
    lines = text.split('\r\n')
    if not lines or not lines[0].upper().startswith('M-SEARCH * HTTP/1.1'):
        return []
    headers = {}
    for line in lines[1:]:
        k, sep, v = line.partition(':')
        if sep:
            headers[k.strip().upper()] = v.strip()
    if headers.get('MAN', '').strip('"') != 'ssdp:discover':
        return []
    st = headers.get('ST', '')
    targets = search_targets(udn)
    wanted = targets if st == 'ssdp:all' else [st] if st in targets else []
    return [('HTTP/1.1 200 OK\r\n' f'CACHE-CONTROL: max-age={MAX_AGE}\r\n' 'EXT:\r\n' f'LOCATION: {location}\r\n' f'SERVER: {server}\r\n'
             f'ST: {t}\r\n' f'USN: {_usn(udn, t)}\r\n' 'Content-Length: 0\r\n\r\n').encode() for t in wanted]


def ssdp_notify(udn, location, server, alive=True):
    out = []
    for t in search_targets(udn):
        head = f'NOTIFY * HTTP/1.1\r\nHOST: {SSDP_ADDR}:{SSDP_PORT}\r\nNT: {t}\r\nNTS: ssdp:{"alive" if alive else "byebye"}\r\nUSN: {_usn(udn, t)}\r\n'
        if alive:
            head += f'CACHE-CONTROL: max-age={MAX_AGE}\r\nLOCATION: {location}\r\nSERVER: {server}\r\n'
        out.append((head + 'Content-Length: 0\r\n\r\n').encode())
    return out


class _Ssdp(asyncio.DatagramProtocol):
    def __init__(self, owner):
        self.owner = owner
        self.transport = None
        self.budget = [0.0, 0]

    def connection_made(self, transport):
        self.transport = transport

    def datagram_received(self, data, addr):
        if not self.owner.peer_ok(addr[0]):
            return
        now = time.monotonic()
        if now - self.budget[0] > 1:
            self.budget = [now, 0]
        if self.budget[1] > 40:
            return                       # a flood: no more answers this second
        replies = ssdp_replies(data, self.owner.udn, self.owner.location(), self.owner.server)
        self.budget[1] += len(replies)
        if replies:
            asyncio.get_event_loop().call_later(random.uniform(0.05, 0.5), self._send, replies, addr)

    def _send(self, replies, addr):
        if self.transport is None:
            return
        for r in replies:
            try:
                self.transport.sendto(r, addr)
            except OSError:
                pass


# ---- the renderer ------------------------------------------------------------------------------------------------------

class Renderer:
    """``deliver(what, payload, mode)`` (async) hands a request or a command to the console and returns the request's id;
    ``report(cast_id, state)`` is told what the console plays. ``notify`` sends one GENA event (replaced in the tests)."""

    def __init__(self, udn, deliver, name, version, jellyfin_server=lambda: '', notify=None, peer_ok=net.allowed_peer):
        self.udn, self.deliver, self.name, self.version = udn, deliver, name, version
        self.jellyfin_server = jellyfin_server
        self.server = f'Linux UPnP/1.0 MediaDeck/{version}'
        self.peer_ok = peer_ok          # « Réseau local seulement » (net.peer_ok), for HTTP and SSDP alike
        self.lan = net.LanServer(self.respond, max_body=MAX_BODY, peer_ok=peer_ok)
        self.ssdp = None
        self.announcer = None
        self.address = ''
        self.subs = {}               # sid -> {'service', 'callback', 'seq', 'until', 'peer'}
        self.notify = notify or self._notify
        self.reset()

    def reset(self):
        self.uri, self.meta, self.title = '', '', ''
        self.transport = 'NO_MEDIA_PRESENT'
        self.pending = False
        self.cast_id = ''
        self.position, self.duration = 0.0, 0.0
        self.volume, self.muted = 100, False

    def location(self):
        return f'http://{self.address or net.lan_address()}:{self.lan.port}/dlna/description.xml'

    # ---- what the console plays ----------------------------------------------------------------------------------------
    async def report(self, cast_id, state):
        before = self.transport
        if not self.cast_id or cast_id != self.cast_id or state is None:
            if self.transport in ('PLAYING', 'PAUSED_PLAYBACK', 'TRANSITIONING') and self.cast_id:
                self.transport, self.pending, self.position = 'STOPPED', True, 0.0
        else:
            self.position, self.duration = float(state.get('position') or 0), float(state.get('length') or 0)
            self.transport = 'STOPPED' if state.get('ended') or state.get('status') == 'Stopped' else 'PLAYING' if state.get('status') == 'Playing' else 'PAUSED_PLAYBACK'
            if 'volume' in state:
                self.volume = int(round(max(0.0, min(1.0, float(state.get('volume') or 0))) * 100))
        if self.transport != before:
            await self.event('AVTransport')

    # ---- SOAP actions --------------------------------------------------------------------------------------------------
    async def _play(self):
        if self.pending and self.uri:
            self.pending = False
            self.transport = 'TRANSITIONING'
            target = self.uri
            try:
                req = links.convert(target, self.jellyfin_server())
            except links.LinkError:
                req = {'service': 'url', 'kind': 'hls' if is_playlist(target, self.meta) else 'file', 'id': target, 'start': 0,
                       'title': self.title, 'label': 'DLNA'}
            req['origin'] = 'dlna'
            self.cast_id = await self.deliver('play', req, 'now') or ''
        elif self.transport == 'PAUSED_PLAYBACK':
            await self.deliver('control', {'do': 'play'}, None)
            self.transport = 'PLAYING'
        await self.event('AVTransport')

    async def action(self, service, name, body):
        """(status, SOAP body) for one action."""
        st = SERVICES.get(service, '')
        if service == 'AVTransport':
            if name == 'SetAVTransportURI':
                uri = soap_arg(body, 'CurrentURI').strip()
                try:
                    links.media_url(uri)
                except links.LinkError:
                    return 500, soap_fault(714, 'Illegal MIME-type')
                meta = soap_arg(body, 'CurrentURIMetaData')[:16384]
                was_playing = self.transport in ('PLAYING', 'TRANSITIONING')
                self.uri, self.meta, self.title = uri, meta, didl_title(meta)
                self.transport, self.pending, self.position, self.duration = 'STOPPED', True, 0.0, 0.0
                if was_playing:
                    await self._play()            # a renderer that plays takes the new address at once
                else:
                    await self.event('AVTransport')
                return 200, soap_reply(st, name)
            if name == 'SetNextAVTransportURI':
                return 200, soap_reply(st, name)
            if name == 'Play':
                if not self.uri:
                    return 500, soap_fault(701, 'Transition not available')
                await self._play()
                return 200, soap_reply(st, name)
            if name == 'Pause':
                await self.deliver('control', {'do': 'pause'}, None)
                if self.transport == 'PLAYING':
                    self.transport = 'PAUSED_PLAYBACK'
                    await self.event('AVTransport')
                return 200, soap_reply(st, name)
            if name == 'Stop':
                if self.cast_id and self.transport != 'STOPPED':
                    await self.deliver('control', {'do': 'stop'}, None)
                self.transport = 'STOPPED' if self.uri else 'NO_MEDIA_PRESENT'
                self.pending, self.position = bool(self.uri), 0.0
                await self.event('AVTransport')
                return 200, soap_reply(st, name)
            if name == 'Seek':
                unit, target = soap_arg(body, 'Unit').strip(), soap_arg(body, 'Target')
                to = parse_clock(target) if unit in ('REL_TIME', 'ABS_TIME') else None
                if to is None:
                    return 500, soap_fault(710, 'Seek mode not supported')
                await self.deliver('control', {'do': 'seek_to', 'value': float(to)}, None)
                self.position = float(to)
                return 200, soap_reply(st, name)
            if name in ('Next', 'Previous'):
                await self.deliver('control', {'do': name.lower()}, None)
                return 200, soap_reply(st, name)
            if name == 'GetPositionInfo':
                return 200, soap_reply(st, name, [('Track', 1 if self.uri else 0), ('TrackDuration', clock(self.duration)),
                                                  ('TrackMetaData', self.meta or 'NOT_IMPLEMENTED'), ('TrackURI', self.uri),
                                                  ('RelTime', clock(self.position)), ('AbsTime', clock(self.position)),
                                                  ('RelCount', 2147483647), ('AbsCount', 2147483647)])
            if name == 'GetTransportInfo':
                return 200, soap_reply(st, name, [('CurrentTransportState', self.transport), ('CurrentTransportStatus', 'OK'), ('CurrentSpeed', '1')])
            if name == 'GetMediaInfo':
                return 200, soap_reply(st, name, [('NrTracks', 1 if self.uri else 0), ('MediaDuration', clock(self.duration)), ('CurrentURI', self.uri),
                                                  ('CurrentURIMetaData', self.meta), ('NextURI', ''), ('NextURIMetaData', ''),
                                                  ('PlayMedium', 'NETWORK'), ('RecordMedium', 'NOT_IMPLEMENTED'), ('WriteStatus', 'NOT_IMPLEMENTED')])
            if name == 'GetTransportSettings':
                return 200, soap_reply(st, name, [('PlayMode', 'NORMAL'), ('RecQualityMode', 'NOT_IMPLEMENTED')])
            if name == 'GetCurrentTransportActions':
                return 200, soap_reply(st, name, [('Actions', 'Play,Pause,Stop,Seek' if self.uri else '')])
            if name == 'GetDeviceCapabilities':
                return 200, soap_reply(st, name, [('PlayMedia', 'NETWORK'), ('RecMedia', 'NOT_IMPLEMENTED'), ('RecQualityModes', 'NOT_IMPLEMENTED')])
        elif service == 'RenderingControl':
            if name == 'GetVolume':
                return 200, soap_reply(st, name, [('CurrentVolume', self.volume)])
            if name == 'SetVolume':
                try:
                    self.volume = int(max(0, min(100, int(soap_arg(body, 'DesiredVolume').strip()))))
                except ValueError:
                    return 500, soap_fault(402, 'Invalid Args')
                await self.deliver('control', {'do': 'volume', 'value': 0 if self.muted else self.volume}, None)
                await self.event('RenderingControl')
                return 200, soap_reply(st, name)
            if name == 'GetMute':
                return 200, soap_reply(st, name, [('CurrentMute', 1 if self.muted else 0)])
            if name == 'SetMute':
                self.muted = soap_arg(body, 'DesiredMute').strip().lower() in ('1', 'true', 'yes')
                await self.deliver('control', {'do': 'mute' if self.muted else 'unmute'}, None)
                await self.event('RenderingControl')
                return 200, soap_reply(st, name)
            if name == 'ListPresets':
                return 200, soap_reply(st, name, [('CurrentPresetNameList', 'FactoryDefaults')])
            if name == 'SelectPreset':
                return 200, soap_reply(st, name)
        elif service == 'ConnectionManager':
            if name == 'GetProtocolInfo':
                return 200, soap_reply(st, name, [('Source', ''), ('Sink', SINK)])
            if name == 'GetCurrentConnectionIDs':
                return 200, soap_reply(st, name, [('ConnectionIDs', '0')])
            if name == 'GetCurrentConnectionInfo':
                return 200, soap_reply(st, name, [('RcsID', 0), ('AVTransportID', 0), ('ProtocolInfo', ''), ('PeerConnectionManager', ''),
                                                  ('PeerConnectionID', -1), ('Direction', 'Input'), ('Status', 'OK')])
        return 500, soap_fault(401, 'Invalid Action')

    # ---- events (GENA) -------------------------------------------------------------------------------------------------
    def last_change(self, service):
        if service == 'AVTransport':
            inner = (f'<Event xmlns="urn:schemas-upnp-org:metadata-1-0/AVT/"><InstanceID val="0"><TransportState val="{self.transport}"/>'
                     f'<TransportStatus val="OK"/><CurrentTrackURI val="{X(self.uri)}"/><AVTransportURI val="{X(self.uri)}"/>'
                     f'<CurrentTrackDuration val="{clock(self.duration)}"/><CurrentTransportActions val="{"Play,Pause,Stop,Seek" if self.uri else ""}"/>'
                     '</InstanceID></Event>')
            return [('LastChange', inner)]
        if service == 'RenderingControl':
            inner = (f'<Event xmlns="urn:schemas-upnp-org:metadata-1-0/RCS/"><InstanceID val="0"><Volume channel="Master" val="{self.volume}"/>'
                     f'<Mute channel="Master" val="{1 if self.muted else 0}"/></InstanceID></Event>')
            return [('LastChange', inner)]
        return [('SourceProtocolInfo', ''), ('SinkProtocolInfo', SINK), ('CurrentConnectionIDs', '0')]

    @staticmethod
    def propertyset(values):
        props = ''.join(f'<e:property><{k}>{X(v)}</{k}></e:property>' for k, v in values)
        return f'<?xml version="1.0" encoding="utf-8"?>\n<e:propertyset xmlns:e="urn:schemas-upnp-org:event-1-0">{props}</e:propertyset>'.encode()

    async def event(self, service):
        now = time.monotonic()
        self.subs = {k: v for k, v in self.subs.items() if v['until'] >= now}
        await asyncio.gather(*(self._send_event(sid, sub) for sid, sub in list(self.subs.items()) if sub['service'] == service))

    async def _send_event(self, sid, sub):
        body = self.propertyset(self.last_change(sub['service']))
        seq = sub['seq']
        sub['seq'] = (seq + 1) % 4294967296 or 1
        try:
            await asyncio.wait_for(self.notify(sub['callback'], sid, seq, body), EVENT_S)
            sub['missed'] = 0
        except (OSError, asyncio.TimeoutError, ValueError):
            sub['missed'] = sub.get('missed', 0) + 1
            if sub['missed'] >= EVENT_MISSES and self.subs.get(sid) is sub:
                del self.subs[sid]

    @staticmethod
    async def _notify(callback, sid, seq, body):
        parts = urllib.parse.urlsplit(callback)
        reader, writer = await asyncio.wait_for(asyncio.open_connection(parts.hostname, parts.port or 80), 5)
        try:
            head = (f'NOTIFY {parts.path or "/"}{"?" + parts.query if parts.query else ""} HTTP/1.1\r\nHOST: {parts.netloc}\r\n'
                    'CONTENT-TYPE: text/xml; charset="utf-8"\r\nNT: upnp:event\r\nNTS: upnp:propchange\r\n'
                    f'SID: {sid}\r\nSEQ: {seq}\r\nCONTENT-LENGTH: {len(body)}\r\nConnection: close\r\n\r\n')
            writer.write(head.encode('latin-1') + body)
            await writer.drain()
            await asyncio.wait_for(reader.readline(), 5)
        finally:
            writer.close()

    def subscribe(self, service, headers, peer):
        """(status, extra headers, sid of a new subscription or '')."""
        sid = headers.get('sid', '')
        timeout = SUB_TIMEOUT
        if sid:                                   # a renewal
            sub = self.subs.get(sid)
            if not sub or headers.get('callback'):
                return 412, (), ''
            sub['until'] = time.monotonic() + timeout
            return 200, (('SID', sid), ('TIMEOUT', f'Second-{timeout}')), ''
        if headers.get('nt') != 'upnp:event':
            return 412, (), ''
        callbacks = re.findall(r'<([^<>\s]{1,300})>', headers.get('callback', ''))
        callback = next((c for c in callbacks if self._callback_ok(c, peer)), '')
        if not callback:
            return 412, (), ''
        now = time.monotonic()
        self.subs = {k: v for k, v in self.subs.items() if v['until'] >= now}
        if len(self.subs) >= MAX_SUBS:
            oldest = min(self.subs, key=lambda k: self.subs[k]['until'])
            del self.subs[oldest]
        sid = f'uuid:{_uuid.uuid4()}'
        self.subs[sid] = {'service': service, 'callback': callback, 'seq': 0, 'until': now + timeout, 'peer': peer}
        return 200, (('SID', sid), ('TIMEOUT', f'Second-{timeout}'), ('SERVER', self.server)), sid

    @staticmethod
    def _callback_ok(callback, peer):
        """Events go back only to the device that subscribed, over plain HTTP on the local network."""
        try:
            parts = urllib.parse.urlsplit(callback)
            port = parts.port
        except ValueError:
            return False
        host = (parts.hostname or '').lower()
        same = host == str(peer).split('%', 1)[0].lower() or host == str(peer).lower().removeprefix('::ffff:')
        return parts.scheme == 'http' and same and net.allowed_peer(host) and (port is None or 0 < port < 65536)

    # ---- HTTP ----------------------------------------------------------------------------------------------------------
    async def respond(self, method, path, headers, body, peer):
        route = urllib.parse.urlsplit(path).path
        xml = 'text/xml; charset="utf-8"'
        if method in ('GET', 'HEAD'):
            if route == '/dlna/description.xml':
                return 200, xml, description(self.name(), self.udn, self.version), ()
            for s in SERVICES:
                if route == f'/dlna/{s}.xml':
                    return 200, xml, SCPD[s], ()
            return 404, 'text/plain', b'', ()
        if method == 'POST' and route.startswith('/dlna/ctl/'):
            service = route.rsplit('/', 1)[1]
            stype, action = soap_action(headers.get('soapaction'))
            if service not in SERVICES or stype != SERVICES[service]:
                return 500, xml, soap_fault(401, 'Invalid Action'), ()
            status, reply = await self.action(service, action, body.decode('utf-8', 'replace'))
            return status, xml, reply, (('EXT', ''), ('SERVER', self.server))
        if method in ('SUBSCRIBE', 'UNSUBSCRIBE') and route.startswith('/dlna/evt/'):
            service = route.rsplit('/', 1)[1]
            if service not in SERVICES:
                return 404, '', b'', ()
            if method == 'UNSUBSCRIBE':
                return (200 if self.subs.pop(headers.get('sid', ''), None) else 412), '', b'', ()
            status, extra, sid = self.subscribe(service, headers, peer)
            if sid:
                asyncio.get_event_loop().call_later(0.2, lambda: asyncio.ensure_future(self._send_event(sid, self.subs[sid])) if sid in self.subs else None)
            return status, '', b'', extra
        return 405, 'text/plain', b'', ()

    # ---- start and stop ------------------------------------------------------------------------------------------------
    async def start(self, port=DEFAULT_PORT, ssdp=True):
        self.address = net.lan_address()
        await self.lan.start(port)
        if ssdp:
            try:
                loop = asyncio.get_event_loop()
                sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                if hasattr(socket, 'SO_REUSEPORT'):
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
                sock.bind(('', SSDP_PORT))
                sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 2)
                self._join(sock)
                sock.setblocking(False)
                self.ssdp, _ = await loop.create_datagram_endpoint(lambda: _Ssdp(self), sock=sock)
                self.announcer = loop.create_task(self._announce())
            except OSError:
                await self.stop()
                raise
        return self.lan.port

    def _join(self, sock):
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, struct.pack('4s4s', socket.inet_aton(SSDP_ADDR), socket.inet_aton(self.address)))
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(self.address))

    def _follow_address(self):
        """The console's address looked at again before each announce: a network that came after the start, another lease.
        True when it changed (the new one is announced, and listened to for searches)."""
        now = net.lan_address()
        if now == self.address or now.startswith('127.'):
            return False                    # the network is away for now: the address known stays
        self.address = now
        try:
            self._join(self.ssdp.get_extra_info('socket'))
        except (OSError, AttributeError):
            pass                            # already joined there, or closing
        return True

    async def _announce(self):
        while True:
            self._follow_address()
            for _ in range(2):
                for m in ssdp_notify(self.udn, self.location(), self.server):
                    try:
                        self.ssdp.sendto(m, (SSDP_ADDR, SSDP_PORT))
                    except (OSError, AttributeError):
                        pass
                await asyncio.sleep(0.3)
            since = time.monotonic()
            while time.monotonic() - since < NOTIFY_EVERY:
                await asyncio.sleep(NO_NETWORK_EVERY if self.address.startswith('127.') else ADDRESS_EVERY)
                if self._follow_address():
                    break                   # announced at once at its new address

    def stop_now(self):
        """The plugin's stop, without one await — Decky 3.3.1's listener spins without yielding once its socket is closed: the byebye of SSDP still sent (a datagram, no wait)."""
        if self.announcer:
            self.announcer.cancel()
            self.announcer = None
        if self.ssdp:
            for m in ssdp_notify(self.udn, self.location(), self.server, alive=False):
                try:
                    self.ssdp.sendto(m, (SSDP_ADDR, SSDP_PORT))
                except OSError:
                    pass
            self.ssdp.close()
            self.ssdp = None
        self.lan.stop_now()
        self.subs.clear()
        self.reset()

    async def stop(self):
        if self.announcer:
            self.announcer.cancel()
            self.announcer = None
        if self.ssdp:
            for m in ssdp_notify(self.udn, self.location(), self.server, alive=False):
                try:
                    self.ssdp.sendto(m, (SSDP_ADDR, SSDP_PORT))
                except OSError:
                    pass
            self.ssdp.close()
            self.ssdp = None
        await self.lan.stop()
        self.subs.clear()
        self.reset()

    def running(self):
        return self.lan.running()
