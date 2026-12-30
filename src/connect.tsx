// Signing in from inside the app, on the tab of the service: a large QR code to a page on the local network (typed
// on the phone), Jellyfin's Quick Connect code, Twitch's device code. The same backend as the quick access menu.
import { useEffect, useRef, useState } from 'react';
import { Focusable } from '@decky/ui';
import { callable } from '@decky/api';
import { FaQrcode, FaSignOutAlt, FaUserCircle, FaKey, FaSearch, FaServer } from 'react-icons/fa';
import * as api from './api';
import qrcode from 'qrcode-generator';
import { holdTop } from './profiles';
import { tr } from './i18n';
import { useGame } from './useGame';
import { cx, CxButton, cxMix, CxRow, CxStatus, type CxTone } from './ui/console';
import { fs } from './look';
import type { Phone } from './ui/updates';
import { jellyfinChoices, type FoundServer } from './jfChoices';

const phoneStart = callable<[string], { ok: boolean; url?: string; error?: string; firewall?: string; port?: number }>('phone_start');
const phoneStatus = callable<[], { ok: boolean; state: string; message: string; kind: string; settings: api.Settings }>('phone_status');
const phoneStop = callable<[], { ok: boolean }>('phone_stop');
const jfQuick = callable<[string], { ok: boolean; code?: string; error?: string; cancelled?: boolean }>('jellyfin_quick_start');
// The Jellyfin servers of the home network (UDP 7359): a name and a key, never their address (jfChoices.ts)
const jfDiscover = callable<[], { ok: boolean; servers: FoundServer[] }>('jellyfin_discover');
const jfQuickFound = callable<[string], { ok: boolean; code?: string; error?: string; cancelled?: boolean }>('jellyfin_quick_found');
const twStart = callable<[], { ok: boolean; code?: string; uri?: string; error?: string }>('twitch_device_start');
const flowStatus = callable<[], { ok: boolean; kind: string; state: string; message: string; settings: api.Settings }>('flow_status');
// The page left (or the phone chosen instead): a Quick Connect code still waiting is given up in the backend
const flowStop = callable<[string], { ok: boolean; stopped?: boolean }>('flow_stop');
const logout = callable<[string], { ok: boolean; settings: api.Settings }>('account_logout');

export type Service = 'youtube' | 'twitch' | 'kick' | 'jellyfin';

// The repository of the updates typed on the phone, by the same page (settings › Updates, ui/updates.tsx).
export const updatesPhone: Phone = { start: () => phoneStart('updates'), stop: () => { void phoneStop(); }, Qr: ({ text, size }) => <Qr text={text} size={size} /> };

// A QR code, on the white it needs to be read (moved here from the quick access menu, which shows none any more).
export function Qr({ text, size = 200 }: { text: string; size?: number }) {
  const qr = qrcode(0, 'M');
  qr.addData(text); qr.make();
  return <div style={{ width: size, height: size, background: cx.paper, borderRadius: 8, padding: 6, margin: '6px auto' }}
    dangerouslySetInnerHTML={{ __html: qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true } as any) }} />;
}
const muted = cx.dim;

// Who is signed in on a service, or '' when nobody.
export function account(s: api.Settings, service: Service): string {
  if (service === 'youtube') return s.yt_provider === 'invidious' ? (s.invidious_account ? tr('compte Invidious', 'Invidious account') : '') : (s.piped_account ? s.piped_user : '');
  if (service === 'twitch') return s.twitch.account ? s.twitch.login : '';
  if (service === 'jellyfin') return s.jellyfin.token ? s.jellyfin.user_name : '';
  return '';
}

// The accounts kept on the console, by name — every one of them, also the YouTube instance not chosen now.
export function linkedAccounts(s: api.Settings): string[] {
  return [s.piped_account && 'Piped', s.invidious_account && 'Invidious', s.twitch.account && 'Twitch', s.jellyfin.token && 'Jellyfin'].filter(Boolean) as string[];
}

// The strip at the top of a tab: who is signed in, or a button to sign in. `top`: the tab's first row (Up stays here).
// Also the rows of Settings › Comptes (the quick access menu no longer has them).
export function AccountBar({ s, service, onConnect, say, top }: { s: api.Settings; service: Service; onConnect: () => void; say: (m: string) => void; top?: boolean }) {
  const who = account(s, service);
  if (service === 'kick') return null;
  const key = service === 'youtube' ? (s.yt_provider === 'invidious' ? 'invidious' : 'piped') : service;
  return (
    <Focusable flow-children="row" onGamepadDirection={top ? holdTop : undefined} style={{ display: 'flex', gap: 12, alignItems: 'center', margin: top ? '0 6px 14px' : 0, justifyContent: 'flex-end', flex: '0 0 auto' }}>
      {who ? <>
        <span style={{ color: muted, fontSize: fs(16), display: 'inline-flex', alignItems: 'center', gap: 8 }}><FaUserCircle /> {who}</span>
        <CxButton icon={<FaSignOutAlt />} onClick={async () => { const r = await logout(key); api.applySettings(r.settings); say(tr('Déconnecté', 'Signed out')); }}>{tr('Se déconnecter', 'Sign out')}</CxButton>
      </> : <CxButton icon={<FaUserCircle style={{ color: cx.accent }} />} onClick={onConnect}>{tr('Se connecter', 'Sign in')}</CxButton>}
    </Focusable>
  );
}

type Shown = { qr?: string; code?: string; text: string; poll: 'phone' | 'flow' } | null;

// The sign-in page of a service, full width: the ways it offers, then the code or the QR, then the result.
export function ConnectView({ s, service, onDone }: { s: api.Settings; service: Service; onDone: () => void }) {
  const [shown, setShown] = useState<Shown>(null);
  // A state of the charter (icon and sentence) rather than a mark written in front of the text.
  const [status, setStatusState] = useState<{ tone: CxTone; text: string } | null>(null);
  const setStatus = (text: string, tone: CxTone = 'error') => setStatusState(text ? { tone, text } : null);
  // The asking every 2 s rests while a game runs (the sign-in goes on in the backend) and starts again after it.
  const gaming = useGame();
  // A Jellyfin Quick Connect code is waiting: leaving the page gives it up, so the server saved is never replaced
  // by a code confirmed after the page was left (« page quittée : rien ne change »).
  const jfWaiting = useRef(false);
  // B pressed before the code came — the code was still being asked of the server, nothing waited
  // yet, and its five minutes of polls began after the page had gone. A code being asked is given up as one waiting; its
  // answer, when it comes, is dropped (and given up again, should the backend have started it all the same).
  const jfAsking = useRef(0);
  const gone = useRef(false);
  const giveUpQuick = () => {
    if (!jfWaiting.current && !jfAsking.current) return;
    jfWaiting.current = false; jfAsking.current = 0;
    void flowStop('jellyfin').catch(() => {});
  };
  useEffect(() => {
    if (!shown || gaming) return;
    const id = setInterval(async () => {
      const r = shown.poll === 'phone' ? await phoneStatus() : await flowStatus();
      if (r.state === 'done' || r.state === 'error' || r.state === 'expired') { if (shown.poll === 'flow') jfWaiting.current = false; }
      if (r.state === 'done') { api.applySettings(r.settings); setStatus(r.message || tr('Connecté', 'Signed in'), 'ok'); setShown(null); setTimeout(onDone, 1500); }
      else if (r.state === 'error' || r.state === 'expired') setStatus(r.message);
    }, 2000);
    return () => clearInterval(id);
  }, [shown, gaming]);
  useEffect(() => () => { gone.current = true; phoneStop(); giveUpQuick(); }, []);
  // On the Jellyfin tab, the servers of this network are looked for once when the page opens (about 2 s, one
  // broadcast), never during a game; « Rechercher sur ce réseau » asks again.
  const [found, setFound] = useState<FoundServer[] | null>(null);
  const [searching, setSearching] = useState(false);
  const search = async () => {
    if (searching) return;
    setSearching(true);
    try { const r = await jfDiscover(); setFound(r?.ok ? r.servers || [] : []); } catch { setFound([]); } finally { setSearching(false); }
  };
  useEffect(() => { if (service === 'jellyfin' && !gaming && found === null) void search(); }, [service, gaming]);

  const byPhone = async (kind: string, text: string) => {
    giveUpQuick();
    const r = await phoneStart(kind);
    if (!r.ok || !r.url) return setStatus(r.error || tr('Page impossible à ouvrir', 'Could not open the page'));
    // A firewall may stop the phone (Bazzite has one on by default): say which port to allow
    const wall = r.firewall ? ' ' + tr(`Pare-feu actif (${r.firewall}) : s’il empêche le téléphone de joindre la console, le port TCP ${r.port} est à autoriser le temps de la connexion.`,
      `Firewall on (${r.firewall}): if it stops the phone from reaching the console, allow TCP port ${r.port} for the sign-in.`) : '';
    setStatus(''); setShown({ qr: r.url, text: text + wall, poll: 'phone' });
  };
  const quick = async (key?: string) => {
    if (jfAsking.current) return;          // one code asked at a time: a second A while the server answers starts nothing
    const mine = Date.now() + Math.random();
    jfAsking.current = mine;
    let r: Awaited<ReturnType<typeof jfQuick>>;
    try { r = key ? await jfQuickFound(key) : await jfQuick(s.jellyfin.server); }
    catch { r = { ok: false }; }
    if (jfAsking.current !== mine) {
      // given up while asked (the page left, the phone chosen, another way): its code is never shown nor waited for
      if (r.ok && gone.current) void flowStop('jellyfin').catch(() => {});
      return;
    }
    jfAsking.current = 0;
    if (!r.ok) return r.cancelled ? undefined : setStatus(r.error || tr('Échec', 'Failed'));
    jfWaiting.current = true;
    setStatus(''); setShown({ code: r.code, poll: 'flow', text: tr('Dans une appli Jellyfin déjà connectée : Paramètres › Quick Connect, puis ce code.', 'In a Jellyfin app that is already signed in: Settings › Quick Connect, then enter this code.') });
  };
  const twitch = async () => {
    const r = await twStart();
    if (!r.ok) {
      if (r.error === 'client_id') return byPhone('twitch', tr('Twitch demande d’abord l’identifiant d’une application personnelle (dev.twitch.tv › Applications, type « Public ») : le saisir au téléphone, puis revenir ici.',
        'Twitch first needs the ID of one of your own applications (dev.twitch.tv › Applications, “Public” type): type it on your phone, then come back here.'));
      return setStatus(r.error || tr('Échec', 'Failed'));
    }
    setStatus(''); setShown({ code: r.code, qr: `${r.uri}?device-code=${r.code}`, poll: 'flow', text: tr('Lire le QR avec le téléphone, ou saisir le code sur twitch.tv/activate.', 'Scan, or go to twitch.tv/activate and type the code.') });
  };

  const name = service === 'youtube' ? (s.yt_provider === 'invidious' ? 'Invidious' : 'Piped') : service === 'twitch' ? 'Twitch' : 'Jellyfin';
  type Way = { id: string; label: string; icon: any; run: () => void; hint: string };
  const ways: Way[] = [], near: Way[] = [];   // near: the servers found on this network, under their own heading
  if (service === 'youtube' && s.yt_provider === 'piped') ways.push({ id: 'piped', label: tr('Par QR code', 'By QR code'), icon: <FaQrcode />, hint: tr('Instance, utilisateur et mot de passe tapés au téléphone.', 'Instance, user and password typed on the phone.'),
    run: () => byPhone('piped', tr('Scanner avec le téléphone (même réseau) et remplir la page.', 'Scan with your phone (same network) and fill in the page.')) });
  if (service === 'youtube' && s.yt_provider === 'invidious') ways.push({ id: 'invidious', label: tr('Par QR code', 'By QR code'), icon: <FaQrcode />, hint: tr('L’instance demande d’autoriser la console.', 'Your instance asks you to approve the console.'),
    run: () => byPhone('invidious', tr('Scanner avec le téléphone (même réseau), puis autoriser la console sur l’instance.', 'Scan with your phone (same network), then approve the console on your instance.')) });
  if (service === 'jellyfin') {
    const c = jellyfinChoices(found, !!s.jellyfin.server, searching);
    const icon = { found: <FaServer />, quick: <FaKey />, qr: <FaQrcode />, search: <FaSearch /> };
    const run = (k: (typeof c.ways)[number]) => k.kind === 'found' ? () => quick(k.key) : k.kind === 'quick' ? () => quick()
      : k.kind === 'search' ? () => { void search(); }
      : () => byPhone('jellyfin', tr('Scanner avec le téléphone (même réseau) et remplir la page.', 'Scan with your phone (same network) and fill in the page.'));
    for (const k of c.near) near.push({ id: k.id, label: k.label, hint: k.hint, icon: icon[k.kind], run: run(k) });
    for (const k of c.ways) ways.push({ id: k.id, label: k.label, hint: k.hint, icon: icon[k.kind], run: run(k) });
  }
  if (service === 'twitch') ways.push({ id: 'twitch', label: tr('Par code', 'With a code'), icon: <FaKey />, hint: tr('Un code à valider sur twitch.tv/activate.', 'A code to confirm on twitch.tv/activate.'), run: twitch });

  // a way to sign in is a line of a list: the kit's line, its one focus (the accent's fill)
  const wayRow = (w: Way) => <CxRow key={w.id} icon={w.icon} label={w.label} description={w.hint} onActivate={w.run} legend={{ ok: tr('Choisir', 'Choose') }} />;

  return (
    <Focusable flow-children="column" style={{ padding: '30px 48px 40px', display: 'flex', gap: 40, flexWrap: 'wrap' }}>
      <div style={{ flex: '1 1 420px', minWidth: 0 }}>
        <div style={{ color: cx.text, fontSize: fs(34), fontWeight: 800 }}>{tr(`Connexion à ${name}`, `Sign in to ${name}`)}</div>
        <div style={{ color: muted, fontSize: fs(17), marginTop: 10, lineHeight: 1.45, maxWidth: 620 }}>{{
          youtube: tr('Vos abonnements, votre fil et vos listes de lecture, à la place de ceux de la console.', 'Your subscriptions, feed and playlists, instead of the console’s.'),
          twitch: tr('Les chaînes suivies, en direct, en tête de l’onglet.', 'The channels you follow, live, at the top of the tab.'),
          jellyfin: tr('La médiathèque : films, séries, émissions, avec la reprise sur tous les appareils.', 'Your library: films, series and shows, with your progress on every device.'),
          kick: '' }[service]}</div>
        <Focusable autoFocus flow-children="column" style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 28, maxWidth: 520 }}>
          {!!near.length && <div style={{ color: cx.text, fontSize: fs(18), fontWeight: 700 }}>{tr('Serveurs trouvés sur ce réseau', 'Servers found on this network')}</div>}
          {near.map(wayRow)}
          {!!near.length && <div style={{ color: cx.text, fontSize: fs(18), fontWeight: 700, marginTop: 10 }}>{tr('Autres façons', 'Other ways')}</div>}
          {ways.map(wayRow)}
        </Focusable>
        {status && <div style={{ color: cx.text, fontSize: fs(17), marginTop: 20 }}><CxStatus tone={status.tone} label={status.text} /></div>}
      </div>
      <div style={{ flex: '0 0 360px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: 360,
        background: cx.surface, borderRadius: 20, padding: 24, textAlign: 'center' }}>
        {shown ? <>
          {shown.code && <div style={{ fontSize: fs(44), fontWeight: 800, letterSpacing: 6, color: cx.text, marginBottom: 12 }}>{shown.code}</div>}
          {shown.qr && <Qr text={shown.qr} size={260} />}
          <div style={{ color: cxMix(cx.text, 80), fontSize: fs(16), marginTop: 14, lineHeight: 1.4 }}>{shown.text}</div>
          <div style={{ color: muted, fontSize: fs(16), marginTop: 10 }}><CxStatus tone="busy" label={tr('En attente…', 'Waiting…')} /></div>
        </> : <div style={{ color: muted, fontSize: fs(16) }}>{tr('Choisir une façon de se connecter : le code ou le QR s’affiche ici.', 'Pick a way to sign in: the code or QR code appears here.')}</div>}
      </div>
    </Focusable>
  );
}
