<p align="center"><img src="../assets/logo.svg" alt="" width="112"></p>

<h1 align="center">MediaDeck</h1>

<p align="center">YouTube, Twitch, Kick and Jellyfin in a Steam tab, made for the controller.</p>

<p align="center"><a href="../README.md">Français</a> · <strong>English</strong></p>

<!-- ai-notice -->
> [!IMPORTANT]
> **Made with AI, as a draft.** The code and documentation in this repository were written with the help of artificial intelligence. This is not a finished product: it is here to suggest ideas and to show what is possible. Try it, borrow from it, build on it; it comes with no warranty and no promise of support.

---

MediaDeck is a [Decky Loader](https://decky.xyz/) plugin for Steam's Gaming Mode. It brings the videos and live streams
you watch from the couch into one full-screen page: YouTube (with no account and no instance, or through a Piped or
Invidious instance), Twitch, Kick and a Jellyfin server. Everything works with the controller, text is readable from across
the room, and playback goes on in a corner of the screen or over a game. The interface follows Steam's language: French
when Steam is in French, English otherwise.

<p align="center"><img src="../assets/screenshots/youtube.jpg" alt="MediaDeck's YouTube home: the Featured mosaic (pictures and titles masked)" width="860"></p>

| | |
|---|---|
| <img src="../assets/screenshots/twitch.jpg" alt="Twitch tab: the most watched live streams as a mosaic" width="420"> | <img src="../assets/screenshots/en/sheet.jpg" alt="A video's page: play, the channel, add to the queue, watch later, subscribe, description" width="420"> |
| <img src="../assets/screenshots/en/player.jpg" alt="Full-screen player: title, end time, progress bar with the sponsored segment, button legend" width="420"> | <img src="../assets/screenshots/settings.jpg" alt="Settings tab, Notifications section" width="420"> |

<p align="center"><img src="../assets/screenshots/appearance.jpg" alt="Settings › Appearance: the scope (follow the console), the six palettes as cards (Waypoints chosen), then the color of each place, by name (amber, sky blue, brick…)" width="860"></p>

<p align="center"><img src="../assets/screenshots/en/mini.jpg" alt="The mini-player at the top right of the console's home screen" width="640"></p>

<sub>Screenshots taken on a Linux living-room console, with Steam in English for the video's page, the player and the mini-player, in French for the others. The video is <a href="https://peach.blender.org/">Big Buck Bunny</a>, © 2008 Blender Foundation, under the <a href="https://creativecommons.org/licenses/by/3.0/">Creative Commons Attribution 3.0 license (CC BY 3.0)</a>.</sub>

## Contents

- [Features](#features)
- [Compatibility](#compatibility)
- [Installation](#installation)
- [Getting started](#getting-started)
- [Player controls](#player-controls)
- [Settings](#settings)
- [Send to the console](#send-to-the-console)
- [With the other plugins](#with-the-other-plugins)
- [Updates](#updates)
- [Privacy and network](#privacy-and-network)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)
- [Building from source](#building-from-source)
- [License](#license)

## Features

**YouTube**
- No account and no instance needed: the console reads YouTube itself with [yt-dlp](https://github.com/yt-dlp/yt-dlp),
  without ads. yt-dlp and, when the system has none, a JavaScript runtime install themselves in the plugin's folder (checksum
  verified) and keep themselves up to date: one check every three days at most, while you use YouTube.
  **Settings › Sources › YouTube without an instance › Check** does it right away.
- Or through a [Piped](https://github.com/TeamPiped/Piped) or [Invidious](https://invidious.io/) instance of your choice,
  falling back to instance-free playback when it does not answer.
- Trending by topic, search, channel pages, playlists, subscriptions (Piped or Invidious account, or channels followed on
  the console without an account), Watch later and history.
- [SponsorBlock](https://sponsor.ajay.app/): sponsored segments, subscription reminders, intros and credits skipped or
  offered, and marked on the progress bar. Dislike counts from [Return YouTube Dislike](https://returnyoutubedislike.com/).

**Twitch and Kick**
- Live streams by language and category, channel pages. On Twitch, also channel search and past broadcasts.
- Followed channels that are live (Twitch account linked with a code, Kick channels followed on the console).
- Read-only chat beside or over the picture, with Twitch, 7TV, BetterTTV, FrankerFaceZ and Kick emotes.
- Channel surfing with the D-pad (▲ ▼) through the live streams of a row; muted preview in the large card, as long as
  someone is using the controller and nothing else is playing.
- Twitch ad breaks avoided when an ad-free stream is available (can be turned off).

**Jellyfin**
- Sign in with Quick Connect or a QR code; servers on the local network are found automatically.
- Libraries, Continue watching (also in “Resume” on the console’s home and at the top of MediaDeck’s home), Next up, latest additions, search (and [Seerr](https://github.com/seerr-team/seerr)
  requests when the server has it).
- Full detail pages: seasons and episodes, cast, similar titles, favorites, watched state.
- Plays like the official apps: audio track, subtitles and version to choose, chapters, next episode played automatically,
  seek previews, position synced with the server.
- Text subtitles (SRT, ASS, WebVTT) drawn by the player, with no video conversion.

**Made for the TV**
- Fully controller-driven; the button legend sits in Steam's bottom bar.
- Text at 16 px or more, adjustable size (100, 115 or 130%); titles are never cut.
- Palettes to choose in **Settings › Appearance**: Waypoints by default (one color per place, brick for videos),
  Lamplight, Chalk, Slate, Mint 2026 or a custom color picked with the controller, always easy to read; a black
  background for OLED screens. The setting follows the console's or stays MediaDeck's own. A color is tried as a preview
  (◀ ▶ offers another, Y changes its intensity): A keeps it, B brings back the previous one. The pages opened on the phone
  use the same palette.
- The same buttons, switches, sliders and lists as the other console applications, with or without a theme.
- A Featured mosaic at the top of each home.
- Mini-player: B shrinks playback to a corner of the screen and it keeps playing while you browse.
- During a game: the video goes on as picture-in-picture or sound only, controlled from the Quick Access menu without
  leaving the game, and your place is kept (on Jellyfin too). The picture moves out of Steam's menus; the volume can duck when the game gets loud.
- Play queue, resume where you left off, sleep timer, playback speed. The quality chosen, the sleep timer, the speed and
  the volume stay after a network cut and during a game.
- The screen stays on during playback, and only during playback.
- Reconnection after a network drop, automatic, at the same position.
- Control from media keys and other apps (MPRIS, `playerctl`).

**Console integration**
- A dedicated tab in the Quick Access menu (can be turned off).
- “Videos & live” entry in the menu of the Steam button (can be turned off in the settings).
- Optional notifications: followed channels going live, new videos from subscriptions, Jellyfin requests available. With
  “Do not disturb during a game”, they wait until the game ends.
- Works on its own, and fits in with the console's other plugins: see [With the other plugins](#with-the-other-plugins).

## Compatibility

| | |
|---|---|
| Steam | Gaming Mode (Big Picture); current and previous client |
| Decky Loader | 4.x (Steam's current client) and 3.x (previous client) |
| System | Linux. Developed and tested on a living-room console running CachyOS; should work on Steam Deck and SteamOS (not verified) |
| Python | Decky Loader's own for the plugin; python3 3.10 or later on the system for YouTube without an instance |
| Video decoding | H.264 preferred; VP9 and AV1 for YouTube. Twitch and Kick only exist in H.264 |

## Installation

MediaDeck is not in the Decky store. Two ways to install it:

**From a URL (recommended)**
1. In Decky's settings, **General** tab: turn on **Developer mode**.
2. **Developer** tab: **Install Plugin from URL**, and paste the address of the
   [latest release](https://github.com/GaetRekt/MediaDeck/releases/latest)'s archive, of the form
   `https://github.com/GaetRekt/MediaDeck/releases/download/v<version>/MediaDeck-v<version>-decky.zip`.
3. Confirm: Decky downloads, installs and loads the plugin.

**From a file**
1. Download `MediaDeck-v<version>-decky.zip` from the [releases](https://github.com/GaetRekt/MediaDeck/releases),
   with its `.sha256` file to check the checksum.
2. In Decky's settings, **Developer** tab: **Install Plugin from ZIP File**.

From then on, MediaDeck updates itself (see [Updates](#updates)).

**Uninstalling**: from Decky's plugin list. The four cast receivers stop with the plugin. A `MediaDeck` subfolder stays on the
console in Decky's `settings` and `data` folders: the settings, the history, the followed channels, the sessions of the linked
accounts, the digests of the paired phones, yt-dlp and its JavaScript runtime; and, in Steam's local storage, the Resume card
and the appearance choices. To leave no account linked: **Settings › Accounts › Forget all accounts** before uninstalling (and
**Cast › Forget the phones**). The subfolders can then be deleted; a `settings.json.illisible-<date>` file, if there is one, may
hold an old session.

## Getting started

1. Open MediaDeck from its Quick Access tab (or from Decky's list), then **Open videos & live**.
2. YouTube works right away, with nothing to set. To go through an instance: **Settings › Sources › YouTube through**,
   Piped or Invidious, then the instance's API address and **Test**.
3. To link an account: **Sign in**, at the top of the service's tab.
   - **Jellyfin**: Quick Connect (a code to approve in another Jellyfin app) or a form opened on your phone with a QR code.
   - **Twitch**: a code to enter at `twitch.tv/activate`. Twitch asks once for the client ID of an application of yours
     (dev.twitch.tv › Applications, “Public” type).
   - **Piped, Invidious**: a form opened on your phone with a QR code.

   Passwords are never kept: only the sessions are, in the plugin's settings. The phone form is sent over plain HTTP on the
   local network: use it on a network you trust.

## Player controls

| Button | Action |
|---|---|
| A | Pause / play |
| ◀ ▶ (D-pad) | −10 s / +10 s |
| LB / RB | −1 min / +1 min |
| ▲ ▼ (D-pad) | Previous / next live stream (while watching live) |
| X | Skip the offered segment, or move the chat |
| Y | Stop playback |
| ≡ | Options: quality, speed, chapters, audio and subtitles (Jellyfin), sleep timer |
| B | Shrink to the mini-player (playback goes on) |

From the Quick Access menu: play and pause, ±10 s (±30 s over 20 minutes or with sound only), next, MediaDeck's own volume,
speed, sleep timer, picture or sound only, and the play queue. During a game, it also moves or hides the picture, and starts
something else.

## Settings

Everything is set in MediaDeck's **Settings** tab; the Quick Access menu keeps only the essentials.

| Section | Settings |
|---|---|
| Notifications | Followed channels going live and new videos from subscriptions (off by default) · Requests available (on by default, only useful with a Jellyfin account and Seerr) · Do not disturb during a game |
| Playback | Maximum quality (1080p recommended) · Skip segments · Video speed · At the end of a video · Videos already started (ask “Resume at 12:34” or “From the start”, resume without asking, always from the start) · Screen on during playback · Automatic reconnection · Control from other apps (MPRIS) |
| Playback, during a game | While a game runs (picture or sound only) · Picture in a game · corner, size, out of the menus’ way · Volume during a game · Lower when the game is loud (sensitivity, depth) |
| Playback, live streams | Skip Twitch ads · Chat size · Chat placement · Hide chat bots and commands · Live previews · Jellyfin videos (original or converted) |
| Cast | Send to the console (pairing code, QR and address under “Details”) · Jellyfin · Play on · YouTube · Link with TV code · DLNA / UPnP · Accept casting during a game · Local network only · Forget the phones |
| History | Show the history · Clear the history, after a confirmation |
| Appearance | Scope (follow the console or its own setting) · Palette (Waypoints by default, Lamplight, Chalk, Slate, Mint 2026, Custom) · Color of each place · Background · Game colors · Text size · Reduced motion · Density · Featured mosaic · Mini-player corner · Mini-player size |
| Sources | YouTube through (no instance, Piped, Invidious) · instance address · Play without the instance if it does not respond · Trending region (list) · Stream language (list) |
| Accounts | Piped, Invidious, Twitch, Jellyfin: sign in and sign out · Forget all accounts, after a confirmation |
| Quick Access and the Steam menu | Tab in Quick Access, entry in the Steam menu |
| Updates | Mode (manual, notify, install when idle) · source repository · roll back to the previous version |

The **Queue** fills from a video's page (“Add to queue”) and is managed from the Quick Access menu: up next, previous,
next, shuffle, remove, clear. With MPRIS on, MediaDeck shows up on the session bus as the
`org.mpris.MediaPlayer2.mediadeck` player while something plays.

## Send to the console

Four receivers, each with its own switch in **Settings › Cast**. A receiver that is off listens to nothing on the network.

| Phone app | Method |
|---|---|
| Jellyfin, Findroid and the other Jellyfin apps | “Play on” › the device whose name starts with **MediaDeck** (the Jellyfin account must be linked on the console) |
| YouTube, YouTube Music | “Link with TV code”, or “Share” |
| LibreTube, NewPipe, Twitch, Xtra, Kick | “Share” |
| BubbleUPnP and other UPnP apps | DLNA |

“Share” needs the console's page on the phone's Home screen. Chrome only allows that from a secure address: turn on
`chrome://flags` › “Insecure origins treated as secure” with the console's address, or go through an HTTPS proxy. Otherwise,
paste the link in the page.

- **Send to the console** (on by default): a page on the local network (TCP port 8796) where you paste a link. The phone
  pairs once, with a six-digit code or the QR code shown on the console.
- **Jellyfin · Play on** (on by default, active while an account is linked): the console shows up among Jellyfin's
  playback devices.
- **YouTube · Link with TV code** (off by default): YouTube's public TV protocol, with a twelve-digit code. Playback always
  goes through the YouTube source chosen in MediaDeck. Thanks to the free projects that document this protocol:
  [yt-cast-receiver](https://github.com/patrickkfkan/yt-cast-receiver) (MIT) and
  [iSponsorBlockTV](https://github.com/dmunozv04/iSponsorBlockTV) (GPL-3.0), read for accuracy, no code copied.
- **DLNA / UPnP** (off by default): a MediaRenderer (SSDP discovery on UDP 1900, control on TCP 8797).
- **Local network only** (on by default): only devices in the subnet of one of the console's wired or Wi-Fi interfaces are
  accepted, never a VPN's.

The Chromecast button in phone apps does not see the console: a Google Cast receiver has to be certified by Google.

## With the other plugins

MediaDeck works on its own. When one of these projects is installed too, here is what changes:

| With | What changes | Without it |
|---|---|---|
| [ConsoleDeck](https://github.com/GaetRekt/ConsoleDeck) | Notifications go through its shared queue and its “Do not disturb” rule; a full-screen film makes them wait. Its text size and reduced motion apply. The phone pages are listed on its remote, and MediaDeck's updates on its “Updates” page. Putting the console to rest pauses playback. | Steam's notifications, MediaDeck's own settings, QR code and updates in MediaDeck |
| [NovaHome](https://github.com/GaetRekt/NovaHome) | The home screen shows what is playing and the Resume card. Its rest screen stays away during playback. | Nothing changes in MediaDeck |
| [GameDeck](https://github.com/GaetRekt/GameDeck) | A game's trailer does not start while MediaDeck plays something. | Nothing changes in MediaDeck |
| GameDeck, [ROMDeck](https://github.com/GaetRekt/ROMDeck), [DeckLink](https://github.com/GaetRekt/DeckLink) and NovaHome | In the menu of the Steam button, “Videos & live” always comes after their entries. | The entry follows the library |
| [BC250 Nova](https://github.com/GaetRekt/BC250-Console), the theme | Steam's pages and MediaDeck's share the same look. | MediaDeck keeps its colors and buttons |

## Updates

MediaDeck checks for new versions itself, on its public repository or on another Gitea or GitHub repository chosen in
**Settings › Updates**.

- **Three modes**: manual; notify (at most one check every six hours, the default); install when idle, for plugins able to
  install themselves: MediaDeck only lets you know, and Decky asks for confirmation.
- **Safety**: HTTPS only; an archive without the SHA-256 checksum published with it is refused; its content is inspected
  before installation, which goes through Decky Loader's installer and asks for confirmation.
- If a new version does not start, the panel offers to go back to the previous one.
- What changed in each version is in the [release notes](../CHANGELOG.en.md).

## Privacy and network

**What is stored.** Only on the console, in the plugin's settings folder (`~/homebrew/settings/MediaDeck/settings.json`,
permissions 600): settings, history, playback positions (200 videos at most), Watch later, followed channels, the play
queue, session tokens of linked accounts and SHA-256 digests of paired phones. No passwords. “Clear the history” erases the
history, the positions and the Resume card. A copy of the last readable settings (`settings.json.bak`, same permissions)
brings them back should the file get damaged (a power cut); a cleared history or a signed-out account leaves it at once. A
damaged file is set aside as `settings.json.illisible-<date>`, never deleted. yt-dlp and its JavaScript runtime live in the plugin's runtime folder.

**What goes out on the network.** Only to the services you use:

| Destination | When |
|---|---|
| YouTube (`youtube.com`, `ytimg.com`) | Home, search, followed channels and playback without an instance; “Link with TV code” when that receiver is on |
| Your Piped or Invidious instance | When chosen as the source |
| SponsorBlock, Return YouTube Dislike | When a YouTube video opens (the video's ID only) |
| Twitch, Kick; 7TV, BetterTTV, FrankerFaceZ | While browsing or watching these services, and for chat emotes |
| `recent-messages.robotty.de` | When a Twitch channel's chat opens, for its latest messages (the channel's name only) |
| Pusher (`ws-us2.pusher.com`) | Kick's chat, which goes through this service |
| Your Jellyfin server (and Seerr) | When an account is linked |
| TMDB (`image.tmdb.org`) | Posters of the titles Seerr offers |
| GitHub | Downloading and updating yt-dlp and its JavaScript runtime, for YouTube without an instance |
| The update repository | Checking for new versions, as the chosen mode says |

While the tab is closed and nothing plays, only three things can run: the notifications that are on (one check every five
minutes, none during a game with “Do not disturb during a game”; “Requests available” is active as soon as a Jellyfin account is
linked), the update check (every six hours at most, except in manual mode) and the Cast receivers that are on, which wait. No
telemetry, no usage statistics. A small local relay (127.0.0.1 only, with a token drawn when the plugin loads) carries Twitch,
Kick, instance-free YouTube and DLNA streams to Steam's player; it stops after a minute without playback.

## Troubleshooting

| Symptom | What to do |
|---|---|
| YouTube asks to prove you are not a bot | YouTube limits an address that asks it a lot. Try again later, or go through a Piped or Invidious instance. |
| YouTube without an instance does not start | **Settings › Sources › YouTube without an instance › Check** installs what is missing and brings yt-dlp up to date. |
| An instance does not answer | **Test**, under its address; public instances change often. The “No instance” fallback takes over. |
| Twitch or Kick do not play | These services only exist in H.264: **Settings › Playback** tells what Steam's browser decodes on this machine. |
| Stutter in high definition | Keep the maximum quality at 1080p (advised): above it, decoding on the processor costs much more. |
| The console is missing from Jellyfin's “Play on” | Check that the Jellyfin account is linked and that **Jellyfin · Play on** is on. |
| The phone cannot find the sending page | The phone must be on the same local network as the console; “Local network only” refuses connections through a VPN. |
| A live stream stays black when it starts | The player asks for the stream three more times, then says what happens; “This stream has ended” shows at once for a channel no longer live. |
| A page shows an error | Press A to try again. Decky's log (`journalctl -u plugin_loader`) has the details. |

## Known limitations

- Twitch past broadcasts reserved for subscribers do not play. Kick has no list of past broadcasts; a Kick video link sent
  from the phone plays when Kick gives its address.
- Subtitles for Jellyfin only; text subtitles do not show in the picture over a game.
- During a Twitch ad break with no ad-free stream, the picture freezes until the break ends.
- Kick is used without an account; the chat can be read, not written to.
- Search is typed with Steam's on-screen keyboard.
- Without an instance, YouTube no longer has a Trending page: the home shows this week's videos for a few searches, in
  Steam's language.

## Building from source

Requirements: Node.js 22 and pnpm 9.

```sh
pnpm install --frozen-lockfile
pnpm run build        # dist/index.js and dist/players.js
pnpm run typecheck    # type checking
```

To install by hand, copy `plugin.json`, `package.json`, `main.py`, `py_modules/`, `dist/` and `LICENSE` into
`~/homebrew/plugins/MediaDeck/`, then reload Decky.

| Folder | Contents |
|---|---|
| `src/` | Interface (TypeScript, React): pages, player, settings, Steam integration |
| `src/ui/` | Components shared with the console's other plugins: design rules, notifications, updates, access to Steam |
| `main.py` | Decky backend entry point |
| `py_modules/mediadeck/` | Python backend: accounts, instance-free YouTube, local relay, receivers, MPRIS, updates |

## License

[MIT](../LICENSE). Third-party components: [hls.js](https://github.com/video-dev/hls.js) and
[Shaka Player](https://github.com/shaka-project/shaka-player), under the Apache-2.0 license;
[qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator), under the MIT license. The icons come from
[Font Awesome Free](https://fontawesome.com/) (CC BY 4.0). The full list is in
[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
MediaDeck is not affiliated with YouTube, Twitch, Kick or Jellyfin.
