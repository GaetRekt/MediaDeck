<p align="center"><img src="assets/logo.svg" alt="" width="112"></p>

<h1 align="center">MediaDeck</h1>

<p align="center">YouTube, Twitch, Kick et Jellyfin dans un onglet de Steam, entièrement à la manette.</p>

<p align="center"><strong>Français</strong> · <a href="README.en.md">English</a></p>

<!-- ai-notice -->
> [!IMPORTANT]
> **Projet réalisé avec l'IA, à l'état d'ébauche.** Le code et la documentation de ce dépôt ont été écrits avec l'aide de l'intelligence artificielle. Ce n'est pas un produit fini : il sert à proposer des idées et à montrer ce qu'il est possible de faire. Libre à vous de l'essayer et de le reprendre ; il est fourni sans garantie ni suivi promis.

---

MediaDeck est un plugin [Decky Loader](https://decky.xyz/) pour le mode Gaming de Steam. Il réunit dans une seule page
plein écran les vidéos et les directs que l'on regarde depuis un canapé : YouTube (sans compte ni instance, ou par une
instance Piped ou Invidious), Twitch, Kick et un serveur Jellyfin. Tout se fait à la manette, le texte est lisible de loin,
et la lecture continue dans un coin de l'écran ou par-dessus un jeu. L'interface suit la langue de Steam : français si
Steam est en français, anglais sinon.

<p align="center"><img src="assets/screenshots/youtube.jpg" alt="Accueil YouTube de MediaDeck : la mosaïque « À la une » (images et titres masqués)" width="860"></p>

| | |
|---|---|
| <img src="assets/screenshots/twitch.jpg" alt="Onglet Twitch : les directs les plus regardés en mosaïque" width="420"> | <img src="assets/screenshots/sheet.jpg" alt="Fiche d'une vidéo : lire, la chaîne, ajouter à la file, plus tard, s'abonner, description" width="420"> |
| <img src="assets/screenshots/player.jpg" alt="Lecteur plein écran : titre, heure de fin, barre de progression avec le segment sponsorisé, légende des boutons" width="420"> | <img src="assets/screenshots/settings.jpg" alt="Onglet Paramètres, rubrique Notifications" width="420"> |

<p align="center"><img src="assets/screenshots/appearance.jpg" alt="Paramètres › Apparence : la portée (suivre la console), les six palettes en cartes (Escales choisie), puis la couleur de chaque lieu, nommée (ambre, bleu ciel, brique…)" width="860"></p>

<p align="center"><img src="assets/screenshots/mini.jpg" alt="Le mini-lecteur en haut à droite de l'accueil de la console" width="640"></p>

<sub>Captures prises sur une console de salon sous Linux, Steam en français. La vidéo lue est <a href="https://peach.blender.org/">Big Buck Bunny</a>, © 2008 Blender Foundation, sous licence <a href="https://creativecommons.org/licenses/by/3.0/deed.fr">Creative Commons Attribution 3.0 (CC BY 3.0)</a>.</sub>

## Sommaire

- [Fonctionnalités](#fonctionnalités)
- [Compatibilité](#compatibilité)
- [Installation](#installation)
- [Premiers pas](#premiers-pas)
- [Commandes du lecteur](#commandes-du-lecteur)
- [Réglages](#réglages)
- [Envoyer vers la console](#envoyer-vers-la-console)
- [Avec les autres plugins](#avec-les-autres-plugins)
- [Mises à jour](#mises-à-jour)
- [Confidentialité et réseau](#confidentialité-et-réseau)
- [Dépannage](#dépannage)
- [Limites connues](#limites-connues)
- [Construire depuis les sources](#construire-depuis-les-sources)
- [Licence](#licence)

## Fonctionnalités

**YouTube**
- Sans compte et sans instance : la console lit YouTube elle-même avec [yt-dlp](https://github.com/yt-dlp/yt-dlp),
  sans publicité. yt-dlp et, si le système n'en a pas, un moteur JavaScript s'installent seuls dans le dossier du plugin
  (empreinte vérifiée) et se tiennent à jour : une vérification tous les trois jours au plus, pendant que vous vous servez de
  YouTube. **Paramètres › Sources › YouTube sans instance › Vérifier** la fait tout de suite.
- Ou par une instance [Piped](https://github.com/TeamPiped/Piped) ou [Invidious](https://invidious.io/) de votre choix,
  avec repli automatique sur la lecture sans instance si elle ne répond pas.
- Tendances par thème, recherche, pages de chaîne, playlists, abonnements (compte Piped ou Invidious, ou chaînes suivies
  sur la console sans compte), « Plus tard » et historique.
- [SponsorBlock](https://sponsor.ajay.app/) : segments sponsorisés, rappels d'abonnement, intros et génériques sautés ou
  proposés, et marqués sur la barre de progression. Nombre de « je n'aime pas » par
  [Return YouTube Dislike](https://returnyoutubedislike.com/).

**Twitch et Kick**
- Directs par langue et par catégorie, pages de chaîne. Sur Twitch, aussi la recherche de chaînes et les rediffusions.
- Chaînes suivies en direct (compte Twitch relié par code, chaînes Kick suivies sur la console).
- Chat en lecture seule, à côté de l'image ou par-dessus, avec les émoticônes Twitch, 7TV, BetterTTV, FrankerFaceZ et Kick.
- Zapping au pavé directionnel (▲ ▼) d'un direct à l'autre de la rangée ; aperçu muet dans la grande carte, tant que quelqu'un se sert
  de la manette et que rien d'autre ne joue.
- Pauses publicitaires de Twitch écartées quand un flux sans publicité est disponible (désactivable).

**Jellyfin**
- Connexion par Quick Connect ou par QR ; les serveurs du réseau local sont trouvés tout seuls.
- Médiathèques, « Continuer » (aussi dans « Reprendre » de l'accueil de la console et en tête de l'accueil de MediaDeck), « À suivre », derniers ajouts, recherche (et demandes [Seerr](https://github.com/seerr-team/seerr) si le serveur en a un).
- Fiches complètes : saisons et épisodes, distribution, titres similaires, favoris, « Vu ».
- Lecture comme les applications officielles : piste audio, sous-titres et version au choix, chapitres, épisode suivant
  automatique, aperçus sur la barre, position synchronisée avec le serveur.
- Sous-titres texte (SRT, ASS, WebVTT) affichés par le lecteur, sans conversion de la vidéo.

**Pensé pour la télévision**
- Navigation entièrement à la manette ; la légende des boutons est dans la barre du bas de Steam.
- Texte de 16 px au minimum, taille réglable (100, 115 ou 130 %) ; aucun titre coupé.
- Palettes au choix dans **Paramètres › Apparence** : Escales par défaut (une couleur par lieu, brique pour les vidéos),
  Veillée, Craie, Ardoise, Menthe 2026 ou une couleur personnalisée choisie à la manette, toujours lisible ; fond noir
  pour les écrans OLED. Le réglage suit celui de la console ou reste propre à MediaDeck. Une couleur s'essaie en aperçu
  (◀ ▶ en propose une autre, Y change son intensité) : A la garde, B rend celle d'avant. Les pages ouvertes sur le
  téléphone prennent la même palette.
- Les mêmes boutons, interrupteurs, curseurs et listes que les autres applications de la console, avec ou sans thème.
- Mosaïque « À la une » en tête de chaque accueil.
- Mini-lecteur : B réduit la lecture dans un coin de l'écran, elle continue pendant que l'on navigue.
- Pendant un jeu : la vidéo continue en image dans l'image ou en son seul, pilotable depuis le menu d'accès rapide sans
  quitter le jeu, et la place est gardée (sur Jellyfin aussi). L'image s'écarte des menus de Steam ; le volume peut baisser quand le jeu est fort.
- File de lecture, reprise là où l'on s'était arrêté, minuterie d'arrêt, vitesse de lecture. La qualité choisie, la minuterie,
  la vitesse et le volume restent après une coupure du réseau et pendant un jeu.
- L'écran reste allumé pendant la lecture, et seulement pendant la lecture.
- Reconnexion automatique après une coupure du réseau.
- Pilotage par les touches multimédias et les autres applications (MPRIS, `playerctl`).

**Intégration à la console**
- Onglet dédié dans le menu d'accès rapide (désactivable).
- Entrée « Vidéos et directs » dans le menu du bouton Steam (désactivable dans les paramètres).
- Notifications facultatives : directs des chaînes suivies, nouvelles vidéos des abonnements, demandes Jellyfin
  disponibles. Avec « Ne pas déranger pendant un jeu », elles attendent la fin de la partie.
- Fonctionne seul, et s'accorde avec les autres plugins de la console : voir [Avec les autres plugins](#avec-les-autres-plugins).

## Compatibilité

| | |
|---|---|
| Steam | Mode Gaming (Big Picture) ; client actuel et client précédent |
| Decky Loader | 4.x (client actuel de Steam) et 3.x (client précédent) |
| Système | Linux. Développé et essayé sur une console de salon sous CachyOS ; devrait fonctionner sur Steam Deck et SteamOS (non vérifié) |
| Python | Celui de Decky Loader pour le plugin ; python3 3.10 ou plus sur le système pour YouTube sans instance |
| Décodage vidéo | H.264 de préférence ; VP9 et AV1 pour YouTube. Twitch et Kick n'existent qu'en H.264 |

## Installation

MediaDeck n'est pas dans le magasin de Decky. Deux façons de l'installer :

**Depuis une adresse (recommandé)**
1. Dans les paramètres de Decky, onglet **Général** : activer le **mode développeur**.
2. Onglet **Développeur** : **Installer un plugin depuis une URL**, puis coller l'adresse de l'archive de la
   [dernière version](https://github.com/GaetRekt/MediaDeck/releases/latest), de la forme
   `https://github.com/GaetRekt/MediaDeck/releases/download/v<version>/MediaDeck-v<version>-decky.zip`.
3. Confirmer : Decky télécharge, installe et charge le plugin.

**Depuis un fichier**
1. Télécharger `MediaDeck-v<version>-decky.zip` depuis les [versions publiées](https://github.com/GaetRekt/MediaDeck/releases),
   avec son fichier `.sha256` pour en vérifier l'empreinte.
2. Dans les paramètres de Decky, onglet **Développeur** : **Installer un plugin depuis un fichier ZIP**.

Ensuite, MediaDeck se met à jour lui-même (voir [Mises à jour](#mises-à-jour)).

**Désinstallation** : depuis la liste des plugins de Decky. Les quatre récepteurs du cast s'arrêtent avec le plugin. Restent
sur la console, dans les dossiers `settings` et `data` de Decky, un sous-dossier `MediaDeck` : les réglages, l'historique,
les chaînes suivies, les sessions des comptes connectés, les empreintes des téléphones associés, yt-dlp et son moteur
JavaScript ; et, dans le stockage local de Steam, la carte « Reprendre » et les choix d'apparence. Pour ne laisser aucun compte
connecté : **Paramètres › Comptes › Oublier tous les comptes** avant de désinstaller (et **Cast › Oublier les téléphones**). Les
sous-dossiers peuvent ensuite être supprimés ; un fichier `settings.json.illisible-<date>`, s'il y en a un, peut contenir une
ancienne session.

## Premiers pas

1. Ouvrir MediaDeck depuis son onglet du menu d'accès rapide (ou depuis la liste de Decky), puis **Ouvrir les vidéos et directs**.
2. YouTube marche tout de suite, sans rien régler. Pour passer par une instance : **Paramètres › Sources › YouTube par**,
   Piped ou Invidious, puis l'adresse de l'API de l'instance et **Tester**.
3. Pour relier un compte : **Se connecter**, en haut de l'onglet concerné.
   - **Jellyfin** : Quick Connect (un code à valider dans une autre application Jellyfin) ou un formulaire ouvert sur le
     téléphone par QR.
   - **Twitch** : un code à saisir sur `twitch.tv/activate`. Twitch demande une fois l'identifiant d'une application à
     vous (dev.twitch.tv › Applications, type « Public »).
   - **Piped, Invidious** : un formulaire ouvert sur le téléphone par QR.

   Les mots de passe ne sont jamais conservés : seules les sessions le sont, dans les réglages du plugin. Le formulaire du
   téléphone passe en HTTP sur le réseau local : à utiliser sur un réseau de confiance.

## Commandes du lecteur

| Bouton | Action |
|---|---|
| A | Pause / lecture |
| ◀ ▶ (pavé) | −10 s / +10 s |
| LB / RB | −1 min / +1 min |
| ▲ ▼ (pavé) | Direct précédent / suivant (pendant un direct) |
| X | Sauter le segment proposé, ou changer la place du chat |
| Y | Arrêter la lecture |
| ≡ | Options : qualité, vitesse, chapitres, audio et sous-titres (Jellyfin), minuterie |
| B | Réduire en mini-lecteur (la lecture continue) |

Depuis le menu d'accès rapide : lecture et pause, ±10 s (±30 s au-delà de 20 minutes ou en son seul), suivant, volume propre à
MediaDeck, vitesse, minuterie, image ou son seul, et la file de lecture. Pendant un jeu, il sert aussi à déplacer ou à masquer
l'image, et à lancer autre chose.

## Réglages

Tout se règle dans l'onglet **Paramètres** de MediaDeck ; le menu d'accès rapide ne garde que l'essentiel.

| Rubrique | Réglages |
|---|---|
| Notifications | Directs des chaînes suivies et nouvelles vidéos des abonnements (désactivés par défaut) · Demandes disponibles (activées par défaut, utiles seulement avec un compte Jellyfin et Seerr) · Ne pas déranger pendant un jeu |
| Lecture | Qualité maximale (1080p conseillé) · Passer les segments · Vitesse des vidéos · À la fin d'une vidéo · Vidéo déjà commencée (demander « Reprendre à 12:34 » ou « Depuis le début », reprendre sans demander, toujours depuis le début) · Écran allumé pendant la lecture · Reconnexion automatique · Pilotage par les autres applis (MPRIS) |
| Lecture, pendant un jeu | Pendant un jeu (image ou son seul) · Image en jeu · coin, taille, éviter les menus · Volume pendant un jeu · Baisser quand le jeu est fort (sensibilité, profondeur) |
| Lecture, directs | Retirer les publicités Twitch · Taille du chat · Place du chat · Masquer les bots et les commandes du chat · Aperçu des directs · Vidéos Jellyfin (telles quelles ou converties) |
| Cast | Envoyer à la console (code d'association, QR et adresse sous « Détails ») · Jellyfin · Lire sur · YouTube · Associer à la TV · DLNA / UPnP · Accepter le cast pendant un jeu · Réseau local seulement · Oublier les téléphones |
| Historique | Montrer l'historique · Vider l'historique, après confirmation |
| Apparence | Portée (suivre la console ou réglage propre) · Palette (Escales par défaut, Veillée, Craie, Ardoise, Menthe 2026, Personnalisée) · Couleur de chaque lieu · Fond · Couleurs du jeu · Taille du texte · Animations réduites · Densité · Mosaïque à la une · Coin du mini-lecteur · Taille du mini-lecteur |
| Sources | YouTube par (sans instance, Piped, Invidious) · adresse de l'instance · Lire sans instance si elle ne répond pas · Région des tendances (liste) · Langue des directs (liste) |
| Comptes | Piped, Invidious, Twitch, Jellyfin : connexion et déconnexion · Oublier tous les comptes, après confirmation |
| Accès rapide et menu Steam | Onglet dans l'accès rapide, entrée dans le menu Steam |
| Mises à jour | Mode (manuel, prévenir, installer au repos) · dépôt source · retour à la version précédente |

La **file de lecture** se remplit depuis la fiche d'une vidéo (« Ajouter à la file ») et se gère dans le menu d'accès
rapide : à suivre, précédent, suivant, ordre aléatoire, retirer, vider. Avec MPRIS, MediaDeck apparaît sur le bus de
session comme le lecteur `org.mpris.MediaPlayer2.mediadeck` pendant la lecture.

## Envoyer vers la console

Quatre récepteurs, chacun avec son interrupteur dans **Paramètres › Cast**. Un récepteur coupé n'écoute rien sur le réseau.

| Application du téléphone | Méthode |
|---|---|
| Jellyfin, Findroid et les autres applications Jellyfin | « Lire sur » › l'appareil dont le nom commence par **MediaDeck** (le compte Jellyfin doit être relié sur la console) |
| YouTube, YouTube Music | « Associer à la TV » avec un code, ou « Partager » |
| LibreTube, NewPipe, Twitch, Xtra, Kick | « Partager » |
| BubbleUPnP et les applications UPnP | DLNA |

« Partager » demande d'ajouter la page de la console à l'écran d'accueil du téléphone. Chrome ne l'accepte que depuis une
adresse sûre : activer `chrome://flags` › « Insecure origins treated as secure » avec l'adresse de la console, ou passer par un
proxy HTTPS. Sinon, le lien se colle dans la page.

- **Envoyer à la console** (activé par défaut) : une page du réseau local (port TCP 8796) où coller un lien. Le téléphone
  s'associe une fois, par un code à six chiffres ou par le QR affiché sur la console.
- **Jellyfin · Lire sur** (activé par défaut, actif quand un compte est relié) : la console apparaît parmi les appareils
  de lecture de Jellyfin.
- **YouTube · Associer à la TV** (désactivé par défaut) : le protocole TV public de YouTube, avec un code à douze chiffres.
  La lecture passe toujours par la source YouTube choisie dans MediaDeck. Merci aux projets libres qui documentent ce
  protocole : [yt-cast-receiver](https://github.com/patrickkfkan/yt-cast-receiver) (MIT) et
  [iSponsorBlockTV](https://github.com/dmunozv04/iSponsorBlockTV) (GPL-3.0), lus pour l'exactitude, sans reprise de code.
- **DLNA / UPnP** (désactivé par défaut) : un MediaRenderer (découverte SSDP sur UDP 1900, contrôle sur TCP 8797).
- **Réseau local seulement** (activé par défaut) : seuls les appareils du sous-réseau d'une interface filaire ou Wi-Fi de la
  console sont acceptés, jamais ceux d'un VPN.

Le bouton Chromecast des applications ne voit pas la console : un récepteur Google Cast doit être certifié par Google.

## Avec les autres plugins

MediaDeck fonctionne seul. Quand l'un de ces projets est installé aussi, voici ce qui change :

| Avec | Ce qui change | Sans lui |
|---|---|---|
| [ConsoleDeck](https://github.com/GaetRekt/ConsoleDeck) | Les notifications passent par sa file commune et sa règle « Ne pas déranger » ; un film en plein écran les fait attendre. Sa taille du texte et ses animations réduites s'appliquent. Les pages du téléphone figurent sur sa télécommande, et les mises à jour de MediaDeck sur sa page « Mises à jour ». Mettre la console au repos met la lecture en pause. | Notifications de Steam, réglages propres à MediaDeck, QR code et mises à jour dans MediaDeck |
| [NovaHome](https://github.com/GaetRekt/NovaHome) | L'accueil montre ce qui joue et la carte « Reprendre ». Son écran de repos ne vient pas pendant une lecture. | Rien ne change dans MediaDeck |
| [GameDeck](https://github.com/GaetRekt/GameDeck) | La bande-annonce d'un jeu ne démarre pas pendant que MediaDeck lit quelque chose. | Rien ne change dans MediaDeck |
| GameDeck, [ROMDeck](https://github.com/GaetRekt/ROMDeck), [DeckLink](https://github.com/GaetRekt/DeckLink) et NovaHome | Dans le menu du bouton Steam, « Vidéos et directs » se place toujours après leurs entrées. | L'entrée suit la bibliothèque |
| [BC250 Nova](https://github.com/GaetRekt/BC250-Console), le thème | Les pages de Steam et celles de MediaDeck partagent la même apparence. | MediaDeck garde ses couleurs et ses boutons |

## Mises à jour

MediaDeck vérifie lui-même ses nouvelles versions sur son dépôt public, ou sur un autre dépôt Gitea ou GitHub choisi
dans **Paramètres › Mises à jour**.

- **Trois modes** : manuel ; prévenir (au plus une vérification toutes les six heures, par défaut) ; installer au repos, réservé
  aux plugins qui peuvent s'installer seuls : MediaDeck prévient seulement, et Decky demande la confirmation.
- **Sécurité** : HTTPS uniquement ; archive refusée sans l'empreinte SHA-256 publiée avec elle ; contenu inspecté avant
  l'installation, qui passe par l'installeur de Decky Loader et demande confirmation.
- Si une nouvelle version ne démarre pas, le panneau propose de revenir à la précédente.
- Les changements de chaque version sont dans les [notes de version](CHANGELOG.md).

## Confidentialité et réseau

**Ce qui est stocké.** Uniquement sur la console, dans le dossier de réglages du plugin
(`~/homebrew/settings/MediaDeck/settings.json`, permissions 600) : les réglages, l'historique, les positions de lecture
(200 vidéos au plus), « Plus tard », les chaînes suivies, la file de lecture, les jetons de session des comptes reliés et
les empreintes SHA-256 des téléphones associés. Aucun mot de passe. « Vider l'historique » efface l'historique, les
positions et la carte « Reprendre ». Une copie des derniers réglages lisibles (`settings.json.bak`, mêmes permissions)
permet de les reprendre si le fichier s'abîme (coupure de courant) ; un historique vidé ou un compte déconnecté en sort
aussitôt. Un fichier abîmé est mis de côté sous le nom `settings.json.illisible-<date>`, jamais effacé. yt-dlp et son moteur JavaScript sont rangés dans le dossier d'exécution du plugin.

**Ce qui sort sur le réseau.** Seulement vers les services que vous utilisez :

| Destination | Quand |
|---|---|
| YouTube (`youtube.com`, `ytimg.com`) | Accueil, recherche, chaînes suivies et lecture sans instance ; « Associer à la TV » quand ce récepteur est activé |
| Votre instance Piped ou Invidious | Si elle est choisie comme source |
| SponsorBlock, Return YouTube Dislike | À l'ouverture d'une vidéo YouTube (identifiant de la vidéo seulement) |
| Twitch, Kick ; 7TV, BetterTTV, FrankerFaceZ | En parcourant ou en regardant ces services, et pour les émoticônes du chat |
| `recent-messages.robotty.de` | À l'ouverture du chat d'une chaîne Twitch, pour ses derniers messages (le nom de la chaîne seulement) |
| Pusher (`ws-us2.pusher.com`) | Le chat de Kick, qui passe par ce service |
| Votre serveur Jellyfin (et Seerr) | Si un compte est relié |
| TMDB (`image.tmdb.org`) | Les affiches des titres proposés par Seerr |
| GitHub | Téléchargement et mise à jour de yt-dlp et de son moteur JavaScript, pour YouTube sans instance |
| Le dépôt des mises à jour | Vérification des nouvelles versions, selon le mode choisi |

Quand l'onglet est fermé et que rien ne joue, trois choses seulement peuvent tourner : les notifications activées (une
vérification toutes les cinq minutes, aucune pendant un jeu avec « Ne pas déranger pendant un jeu » ; « Demandes disponibles »
est active dès qu'un compte Jellyfin est relié), la vérification des mises à jour (toutes les six heures au plus, sauf en mode
manuel) et les récepteurs « Cast » activés, qui attendent. Aucune télémétrie, aucune statistique d'usage. Un petit relais local
(127.0.0.1 seulement, jeton tiré au chargement du plugin) transmet au lecteur de Steam les flux de Twitch, de Kick, de YouTube
sans instance et du DLNA ; il s'arrête après une minute sans lecture.

## Dépannage

| Symptôme | Que faire |
|---|---|
| YouTube demande de prouver que l'on n'est pas un robot | YouTube limite une adresse qui le sollicite beaucoup. Réessayer plus tard, ou passer par une instance Piped ou Invidious. |
| YouTube sans instance ne démarre pas | **Paramètres › Sources › YouTube sans instance › Vérifier** installe ce qui manque et met yt-dlp à jour. |
| Une instance ne répond pas | **Tester**, sous son adresse ; les instances publiques changent souvent. Le repli « Sans instance » prend le relais. |
| Twitch ou Kick ne se lisent pas | Ces services n'existent qu'en H.264 : **Paramètres › Lecture** indique ce que le navigateur de Steam décode sur la machine. |
| Saccades en haute définition | Garder la qualité maximale à 1080p (conseillé) : au-delà, le décodage par le processeur coûte beaucoup plus. |
| La console n'apparaît pas dans « Lire sur » de Jellyfin | Vérifier que le compte Jellyfin est relié et que **Jellyfin · Lire sur** est activé. |
| Le téléphone ne trouve pas la page d'envoi | Le téléphone doit être sur le même réseau local que la console ; « Réseau local seulement » refuse les connexions par VPN. |
| Un direct reste noir au démarrage | Le lecteur redemande le flux trois fois, puis dit ce qui se passe ; « Ce direct est terminé » s'affiche tout de suite pour une chaîne qui n'est plus en direct. |
| Une page affiche une erreur | A pour réessayer. Le journal de Decky (`journalctl -u plugin_loader`) donne le détail. |

## Limites connues

- Les rediffusions Twitch réservées aux abonnés ne se lisent pas. Kick n'a pas de liste de rediffusions ; un lien de vidéo Kick
  envoyé depuis le téléphone se lit quand Kick donne son adresse.
- Sous-titres pour Jellyfin seulement ; les sous-titres texte ne s'affichent pas dans l'image par-dessus un jeu.
- Pendant une pause publicitaire de Twitch sans flux sans publicité, l'image reste figée jusqu'à la fin de la pause.
- Kick s'utilise sans compte ; le chat se lit, il ne s'écrit pas.
- La recherche se tape avec le clavier virtuel de Steam.
- Sans instance, YouTube n'a plus de page « Tendances » : l'accueil montre les vidéos de la semaine pour quelques
  recherches, dans la langue de Steam.

## Construire depuis les sources

Prérequis : Node.js 22 et pnpm 9.

```sh
pnpm install --frozen-lockfile
pnpm run build        # dist/index.js et dist/players.js
pnpm run typecheck    # vérification des types
```

Pour installer à la main, copier `plugin.json`, `package.json`, `main.py`, `py_modules/`, `dist/` et `LICENSE` dans
`~/homebrew/plugins/MediaDeck/`, puis recharger Decky.

| Dossier | Contenu |
|---|---|
| `src/` | Interface (TypeScript, React) : pages, lecteur, réglages, intégration à Steam |
| `src/ui/` | Composants partagés avec les autres plugins de la console : charte, notifications, mises à jour, accès à Steam |
| `main.py` | Point d'entrée du backend Decky |
| `py_modules/mediadeck/` | Backend Python : comptes, YouTube sans instance, relais local, récepteurs, MPRIS, mises à jour |

## Licence

[MIT](LICENSE). Composants tiers : [hls.js](https://github.com/video-dev/hls.js) et
[Shaka Player](https://github.com/shaka-project/shaka-player), sous licence Apache-2.0 ;
[qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator), sous licence MIT. Les icônes viennent de
[Font Awesome Free](https://fontawesome.com/) (CC BY 4.0). La liste complète est dans
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
MediaDeck n'est affilié ni à YouTube, ni à Twitch, ni à Kick, ni à Jellyfin.
