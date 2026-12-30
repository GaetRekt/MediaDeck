// The app's own settings tab: everything of the quick access menu, reachable without leaving MediaDeck. Each row
// shows its value; A goes to the next one (left/right too), saved at once.
import { useEffect, useState } from 'react';
import { Focusable, TextField } from '@decky/ui';
import { FaBars, FaBan, FaBell, FaClone, FaColumns, FaExpandArrowsAlt, FaComments, FaFilm, FaGlobe, FaForward, FaLanguage, FaLink, FaMicrochip, FaRobot, FaSave, FaSignOutAlt, FaStepForward, FaTachometerAlt, FaTv, FaVial, FaYoutube, FaSyncAlt, FaShieldAlt, FaGamepad, FaLightbulb, FaWifi, FaVolumeDown, FaHeadphones, FaWindowRestore, FaSlidersH, FaHistory, FaBroadcastTower, FaThLarge, FaUserCircle, FaPlayCircle } from 'react-icons/fa';
import * as api from './api';
import { decodedNames, decoderWords, h264, hardware } from './codecs';
import { effectiveQuality, qualityChoices, screenCap } from './screen';
import { colon, pct, speedLabel, tr } from './i18n';
import { sampleNote } from './notify';
import { confirmDestructive, cx, CX_LANG, CX_WORDS, CxAppearanceSection, CxButton, cxPageWidth, CxRow, CxSelect, CxSlider, CxStatus, type CxTone } from './ui/console';
import { UpdatesSection } from './ui/updates';
import { AccountBar, linkedAccounts, updatesPhone, type Service } from './connect';
import { CastSection } from './castSettings';
import { CARD, Choice, Switch } from './choice';
import { LOOK_ID, fs } from './look';
import { clear as clearRecent } from './recent';
import { allows, permits } from './userGate';
import { novaHost } from './ui/novaNotify';
import { internalsTech } from './internalsTech';

const muted = cx.dim;

// The example is drawn here, under
// its button, as a notification shows — MediaDeck's icon, the title, the line under it — and nothing is sent anywhere.
// A again hides it. The level of a followed channel is `info`: no sound.
export function NoticeExample() {
  const [open, setOpen] = useState(false);
  const n = sampleNote();
  return <>
    <Focusable flow-children="row" style={{ display: 'flex' }}>
      <CxButton on={open} icon={<FaBell />} onClick={() => setOpen((o) => !o)}>{open ? tr('Masquer l’exemple', 'Hide the example') : tr('Voir un exemple', 'Show an example')}</CxButton>
    </Focusable>
    {open && <div className="md-notice-example" role="status" style={{ display: 'flex', alignItems: 'center', gap: 16, maxWidth: 560, padding: '14px 20px', borderRadius: 14,
      background: cx.surface, boxShadow: `inset 4px 0 0 ${cx.accent}`, color: cx.text }}>
      <span style={{ width: 44, height: 44, flex: '0 0 auto', color: cx.accent, display: 'grid' }}><FaPlayCircle style={{ width: '100%', height: '100%' }} /></span>
      <span style={{ minWidth: 0 }}>
        <div style={{ fontSize: fs(18), fontWeight: 700 }}>{n.title}</div>
        <div style={{ fontSize: fs(16), color: muted, marginTop: 3 }}>{n.body}</div>
      </span>
    </div>}
  </>;
}
const HEAD = { color: cx.text, fontSize: fs(22), fontWeight: 700 } as const;
/** The regions of YouTube's trending, named in the plugin's language (« France », « États-Unis »), the code when the
 * browser cannot name it. */
const REGIONS = ['FR', 'BE', 'CH', 'CA', 'US', 'GB', 'DE', 'ES', 'IT', 'JP'] as const;
export function regionName(code: string): string {
  try { return new Intl.DisplayNames([tr('fr', 'en')], { type: 'region' }).of(code) || code; } catch { return code; }
}

// The YouTube instance, set from the page itself: its address (on-screen keyboard), « Tester » (does it answer now,
// within five seconds) and « Enregistrer ». None is shipped, and public instances come and go.
function InstanceField({ s }: { s: api.Settings }) {
  const kind = s.yt_provider === 'invidious' ? 'invidious' : 'piped';
  const saved = kind === 'invidious' ? s.invidious_api : s.piped_api;
  const [text, setText] = useState(saved);
  const [state, setState] = useState<{ tone: CxTone; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setText(saved); }, [kind, saved]);
  useEffect(() => { setState(null); }, [kind]);
  const name = kind === 'invidious' ? 'Invidious' : 'Piped';
  const test = async () => {
    if (busy) return;
    setBusy(true); setState({ tone: 'busy', text: tr('Essai en cours…', 'Testing…') });
    try { const r = await api.testInstance(kind, text); setState({ tone: r.ok ? 'ok' : 'error', text: r.text }); } finally { setBusy(false); }
  };
  const save = async () => {
    const address = api.instanceAddress(text);
    await api.saveSettings(kind === 'invidious' ? { invidious_api: address } : { piped_api: address });
    setState({ tone: 'ok', text: address ? tr('Enregistrée : l’onglet YouTube s’en sert déjà.', 'Saved: the YouTube tab already uses it.') : tr('Instance retirée.', 'Instance removed.') });
  };
  return (
    <div style={CARD}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 18, marginBottom: 12 }}>
        <span style={{ fontSize: fs(22), color: cx.accent, display: 'grid', width: 26 }}><FaLink /></span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: cx.text, fontSize: fs(18), fontWeight: 600 }}>{kind === 'invidious' ? tr('Instance Invidious', 'Invidious instance') : tr('Instance Piped (adresse de l’API)', 'Piped instance (API address)')}</div>
          <div style={{ color: muted, fontSize: fs(16), marginTop: 3 }}>{tr(`Aucune n’est fournie. Les instances ${name} publiques changent souvent : « Tester » dit si celle-ci répond maintenant.`,
            `None is included. Public ${name} instances come and go: “Test” checks whether this one responds right now.`)}</div>
        </span>
      </div>
      <Focusable flow-children="row" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div className={saved ? 'md-search' : 'md-search md-first'} style={{ flex: 1, minWidth: 320 }}><TextField label="" value={text} onChange={(e: any) => setText(e.target.value)}
          // @ts-ignore — passed on to the input
          placeholder={kind === 'invidious' ? 'https://invidious.example.org' : 'https://pipedapi.example.org'}
          // @ts-ignore — Enter of the on-screen keyboard: the keyboard closes and the address is tried
          onKeyDown={(e: any) => { if (e.key === 'Enter') { e.target?.blur?.(); void test(); } }} /></div>
        <CxButton icon={<FaVial />} onClick={() => void test()}>{tr('Tester', 'Test')}</CxButton>
        <CxButton kind="main" icon={<FaSave />} onClick={() => void save()}>{tr('Enregistrer', 'Save')}</CxButton>
      </Focusable>
      {state && <div style={{ color: cx.text, fontSize: fs(16), marginTop: 10 }}><CxStatus tone={state.tone} label={state.text} /></div>}
    </div>
  );
}

// YouTube without an instance — what is on the console (yt-dlp, its JavaScript runtime), and « Vérifier » (installs
// what is missing, brings yt-dlp up to date: YouTube changes often). Read once when the card shows, never polled.
function LocalYouTube() {
  const [st, setSt] = useState<api.LocalStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { let dead = false; api.ytLocalStatus().then((x) => { if (!dead) setSt(x); }).catch(() => undefined); return () => { dead = true; }; }, []);
  const check = async () => {
    if (busy) return;
    setBusy(true); setSt((x) => x && { ...x, state: 'busy', message: tr('Vérification…', 'Checking…') });
    try { setSt(await api.ytLocalPrepare(true)); } finally { setBusy(false); }
  };
  const runtime = st?.runtime === 'node' ? 'Node.js' : st?.runtime === 'deno' ? 'Deno' : st?.runtime === 'quickjs' ? 'QuickJS' : '';
  const tone: CxTone = !st ? 'busy' : st.state === 'error' ? 'error' : st.state === 'busy' ? 'busy' : st.ytdlp && runtime ? 'ok' : 'info';
  const label = !st ? tr('Lecture de l’état…', 'Reading the state…') : st.message
    || (st.ytdlp && runtime ? tr(`Prêt : yt-dlp ${st.ytdlp}, ${runtime}${st.runtime_own ? ' (installé pour les vidéos)' : ''}`, `Ready: yt-dlp ${st.ytdlp}, ${runtime}${st.runtime_own ? ' (installed for the videos)' : ''}`)
      : !st.python ? tr('python3 est introuvable sur cette console.', 'python3 is not found on this console.')
        : tr('yt-dlp s’installera à la première vidéo, ou maintenant avec « Vérifier ».', 'yt-dlp installs with the first video, or now with “Check”.'));
  return (
    <div style={CARD}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 18, marginBottom: 12 }}>
        <span style={{ fontSize: fs(22), color: cx.accent, display: 'grid', width: 26 }}><FaShieldAlt /></span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: cx.text, fontSize: fs(18), fontWeight: 600 }}>{tr('YouTube sans instance', 'YouTube without an instance')}</div>
          <div style={{ color: muted, fontSize: fs(16), marginTop: 3 }}>{tr('Comme NewPipe et LibreTube : la console lit YouTube elle-même avec yt-dlp, sans publicité, SponsorBlock compris. yt-dlp et son moteur JavaScript s’installent seuls (empreinte vérifiée) et se mettent à jour.',
            'Like NewPipe and LibreTube: the console plays YouTube itself with yt-dlp, without ads, SponsorBlock included. yt-dlp and its JavaScript runtime install themselves (checksum verified) and stay up to date.')}</div>
          <div style={{ color: muted, fontSize: fs(16), marginTop: 3 }}>{tr('YouTube a retiré sa page « Tendances » : l’accueil montre les vidéos de la semaine pour quelques recherches (actualités, jeux vidéo, musique…), dans la langue de Steam.',
            'YouTube retired its “Trending” page: the home shows this week’s videos for a few searches (news, gaming, music…), in Steam’s language.')}</div>
        </span>
      </div>
      <Focusable flow-children="row" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <CxButton icon={<FaSyncAlt />} onClick={() => void check()}>{busy ? tr('Vérification…', 'Checking…') : tr('Vérifier', 'Check')}</CxButton>
      </Focusable>
      <div style={{ color: cx.text, fontSize: fs(16), marginTop: 10 }}><CxStatus tone={tone} label={label} /></div>
    </div>
  );
}

// What Steam's browser decodes here (codecs.ts): without H.264, Twitch and Kick cannot be played. And by what —
// on a console without video decoding by its graphics chip, the processor decodes everything (MediaCapabilities says it
// is not power efficient), said plainly instead of a promise of the graphics chip.
// One statement, not two that seem to contradict each other (« Décodage H.264 : disponible » then « pas de
// décodage vidéo matériel »): the line says what plays and by what (decoderWords, codecs.ts), the formats under it.
function DecoderLine() {
  const ok = h264(), names = decodedNames();
  const [hw, setHw] = useState<boolean | null>(null);
  useEffect(() => { let dead = false; void hardware().then((x) => { if (!dead) setHw(x); }); return () => { dead = true; }; }, []);
  const w = decoderWords(ok, hw);
  return (
    <Focusable className="cx-item" noFocusRing onActivate={() => {}} onOKActionDescription="" focusClassName="cx-focus-flat"
      style={{ ...CARD, display: 'flex', alignItems: 'center', gap: 18 }}>
      <span style={{ fontSize: fs(22), color: ok ? cx.accent : cx.warn, display: 'grid', width: 26 }}><FaMicrochip /></span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <div style={{ color: cx.text, fontSize: fs(18), fontWeight: 600 }}>{tr('Lecture vidéo', 'Video playback')}{colon}
          <span style={{ color: ok ? cx.text : cx.warn }}>{tr(w.fr, w.en)}</span></div>
        <div style={{ color: cx.text, opacity: 0.8, fontSize: fs(16), marginTop: 3 }}>{tr(w.detailFr, w.detailEn)}</div>
        {names.length > 0 && <div style={{ color: cx.text, opacity: 0.8, fontSize: fs(16), marginTop: 3 }}>{tr('Formats lus ici', 'Formats played here')}{colon}{names.join(' · ')}</div>}
      </span>
    </Focusable>
  );
}

// The accounts, out of the quick access menu — who is signed in on each service, and one button (the sign-in
// page of the service: QR code to the phone, Quick Connect, Twitch's code).
function Accounts({ s, say, onConnect }: { s: api.Settings; say: (m: string) => void; onConnect: (service: Service) => void }) {
  const youtube = s.yt_provider === 'invidious' ? 'Invidious' : 'Piped';
  // the same words as the quick access menu (« YouTube passe par ton serveur »): the account is the one of that server
  const rows: [Service, string, string][] = [
    ...(api.ytInstance(s) ? [['youtube', 'YouTube', tr(`Le compte du serveur ${youtube} : abonnements et listes de lecture ; par QR code, au téléphone.`, `The account of your ${youtube} server: subscriptions and playlists; by QR code, on the phone.`)] as [Service, string, string]] : []),
    ['twitch', 'Twitch', tr('Chaînes suivies en direct ; un code à valider sur twitch.tv/activate.', 'Followed channels live; a code to confirm on twitch.tv/activate.')],
    ['jellyfin', 'Jellyfin', tr('La médiathèque ; par QR code ou Quick Connect.', 'Your library; by QR code or Quick Connect.')],
  ];
  return <>{rows.map(([service, name, what]) => <div key={service} style={{ ...CARD, display: 'flex', alignItems: 'center', gap: 18 }}>
    <span style={{ fontSize: fs(22), color: cx.accent, display: 'grid', width: 26 }}><FaUserCircle /></span>
    <span style={{ flex: 1, minWidth: 0 }}>
      <div style={{ color: cx.text, fontSize: fs(18), fontWeight: 600 }}>{name}</div>
      <div style={{ color: muted, fontSize: fs(16), marginTop: 3 }}>{what}</div>
    </span>
    <AccountBar s={s} service={service} say={say} onConnect={() => onConnect(service)} />
  </div>)}<ForgetAccounts s={s} say={say} /></>;
}

// What an uninstall leaves behind, said where the accounts are, with the one gesture that signs out of all of them (a
// question whose focus starts on « Garder »).
function ForgetAccounts({ s, say }: { s: api.Settings; say: (m: string) => void }) {
  const linked = linkedAccounts(s);
  const forget = async () => {
    const yes = await confirmDestructive({
      title: tr('Oublier tous les comptes ?', 'Forget all accounts?'),
      loss: [tr(`Déconnexion de la console${colon}${linked.join(', ')}. Il faudra se reconnecter pour les retrouver.`,
        `Signed out on this console${colon}${linked.join(', ')}. Sign in again to get them back.`)],
      body: tr('Les réglages, l’historique et les chaînes suivies sur la console restent. Rien n’est supprimé chez ces services.',
        'Settings, history and the channels followed on the console stay. Nothing is deleted on those services.'),
      confirm: tr('Oublier', 'Forget'),
    });
    if (!yes) return;
    if (!allows('accounts')) return say(api.trialRefused());     // Never during a trial (userGate.ts)
    try { const r = await api.forgetAccounts(); if (!r?.ok) throw new Error(); api.applySettings(r.settings); say(tr('Comptes oubliés.', 'Accounts forgotten.')); }
    catch { say(tr('Les comptes n’ont pas pu être oubliés.', 'The accounts could not be forgotten.')); }
  };
  return <div data-md-uninstall="" style={{ ...CARD, display: 'flex', alignItems: 'center', gap: 18 }}>
    <span style={{ flex: 1, minWidth: 0, color: muted, fontSize: fs(16), lineHeight: 1.4 }}>
      {linked.length ? tr('Une désinstallation laisse sur la console les réglages, l’historique et les comptes connectés.', 'An uninstall leaves the settings, the history and the linked accounts on the console.')
        : tr('Une désinstallation laisse sur la console les réglages et l’historique. Aucun compte n’est connecté.', 'An uninstall leaves the settings and the history on the console. No account is linked.')}</span>
    {linked.length > 0 && <Focusable flow-children="row" style={{ display: 'flex', flex: '0 0 auto' }}><CxButton icon={<FaSignOutAlt />} onClick={() => void forget()}>{tr('Oublier tous les comptes', 'Forget all accounts')}</CxButton></Focusable>}
  </div>;
}

// What was watched, hidden from the homes or emptied. Hidden: YouTube's « Historique » row, the quick
// access menu's « Reprendre » and NovaHome's « Reprendre » card are gone, the history is still kept. Emptied (a question whose
// focus starts on « Garder »): the list, the card to resume and the positions kept on the console.
function HistorySection({ s, save, say }: { s: api.Settings; save: (p: Partial<api.Settings>) => void; say: (m: string) => void }) {
  const n = (s.history || []).length, kept = Object.keys(s.resume || {}).length;
  const empty = async () => {
    const yes = await confirmDestructive({
      title: tr('Vider l’historique ?', 'Clear the history?'),
      loss: [tr(`${n} vidéo${n > 1 ? 's' : ''} et ${kept} position${kept > 1 ? 's' : ''} de lecture effacées de la console, ainsi que la carte « Reprendre » de l’accueil.`,
        `${n} video${n === 1 ? '' : 's'} and ${kept} playback position${kept === 1 ? '' : 's'} erased from the console, along with the “Resume” card on the home screen.`)],
      body: tr('Jellyfin garde ses propres positions, sur son serveur.', 'Jellyfin keeps its own positions, on its server.'),
      confirm: tr('Vider', 'Clear'),
    });
    if (!yes) return;
    if (!permits('history')) return say(api.trialRefused());     // Never during a trial (userGate.ts)
    await api.saveSettings({ history: [], resume: {} });
    clearRecent();
    say(tr('Historique vidé.', 'History cleared.'));
  };
  return <>
    {/* all or nothing: a switch, never « ‹ Affiché › » (two values are not a list to scroll) */}
    <Switch icon={<FaHistory />} label={tr('Montrer l’historique', 'Show the history')}
      hint={s.history_shown !== false ? tr('Sur l’accueil de YouTube, dans « Reprendre » du menu d’accès rapide et sur l’accueil de la console.', 'Shown on YouTube’s home, in “Resume” in the Quick Access menu and on the console’s home.')
        : tr('Masqué partout ; il reste gardé, rien n’est effacé.', 'Hidden everywhere; it is still kept, nothing is erased.')}
      on={s.history_shown !== false} onChange={(v) => save({ history_shown: v })} />
    {n + kept > 0 && <Focusable flow-children="row" style={{ display: 'flex' }}><CxButton icon={<FaHistory />} onClick={() => void empty()}>{tr('Vider l’historique', 'Clear the history')}</CxButton></Focusable>}
  </>;
}

// How MediaDeck reaches Steam's insides on this client, folded under one « Détails techniques ▾ » row (read when
// it opens: what was looked for until then).
function Technical() {
  const [open, setOpen] = useState(false);
  return <>
    <CxRow label={tr('Détails techniques', 'Technical details')} onActivate={() => setOpen(!open)} props={{ 'aria-expanded': open }} style={{ marginTop: 14 }}
      legend={{ ok: open ? tr('Replier', 'Collapse') : tr('Déplier', 'Expand') }}><span aria-hidden="true" style={{ opacity: 0.6 }}>{open ? '▴' : '▾'}</span></CxRow>
    {open && <div lang={CX_LANG} style={{ color: muted, fontSize: fs(16), lineHeight: 1.45, marginTop: 8, maxWidth: cx.measure, ...CX_WORDS }}>
      {tr('Internes de Steam', 'Steam internals')}{colon}{internalsTech()}
    </div>}
  </>;
}

export function SettingsView({ s, say, onConnect }: { s: api.Settings; say: (m: string) => void; onConnect: (service: Service) => void }) {
  const save = (patch: Partial<api.Settings>) => void api.saveSettings(patch);
  const [cap] = useState(screenCap);
  return (
    <Focusable flow-children="column" style={{ padding: '10px 48px 96px', display: 'flex', flexDirection: 'column', gap: 12, maxWidth: cxPageWidth('settings') }}>
      <div style={{ ...HEAD, margin: '6px 0 2px' }}>{tr('Notifications', 'Notifications')}</div>
      <Switch top icon={<FaBell />} label={tr('Directs des chaînes suivies', 'Followed channels going live')}
        hint={tr('Twitch et Kick, avec la photo, le jeu et le titre. Jamais pendant une lecture : elles attendent.', 'Twitch and Kick, with the picture, the game and the title. Never while something plays: they wait.')}
        on={!!s.notify?.live} onChange={(v) => save({ notify: { ...s.notify, live: v } })} />
      <Switch icon={<FaYoutube />} label={tr('Nouvelles vidéos des abonnements', 'New videos from subscriptions')}
        hint={tr('YouTube, contrôlé toutes les cinq minutes.', 'YouTube, checked every five minutes.')}
        on={!!s.notify?.videos} onChange={(v) => save({ notify: { ...s.notify, videos: v } })} />
      <Switch icon={<FaBell />} label={tr('Demandes disponibles', 'Requests available')} hint={tr('Quand un film ou une série demandé par Seerr arrive sur Jellyfin.', 'When a film or series requested through Seerr arrives on Jellyfin.')}
        on={s.notify?.requests !== false} onChange={(v) => save({ notify: { ...s.notify, requests: v } as any })} />
      {/* One rule for a game, as ConsoleDeck's; ConsoleDeck's own when it runs (ui/novaNotify.ts) */}
      {novaHost() ? <CxRow icon={<FaGamepad />} label={tr('Ne pas déranger pendant un jeu', 'Do not disturb during a game')}
        description={tr('Réglé pour toute la console dans Paramètres de la console : les notifications des vidéos et directs passent par sa file, une à la fois, à la place choisie dans Apparence.',
          'Set for the whole console in Console settings: the notifications of videos and live streams go through its queue, one at a time, at the place chosen in Appearance.')} /> : <Switch icon={<FaGamepad />} label={tr('Ne pas déranger pendant un jeu', 'Do not disturb during a game')}
        hint={s.notify?.quiet !== false
          ? tr('Pendant un jeu, rien n’est demandé à Twitch, Kick ni YouTube ; à la fin du jeu, ce qui est arrivé s’affiche, rien n’est perdu (au-delà de trois, les autres sont nommés dans une seule notification).',
            'During a game, Twitch, Kick and YouTube are not checked; when it ends, whatever arrived is shown and nothing is lost (beyond three, the rest are listed in a single notification).')
          : tr('Les notifications s’affichent par-dessus le jeu dès qu’elles arrivent (contrôle toutes les cinq minutes, même en jeu).',
            'Notifications appear over the game as soon as they arrive (checked every five minutes, during games too).')}
        on={s.notify?.quiet !== false} onChange={(v) => save({ notify: { ...s.notify, quiet: v } })} />}
      <NoticeExample />
      <div style={{ ...HEAD, margin: '14px 0 2px' }}>{tr('Lecture', 'Playback')}</div>
      <DecoderLine />
      {/* Up to the screen's resolution (the console sends 1080p), 1080p advised */}
      <Choice icon={<FaFilm />} label={tr('Qualité maximale', 'Maximum quality')} value={effectiveQuality(s.quality, cap)}
        hint={tr(`L’écran reçoit du ${cap}p : au-delà, le processeur décoderait plus d’images pour rien.`, `The screen receives ${cap}p: anything higher would make the processor decode more for nothing.`)}
        options={qualityChoices(cap, tr('conseillé', 'recommended'))} onChange={(v) => save({ quality: v })} />
      <Choice icon={<FaForward />} label={tr('Passer les segments', 'Skip segments')} hint={tr('SponsorBlock sur YouTube, intros et génériques sur Jellyfin.', 'SponsorBlock on YouTube, intros and credits on Jellyfin.')}
        value={s.sponsorblock.mode} options={[['skip', tr('Passer', 'Skip')], ['ask', tr('Proposer', 'Ask')], ['off', tr('Désactivé', 'Off')]]}
        onChange={(v) => save({ sponsorblock: { ...s.sponsorblock, mode: v as any } })} />
      <Choice icon={<FaTachometerAlt />} label={tr('Vitesse des vidéos', 'Video speed')} hint={tr('Gardée d’une vidéo à l’autre ; ≡ dans le lecteur pour la changer.', 'Kept from one video to the next; press ≡ in the player to change it.')}
        value={s.speed || 1} options={[0.75, 1, 1.25, 1.5, 1.75, 2].map((x) => [x, x === 1 ? tr('Normale', 'Normal') : speedLabel(x)] as [number, string])} onChange={(v) => save({ speed: v })} />
      <Choice icon={<FaStepForward />} label={tr('À la fin d’une vidéo', 'At the end of a video')} hint={tr('L’épisode suivant, ou la première suggestion pas encore vue. La file de lecture passe toujours avant (« S’arrêter » ne vaut que pour la suite et les suggestions).', 'The next episode, or the first suggestion not seen yet. The queue always comes first (“Stop” only applies to the next episode and the suggestions).')}
        value={s.after || 'next'} options={[['next', tr('Lire la suite', 'Play next')], ['repeat', tr('Recommencer', 'Play again')], ['stop', tr('S’arrêter', 'Stop')]]}
        onChange={(v) => save({ after: v as any })} />
      {/* The screen kept on while something plays, and the reconnection after a cut */}
      <Switch icon={<FaLightbulb />} label={tr('Écran allumé pendant la lecture', 'Screen on during playback')}
        hint={tr('Tant qu’une vidéo ou un direct joue (plein écran, mini-lecteur, image en jeu), l’écran ne s’éteint pas et la console ne se met pas en veille. Relâché à la pause et à l’arrêt.',
          'While a video or a live stream plays (full screen, mini-player, picture over a game), the screen stays on and the console does not go to sleep. Released when paused or stopped.')}
        on={s.keep_awake !== false} onChange={(v) => save({ keep_awake: v })} />
      <Switch icon={<FaWifi />} label={tr('Reconnexion automatique', 'Automatic reconnection')}
        hint={tr('Après une coupure du réseau ou une erreur du flux : six essais (après 1, 2, 4, 8, 16 et 30 s), à la même position pour une vidéo, au direct pour un live.',
          'After a network cut or a stream error: six tries (after 1, 2, 4, 8, 16 and 30 s), at the same position for a video, at the live edge for a live stream.')}
        on={s.auto_reconnect !== false} onChange={(v) => save({ auto_reconnect: v })} />
      {/* where a video started before starts again, and MediaDeck as a player of the console (MPRIS) */}
      <Choice icon={<FaHistory />} label={tr('Vidéo déjà commencée', 'Videos already started')}
        hint={tr('YouTube : la position gardée sur la console (les 200 dernières vidéos). Jellyfin : celle du serveur. Les boutons d’une fiche choisissent toujours eux-mêmes.',
          'YouTube: the position saved on the console (last 200 videos). Jellyfin: the server’s. The buttons on a video’s page always decide for themselves.')}
        value={s.resume_mode || 'ask'} options={[['ask', tr('Demander', 'Ask')], ['resume', tr('Reprendre', 'Resume')], ['start', tr('Depuis le début', 'From the start')]] as ['ask' | 'resume' | 'start', string][]}
        onChange={(v) => save({ resume_mode: v })} />
      <Switch icon={<FaBroadcastTower />} label={tr('Pilotage par les autres applis (MPRIS)', 'Control from other apps (MPRIS)')}
        hint={tr('Pendant une lecture, la vidéo se montre aux outils de la console (plugins de contrôle média, touches multimédia, playerctl) : titre, chaîne, image, position ; ils peuvent lire, mettre en pause, passer au suivant ou au précédent de la file, avancer, arrêter.',
          'While something plays, the video is visible to the console’s tools (media control plugins, media keys, playerctl): title, channel, picture, position; they can play, pause, skip to the next or previous item in the queue, seek and stop.')}
        on={s.mpris !== false} onChange={(v) => save({ mpris: v })} />
      {/* What plays when a game starts — the picture in a corner over the game, the sound alone, or nothing */}
      <Choice icon={<FaGamepad />} label={tr('Pendant un jeu', 'While a game runs')}
        hint={s.in_game === 'stop' ? tr('La lecture s’arrête quand un jeu démarre.', 'Playback stops when a game starts.')
          : s.in_game === 'audio' ? tr('Le son continue, sans image ; l’accès rapide pilote la lecture.', 'The sound continues without the picture; the Quick Access menu controls playback.')
            : tr('L’image passe dans un coin, par-dessus le jeu (le coin et la taille du mini-lecteur) ; l’accès rapide pilote la lecture. Le jeu garde la manette.',
              'The picture moves to a corner, over the game (the mini-player’s corner and size); the Quick Access menu controls playback. The controller stays with the game.')}
        value={s.in_game || 'pip'} options={[['pip', tr('Image dans l’image', 'Picture in picture')], ['audio', tr('Son seul', 'Sound only')], ['stop', tr('Arrêter', 'Stop')]] as ['pip' | 'audio' | 'stop', string][]}
        onChange={(v) => save({ in_game: v })} />
      {(s.in_game || 'pip') === 'pip' && <>
        <Choice icon={<FaClone />} label={tr('Image en jeu · coin', 'Picture in a game · corner')} hint={tr('Se déplace aussi à la manette depuis l’accès rapide pendant le jeu, par pas de 5\u202f% de l’écran.', 'Can also be moved with the controller from the Quick Access menu during the game, in steps of 5% of the screen.')}
          value={s.pip?.corner || 'top-right'} options={[['top-right', tr('En haut à droite', 'Top right')], ['top-left', tr('En haut à gauche', 'Top left')], ['bottom-right', tr('En bas à droite', 'Bottom right')], ['bottom-left', tr('En bas à gauche', 'Bottom left')]] as [NonNullable<api.Settings['pip']>['corner'], string][]}
          onChange={(v) => save({ pip: { ...(s.pip || { corner: 'top-right', dx: 0, dy: 0, width: 30 }), corner: v, dx: 0, dy: 0 } })} />
        {/* a number on a rail: the kit's slider, the same 20 to 60 % by 5 as in the Quick Access menu */}
        <CxSlider className="md-choice cx-item" icon={<FaExpandArrowsAlt />} label={tr('Image en jeu · taille', 'Picture in a game · size')}
          description={tr('En % de la largeur de l’écran ; ◀ ▶ pour la changer.', 'As a share of the screen’s width; ◀ ▶ to change it.')}
          value={s.pip?.width || 30} min={20} max={60} step={5} format={(v) => pct(v)}
          onChange={(v) => save({ pip: { ...(s.pip || { corner: 'top-right', dx: 0, dy: 0, width: 30 }), width: v } })} />
        <Switch icon={<FaWindowRestore />} label={tr('Image en jeu · éviter les menus', 'Picture in a game · out of the menus’ way')}
          hint={tr('L’image passe dans un coin libre tant que le menu d’accès rapide, le menu principal ou le clavier est ouvert, puis revient à sa place.',
            'The picture goes to a free corner while the Quick Access menu, the main menu or the keyboard is open, then comes back to its place.')}
          on={s.pip_avoid !== false} onChange={(v) => save({ pip_avoid: v })} />
      </>}
      {(s.in_game || 'pip') !== 'stop' && <>
        <Choice icon={<FaVolumeDown />} label={tr('Volume pendant un jeu', 'Volume during a game')}
          hint={tr('Le mini-lecteur et l’image en jeu, face au son du jeu (une part du volume des vidéos) ; rendu quand le jeu se ferme.',
            'For the mini-player and the picture over a game, relative to the game’s sound (a share of the video volume); restored when the game closes.')}
          value={s.game_volume || 100} options={([100, 70, 50, 35] as const).map((n) => [n, pct(n)] as [100 | 70 | 50 | 35, string])} onChange={(v) => save({ game_volume: v })} />
        <Switch icon={<FaHeadphones />} label={tr('Baisser quand le jeu est fort', 'Lower when the game is loud')}
          hint={tr('Pendant un jeu, le son de la vidéo baisse quand celui du jeu dépasse un seuil, puis remonte doucement. La console écoute alors le son du jeu seul (rien n’est enregistré).',
            'During a game, the video’s sound is lowered when the game gets loud, then slowly comes back up. The console then listens to the game’s sound only (nothing is recorded).')}
          on={!!s.duck} onChange={(v) => save({ duck: v })} />
        {!!s.duck && <>
          <Choice icon={<FaSlidersH />} label={tr('Sensibilité', 'Sensitivity')} hint={tr('Haute : baisse dès que le jeu fait un peu de bruit. Basse : seulement quand il est très fort.', 'High: goes down as soon as the game makes a little noise. Low: only when it is very loud.')}
            value={s.duck_sensitivity || 'medium'} options={[['low', tr('Basse', 'Low')], ['medium', tr('Moyenne', 'Medium')], ['high', tr('Haute', 'High')]] as ['low' | 'medium' | 'high', string][]}
            onChange={(v) => save({ duck_sensitivity: v })} />
          <Choice icon={<FaVolumeDown />} label={tr('Profondeur de la baisse', 'How much it is lowered')}
            value={s.duck_depth || 10} options={([6, 10, 15, 20] as const).map((n) => [n, `−${n} dB`] as [6 | 10 | 15 | 20, string])} onChange={(v) => save({ duck_depth: v })} />
        </>}
      </>}
      <Choice icon={<FaTachometerAlt />} label={tr('Vidéos Jellyfin', 'Jellyfin videos')} hint={s.jf_direct !== false
          ? tr('Telles quelles quand cette console les décode (H.264, HEVC, AV1, VP9) : meilleure image, serveur soulagé. Une vidéo qui saccade passe mieux en « Converties ».', 'Played as they are when this console can decode them (H.264, HEVC, AV1, VP9): a better picture and less work for the server. If a video stutters, choose “Converted”.')
          : tr('Toujours converties en H.264 par le serveur : le plus sûr, mais le serveur travaille et l’image perd un peu.', 'Always converted to H.264 by the server: the safest choice, but it loads the server and the picture loses a little quality.')}
        value={s.jf_direct !== false} options={[[true, tr('Telles quelles', 'Original')], [false, tr('Converties', 'Converted')]]} onChange={(v) => save({ jf_direct: v } as any)} />
      <Switch icon={<FaBan />} label={tr('Retirer les publicités Twitch', 'Skip Twitch ads')} hint={tr('Pendant une coupure, l’image attend la fin au lieu de montrer la publicité.', 'During an ad break, the picture waits for it to end instead of showing the ad.')}
        on={s.twitch_ads !== false} onChange={(v) => save({ twitch_ads: v })} />
      <Choice icon={<FaComments />} label={tr('Taille du chat', 'Chat size')} hint={tr('Le chat des directs, à côté de l’image (X dans le lecteur).', 'The chat of live streams, beside the picture (X in the player).')}
        value={s.chat_size || 'large'} options={[['small', tr('Petit', 'Small')], ['medium', tr('Moyen', 'Medium')], ['large', tr('Grand', 'Large')]]} onChange={(v) => save({ chat_size: v as any })} />
      <Choice icon={<FaComments />} label={tr('Place du chat', 'Chat placement')} hint={tr('À côté de l’image, ou par-dessus, à droite ou à gauche. Aussi dans les options du lecteur (≡).', 'Beside the picture, or over it, right or left. Also in the player options (≡).')}
        value={s.chat_place || 'side'} options={[['side', tr('À côté', 'Beside')], ['right', tr('Sur l’image, à droite', 'Over, right')], ['left', tr('Sur l’image, à gauche', 'Over, left')]]} onChange={(v) => save({ chat_place: v as any })} />
      <Switch icon={<FaRobot />} label={tr('Masquer les bots et les commandes du chat', 'Hide chat bots and commands')} hint={tr('Nightbot, StreamElements… et les messages qui commencent par « ! ».', 'Nightbot, StreamElements… and messages that start with “!”.')}
        on={s.chat_bots !== false} onChange={(v) => save({ chat_bots: v })} />
      <Switch icon={<FaTv />} label={tr('Aperçu des directs', 'Live previews')} hint={tr('Le direct à la une se lance sans le son dans sa bannière (ou la grande carte de la mosaïque) quand elle a le focus.', 'The featured live stream plays muted in its banner (or the mosaic’s large card) while it has the focus.')}
        on={s.preview !== false} onChange={(v) => save({ preview: v })} />
      {/* cast: sending to the console from the phone's apps (castSettings.tsx) */}
      <div style={{ ...HEAD, margin: '14px 0 2px' }}>{tr('Cast', 'Cast')}</div>
      <CastSection s={s} />
      {/* The history, hidden or emptied */}
      <div style={{ ...HEAD, margin: '14px 0 2px' }}>{tr('Historique', 'History')}</div>
      <HistorySection s={s} save={save} say={say} />
      {/* MediaDeck's own look (look.ts), applied at once */}
      <div style={{ ...HEAD, margin: '14px 0 2px' }}>{tr('Apparence', 'Appearance')}</div>
      {/* The look shared by the console's applications (ui/console.tsx): the palette, the hues, the ink, the text's size,
          reduced motion, the density — the console's, or MediaDeck's own; the same section in every plugin */}
      <CxAppearanceSection plugin={LOOK_ID} place="media" title="" />
      {/* The « à la une » mosaic at the top of each home (mosaicView.tsx) */}
      <Switch icon={<FaThLarge />} label={tr('Mosaïque à la une', 'Featured mosaic')}
        hint={s.mosaic !== false ? tr('En tête de chaque accueil : une grande carte et quatre petites. YouTube : abonnements récents, sinon tendances, sinon la première rangée thématique (jamais l’historique). Twitch et Kick : chaînes suivies en direct, sinon les plus regardées. Jellyfin : « Continuer », sinon les derniers ajouts.',
            'At the top of each home: one large card and four small ones. YouTube: recent subscriptions, else trending, else the first thematic row (never the history). Twitch and Kick: followed channels live, else the most watched. Jellyfin: “Continue watching”, else the latest additions.')
          : tr('Désactivée : chaque accueil commence par sa bannière (Jellyfin : celle de la Media Bar).', 'Off: each home starts with its banner (Jellyfin: the Media Bar’s).')}
        on={s.mosaic !== false} onChange={(v) => save({ mosaic: v })} />
      <Choice icon={<FaClone />} label={tr('Coin du mini-lecteur', 'Mini-player corner')} hint={tr('Où l’image se range quand B réduit la lecture.', 'Where the picture goes when B minimizes playback.')}
        value={s.mini_corner || 'top-right'} options={[['top-right', tr('En haut à droite', 'Top right')], ['top-left', tr('En haut à gauche', 'Top left')], ['bottom-right', tr('En bas à droite', 'Bottom right')], ['bottom-left', tr('En bas à gauche', 'Bottom left')]] as [NonNullable<api.Settings['mini_corner']>, string][]}
        onChange={(v) => save({ mini_corner: v })} />
      <Choice icon={<FaExpandArrowsAlt />} label={tr('Taille du mini-lecteur', 'Mini-player size')}
        value={s.mini_size || 'm'} options={[['s', tr('Petit', 'Small')], ['m', tr('Moyen', 'Medium')], ['l', tr('Grand', 'Large')]] as [NonNullable<api.Settings['mini_size']>, string][]}
        onChange={(v) => save({ mini_size: v })} />
      <div style={{ ...HEAD, margin: '14px 0 2px' }}>{tr('Sources', 'Sources')}</div>
      <Choice icon={<FaYoutube />} label={tr('YouTube par', 'YouTube through')} hint={s.yt_provider === 'local' ? tr('La console lit YouTube elle-même, sans instance ni publicité.', 'The console reads YouTube itself, with no instance and no ads.')
          : tr('Piped ou Invidious ; l’adresse de l’instance se règle juste en dessous.', 'Piped or Invidious; the instance address is set just below.')}
        value={s.yt_provider} options={[['local', tr('Sans instance', 'No instance')], ['piped', 'Piped'], ['invidious', 'Invidious']] as [api.Settings['yt_provider'], string][]} onChange={(v) => save({ yt_provider: v })} />
      {s.yt_provider !== 'local' && <InstanceField s={s} />}
      {s.yt_provider !== 'local' && <Switch icon={<FaShieldAlt />} label={tr('Lire sans instance si elle ne répond pas', 'Play without the instance if it does not respond')}
        hint={s.yt_fallback !== false ? tr('La même vidéo est alors lue par la console elle-même (yt-dlp).', 'The same video is then played by the console itself (yt-dlp).')
          : tr('L’erreur de l’instance s’affiche, rien n’est lu à sa place.', 'The instance’s error is shown; nothing plays in its place.')}
        on={s.yt_fallback !== false} onChange={(v) => save({ yt_fallback: v })} />}
      <LocalYouTube />
      {/* a value among many: the kit's list (A opens it under the line, the value chosen focused) */}
      <CxSelect className="md-choice cx-item" icon={<FaGlobe />} label={tr('Région des tendances', 'Trending region')} value={s.region}
        options={REGIONS.map((r) => [r, regionName(r)] as const)} onChange={(v) => save({ region: v })} />
      <CxSelect className="md-choice cx-item" icon={<FaLanguage />} label={tr('Langue des directs', 'Stream language')} value={s.twitch_language}
        options={[['fr', tr('Français', 'French')], ['en', tr('Anglais', 'English')], ['es', tr('Espagnol', 'Spanish')], ['de', tr('Allemand', 'German')], ['', tr('Toutes', 'All')]] as const}
        onChange={(v) => save({ twitch_language: v })} />
      <div style={{ ...HEAD, margin: '14px 0 2px' }}>{tr('Comptes', 'Accounts')}</div>
      <Accounts s={s} say={say} onConnect={onConnect} />
      <div style={{ ...HEAD, margin: '14px 0 2px' }}>{tr('Accès rapide et menu Steam', 'Quick Access and the Steam menu')}</div>
      <Switch icon={<FaColumns />} label={tr('Onglet dans l’accès rapide', 'Tab in Quick Access')} hint={tr('Les vidéos et directs ont leur propre onglet dans le menu d’accès rapide, à côté de Decky.', 'Adds a Videos & live tab to the Quick Access menu, beside Decky.')}
        on={s.quick_access_tab !== false} onChange={(v) => save({ quick_access_tab: v })} />
      <Switch icon={<FaBars />} label={tr('Dans le menu Steam', 'In the Steam menu')} hint={tr('« Vidéos et directs » s’ouvre aussi depuis le menu du bouton Steam, sous la bibliothèque.', 'Videos & live also opens from the menu of the Steam button, below the library.')}
        on={s.steam_menu !== false} onChange={(v) => save({ steam_menu: v })} />
      <Technical />
      {/* The product's name only here, in « À propos », with its version and updates */}
      <div style={{ ...HEAD, margin: '14px 0 2px' }}>{tr('À propos', 'About')}</div>
      <div className="md-about" style={{ color: muted, fontSize: fs(16) }}>{`MediaDeck ${api.version} · ${tr('licence MIT', 'MIT license')}`}</div>
      <UpdatesSection phone={updatesPhone} />
    </Focusable>
  );
}
