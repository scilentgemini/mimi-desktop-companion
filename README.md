# Mimi Desktop

[![Latest release](https://img.shields.io/github/v/release/scilentgemini/mimi-desktop-companion?include_prereleases&label=download&color=7e1d93)](https://github.com/scilentgemini/mimi-desktop-companion/releases)

**Mimi** (**M**ostly **I**ntelligent, **M**ostly **I**n Charge) is the newest member of the
[Mauveine Tech](https://mauveine.tech) family. Built in Blender as a rigged 3D character, she appears as a website
guide, a co-face of Mauveine Tech on Instagram, and a desktop companion. This app is her desktop home: she hovers
beside your windows, has moods and wants of her own, and you can chat with her.

- 👀 **She notices you.** Her eyes follow your cursor anywhere on the screen. She greets you in the morning,
  welcomes you back after a break, and gently mentions it when it's getting late.
- 🎈 **She has a life of her own.** Curiosity sends her exploring, wanting company brings her over to see what
  you're doing, and when you're typing hard she politely moves out of your way. Nobody scripts these choices:
  she weighs what she wants and picks, sometimes surprisingly.
- 💤 **She gets tired.** Leave your computer and she drifts to a corner for a nap: eyes shut, head nodding, little z's
  floating up. When you're back she wakes with a stretch. Very late at night she may nod off even while you work,
  until you click her or say something.
- 💬 **She talks.** Click her or press a shortcut and type. She answers with a language model, either running
  **on your own computer** (free, private, offline) or on **Cloudflare** with your own account (no download, works on
  any computer), and waves, hops or flies over when it fits.
- 🧠 **She remembers you.** Your name, things you tell her ("i have a big deadline friday"), and later she asks how
  it went. Now and then, when you're around but not busy, she starts a little conversation herself.
- 🖥️ **She can notice what you're up to** (optional). Turn it on and she knows which app you're in, just its name:
  "how's the coding going?" after a while in your editor, and never a peep during a call or presentation.
- 🦾 **She can do things for you.** "open figma", "go to youtube", "search for …", "find my resume pdf", "pause",
  "skip this song", "louder", "how much battery do i have?". A short, fixed list, and she asks before opening an app or website for the
  first time.
- 🗣️ **She can talk out loud** (optional), with your computer's own voices, offline.
- 👂 **She can listen** (optional): say "mimi, open spotify", or press a shortcut and talk. Speech is recognised
  on your computer; nothing you say is recorded or sent anywhere.
- 📝 **She keeps things for you.** "remind me at 3 to call the printer", "note: the client wants mauve",
  "add coffee beans to my list". Reminders pop up at the right time, even while you're in another app.
- 👾 **Pixel art or 3D.** She starts as a pixel-art sprite; untick *Pixel style* in the menu for her 3D body. Same
  Mimi, same gestures and moods.
- 🫳 **Pick her up.** Drag her anywhere, or throw her and watch her glide, bump off the screen edge and catch
  herself.
- 🖥️ **More than one screen?** She lives on one: drag or throw her to another, or pick it in Settings. "Call her
  over" brings her to whichever screen you're on.
- 💜 **Play with her.** Pet her head with your cursor, or play tag: ask "wanna play tag?", and now and then
  she'll ask you.

> Early version: developed and tested on macOS (Apple silicon). **Windows is a preview**: it's built and checked
> automatically, but hasn't been tried on real Windows machines yet.

## Install
Download the latest version from the [Releases page](https://github.com/scilentgemini/mimi-desktop-companion/releases).

### What she needs
| | |
|---|---|
| **System** | macOS 12 or newer (Apple silicon or Intel) · Windows 10 or 11, 64-bit *(preview)* |
| **Disk** | about 230 MB to download, about 525 MB installed on a Mac |
| **Internet** | only for updates and the Cloudflare brain; otherwise she works offline |

Her brain is your choice (she asks the first time), and each needs something different:

| Brain | Extra it needs |
|---|---|
| **Just keep me company** (her tiny brain) | nothing: runs on any computer |
| **Cloudflare** | internet and your own free Cloudflare account. Nothing heavy runs on your computer, so it suits older or lighter machines. About $0.001–0.002 per message after Cloudflare's free daily allowance |
| **On this computer** (Ollama) | the free [Ollama](https://ollama.com) app and her model: about 2 GB of disk. 8 GB of memory (RAM) or more recommended; Apple silicon or a good graphics card makes her replies faster |

**Voice (optional):** listening for "mimi" uses about 1 GB of memory and 10–15% of one processor core while it's
on, plus a one-time download of about 115 MB (her ears ~40 MB, Whisper for understanding you ~75 MB), and needs
microphone permission.

**macOS** (12 or newer, Apple silicon or Intel): open `Mimi-<version>-universal.dmg` and drag Mimi into
Applications. The first time you open her, macOS says it can't verify the developer (she isn't signed with an Apple
developer account yet): open **System Settings → Privacy & Security**, scroll down and click **Open Anyway**. She
lives in the **menu bar** (a little robot head), not the Dock.

**Windows 10/11** *(preview)*: run `Mimi-Setup-<version>.exe`. If Windows says "Windows protected your PC", click
**More info → Run anyway**. She lives in the **system tray**. Please tell us how it went with the
[Windows test report](https://github.com/scilentgemini/mimi-desktop-companion/issues/new?template=windows-test.yml)
form: every report helps.

The first time she starts, she asks in her speech bubble which brain to use: **Cloudflare** (fast, online, your
own free key), **on this computer** (private: she helps you install Ollama, then downloads her model herself), or
**just keep me company** (her own tiny brain: simple chat). You can change it anytime in **Settings → Brain**
(menu-bar icon → Settings…); the sections below explain each in more detail. Everything else works straight away.

**Updates:** once installed, she checks for a newer version now and then. When there is one, she asks in her bubble
(*update* / *later*); nothing is downloaded until you say yes. Then she downloads it, restarts, and is the new
version, with no installer to run. On a Mac this works when she's in your **Applications** folder (otherwise she
opens the download page). Because the Mac app isn't signed yet, macOS may ask again for the microphone after an
update. You can also update from the menu (*Update to v…*) or **Settings → General**, or switch checking off there.

## Requirements (to run from source)
- **macOS** or **Windows 10/11**
- **[Node.js](https://nodejs.org) 20 or newer**
- Optional, for her smart brain: **[Ollama](https://ollama.com)** and about 2 GB of disk space, **or** your own
  **Cloudflare** account (no download, works on any computer with internet)

## Run from source
```bash
git clone <this repository's URL>
cd mimi-desktop
npm install
npm run dev
```
The first start downloads Electron (~100 MB), so give it a minute. Mimi appears near the bottom-right corner of your
screen, and her icon (a little robot head) appears in the **menu bar** on a Mac or the **system tray** on Windows.

### Give her a smart brain (recommended)
Mimi talks with a small open language model (`bonsai-2:4b`, 1.6 GB) through Ollama. It runs entirely on your
computer: free, private and offline.

**macOS**
```bash
brew install ollama
brew services start ollama
ollama pull bonsai-2:4b
```
(No Homebrew? Download the app from [ollama.com](https://ollama.com/download) instead.)

**Windows**: install Ollama from [ollama.com/download](https://ollama.com/download) (it starts by itself), then:
```bash
ollama pull bonsai-2:4b
```

### Or use Cloudflare instead
No download and nothing heavy running on your computer, so it suits older or lighter machines. She then thinks with
`llama-3.3-70b-instruct-fp8-fast` on [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/), a much
bigger model than the local one, with replies appearing word by word in about a second. It uses **your own**
Cloudflare account and is billed there: roughly $0.001–0.002 per message at the time of writing (Cloudflare also
includes a free daily allowance). Your chats and what she remembers about you are sent with each message: see
[Privacy](#privacy).

1. **Create a free Cloudflare account** at [dash.cloudflare.com](https://dash.cloudflare.com) if you don't have one.
2. **Find your Account ID:** in the dashboard, open **Workers AI** (under *AI* in the sidebar). The Account ID is
   the 32-character code in the page's address (`dash.cloudflare.com/<account id>/…`), and is also shown on the
   account's overview page.
3. **Create an API token:** on the Workers AI page click **Use REST API → Create a Workers AI API Token**. The form
   is already filled in (Workers AI: Read and Edit, your account), so just click **Create API Token** and **copy**
   the token. Cloudflare shows it only once.
4. **Give it to Mimi:** menu-bar icon → **Settings… → Brain**. Paste the Account ID and the token under
   *Cloudflare key* and click **Check & save**. She checks the key with one tiny real call; then pick **Cloudflare**
   above it.

The token is stored **encrypted** on your computer (with your system's keychain), used only by the app itself and
never by her page, and never leaves your computer except to Cloudflare. *Settings → Brain → Remove key* deletes it
and switches her back to the local model. The same key also works for *Settings → Voice → Hearing → Cloudflare*.

Without either, Mimi still chats with **her own little brain**: a tiny network trained from scratch just for her.
It's charming, but much less clever.

## Using Mimi
| Do this | And Mimi… |
|---|---|
| Move your cursor | follows it with her eyes and head |
| Hover over her | wiggles her ears (if she's in the mood) |
| Click her | opens her chat bubble |
| `Cmd+Shift+Space` (Mac) / `Ctrl+Shift+Space` (Windows) | flies over and listens, from anywhere |
| Type and press Enter | answers, and sometimes waves, hops or comes closer |
| "remind me in 20 minutes to stretch" | sets a reminder and confirms the time; when it's due she comes over and her bubble stays until you've seen it |
| "note: …", "add … to my list", "i did …" | saves a note, adds a to-do, ticks it off |
| "i'm working on my portfolio" | offers to turn it into a quest; if you say yes, she makes a short step list and tracks your progress |
| "help me plan the doc", "what should we include?" | asks if essential context is missing, suggests an outline and ordered tasks, lets you revise them, then offers to track them as a quest |
| "what's next?", "done with step 1", "pause my quest", "resume my quest" | shows the next step, marks progress, or pauses and resumes your current quest |
| "let's do the next step", "let's do step 2" | starts work on that unfinished quest step; the first time, pick an open window and Mimi remembers it for that quest |
| "open spotify", "go to github.com", "search for …" | opens it (asks you the first time for each app or website) |
| "find the invoice i made last week", "where's my logo file?", "find my photos from yesterday" | searches your home folder (names first, then words inside files) and lists up to 5 matches, newest first, with **open** and **show** (in its folder) |
| "open downloads", "open my documents folder", "open my mimi folder" | opens it. Downloads, Documents, Desktop, Pictures, Videos and your home folder directly (Music and Photos need the word *folder*: "open music" is the app); any other folder by name, or a list to pick from if there are several |
| "pause", "skip this song", "louder", "mute" | controls your music (Spotify or Music on a Mac) and volume |
| "what's playing?", "what song is this?" | tells you the title from Spotify, Music, or YouTube in a supported browser on a Mac; Spotify/Music can also provide the artist |
| "dance to my music" | checks Spotify or Music, or YouTube in Safari, Chrome, Brave, Edge or Chromium on a Mac; if something is playing, Mimi tells you the title (and artist where available) and does a short dance. She only reads this metadata when asked and never listens to audio |
| "what can you do?", "help" | lists what she can do, from her real list of skills |
| "how much battery do i have?" | tells you |
| "lock my screen", "turn off the screen", "put my mac to sleep" | does it (sleep is asked first, every time). On a Mac, locking turns the screen off; she tells you if your Mac doesn't ask for the password right away |
| "dark mode", "light mode", "toggle dark mode" | switches your computer's appearance |
| "empty the trash" | asks first, every time, with how many things are in it |
| "quit spotify", "close zoom" | quits an open app the normal way (it can still ask you to save) |
| "show me the desktop", "hide everything" | hides your windows (she stays) |
| "how much space do i have?", "what's taking up space?" | free space on your disk; the second opens your system's Storage settings |
| "open display settings", "show me monitor settings" | opens your system's Display settings; Mimi doesn't change anything there |
| "open startup apps", "show me login items" | opens your system's Startup Apps / Login Items page; Mimi doesn't change anything there |
| "am i online?", "how much memory is free?", "why is my mac so slow?" | answers from your computer: online and over Wi-Fi or a cable, free memory and its top three app users, processor load and its top three app users |
| "optimize my computer", "check my PC for startup apps" | read-only check of disk, memory, CPU and apps set to launch at sign-in; gives suggestions but changes nothing |
| "what operating system am i running?", "how long has my computer been on?" | tells you the OS/version and uptime |
| Say **"mimi, …"** (with *Listen for "mimi"* on) | wiggles her ears, listens to your sentence, and answers it like a typed message |
| `Cmd+Shift+Enter` (Mac) / `Ctrl+Shift+Enter` (Windows), or 🎙 in her chat bubble | listens to one sentence (tap to talk, no always-on microphone) |
| "what do you remember about me?" | tells you; "forget that …" makes her forget it |
| Click a bubble she started | answers her: the chat opens with her line in it |
| `Esc`, or click elsewhere with nothing typed | closes the chat |
| Drag her | carries her; let go mid-swing to throw her. Carry or throw her onto another screen and she stays there |
| Move your cursor back and forth over her head (no click) | enjoys being petted: happy eyes, ear wiggles, hearts |
| "let's play" / "wanna play tag?" | plays tag: she chases your cursor first; once she's caught it you're it, so click her to tag her back. A few tags make a game; `Esc` ends it early, and so does opening the chat or getting back to work |
| Leave your computer | dozes off in her corner, and wakes up when you're back |

Project planning uses the selected local or Cloudflare brain; her tiny brain can't reliably make an outline. Accepted quests save both the outline and tasks. Mimi suggests and tracks work but doesn't edit files.

To switch to an already-open app window or use quest-linked work sessions, enable **Settings → Privacy & memory → Find and switch app windows**. Mimi reads app names and window titles only for an explicit request, and can bring a matching app window forward. For a work session, choose a window once and she remembers its app and title with that quest, locally. She never reads window contents or sends titles to her language model. macOS may ask you to allow Accessibility access. The Windows implementation is part of the preview and hasn't been tested on real hardware.

Her moods change through the day: livelier in the morning, sleepier late at night, a bit grumpy if you keep poking
her. Clicks elsewhere on the screen go straight through to your other apps; only Mimi and her bubble catch the mouse.

## Settings
Click her icon in the menu bar / tray. The menu has what you use every day: **Talk to Mimi**, **Call her over**,
**Talk to her (voice)**, **Quiet for 1 hour** (for calls, screen sharing or presenting: she won't start
conversations, wander or fly over, but reminders you set still show), **Hide for 1 hour** (she's gone, and comes back
early for a reminder or when you call her), two quick switches (**Stay put**, **Pixel style**), **Settings…** and
**Goodbye, Mimi** (quit).

Everything else is in the **Settings** window, with a line under each choice saying what it does:

| Section | What's there |
|---|---|
| **Look** | Style (3D · Pixel art) · Size · Personality (Predictable · Balanced · Impulsive) · whether *low power* is on. Low power is **automatic**: on battery, in macOS Low Power Mode or when the Mac runs hot, she's drawn about half as often and at normal (1×) resolution, roughly a third less CPU |
| **Movement** | Speed (Calm · Normal · Zippy) · **Stay put** (she stays in her spot, still floating gently; *Call her over* still brings her) · **Keep near the edges** (when she wanders, she keeps to the edges and corners of your screen) · **Screen** (with more than one screen: which one she lives on; also in the menu as *Move her to*) |
| **Brain** | On this computer (Ollama) · Cloudflare (your own key, sends your chats) · Her own little brain. Your **Cloudflare key** (check & save, remove) and the **local model** (get Ollama, download her model, no commands to type) are right there · Replies (Careful · Normal · Playful) |
| **Voice** | Speak her replies (system voice, never while quiet or in a call app) · Listen for "mimi" (keeps the microphone on; paused while she's hidden, quiet, in a call app, or you're away) · Hearing (On this computer (Whisper) · Cloudflare · Basic) · Talk shortcut · Summon shortcut |
| **Privacy & memory** | Notice which app I'm using (the app's name only) · Find and switch app windows (window titles on request, off by default) · the apps and sites she may open, each removable · open her memory file · open her action log · forget everything |
| **General** | Start at login · Show her thoughts (a small card with what she wants, what she's doing, and why) · Check for updates (on by default; she always asks first) · version, *Check now* / *Update now* |

Your choices are saved and kept between restarts.

## Privacy
Mimi runs entirely on your computer and sends nothing anywhere.

- **What she senses:** where your cursor is, how long since you last used your computer, whether the screen is
  locked, and a rough *"busy typing"* signal. That signal only means "there was input while the cursor stood
  still": she never learns **which** keys you press, and nothing you type outside her chat bubble reaches her.
- **What she can't do:** see your screen, read other apps or windows, or read, change or delete your files.
- **Finding files** (only when you ask): she searches your home folder with your computer's own index (Spotlight on
  a Mac, Windows Search on Windows), skipping hidden folders, Library / AppData and app internals. Names, dates and
  kinds come from the index, so she never opens your folders herself (and macOS doesn't ask for folder access). The list of files
  stays in her bubble: file names never go to her brain, so with Cloudflare only your sentence is sent, as with any
  message. She opens a file only when you click it, and programs or scripts are shown in their folder, never run.
- **Which app you're in** only if you turn on *Notice which app I'm using*: then she learns the app's **name**
  (e.g. "Figma"), never window titles or contents. On a Mac this uses the built-in `lsappinfo` tool and needs no
  permission. Turn it off and she forgets which app you were in.
- **Her chat** goes only to the language model on your own machine (Ollama, at `localhost`), or to her own little
  brain, unless you pick *Settings → Brain → Cloudflare* (below).
- **What she remembers about you** (your name, what you told her, notes, to-dos, reminders and quests) is a plain file,
  `memory.json`, in the app's data folder. Open it any time from Settings → Privacy & memory, or wipe it with
  **Forget everything**. Her mood, wants, position and your settings live in the same folder:
  `~/Library/Application Support/Mimi` on a Mac, `%APPDATA%\Mimi` on Windows. Delete it to give her a fresh start.
- **What she can do on your computer** is a fixed list: open apps and websites, open private windows in Brave, Chrome,
  Edge or Firefox when you explicitly ask, search the web (DuckDuckGo), play,
  pause or skip music, check Spotify or Music playback or YouTube video playback and its title in Safari, Chrome,
  Brave, Edge or Chromium on a Mac (to dance when you ask; she never listens to audio), change the volume,
  check the battery, find your files, lock the screen, turn it off, put the
  computer to sleep, switch dark mode, empty the trash, quit an open app, hide your windows, and answer about free
  space, the internet, memory, the processor, startup apps, OS/version and uptime. OS/version, uptime, resource usage,
  startup app names and music playback status are checked locally only when you ask. Resource answers include the names
  of the top three apps.
  The music check reads the title and artist from Spotify/Music, or the video title from a supported YouTube browser
  tab, only when you ask and only when playback is active. It never reads or records audio. Titles can remain in
  recent chat history and may be sent with later messages if you use Cloudflare. YouTube checks need macOS
  Automation permission for the browser and
  "Allow JavaScript from Apple Events" enabled in its Developer settings. Direct
  answers are assembled on your computer. Nothing else: no changing files, no messages, no purchases, no commands. She asks
  before opening an app or website the first time, and   before sleep or emptying the trash every
  time. On a Mac, dark mode, hiding windows and reading login items may need your OK for *System Events* once, and the trash for *Finder*
  (macOS asks). Every action is written to
  `actions.log` (Settings → Privacy & memory → Open action log).
- **Hard moments**: if you tell her you might hurt yourself, she answers the same careful way whatever brain is
  picked, with a **find a helpline** button (findahelpline.com, free lines in most countries), and stays gentle for
  a while. Insults make her a little hurt (she never repeats them); a few in a row and she goes quiet for 5 minutes.
  Whatever her brain says passes a check first: no swearing, and no out-of-character "I cannot…" refusals.
- **Her voice** uses your system's built-in voices, so nothing is sent anywhere.
- **Her ears** (only if you use voice): speech is recognised on your computer with [Vosk](https://alphacephei.com/vosk).
  The first time, she downloads its English model once (~40 MB, from the Vosk project) into her data folder. Nothing
  you say is recorded, saved or sent. With *Listen for "mimi"* on, the microphone stays on (macOS shows the orange
  dot) except while she's hidden, quiet, in a call app, or you're away; tap-to-talk only opens it for one sentence.
  Listening costs roughly 10–15% of one CPU core and about 1 GB of memory while the model is loaded.
  Your **sentence** (after "mimi", or tap-to-talk) is then transcribed by
  [Whisper](https://github.com/openai/whisper) on your computer's GPU (`whisper-base.en`, ~75 MB, downloaded once
  from Hugging Face): about 3× fewer mistakes than the listening model, around 0.2 s a sentence.
- **Cloudflare hearing (optional):** if you choose *Hearing → Cloudflare*, the sentence you speak (never the
  "mimi" listening) is sent to Cloudflare Workers AI (`whisper-large-v3-turbo`, listed with zero data retention),
  using **your own** Cloudflare account. You paste the Account ID and an API token (Workers AI template) into
  *Settings → Brain → Cloudflare key*; it's checked with one tiny real call, stored **encrypted** with your system keychain
  in her data folder, and used only by the app's main process. It's never in the code. Costs are billed to your
  Cloudflare account (about $0.0005 per minute of speech at the time of writing).
- **Cloudflare brain (optional):** if you choose *Settings → Brain → Cloudflare*, each message you send her goes to
  Cloudflare Workers AI (`llama-3.3-70b-instruct-fp8-fast`, listed with zero data retention) with your own key,
  **together with** her persona, your last few messages, what she remembers about you (name, facts, open to-dos,
  upcoming reminders, and your current quest, outline and steps) and, if you turned it on, the name of the app you're in. That's how she can answer like
  she knows you. The same key and encrypted storage are used as for hearing; *Remove key* switches her
  back to the local model.
- **She only speaks up when it suits you:** never while you're typing, not late at night, at most a few times a day.

## Troubleshooting
- **Her bubble says "her own little brain (local model not running)".** Ollama isn't running, or the model isn't
  downloaded. Start Ollama (`brew services start ollama` on a Mac, or open the Ollama app) and run
  `ollama pull bonsai-2:4b`.
- **Her bubble says "her own little brain (no Cloudflare key saved…)" or "(Cloudflare refused the key)".** Open
  *Settings → Brain → Cloudflare key* and save a token made with the Workers AI template. "(Cloudflare couldn't be
  reached)" means no internet: she answers with her own brain until it's back.
- **"skip" or "pause" doesn't work.** On a Mac she controls Spotify or the Music app; macOS asks once whether she may
  control it. If you said no, allow it in System Settings → Privacy & Security → Automation.
- **Mimi can't check YouTube playback.** Allow Mimi to control your browser in System Settings → Privacy & Security
  → Automation, and enable "Allow JavaScript from Apple Events" in the browser's Developer settings.
- **She mishears words.** Make sure *Hearing* is *On this computer (Whisper)* (or *Cloudflare*, which is the most
  accurate); *Basic* is the listening model alone and gets more words wrong, especially with non-American accents.
- **She doesn't hear me.** macOS asks once for the microphone; if you said no, allow it in System Settings →
  Privacy & Security → Microphone. Speak after she wiggles her ears, and pause briefly at the end of your sentence.
- **She wakes up when nobody said "mimi".** Words that sound very close can still wake her now and then; she only
  listens to the next sentence, and does nothing if it isn't a request. Turn *Listen for "mimi"* off and use the
  talk shortcut if it happens too often.
- **The shortcut does nothing.** Another app may already use it. Pick a different one under
  Settings → Voice → Summon shortcut; it tells you when one is taken.
- **She's in the way.** Drag her somewhere else, turn on **Stay put**, or make her **Small**. In a meeting or
  presenting: **Quiet for 1 hour** or **Hide for 1 hour**. (She stays quiet by herself in call apps like Zoom when
  *Notice which app I'm using* is on, but she can't tell a call in a browser tab from browsing.)
- **The first reply is slow.** The model loads into memory on the first message (a few seconds), then replies take
  about 3–4 seconds: she first checks whether there's something to remember, then answers.
- **She says her memory file was damaged.** It couldn't be read (often a typo after editing it by hand), so she
  started fresh and moved the old one to `memory.broken.json` in the same folder. Nothing in it is lost: fix the
  typo and rename it back to `memory.json` while she's closed.
- **She has something wrong about you** (a name, a fact). Just tell her: "my name is …", or "forget that …".
  To start over completely: Settings → Privacy & memory → **Forget everything** (this also clears the current chat).

## Build the app yourself
```bash
npm run pack   # the app as a folder in release/ (quick, for testing)
npm run dist   # the installer: a .dmg on a Mac, a Setup .exe on Windows
```
Each system builds its own: a Mac makes the Mac app, Windows makes the Windows one. The Mac app is ad-hoc signed
(no Apple developer account), so it shows the "Open Anyway" step above.

## Releases (maintainers)
GitHub builds everything; nothing has to be built locally.
- **Every push to `main`** (and every pull request) runs **Check**: Mimi is built on a Mac and on Windows, the built
  app is started, and a smoke test checks that her page and body come up, her settings and memory files work, the
  app watcher runs and the volume keys work. The report is attached to each run.
- **To release:** set the new `version` in `package.json`, push to `main`, then:
  ```bash
  git push origin main:release
  ```
  **Release** builds the `.dmg` and the Windows installer, smoke-tests them and attaches them to a **draft**
  release `v<version>` (install notes from `.github/release-notes.md`), together with the files her in-app updater
  reads (`latest-mac.yml` + the Mac `.zip`, `latest.yml` + the `.exe.blockmap`). Check it, add what's new, and press
  **Publish**: installed copies see it from then on (drafts are invisible to them). Pushing again with the same version updates the draft; a published version is never changed (the
  run stops and asks for a new version in `package.json`).
- **Dependabot** opens pull requests for package updates (Electron especially); Check tests each one. Apply a
  passing one with your own commit and close the pull request, rather than merging it.

## For maintainers
- **How it works:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) covers the design, the code layout and her
  "brain" (moods, drives, persona, engines).
- **Updating her trained brain:** Mimi learns in her lab, a separate project. After training there, copy her
  new brain in with:
  ```bash
  npm run brain:import -- <path to the lab's public/brain/mimi-chat.json>
  ```
  If the lab changed her chat-brain's size or recipe, also copy the lab's `src/lab02/transformer.ts`,
  `chatTrainer.ts` and `chats.ts` into `src/chat-brain/` (the import refuses a brain of a different shape).
- **Inspecting her while she runs:** `npm run dev -- --remote-debugging-port=9229`, then open
  `chrome://inspect` in Chrome.

## License
The **code** is MIT-licensed: see [LICENSE](LICENSE).

**Mimi herself is not**: her name, look and personality, her 3D model, her chats and trained brain, and the
Mauveine Tech brand are reserved. You can run Mimi Desktop, fork it, and share non-commercial, clearly unofficial
forks, but not reuse her elsewhere. Details in [ASSETS-LICENSE.md](ASSETS-LICENSE.md).
