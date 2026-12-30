// Cast — Settings › Cast: the four receivers, each with its setting and its state, the code and the QR of
// « Envoyer à la console », YouTube's TV code, and which app reaches the console by which way. The state is read every
// 4 s while this section is on screen, never otherwise; YouTube's code is asked while it shows (the backend keeps it five
// minutes).
import { CSSProperties, ReactNode, useEffect, useState } from 'react';
import { Focusable } from '@decky/ui';
import { callable } from '@decky/api';
import { FaGamepad, FaMobileAlt, FaNetworkWired, FaTrashAlt, FaYoutube, FaFilm, FaShieldAlt } from 'react-icons/fa';
import * as api from './api';
import { Qr } from './connect';
import { tr } from './i18n';
import { cx, CxButton, cxMix, CxRow, CxStatus, type CxTone } from './ui/console';
import { fs } from './look';
import { CARD, Switch } from './choice';
import { useGame } from './useGame';

type Receiver = { on: boolean; state?: string; message?: string; error?: string };
export type CastStatus = { ok: boolean; name: string; label: string; in_game: boolean; paused: boolean; firewall: string;
  lan_only?: boolean; lan?: string[];   // « Réseau local seulement », and the subnets of the wired and Wi-Fi interfaces
  send: Receiver & { running: boolean; url?: string; qr?: string; code?: string; phones?: number; locked?: number; port?: number };
  jellyfin: Receiver & { account: boolean };
  youtube: Receiver & { remotes: number; code: string };
  dlna: Receiver & { running: boolean; port: number } };

const castStatus = callable<[], CastStatus>('cast_status');
const castForget = callable<[], { ok: boolean }>('cast_forget');
const castYoutubeCode = callable<[], { ok: boolean; code: string }>('cast_youtube_code');

const muted = cx.dim;
const MONO = 'ui-monospace, "JetBrains Mono", "DejaVu Sans Mono", monospace';

// A block of text the controller can reach (so that the page scrolls to it), with no movement on focus.
function Text({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <Focusable noFocusRing onActivate={() => {}} onOKActionDescription="" focusClassName="cx-focus-flat" style={{ ...CARD, ...style }}>{children}</Focusable>;
}
function State({ tone, label, detail }: { tone: CxTone; label: string; detail?: string }) {
  return <div style={{ color: cx.text, fontSize: fs(16), padding: '0 22px', marginTop: -4 }}><CxStatus tone={tone} label={label} detail={detail} /></div>;
}

// « Envoyer à la console »: how many phones are paired, then « Détails » — folded each time the page opens — over the
// pairing code, the QR and the page's address. That address is the console's own on the home network, and the code lets a
// phone in: neither is on screen before the player asks for it (a capture of the Settings, a guest on the sofa).
export function SendPanel({ st }: { st: CastStatus }) {
  const [open, setOpen] = useState(false);
  const s = st.send;
  if (!s.running) return null;
  const digits = (s.code || '').split('');
  const phones = s.phones || 0;
  return <>
    <CxRow label={tr('Détails', 'Details')} onActivate={() => setOpen(!open)} props={{ 'aria-expanded': open, 'data-md-pairing': open ? 'open' : 'closed' }}
      description={(phones > 0 ? tr(`${phones} téléphone${phones > 1 ? 's' : ''} associé${phones > 1 ? 's' : ''}. `, `${phones} phone${phones > 1 ? 's' : ''} paired. `) : '')
        + tr('Le code d’association, le QR et l’adresse de la page, pour associer un téléphone.', 'The pairing code, the QR and the page’s address, to pair a phone.')}
      legend={{ ok: open ? tr('Replier', 'Collapse') : tr('Déplier', 'Expand') }}><span aria-hidden="true" style={{ opacity: 0.6 }}>{open ? '▴' : '▾'}</span></CxRow>
    {open && <Text style={{ display: 'flex', gap: 28, alignItems: 'center', flexWrap: 'wrap' }}>
      <div data-md-pairing-qr="" style={{ flex: '0 0 auto' }}>{s.qr && <Qr text={s.qr} size={200} />}</div>
      <div style={{ flex: 1, minWidth: 300 }}>
        <div style={{ color: muted, fontSize: fs(16) }}>{tr('Code d’association', 'Pairing code')}</div>
        <div aria-label={s.code} data-md-pairing-code="" style={{ display: 'flex', gap: 8, margin: '8px 0 16px' }}>
          {digits.map((d, i) => <span key={i} style={{ width: 48, height: 64, display: 'grid', placeItems: 'center', borderRadius: 10, background: cxMix(cx.text, 8),
            boxShadow: `inset 0 0 0 1px ${cx.line}`, color: cx.text, fontFamily: MONO, fontSize: fs(36), fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{d}</span>)}
        </div>
        <div data-md-pairing-address="" style={{ color: cx.text, fontSize: fs(17), fontFamily: MONO }}>{s.url}</div>
        <div style={{ color: muted, fontSize: fs(16), marginTop: 8, lineHeight: 1.45 }}>
          {tr('Le téléphone s’associe seul en lisant le QR, sur le même réseau ; sinon, ouvrir l’adresse et saisir le code.',
            'Scan the QR with the phone, on the same network: it pairs by itself. Or open the address and type the code.')}
        </div>
      </div>
    </Text>}
    {st.firewall && <State tone="warn" label={tr(`Pare-feu ${st.firewall} actif : le port TCP ${s.port} doit être autorisé sur le réseau local.`, `Firewall ${st.firewall} active: allow TCP port ${s.port} on the local network.`)} />}
  </>;
}

function YoutubeCode({ code }: { code: string }) {
  return (
    <Text>
      <div style={{ color: muted, fontSize: fs(16) }}>{tr('Code TV', 'TV code')}</div>
      <div style={{ color: cx.text, fontFamily: MONO, fontSize: fs(40), fontWeight: 600, letterSpacing: 2, fontVariantNumeric: 'tabular-nums', margin: '4px 0 8px' }}>{code}</div>
      <div style={{ color: muted, fontSize: fs(16), lineHeight: 1.45 }}>
        {tr('Appli YouTube › Paramètres › Regarder sur la télé › Associer avec un code TV. Une fois associée, la console reste dans le bouton de diffusion du téléphone. Le code change toutes les cinq minutes.',
          'YouTube app › Settings › Watch on TV › Link with TV code. Once linked, the console stays in the phone’s cast button. The code changes every five minutes.')}
      </div>
    </Text>
  );
}

const WAYS: [string, string][] = [
  ['Jellyfin, Findroid', tr('« Lire sur » dans l’appli (le compte de la console doit être connecté)', '“Play on” in the app (the console’s account must be signed in)')],
  ['YouTube, YouTube Music', tr('« Associer à la TV » par code, ou « Partager »', '“Link with TV code”, or “Share”')],
  ['LibreTube, NewPipe', tr('« Partager »', '“Share”')],
  ['Twitch, Xtra', tr('« Partager »', '“Share”')],
  ['Kick', tr('« Partager »', '“Share”')],
  ['BubbleUPnP', tr('DLNA', 'DLNA')],
];

function Help() {
  return (
    <Text>
      <div style={{ color: cx.text, fontSize: fs(18), fontWeight: 600, marginBottom: 8 }}>{tr('Quelle appli, quelle voie', 'Which app, which method')}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, auto) 1fr', columnGap: 24, rowGap: 8, fontSize: fs(16) }}>
        {WAYS.map(([app, way]) => [<span key={app} style={{ color: cx.text }}>{app}</span>, <span key={app + 'w'} style={{ color: muted }}>{way}</span>])}
      </div>
      <div style={{ color: muted, fontSize: fs(16), marginTop: 12, lineHeight: 1.45 }}>
        {tr('Sur le téléphone : ouvrir la page de la console, puis « Partager » et « Ajouter à l’écran d’accueil » dans le menu du navigateur. Sans installation, le lien se colle dans la page.',
          '“Share”: open the console’s page on the phone, then “Add to Home screen” in the browser’s menu. Without installing, paste the link in the page.')}
      </div>
    </Text>
  );
}

// What a player does not need to read — ports, Chrome's flags, why the Chromecast button does not
// see the console, how many networks were found (never their addresses: a public IPv6 prefix showed here) — folded under one « Détails techniques ▾ » row, one press away.
function Technical({ st }: { st: CastStatus | null }) {
  const [open, setOpen] = useState(false);
  const line = (text: string) => <div style={{ color: muted, fontSize: fs(16), lineHeight: 1.45, marginTop: 8, maxWidth: cx.measure }}>{text}</div>;
  return <>
    <CxRow label={tr('Détails techniques', 'Technical details')} onActivate={() => setOpen(!open)} props={{ 'aria-expanded': open }}
      legend={{ ok: open ? tr('Replier', 'Collapse') : tr('Déplier', 'Expand') }}><span aria-hidden="true" style={{ opacity: 0.6 }}>{open ? '▴' : '▾'}</span></CxRow>
    {open && <Text>
      {line(tr('Ports : « Envoyer à la console » en TCP 8796 ; DLNA en UDP 1900 et TCP 8797.', 'Ports: “Send to the console” on TCP 8796; DLNA on UDP 1900 and TCP 8797.'))}
      {!!st?.lan?.length && line(tr(`Réseaux de la maison trouvés : ${st.lan.length} (câble ou Wi-Fi). Leurs adresses ne sont pas affichées.`,
        `Home networks found: ${st.lan.length} (wired or Wi-Fi). Their addresses are not shown.`))}
      {line(tr('Chrome n’installe la page sur l’écran d’accueil que depuis une adresse sûre : activer chrome://flags › « Insecure origins treated as secure » avec l’adresse de la console, ou passer par un proxy HTTPS.',
        'Chrome only installs the page on the Home screen from a secure address: turn on chrome://flags › “Insecure origins treated as secure” with the console’s address, or go through your HTTPS proxy.'))}
      {line(tr('Le bouton Chromecast ne voit pas la console : un récepteur Google Cast doit être une application certifiée par Google, et les applis ne listent que les appareils qui répondent à son protocole authentifié.',
        'The Chromecast button does not see the console: a Google Cast receiver must be an application certified by Google, and the apps only list devices that answer its authenticated protocol.'))}
    </Text>}
  </>;
}

function jellyfinState(st: CastStatus): { tone: CxTone; label: string } | null {
  const j = st.jellyfin;
  if (!j.on) return null;
  if (!j.account) return { tone: 'info', label: tr('Un compte Jellyfin connecté (onglet Jellyfin) fait apparaître la console dans « Lire sur ».', 'Sign in to Jellyfin (Jellyfin tab) so the console appears in “Play on”.') };
  if (j.state === 'connected') return { tone: 'ok', label: tr(`Visible comme « ${st.label} » dans « Lire sur »`, `Shown as “${st.label}” in “Play on”`) };
  if (j.state === 'error') return { tone: 'error', label: j.message === 'session' ? tr('Session Jellyfin refusée : le compte est à reconnecter.', 'Jellyfin session refused: sign in again.') : tr('Serveur injoignable : nouvel essai bientôt.', 'Server unreachable: trying again soon.') };
  return { tone: 'busy', label: tr('Connexion au serveur…', 'Connecting to the server…') };
}

function youtubeState(st: CastStatus): { tone: CxTone; label: string } | null {
  const y = st.youtube;
  if (!y.on) return null;
  if (y.state === 'ready') return { tone: 'ok', label: y.remotes > 0 ? tr(`Prêt · ${y.remotes} téléphone${y.remotes > 1 ? 's' : ''} relié${y.remotes > 1 ? 's' : ''}`, `Ready · ${y.remotes} phone${y.remotes > 1 ? 's' : ''} connected`) : tr('Prêt', 'Ready') };
  if (y.state === 'error') return { tone: 'error', label: tr('YouTube ne répond pas : nouvel essai bientôt.', 'YouTube does not answer: trying again soon.') };
  return { tone: 'busy', label: tr('Connexion à YouTube…', 'Connecting to YouTube…') };
}

export function CastSection({ s }: { s: api.Settings }) {
  const save = (patch: Partial<api.Settings>) => void api.saveSettings(patch);
  const [st, setSt] = useState<CastStatus | null>(null);
  const [code, setCode] = useState('');
  const gaming = useGame();     // the page may stay under a game: nothing is read then
  useEffect(() => {
    if (gaming) return;
    let dead = false;
    const read = () => castStatus().then((x) => { if (!dead) setSt(x); }).catch(() => undefined);
    void read();
    const id = setInterval(read, 4000);
    return () => { dead = true; clearInterval(id); };
  }, [s.cast_send, s.cast_jellyfin, s.cast_youtube, s.cast_dlna, s.cast_in_game, s.cast_lan_only, gaming]);
  const ytReady = !!s.cast_youtube && st?.youtube.state === 'ready';
  useEffect(() => {
    if (!ytReady || gaming) { setCode(''); return; }
    let dead = false;
    const ask = () => castYoutubeCode().then((r) => { if (!dead && r.code) setCode(r.code); }).catch(() => undefined);
    void ask();
    const id = setInterval(ask, 30000);
    return () => { dead = true; clearInterval(id); };
  }, [ytReady, gaming]);
  // The name the phones see (the backend's device label) is quoted only once it is known; never the plugin's
  const name = st?.label || '';
  const jf = st && jellyfinState(st), yt = st && youtubeState(st);
  return <>
    <div style={{ color: muted, fontSize: fs(16), lineHeight: 1.45, margin: '-4px 0 4px' }}>
      {tr('Une vidéo ou un direct s’envoie depuis le téléphone. Chaque voie a son réglage ; rien n’écoute sur le réseau quand elle est coupée.',
        'Send a video or a live stream from your phone. Each method has its own switch; nothing listens on the network while it is off.')}
    </div>
    {st?.paused && <State tone="info" label={tr('Un jeu tourne : le cast attend sa fin (« Accepter le cast pendant un jeu » est coupé).', 'A game is running: casting waits until it ends (“Accept casting during a game” is off).')} />}
    <Switch icon={<FaMobileAlt />} label={tr('Envoyer à la console', 'Send to the console')}
      hint={tr('Une page sur le réseau local : coller un lien, ou le partager depuis n’importe quelle appli. YouTube, Twitch, Kick, Piped, Invidious et le serveur Jellyfin.',
        'A page on the local network: paste a link, or share it from any app. YouTube, Twitch, Kick, Piped, Invidious and your Jellyfin server.')}
      on={s.cast_send !== false} onChange={(v) => save({ cast_send: v })} />
    {s.cast_send !== false && st && (st.send.error
      ? <State tone="error" label={st.send.error === 'port' ? tr('Une autre application occupe déjà le port de cette page sur la console (voir Détails techniques).', 'Another application already holds this page’s port on the console (see Technical details).') : tr('La page n’a pas pu s’ouvrir.', 'The page could not open.')} />
      : <SendPanel st={st} />)}
    {s.cast_send !== false && st?.send.running && <Focusable flow-children="row" style={{ display: 'flex' }}>
      <CxButton icon={<FaTrashAlt />} onClick={() => { void castForget().then(() => castStatus().then(setSt)); }}>{tr('Oublier les téléphones', 'Forget the phones')}</CxButton>
    </Focusable>}
    <Switch icon={<FaFilm />} label={tr('Jellyfin · Lire sur', 'Jellyfin · Play on')}
      hint={name ? tr(`Les applis Jellyfin (officielle, Findroid…) voient « ${name} » dans « Lire sur » et la pilotent : lecture, pause, avance, volume.`,
        `Jellyfin apps (official, Findroid…) see “${name}” in “Play on” and drive it: play, pause, seek, volume.`)
        : tr('Les applis Jellyfin (officielle, Findroid…) voient la console dans « Lire sur » et la pilotent : lecture, pause, avance, volume.',
          'Jellyfin apps (official, Findroid…) see the console in “Play on” and drive it: play, pause, seek, volume.')}
      on={s.cast_jellyfin !== false} onChange={(v) => save({ cast_jellyfin: v })} />
    {jf && <State tone={jf.tone} label={jf.label} />}
    <Switch icon={<FaYoutube />} label={tr('YouTube · Associer à la TV', 'YouTube · Link with TV code')}
      hint={tr('Pour l’appli YouTube officielle et YouTube Music. La vidéo est lue par la source YouTube choisie dans Sources (sans instance, Piped ou Invidious), sans compte Google.',
        'For the official YouTube app and YouTube Music. The video is played by the YouTube source chosen in Sources (no instance, Piped or Invidious), without a Google account.')}
      on={!!s.cast_youtube} onChange={(v) => save({ cast_youtube: v })} />
    {yt && <State tone={yt.tone} label={yt.label} />}
    {ytReady && code && <YoutubeCode code={code} />}
    <Switch icon={<FaNetworkWired />} label={tr('DLNA / UPnP', 'DLNA / UPnP')}
      hint={tr('La console devient un lecteur réseau pour BubbleUPnP et les applis qui diffusent en UPnP.',
        'The console becomes a network player for BubbleUPnP and the apps that cast over UPnP.')}
      on={!!s.cast_dlna} onChange={(v) => save({ cast_dlna: v })} />
    {s.cast_dlna && st && (st.dlna.error
      ? <State tone="error" label={st.dlna.error === 'port' ? tr('Une autre application occupe déjà un port du DLNA sur la console (voir Détails techniques).', 'Another application already holds a DLNA port on the console (see Technical details).') : tr('Le lecteur DLNA n’a pas pu démarrer.', 'The DLNA player could not start.')} />
      : st.dlna.running ? <State tone="ok" label={tr(`Visible comme « ${name} » sur le réseau local`, `Shown as “${name}” on the local network`)} /> : null)}
    <Switch icon={<FaGamepad />} label={tr('Accepter le cast pendant un jeu', 'Accept casting during a game')}
      hint={s.cast_in_game !== false ? tr('Ce qui est envoyé pendant un jeu passe en image dans l’image (ou le son seul), comme « Pendant un jeu » le dit.', 'What is sent during a game goes to picture in picture (or sound only), as set in “While a game runs”.')
        : tr('Pendant un jeu, rien n’écoute : les récepteurs s’arrêtent et reprennent à la fin du jeu.', 'During a game nothing listens: the receivers stop and come back when it ends.')}
      on={s.cast_in_game !== false} onChange={(v) => save({ cast_in_game: v })} />
    {/* The phone's ports closed to the VPNs' private ranges */}
    <Switch icon={<FaShieldAlt />} label={tr('Réseau local seulement', 'Local network only')}
      hint={s.cast_lan_only !== false
        ? tr('« Envoyer à la console » et le DLNA ne répondent qu’aux appareils de la maison, en câble ou en Wi-Fi, jamais à travers un VPN (WireGuard, NetBird, Tailscale…).',
          '“Send to the console” and DLNA only answer devices on your home network, wired or Wi-Fi, never over a VPN (WireGuard, NetBird, Tailscale…).')
        : tr('Les appareils d’un VPN sont acceptés aussi, en plus de ceux de la maison.', 'Devices on a VPN are accepted too, as well as those at home.')}
      on={s.cast_lan_only !== false} onChange={(v) => save({ cast_lan_only: v })} />
    {/* Never an address on screen (the public IPv6 showed here); the networks are under « Détails techniques » */}
    {s.cast_lan_only !== false && st?.lan && <State tone={st.lan.length ? 'ok' : 'warn'}
      label={st.lan.length ? tr('Réseau de la maison détecté', 'Home network found')
        : tr('Aucune interface câblée ou Wi-Fi trouvée : seule la console elle-même est acceptée.', 'No wired or Wi-Fi interface found: only the console itself is accepted.')} />}
    <Help />
    <Technical st={st} />
  </>;
}
