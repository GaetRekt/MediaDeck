# Release notes

[Français](CHANGELOG.md) · **English**

The visible changes of each version. Archives and their checksums are on the
[releases](https://github.com/GaetRekt/MediaDeck/releases) page.

## 0.44.1

**Player**
- **A slow start shows**: after a second and a half without a picture, “Loading…” appears, at the start of a video and when it fills up again. The screen used to stay black without a word.
- The time and “ends at” follow Steam's clock, on 12 or 24 hours. In English, the player was always on 12 hours, even when the console said “14:00”. The same goes for the end time of a Jellyfin film.
- When full screen opens, the bar at the bottom no longer shows the buttons of the page before for a moment.

**A video's page**
- When the buttons take two lines, for instance while a video plays in its corner, the picture gives them room: the titles of “Up next” no longer slip under the bottom bar.
- When there is nothing to suggest next, the description shows right away, instead of an empty half page.

**Project page**
- New pictures of the player, the mini-player and a video's page, in French and in English.

## 0.44.0

**YouTube**
- **YouTube without an instance keeps itself up to date**: one check every three days at most, and another right away when YouTube refuses a video without saying why. The video is then asked for once more, with nothing to do.
- **A video starts again after a night asleep**: an address that has ended is no longer reused, a new one is asked for.
- “Link with TV code”: a passing failure at YouTube no longer unlinks the phones.
- X skips a segment only while it plays; it no longer goes backwards. A video played again from the start skips its segments again.
- A video's description sent by an instance is shown as plain text: nothing in it can run.

**Play queue and picture over a game**
- **The queue no longer loses a video**: one that does not open is announced, the next one takes its place, and it moves to the end of the queue. When none opens, the queue stays as it was.
- **No more black rectangle over the game** when a stream does not answer: three new tries at the start, then the picture goes away, a notification says so and the position is kept.

**Accounts**
- **Jellyfin on several consoles**: linking one no longer signs the other out. An account already linked stays linked.
- In Jellyfin's “Play on” and on the phone, the console is now called “MediaDeck · BC250 Console”.
- Twitch: the sign-in is no longer lost when Twitch stumbles for a moment, and “Session expired” is only said when it is. A sign-in that fails says so, instead of waiting forever.

**Home pages**
- A row no longer repeats the videos and live streams already shown in “Featured”.
- Dates and viewers are written in full everywhere: “9 hours ago”, “1.2K viewers”.
- Jellyfin: “Featured” uses the backdrop of films and series; the title no longer covers a “1080p” label.
- In the Quick Access menu, the panel takes the color of videos (brick in the Waypoints palette).

**Good to know**
- The choices made in **Settings › Appearance** (palette, colors, text size, motion) go back to their original values with this version: they are to be made again once.
- MediaDeck stops cleanly at each update or reload, and a setting being saved is kept.
- The plugin is lighter to load when Steam starts.

## 0.43.5

- **“Yesterday” follows the calendar** under the videos: a video posted yesterday morning could be shown as “2 days ago” in the evening, and one posted two evenings ago as “yesterday” in the morning.
- Maintenance: the interface parts shared by ConsoleDeck, NovaHome and MediaDeck move to 4.3.1, with no visible change in MediaDeck.

## 0.43.4

- The mini-player decodes 540 lines at most: its corner of the screen needs no more, and Steam stays smooth underneath. In full screen, the screen’s quality and the one chosen by hand come back at the next segment, without a break in the picture.

## 0.43.3

- Quick Access menu, Updates section: after “Check now”, “Up to date” is no longer said twice in a row; the version is still written below it. Two A presses at the same moment start only one check or one installation.
- Steam in English: American spelling in every text (“color”, “favorites”, “minimize”, “license”, “recognized”, “authorization”) and a clearer line under a palette color's preview. Nothing changes in French.

## 0.43.2

- Steam in English: more natural sentences in the player, the settings, sending from the phone and the Cast tab; the Quick Access menu goes by Steam's own name, and “recommended” replaces “advised”. Nothing changes in French.
- Collapsible sections say “Expand” and “Collapse”.

## 0.43.1

- **“Check now” keeps the selection** in the Quick Access menu (Updates section): the button no longer greys out while the
  check runs, so the selection no longer jumps to the menu's tabs. A second A during the check starts nothing more; the status
  line shows “Checking…”. The same for “Install” and “Back to”.
- The system's certificates are read once for all update requests, instead of once per request.

## 0.43.0

- **A stream that does not come says so**: a channel whose live stream is over shows “This stream has ended.” at once; a
  stream that does not answer is asked for three more times, then a message replaces the black screen. A live stream watched
  for hours and suddenly refused starts again once by itself.
- **What is set during playback stays**: the quality chosen by hand holds after a network cut and after a game; the sleep
  timer, the speed and the volume go over to the picture over a game, and come back with it.
- The volume slider of the Quick Access menu acts at once and is saved only once it is released.
- “Watch later” and “History” change in place: a video removed with X leaves the other cards where they are, without a grey
  row, and the selection moves to the card next to it. A followed channel replaced by another is seen at once.
- ▲▼ in the player go only through the live streams of the row the channel was opened from.
- YouTube through an instance: the general trending chart is asked for once for the six rows, and a video is read once for
  its page and its playback.
- Jellyfin: changing the audio track, the subtitles or the version no longer converts the whole picture.
- Twitch chat: the 7TV, BetterTTV and FrankerFaceZ emotes of the last messages show as soon as they arrive.
- A Kick video resumes where it was left.
- Twitch, Jellyfin and Invidious unreachable or slow say so in English, with the server's name.
- A message of the page stays for its whole time; a second A during an opening opens nothing more.
- The relay cleanly closes a piece of video cut at the source, instead of holding playback for twenty seconds.

## 0.42.1

- **In English**, the time left on a Jellyfin “Continue” card is said in the language's order: “55:35 left”, instead of “left 55:35”.

## 0.42.0

- **“Videos & live” in the menu of the Steam button**, after the library and the console's other places. To remove it: Settings,
  “In the Steam menu”.
- **The chosen video stands out on any picture**: its outline has a dark edge and a light one, instead of a colour the picture
  could hide. In the mosaic, the large card no longer touches its neighbours.
- The app opens again on the service opened last, never on Settings.
- At the bottom of the screen, LB and RB share one word: “Sections”.

## 0.41.2

- **A says what it does**: “View channel” on a live stream, “View video” on a video, “View details” in Jellyfin, with the same
  words on the banner, in the mosaic and in the rows. “Play” and ▶ are kept for Twitch past broadcasts, the only cards that
  start at once.
- **Forget all accounts**, in Settings › Accounts: a single question signs Piped, Invidious, Twitch and Jellyfin out of the
  console. Settings, history and the channels followed on the console stay.
- Settings and the README say what an uninstall leaves on the console, and how to leave nothing behind.
- Twitch: signing out while the session was being renewed is no longer undone.

## 0.41.1

**Fixes**
- Twitch: past broadcasts, highlights and uploads play again. They were all refused, with a message that wrongly said they
  were for subscribers only.
- When the console itself does not accept a video's address, the message says so. “The service restricts this video” now
  shows only when the service really refuses it.
- Jellyfin: a film left in its first minutes resumes at the same second from its page and from Resume. A place kept by the
  server always comes first. Marking a film watched or unwatched takes it out of Resume.

## 0.41.0

**Playback holds**
- A long pause no longer breaks the video: it picks up where it was. A YouTube address that has expired (a pause of several
  hours) is replaced on its own.
- Starting a game during a film no longer loses your place: the picture over the game keeps the position, Resume and the
  progress on Jellyfin, and follows the chosen quality. A film watched to the end during a game is recorded as such.
- Closing a video before its first picture no longer erases where you were.
- Paused from the Quick Access menu or a phone, the video shows the right second.

**Smoother**
- MediaDeck opens faster, and long rows draw their cards as you move along.
- No more hitch every fifteen seconds during playback.
- The muted preview stops after a minute without a button press, and never plays alongside a video.
- YouTube without an instance: its programs are no longer checked on every request.

**Nothing gets lost**
- A damaged settings file (a power cut) is set aside and the last good copy is used: accounts, followed channels and history
  stay. Clearing the history or signing out of an account removes them from the copy too.
- Every followed channel shows in Subscriptions, not just the first thirty.

**Notifications**
- Starting without a network no longer announces everything that was already online: only what is really new, six at most at
  a time, the rest named in a single one.
- Seerr comes back on its own if the server did not answer at start-up; a film that arrived while its page would not load is
  announced a little later.

**Also**
- An update installed during a video takes effect when the video ends.
- Jellyfin music libraries, which MediaDeck does not play, are no longer offered.
- DLNA (off by default): the console follows its change of address and no longer waits for a phone that has left.

## 0.40.2

- **Seerr notifications**: “… is available” now only shows for a film or a series that really arrived — seen on its
  way (requested, being prepared, partly available), then available — once, however many requests name it. An old
  request that Seerr touches again (its scans of Jellyfin bring it back up the list) is no longer announced; it filled
  the notification centre every five minutes. What has been seen is kept from one start to the next; what arrives
  while the plugin reloads is announced afterwards.

## 0.40.1

- **Cast**: the pairing code, the QR and the address of the “Send to the console” page are no longer shown straight away.
  A “Details” line says how many phones are paired; A shows the code, the QR and the address, A folds them again. The
  section always opens folded: nothing to read or photograph over a shoulder.

## 0.40.0

- **Resume knows about Jellyfin**: when Jellyfin is signed in, what was left in progress on the server (on this console or another device) is offered in “Resume” on the console’s home when it is the most recent, in “Resume” in the Quick Access menu, and at the top of MediaDeck’s home (“Continue on Jellyfin”). The server is never polled: it is asked at sign-in, after a playback, and when “Resume” is read.
- **Video page**: the title is no longer laid over the thumbnail (whose own text made it unreadable); the picture sits on the right, in its own frame.
- **One button design**: every button of the pages (video pages, channels, Settings, updates, sorting, seasons) is the console kit’s; every line of a list has the same focus.
- **Settings**: on/off settings are now switches (history, Twitch ads, chat bots, playing without the instance); the picture’s size during a game is set with a slider, the trending region and the stream language from a list.
- **Appearance** without jargon: colours have names (“Amber”, “Sky blue”, “Coral”), no more degrees; “Ink” becomes “Background”.
- New logo in Waypoints colours (the videos’ brick on graphite).
- More natural English throughout.
- Shared kit 4.1: a shared game page and offer line, the console’s own slider and list of choices, pills at 16 px.

## 0.39.2

- Settings › Appearance: tuning a place's hue no longer changes the whole console at once. ◀ ▶ turns it and Y changes its intensity as a preview only; A saves it, B (or leaving the row) gives back the one before; X still resets the palette's own hue.
- A palette's own hue shows its real value (70° for Waypoints' amber, not 75°).
- The palette cards are drawn the same way in every console application.
- The pages opened on the phone (account forms, “Send to the console”) and their home-screen icon wear the chosen palette, Waypoints by default: no mint left.

## 0.39.1

- The chosen palette also applies to Steam's Quick Access menu and main menu.
- Repository screenshots retaken in the Waypoints palette (YouTube, Twitch, Settings) and a new screenshot of the Appearance section.

## 0.39.0

- New **Appearance** section, the same in every application of the console, even installed alone: the palette is chosen among six (Waypoints, Lamplight, Chalk, Slate, Mint 2026, Custom), shown as soon as the focus reaches a card (B cancels, Y opens it full screen, A chooses it).
- The default becomes **Waypoints**: one hue per place, brick for videos & live, on a graphite ink, without any glow. Mint stays an option (Mint 2026).
- Each place's hue can be tuned with the D-pad (◀ ▶ turns it, A changes its intensity, X resets it), contrast guaranteed; a choice of ink (Black for OLED screens among them); text size, reduced motion and density.
- “Follow the console” (default) or a setting of its own for videos & live.
- No colour written in the code: every screen is drawn with the palette's tokens, with or without a theme.
- Shared kit 4.0.

## 0.38.1

- Repository screenshots updated (Settings).

## 0.38.0

- Settings: every row (switch, choice, row that opens a page, technical details) takes the same form, the console's: the whole row takes the mint focus, the switch on its right.
- The charter's buttons: an outline at rest, filled with the accent when focused, fine without a theme (error page, confirmation questions).
- Page widths by kind of page: 1100 px for settings, 960 px for text to read.
- The text size chosen in MediaDeck (without ConsoleDeck) applies to these rows too.
- Shared kit 3.10.

## 0.37.7

- Repository screenshots updated.

## 0.37.6

- **Words never cut between two letters, everywhere**: channel names on the cards and in the player, the queue in the Quick Access menu, accounts and profiles, technical details. A line breaks between words; only a word wider than its place breaks, as a last resort.
- **Code comments**: no version history any more, only what the code does.

## 0.37.5

- **Switches**: one drawing, shared with the console's other plugins; the state reads from the knob's position and the colour.
- **Words never cut between two letters**: lines break between words, a word too long breaks at a syllable with a hyphen, in Steam's language.
- **Repository page**: the “Privacy and network” section also names the Twitch chat history (recent-messages.robotty.de), Kick's chat (Pusher) and Seerr's posters (TMDB); the qrcode-generator license is cited.
- **Code comments** rewritten to explain the code itself.

## 0.37.4

- **New repository page**: logo, overview, installation, compatibility, settings, privacy and troubleshooting, in French and English.
- **Release notes rewritten** for users, grouped by version series.
- **Leaner code**: sign-in helpers and backend calls the interface no longer used are removed; no change in behaviour.
- The update source form's French label says « Compte »; the expected address reads https://server/owner/repository.

## 0.37.0 – 0.37.3

- Settings that turn on or off are real switches: A flips them, and the legend says “Turn on” or “Turn off”.
- The Quick Access tab and its titles say “Videos & live”; the plugin's name only remains in “About”.
- The home's Resume card comes back even when Steam's browser storage was cleared: it takes the history's latest video, at its position, with its length.
- Jellyfin's banner no longer changes its picture every 9 seconds when nobody is in front of the screen.
- “2 months ago” written in full on the cards.
- On a page with sections, A on the open section goes to its first row.

## 0.36.0 – 0.36.9

- Leaving the Jellyfin sign-in page (B), even before the Quick Connect code arrives, gives the request up: nothing more is asked of the server.
- “Show an example” (Settings › Notifications) draws the example on the page, under its button, without sending anything.
- The mini-player steps aside while another plugin's screen covers the home, then comes back; the sound goes on.
- The Quick Access menu keeps the console's look even without a theme.
- History, resume positions, Watch later, followed channels, the play queue and reports sent to Jellyfin go through one single check: a trial playback (test mode) leaves no trace there and never touches the queue.
- Resume and a video's kept position are no longer overwritten when the same video is started again from elsewhere.

## 0.35.0 – 0.35.5

- Works with both Steam clients: the current one (Decky Loader 4) and the previous one (Decky Loader 3).
- Jellyfin servers on the local network are offered by name in “Sign in”: no need to type their address.
- No title is cut any more: a long title gets a little narrower, or takes the line it needs.
- Jellyfin library grids no longer end on a lone poster.
- The plugin stops within the five seconds Decky Loader gives it.

## 0.34.0 – 0.34.1

- One gesture per action in the player: Y stops in every state of the player, ≡ opens the options.
- French typography everywhere in French (no-break spaces before “:” and inside quotes).
- The console shows itself to phones and Jellyfin under a readable name, never its host name.
- Without a theme, the console's accent (mint on ink) replaces Steam's blue.

## 0.33.0 – 0.33.3

- With ConsoleDeck, MediaDeck follows the console's text size and reduced motion, player included.
- 16 px at least in the pages and the player.
- New History section: show or hide, “Clear the history” after a confirmation.
- A Twitch or Kick live stream you watched is offered in Resume for 12 hours.
- The plugin's messages follow the console's wording, down to the phone pages.

## 0.30.0 – 0.32.0

- The pages follow the console's common application layout (tabs at the top, LB / RB from one section to the next).
- An error no longer sounds like a success.
- MediaDeck opens again on its tab's home, not on an old search; B goes back where you came from.
- Y stops playback from MediaDeck's pages.
- Maximum quality capped at the screen's resolution (1080p advised).
- The history shows how far each video was watched.

## 0.29.0

- The page of the video playing offers “Back to the playback”, which expands the player without reloading anything.
- Cards readable from 3 m; ▲ from the first row stays in MediaDeck.
- The Quick Access menu puts “Open” first (or “Resume” while something is paused).

## 0.25.0 – 0.28.1

- **Send to the console** from your phone: “Share” or paste a link (YouTube, LibreTube, NewPipe, Twitch, Xtra, Kick, Jellyfin).
- **Jellyfin · Play on**, **YouTube · Link with TV code** and **DLNA / UPnP**.
- Featured mosaic at the top of each home.
- Notifications through the console's shared queue when ConsoleDeck is there; they wait for the end of a game.
- Phones accepted from the local network only.
- A pause stays a pause between full screen, the mini-player, the in-game picture and sound only.

## 0.22.0 – 0.24.0

- Playback goes on during a game: picture-in-picture or sound only, controlled from the Quick Access menu.
- The screen stays on during playback; Steam's screen saver no longer starts in the middle of a video.
- Automatic reconnection after a drop.
- Play queue.
- The in-game picture moves out of Steam's menus; lower volume during a game, ducking when the game is loud.
- MPRIS2 control (media keys, `playerctl`).
- Resume where you left off.

## 0.21.0 – 0.21.2

- **YouTube without an instance**, like NewPipe and LibreTube: the console reads YouTube itself with yt-dlp, installed and updated automatically.
- Automatic fallback to instance-free playback when the instance does not answer.
- YouTube playback in 1080p H.264.

## 0.17.0 – 0.20.0

- Search in the Jellyfin tab, Seerr requests, a notification when a request is available.
- A series opens on the right season; Jellyfin chapters; the cast leads to each person's titles.
- Text subtitles shown without converting the video.
- H.264, H.265, AV1 and VP9 codecs; HDR videos converted by the server.

## 0.14.0 – 0.16.0

- The console's visual charter; a MediaDeck tab in the Quick Access menu.
- Automatic updates from the repository (Gitea or GitHub), verified by SHA-256 checksum.
- Jellyfin banner in the style of the server's “Media Bar” plugin.

## 0.10.0 – 0.13.3

- Twitch ads left out of live streams; read-only Twitch and Kick chat, beside or over the picture.
- Playback speed, chapters, sleep timer; history and Watch later.
- Channel surfing (▲ ▼); muted live previews.
- Mini-player: B shrinks playback to a corner.
- No cost during a game; a clear message on a machine that does not decode H.264.

## 0.1.0 – 0.9.1

- First tab in Steam: YouTube through Piped, SponsorBlock, Twitch, Kick and Jellyfin, full-screen player driven by the controller.
- Sign-in without a keyboard, by QR code; YouTube through Invidious; Piped account.
- Channel pages and full detail pages; Jellyfin libraries.
- French or English after Steam's language.
- Settings tab inside the app; notifications from followed channels.
