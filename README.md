# Mimi Desktop

**Mimi** is a small stone-white robot with a mauve visor, and the mascot of [Mauveine Tech](https://mauveine.tech).
This app lets her live on your desktop: she hovers beside your windows, has moods and wants of her own, and you can
chat with her.

- 👀 **She notices you.** Her eyes follow your cursor anywhere on the screen. She greets you in the morning,
  welcomes you back after a break, and gently mentions it when it's getting late.
- 🎈 **She has a life of her own.** Curiosity sends her exploring, wanting company brings her over to see what
  you're doing, and when you're typing hard she politely moves out of your way. Nobody scripts these choices:
  she weighs what she wants and picks, sometimes surprisingly.
- 💤 **She gets tired.** Leave your computer and she drifts to a corner for a nap, then wakes up when you're back.
- 💬 **She talks.** Click her or press a shortcut and type. She answers with a small language model running
  **on your own computer**, and waves, hops or flies over when it fits.
- 🧠 **She remembers you.** Your name, things you tell her ("i have a big deadline friday"), and later she asks how
  it went. Now and then, when you're around but not busy, she starts a little conversation herself.
- 🖥️ **She can notice what you're up to** (optional). Turn it on and she knows which app you're in, just its name:
  "how's the coding going?" after a while in your editor, and never a peep during a call or presentation.
- 📝 **She keeps things for you.** "remind me at 3 to call the printer", "note: the client wants mauve",
  "add coffee beans to my list". Reminders pop up at the right time, even while you're in another app.
- 👾 **3D or pixel art.** Switch her to a pixel-art sprite from the menu: same Mimi, same gestures and moods.
- 🫳 **Pick her up.** Drag her anywhere, or throw her and watch her glide, bump off the screen edge and catch
  herself.

> Early version: developed and tested on macOS (Apple silicon). Windows should work but is less tested.

## Requirements
- **macOS** or **Windows 10/11**
- **[Node.js](https://nodejs.org) 20 or newer**
- Optional, for her smart brain: **[Ollama](https://ollama.com)** and about 2 GB of disk space

## Get started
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

Without Ollama, Mimi still chats with **her own little brain**: a tiny network trained from scratch just for her.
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
| "what do you remember about me?" | tells you; "forget that …" makes her forget it |
| Click a bubble she started | answers her: the chat opens with her line in it |
| `Esc`, or click elsewhere with nothing typed | closes the chat |
| Drag her | carries her; let go mid-swing to throw her |
| Leave your computer | dozes off in her corner, and wakes up when you're back |

Her moods change through the day: livelier in the morning, sleepier late at night, a bit grumpy if you keep poking
her. Clicks elsewhere on the screen go straight through to your other apps; only Mimi and her bubble catch the mouse.

## Settings
Click her icon in the menu bar / tray:

| Setting | Choices |
|---|---|
| **Style** | 3D · Pixel art (her live 3D body, redrawn as a crisp pixel-art sprite) |
| **Brain** | Local model (Ollama) · Her own little brain |
| **Size** | Small · Medium · Large |
| **Speed** | Calm · Normal · Zippy |
| **Personality** | Predictable · Balanced · Impulsive |
| **Replies** | Careful · Normal · Playful |
| **Summon shortcut** | a few options, or none |
| **Her memory** | open her memory file · forget everything |
| **Notice which app I'm using** | off by default; when on, she knows the name of the app in front (nothing else) |
| **Stay put** | she stays in her spot (still floating gently); she only moves when you drag her or call her |
| **Show her thoughts** | a small card with what she wants, what she's doing, and why |

Also there: **Talk to Mimi**, **Call her over**, **Quiet for 1 hour** (for calls, screen sharing or presenting: she
won't start conversations, wander or fly over, but reminders you set still show), **Hide for 1 hour** (she's gone,
and comes back early for a reminder or when you call her), and **Goodbye, Mimi** (quit). Your choices are saved and kept
between restarts.

## Privacy
Mimi runs entirely on your computer and sends nothing anywhere.

- **What she senses:** where your cursor is, how long since you last used your computer, whether the screen is
  locked, and a rough *"busy typing"* signal. That signal only means "there was input while the cursor stood
  still": she never learns **which** keys you press, and nothing you type outside her chat bubble reaches her.
- **What she can't do:** see your screen, read other apps or windows, or access your files.
- **Which app you're in** only if you turn on *Notice which app I'm using*: then she learns the app's **name**
  (e.g. "Figma"), never window titles or contents. On a Mac this uses the built-in `lsappinfo` tool and needs no
  permission. Turn it off and she forgets which app you were in.
- **Her chat** goes only to the language model on your own machine (Ollama, at `localhost`), or to her own little
  brain.
- **What she remembers about you** (your name, what you told her, notes, to-dos, reminders) is a plain file,
  `memory.json`, in the app's data folder. Open it any time from Tray → Her memory, or wipe it with
  **Forget everything**. Her mood, wants, position and your settings live in the same folder:
  `~/Library/Application Support/Mimi` on a Mac, `%APPDATA%\Mimi` on Windows. Delete it to give her a fresh start.
- **She only speaks up when it suits you:** never while you're typing, not late at night, at most a few times a day.

## Troubleshooting
- **Her bubble says "her own little brain (local model not running)".** Ollama isn't running, or the model isn't
  downloaded. Start Ollama (`brew services start ollama` on a Mac, or open the Ollama app) and run
  `ollama pull bonsai-2:4b`.
- **The shortcut does nothing.** Another app may already use it. Pick a different one under
  Tray → Summon shortcut; the menu tells you when one is taken.
- **She's in the way.** Drag her somewhere else, turn on **Stay put**, or make her **Small**. In a meeting or
  presenting: **Quiet for 1 hour** or **Hide for 1 hour**. (She stays quiet by herself in call apps like Zoom when
  *Notice which app I'm using* is on, but she can't tell a call in a browser tab from browsing.)
- **The first reply is slow.** The model loads into memory on the first message (a few seconds), then replies take
  about 3–4 seconds: she first checks whether there's something to remember, then answers.
- **She says her memory file was damaged.** It couldn't be read (often a typo after editing it by hand), so she
  started fresh and moved the old one to `memory.broken.json` in the same folder. Nothing in it is lost: fix the
  typo and rename it back to `memory.json` while she's closed.
- **She has something wrong about you** (a name, a fact). Just tell her: "my name is …", or "forget that …".
  To start over completely: Tray → Her memory → **Forget everything** (this also clears the current chat).

## Build a standalone version
```bash
npm run build
npm start
```
This runs the built app without the development server. (Installable `.app` / `.exe` packages aren't set up yet.)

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
