# Notes de version

**Français** · [English](CHANGELOG.en.md)

Les changements visibles de chaque version. Les archives et leurs empreintes sont sur la page des
[versions publiées](https://github.com/GaetRekt/MediaDeck/releases).

## 0.44.1

**Lecteur**
- **Un démarrage lent se voit** : après une seconde et demie sans image, « Chargement… » s'affiche, au début d'une vidéo comme quand elle se remplit de nouveau. Avant, l'écran restait noir sans rien dire.
- L'heure et « fin à » suivent l'horloge de Steam, sur 12 ou 24 heures. En anglais, le lecteur passait toujours sur 12 heures, même quand la console affichait « 14:00 ». Il en va de même pour l'heure de fin d'un film Jellyfin.
- À l'ouverture du plein écran, la barre du bas ne montre plus un instant les boutons de la page d'avant.

**Fiche d'une vidéo**
- Quand les boutons prennent deux lignes, par exemple pendant qu'une vidéo joue dans son coin, la vignette leur laisse la place : les titres de « À suivre » ne passent plus sous la barre du bas.
- Quand il n'y a rien à proposer ensuite, la description s'affiche directement, au lieu d'une moitié de page vide.

**Page du projet**
- Nouvelles captures du lecteur, du mini-lecteur et de la fiche d'une vidéo, en français et en anglais.

## 0.44.0

**YouTube**
- **YouTube sans instance se tient à jour tout seul** : une vérification tous les trois jours au plus, et une autre tout de suite quand YouTube refuse une vidéo sans dire pourquoi. La vidéo est alors redemandée une fois, sans rien faire.
- **Une vidéo repart après une nuit de veille** : l'adresse périmée n'est plus réutilisée, une nouvelle est demandée.
- « Associer à la TV » : une panne passagère de YouTube ne dissocie plus les téléphones.
- X ne saute un segment que pendant qu'il passe, il ne ramène plus en arrière. Une vidéo relue depuis le début saute de nouveau ses segments.
- La description d'une vidéo envoyée par une instance est affichée comme du simple texte : rien de ce qu'elle contient ne peut s'exécuter.

**File de lecture et image en jeu**
- **La file ne perd plus de vidéo** : une vidéo qui ne s'ouvre pas est annoncée, la suivante prend sa place, et elle passe en fin de file. Si aucune ne s'ouvre, la file reste comme elle était.
- **Plus de rectangle noir sur le jeu** quand un flux ne répond pas : trois nouveaux essais au démarrage, puis l'image s'en va, une notification le dit et la position est gardée.

**Comptes**
- **Jellyfin sur plusieurs consoles** : en relier une ne déconnecte plus l'autre. Un compte déjà relié le reste.
- Dans « Lire sur » de Jellyfin et sur le téléphone, la console s'appelle maintenant « MediaDeck · BC250 Console ».
- Twitch : la connexion n'est plus perdue quand Twitch répond mal un instant, et « Session expirée » n'est dit que si elle l'est vraiment. Une connexion qui échoue le dit, au lieu d'attendre sans fin.

**Accueils**
- Une rangée ne répète plus les vidéos et les directs déjà montrés dans « À la une ».
- Les dates et les spectateurs sont écrits en toutes lettres partout : « il y a 9 heures », « 1,2 k spectateurs ».
- Jellyfin : « À la une » prend l'image de fond des films et des séries ; le titre ne recouvre plus une étiquette « 1080p ».
- « Rechercher » remplace « Chercher », comme sur le reste de la console.
- Dans le menu d'accès rapide, le panneau prend la couleur des vidéos (brique dans la palette Escales).

**À savoir**
- Les choix de **Paramètres › Apparence** (palette, couleurs, taille du texte, animations) reviennent à leurs valeurs d'origine avec cette version : ils sont à refaire une fois.
- MediaDeck s'arrête proprement à chaque mise à jour ou rechargement, et un réglage en cours d'enregistrement est gardé.
- Le plugin est plus léger à charger au démarrage de Steam.

## 0.43.5

- **« Hier » et « avant-hier » suivent le calendrier** sous les vidéos : une vidéo publiée hier matin pouvait être annoncée « avant-hier » le soir, et une vidéo d’avant-hier soir « hier » le matin.
- Entretien : les éléments d’interface communs à ConsoleDeck, NovaHome et MediaDeck passent en 4.3.1, sans changement visible dans MediaDeck.

## 0.43.4

- Le mini-lecteur ne décode plus que 540 lignes au plus : son coin d’écran n’en demande pas davantage, et Steam reste fluide dessous. En plein écran, la qualité de l’écran et celle choisie à la main reviennent au segment suivant, sans coupure de l’image.

## 0.43.3

- Menu rapide, section Mises à jour : après « Vérifier maintenant », « À jour » n’est plus dit deux fois de suite ; la version reste écrite dessous. Deux appuis sur A au même instant ne lancent qu’une vérification ou qu’une installation.
- Steam en anglais : orthographe américaine dans tous les textes (« color », « favorites », « minimize », « license », « recognized », « authorization ») et une phrase plus claire sous l’aperçu d’une couleur de palette. Rien ne change en français.

## 0.43.2

- Steam en anglais : des phrases plus naturelles dans le lecteur, les réglages, l’envoi depuis le téléphone et l’onglet Cast ; le menu d’accès rapide porte son nom de Steam (« Quick Access »), « recommended » remplace « advised ». Rien ne change en français.
- Les sections repliables disent « Expand » et « Collapse » en anglais.

## 0.43.1

- **« Vérifier maintenant » garde la sélection** dans le menu d'accès rapide (section Mises à jour) : le bouton ne se grise plus
  pendant la vérification, la sélection ne saute plus vers les onglets du menu. Un second A pendant la vérification ne relance
  rien ; la ligne d'état affiche « Vérification… ». Même chose pour « Installer » et « Revenir à ».
- Les certificats du système ne sont lus qu'une fois pour toutes les demandes de mise à jour, au lieu d'une fois par demande.

## 0.43.0

- **Un flux qui ne vient pas le dit** : une chaîne dont le direct est fini affiche « Ce direct est terminé. » tout de suite ; un
  flux qui ne répond pas est redemandé trois fois, puis un message remplace l'écran noir. Un direct regardé depuis des heures
  et refusé d'un coup reprend une fois de lui-même.
- **Ce qui est réglé pendant la lecture reste** : la qualité choisie à la main tient après une coupure du réseau et après un
  jeu ; la minuterie d'arrêt, la vitesse et le volume passent à l'image par-dessus un jeu, et reviennent avec elle.
- Le curseur de volume du menu d'accès rapide agit tout de suite et n'enregistre qu'une fois relâché.
- « Plus tard » et « Historique » changent sur place : une vidéo retirée avec X laisse les autres cartes à leur place, sans
  rangée grise, et la sélection passe à la carte voisine. Une chaîne suivie remplacée par une autre se voit tout de suite.
- ▲▼ dans le lecteur ne passent que par les directs de la rangée d'où vient la chaîne.
- YouTube par une instance : la tendance générale est demandée une fois pour les six rangées, et une vidéo n'est lue qu'une
  fois pour sa fiche et sa lecture.
- Jellyfin : changer de piste audio, de sous-titres ou de version ne convertit plus toute l'image.
- Chat Twitch : les emotes 7TV, BetterTTV et FrankerFaceZ des derniers messages s'affichent dès qu'elles arrivent.
- Une vidéo Kick reprend là où elle a été laissée.
- Twitch, Jellyfin et Invidious injoignables ou lents le disent en français, avec le nom du serveur.
- Un message de la page reste affiché tout son temps ; un second A pendant une ouverture n'ouvre rien de plus.
- Le relais coupe proprement un morceau de vidéo interrompu à la source, au lieu de bloquer la lecture vingt secondes.

## 0.42.1

- **En anglais**, le temps qui reste sur une carte « Continuer » de Jellyfin se dit dans l'ordre de la langue : « 55:35 left », au lieu de « left 55:35 ».

## 0.42.0

- **« Vidéos et directs » dans le menu du bouton Steam**, après la bibliothèque et les autres lieux de la console. Pour l'enlever :
  Paramètres, « Dans le menu Steam ».
- **La vidéo choisie se voit sur toutes les images** : son contour a un bord sombre et un bord clair, au lieu d'une couleur qui
  pouvait se confondre avec l'image. Dans la mosaïque, la grande carte ne touche plus ses voisines.
- L'application se rouvre sur le dernier service ouvert, plus jamais sur Paramètres.
- En bas de l'écran, LB et RB portent un seul mot : « Rubriques ».

## 0.41.2

- **A dit ce qu'il fait** : « Voir la chaîne » sur un direct, « Voir la vidéo » sur une vidéo, « Voir la fiche » dans Jellyfin,
  avec les mêmes mots sur la bannière, dans la mosaïque et dans les rangées. « Lire » et ▶ restent pour les rediffusions Twitch,
  les seules qui démarrent tout de suite.
- **Oublier tous les comptes**, dans Paramètres › Comptes : une seule question pour déconnecter Piped, Invidious, Twitch et
  Jellyfin de la console. Les réglages, l'historique et les chaînes suivies sur la console restent.
- Paramètres et le README disent ce qu'une désinstallation laisse sur la console, et comment ne rien laisser.
- Twitch : une déconnexion faite pendant que la session se renouvelait n'est plus annulée.

## 0.41.1

**Corrections**
- Twitch : les rediffusions, les temps forts et les vidéos mises en ligne se lisent de nouveau. Ils étaient tous refusés,
  avec un message qui les disait à tort réservés aux abonnés.
- Quand la console elle-même n'accepte pas l'adresse d'une vidéo, le message le dit. « Le service réserve cette vidéo »
  n'apparaît plus que si le service la refuse vraiment.
- Jellyfin : un film quitté dans ses premières minutes reprend à la même seconde depuis sa fiche et depuis « Reprendre ».
  Une place gardée par le serveur passe toujours en premier. Marquer un film vu ou non vu le retire de « Reprendre ».

## 0.41.0

**La lecture tient**
- Une longue pause ne coupe plus la vidéo : à la reprise, elle continue au même endroit. Une adresse YouTube périmée
  (pause de plusieurs heures) est remplacée d'elle-même.
- Un jeu lancé pendant un film ne fait plus perdre la place : l'image par-dessus le jeu garde la position, « Reprendre »
  et la progression sur Jellyfin, et suit la qualité choisie. Un film vu jusqu'au bout pendant un jeu est marqué comme tel.
- Fermer une vidéo avant sa première image n'efface plus la place où elle en était.
- Mise en pause depuis le menu d'accès rapide ou un téléphone, la vidéo affiche la bonne seconde.

**Plus fluide**
- MediaDeck s'ouvre plus vite, et les longues rangées dessinent leurs cartes à mesure que l'on avance.
- Plus d'à-coup toutes les quinze secondes pendant une lecture.
- L'aperçu muet s'arrête après une minute sans appui, et ne joue jamais en même temps qu'une vidéo.
- YouTube sans instance : ses programmes ne sont plus vérifiés à chaque demande.

**Rien ne se perd**
- Un fichier de réglages abîmé (coupure de courant) est mis de côté et la dernière bonne copie reprise : comptes,
  chaînes suivies et historique restent là. Vider l'historique ou se déconnecter d'un compte les retire aussi de la copie.
- Toutes les chaînes suivies apparaissent dans « Abonnements », et plus seulement les trente premières.

**Notifications**
- Un démarrage sans réseau n'annonce plus d'un coup tout ce qui était déjà en ligne : seules les vraies nouveautés sont
  dites, six au plus à la fois, les autres nommées dans une seule.
- Seerr revient de lui-même si le serveur ne répondait pas au démarrage ; un film arrivé dont la fiche ne se charge pas
  est annoncé un peu plus tard.

**Aussi**
- Une mise à jour installée pendant une vidéo prend effet à la fin de la vidéo.
- Les bibliothèques de musique de Jellyfin, que MediaDeck ne lit pas, ne sont plus proposées.
- DLNA (désactivé par défaut) : la console suit son changement d'adresse et répond sans attendre un téléphone parti.

## 0.40.2

- **Notifications Seerr** : « … est disponible » ne s'affiche plus que pour un film ou une série vraiment arrivé —
  vu en route (demandé, en préparation, en partie disponible) puis disponible —, une seule fois, quel que soit le
  nombre de demandes qui le visent. Une demande ancienne que Seerr retouche (ses analyses de Jellyfin la font remonter
  dans la liste) n'est plus annoncée, ce qui remplissait le centre de notifications toutes les cinq minutes. Ce qui a
  déjà été vu est gardé d'un démarrage à l'autre ; ce qui arrive pendant un rechargement du plugin est annoncé ensuite.

## 0.40.1

- **Cast** : le code d'association, le QR et l'adresse de la page « Envoyer à la console » ne sont plus affichés d'emblée.
  Une ligne « Détails » dit combien de téléphones sont associés ; A montre le code, le QR et l'adresse, A les replie. La
  section se rouvre toujours repliée : rien à lire ni à photographier par-dessus l'épaule.

## 0.40.0

- **Reprendre tient compte de Jellyfin** : quand Jellyfin est connecté, ce qui a été laissé en cours sur le serveur (sur cette console ou un autre appareil) est proposé dans « Reprendre » de l'accueil de la console s'il est le plus récent, dans « Reprendre » du menu d'accès rapide, et en tête de l'accueil de MediaDeck (« Continuer sur Jellyfin »). Rien n'est demandé au serveur en boucle : à la connexion, après une lecture, et quand « Reprendre » est lu.
- **Fiche d'une vidéo** : le titre n'est plus posé sur la miniature (dont le texte le rendait illisible) ; l'image est à droite, dans son propre cadre.
- **Un seul dessin de bouton** : tous les boutons des pages (fiches, chaînes, Paramètres, mises à jour, tris, saisons) sont ceux du kit de la console ; les lignes d'une liste ont toutes le même focus.
- **Paramètres** : les réglages tout-ou-rien deviennent des interrupteurs (historique, publicités Twitch, bots du chat, repli sans instance) ; la taille de l'image en jeu se règle sur un curseur, la région des tendances et la langue des directs dans une liste.
- **Apparence** sans jargon : les couleurs sont nommées (« Ambre », « Bleu ciel », « Corail »), plus de degrés ; « Encre » devient « Fond ».
- Nouveau logo aux couleurs d'Escales (brique des vidéos sur fond graphite).
- Anglais plus naturel dans toute l'application.
- Kit partagé 4.1 : fiche de jeu et ligne d'offre communes, curseur et liste de choix de la console, pastilles à 16 px.

## 0.39.2

- Paramètres › Apparence : régler la teinte d'un lieu ne change plus toute la console d'un coup. ◀ ▶ la tourne et Y change son intensité en aperçu seulement ; A l'enregistre, B (ou quitter la ligne) rend celle d'avant ; X rétablit toujours la teinte de la palette.
- La teinte propre à une palette est affichée à sa vraie valeur (70° pour l'ambre d'Escales, et non 75°).
- Les cartes des palettes sont dessinées de la même façon dans toutes les applications de la console.
- Les pages ouvertes sur le téléphone (saisie d'un compte, « Envoyer à la console ») et leur icône d'écran d'accueil prennent la palette choisie, Escales par défaut : plus de menthe.

## 0.39.1

- La palette choisie s'applique aussi au menu d'accès rapide et au menu principal de Steam.
- Captures du dépôt refaites dans la palette Escales (YouTube, Twitch, Paramètres) et nouvelle capture de la section Apparence.

## 0.39.0

- Nouvelle section **Apparence**, la même dans chaque application de la console, même installée seule : la palette se choisit parmi six (Escales, Veillée, Craie, Ardoise, Menthe 2026, Personnalisée), avec un aperçu dès que le focus arrive sur une carte (B annule, Y l'ouvre en grand, A la choisit).
- Le défaut devient **Escales** : une teinte par lieu, brique pour les vidéos et directs, sur une encre graphite, sans halo. La menthe reste au choix (Menthe 2026).
- Teinte de chaque lieu réglable à la croix (◀ ▶ la tourne, A change son intensité, X la rétablit), contraste garanti ; encre au choix (dont Noire pour les écrans OLED) ; taille du texte, animations réduites et densité.
- « Suivre la console » (défaut) ou un réglage propre aux vidéos et directs.
- Aucune couleur écrite en dur : chaque écran est dessiné par les jetons de la palette, avec ou sans thème.
- Kit partagé 4.0.

## 0.38.1

- Captures du dépôt mises à jour (Paramètres).

## 0.38.0

- Paramètres : chaque ligne (interrupteur, choix, ligne qui ouvre une page, détails techniques) prend la même forme, celle de la console : toute la ligne prend le focus en menthe, l'interrupteur à droite.
- Boutons de la charte : contour au repos, plein d'accent au focus, beaux sans thème (page en erreur, questions de confirmation).
- Largeur des pages selon leur nature : 1100 px pour les réglages, 960 px pour un texte à lire.
- La taille du texte choisie dans MediaDeck (sans ConsoleDeck) vaut aussi pour ces lignes.
- Kit partagé 3.10.

## 0.37.7

- Captures du dépôt mises à jour.

## 0.37.6

- **Mots jamais coupés entre deux lettres, partout** : noms de chaînes sur les cartes et dans le lecteur, file d'attente du menu d'accès rapide, comptes et profils, détails techniques. Une ligne passe à la ligne entre les mots ; seul un mot plus large que sa place se coupe, en dernier recours.
- **Commentaires du code** : plus d'historique de versions, seulement ce que fait le code.

## 0.37.5

- **Interrupteurs** : un seul dessin, partagé avec les autres plugins de la console ; l'état se lit à la position du bouton et à la couleur.
- **Mots jamais coupés entre deux lettres** : les lignes passent à la ligne entre les mots, un mot trop long se coupe à une syllabe avec un trait d'union, dans la langue de Steam.
- **Page du dépôt** : la section « Confidentialité et réseau » nomme aussi l'historique du chat Twitch (recent-messages.robotty.de), le chat de Kick (Pusher) et les affiches de Seerr (TMDB) ; la licence de qrcode-generator est citée.
- **Commentaires du code** réécrits pour expliquer le code lui-même.

## 0.37.4

- **Nouvelle page du dépôt** : logo, présentation, installation, compatibilité, réglages, confidentialité et dépannage, en français et en anglais.
- **Notes de version réécrites** pour les utilisateurs, regroupées par série de versions.
- **Code allégé** : fonctions de connexion et appels du serveur que l'interface n'utilisait plus retirés ; aucun changement de comportement.
- Le formulaire de la source des mises à jour dit « Compte » pour le compte qui porte le dépôt ; l'adresse attendue s'écrit https://serveur/compte/dépôt.

## 0.37.0 – 0.37.3

- Les réglages qui s'activent ou se désactivent sont de vrais interrupteurs : A les bascule, la légende dit « Activer » ou « Désactiver ».
- L'onglet du menu d'accès rapide et ses titres disent « Vidéos et directs » ; le nom du plugin ne reste que dans « À propos ».
- La carte « Reprendre » de l'accueil revient même quand le stockage du navigateur de Steam a été vidé : elle reprend la dernière vidéo de l'historique, à sa position, avec sa durée.
- La bannière de Jellyfin ne change plus d'image toutes les 9 secondes quand personne n'est devant l'écran.
- « Il y a 2 mois » écrit en toutes lettres sur les cartes, plus « 2 m. ».
- Dans une page à rubriques, A sur la rubrique ouverte entre sur sa première ligne.

## 0.36.0 – 0.36.9

- Quitter la page de connexion Jellyfin (B), même avant l'arrivée du code Quick Connect, abandonne la demande : plus rien n'est demandé au serveur.
- « Voir un exemple » (Paramètres › Notifications) dessine l'exemple dans la page, sous son bouton, sans rien envoyer.
- Le mini-lecteur s'efface quand l'écran d'un autre plugin passe par-dessus l'accueil, puis revient ; le son continue.
- Le menu d'accès rapide garde l'apparence de la console même sans thème.
- Historique, positions de reprise, « Plus tard », chaînes suivies, file de lecture et rapports envoyés à Jellyfin passent par un seul contrôle : une lecture d'essai (mode de test) n'y laisse aucune trace et ne touche jamais à la file.
- « Reprendre » et la position gardée d'une vidéo ne sont plus écrasés quand la même vidéo est relancée d'ailleurs.

## 0.35.0 – 0.35.5

- Compatible avec les deux clients de Steam : le client actuel (Decky Loader 4) et le précédent (Decky Loader 3).
- Les serveurs Jellyfin du réseau local sont proposés par leur nom dans « Se connecter » : plus besoin de taper leur adresse.
- Aucun titre n'est plus coupé : un titre long se resserre un peu, ou prend la ligne dont il a besoin.
- Les grilles des médiathèques Jellyfin ne finissent plus sur une affiche seule.
- L'arrêt du plugin tient dans les cinq secondes que lui laisse Decky Loader.

## 0.34.0 – 0.34.1

- Un geste par action dans le lecteur : Y arrête dans tous les états du lecteur, ≡ ouvre les options.
- Typographie française partout en français (espaces insécables avant « : » et dans les guillemets).
- La console se présente aux téléphones et à Jellyfin sous un nom lisible, jamais sous son nom d'hôte.
- Sans thème, l'accent de la console (menthe sur encre) remplace le bleu de Steam.

## 0.33.0 – 0.33.3

- Avec ConsoleDeck, MediaDeck suit la taille du texte et les animations réduites de la console, lecteur compris.
- 16 px au minimum dans les pages et le lecteur.
- Nouvelle rubrique Historique : afficher ou masquer, « Vider l'historique » après confirmation.
- Un direct Twitch ou Kick regardé est proposé dans « Reprendre » pendant 12 heures.
- Les messages du plugin suivent le registre de la console, jusque dans les pages du téléphone.

## 0.30.0 – 0.32.0

- Les pages suivent le gabarit commun des applications de la console (onglets en haut, LB / RB d'une rubrique à l'autre).
- Une erreur ne sonne plus comme un succès.
- MediaDeck s'ouvre de nouveau sur l'accueil de son onglet, pas sur une ancienne recherche ; B revient d'où l'on vient.
- Y arrête la lecture depuis les pages de MediaDeck.
- Qualité maximale limitée à la définition de l'écran (1080p conseillé).
- L'historique indique jusqu'où chaque vidéo a été regardée.

## 0.29.0

- La fiche de la vidéo en cours propose « Revenir à la lecture », qui agrandit le lecteur sans rien recharger.
- Cartes lisibles à 3 m ; ▲ depuis la première rangée reste dans MediaDeck.
- Le menu d'accès rapide met « Ouvrir » en premier (ou « Reprendre » quand quelque chose est en pause).

## 0.25.0 – 0.28.1

- **Envoyer à la console** depuis le téléphone : « Partager » ou coller un lien (YouTube, LibreTube, NewPipe, Twitch, Xtra, Kick, Jellyfin).
- **Jellyfin · Lire sur**, **YouTube · Associer à la TV** et **DLNA / UPnP**.
- Mosaïque « À la une » en tête de chaque accueil.
- Notifications par la file commune de la console quand ConsoleDeck est là ; elles attendent la fin d'une partie.
- Téléphones acceptés seulement depuis le réseau local.
- Une pause reste une pause entre le plein écran, le mini-lecteur, l'image en jeu et le son seul.

## 0.22.0 – 0.24.0

- La lecture continue pendant un jeu : image dans l'image ou son seul, pilotable depuis le menu d'accès rapide.
- L'écran reste allumé pendant la lecture ; l'économiseur d'écran de Steam ne démarre plus au milieu d'une vidéo.
- Reconnexion automatique après une coupure.
- File de lecture.
- L'image en jeu s'écarte des menus de Steam ; volume réduit pendant un jeu, baisse quand le jeu est fort.
- Pilotage MPRIS2 (touches multimédias, `playerctl`).
- Reprise là où l'on s'était arrêté.

## 0.21.0 – 0.21.2

- **YouTube sans instance**, comme NewPipe et LibreTube : la console lit YouTube elle-même avec yt-dlp, installé et mis à jour automatiquement.
- Repli automatique sur la lecture sans instance quand l'instance ne répond pas.
- Lecture YouTube en 1080p H.264.

## 0.17.0 – 0.20.0

- Recherche dans l'onglet Jellyfin, demandes Seerr, notification quand une demande est disponible.
- Une série s'ouvre sur la bonne saison ; chapitres Jellyfin ; distribution cliquable.
- Sous-titres texte affichés sans convertir la vidéo.
- Codecs H.264, H.265, AV1 et VP9 ; vidéos HDR converties par le serveur.

## 0.14.0 – 0.16.0

- Charte visuelle de la console ; onglet MediaDeck dans le menu d'accès rapide.
- Mises à jour automatiques depuis le dépôt (Gitea ou GitHub), vérifiées par empreinte SHA-256.
- Bannière Jellyfin à la manière du plugin « Media Bar » du serveur.

## 0.10.0 – 0.13.3

- Publicités Twitch écartées des directs ; chat Twitch et Kick en lecture seule, à côté ou par-dessus l'image.
- Vitesse de lecture, chapitres, minuterie d'arrêt ; historique et « Plus tard ».
- Zapping d'un direct à l'autre (▲ ▼) ; aperçu muet des directs.
- Mini-lecteur : B réduit la lecture dans un coin.
- Aucun coût pendant un jeu ; message clair sur une machine qui ne décode pas le H.264.

## 0.1.0 – 0.9.1

- Premier onglet dans Steam : YouTube par Piped, SponsorBlock, Twitch, Kick et Jellyfin, lecteur plein écran à la manette.
- Connexion sans clavier, par QR ; YouTube par Invidious ; compte Piped.
- Pages de chaîne et fiches complètes ; médiathèques Jellyfin.
- Français ou anglais selon la langue de Steam.
- Onglet Paramètres dans l'application ; notifications des chaînes suivies.
