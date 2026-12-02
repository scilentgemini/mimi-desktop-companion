# How Mimi Desktop works

Mimi is the mascot of **Mauveine Tech**: a small stone-white robot with a mauve visor, modelled in Blender. This
project is her **desktop companion**: she hovers over your desktop, has moods and wants of her own, and talks with a
local language model. Her **lab** (where her brains are trained, and her website at mimi.mauveine.tech) is a
separate project, `mimi`. This project carries its **own copy of her core** (brain, body, chat-brain runtime);
improvements to her core are copied across by hand when wanted.

Keep everything self-contained: no absolute paths, no files read from outside the repo at runtime
(`npm run brain:import` takes a path you give it).

## Design decisions
- **Electron**: one rendering engine on Mac and Windows, so TensorFlow.js/WebGL behaves the same everywhere.
- **Core separate from body.** Personality, moods, drives, memory and model calls live in `src/brain/`, not in UI.
  The desktop is one body; the same core could drive others.
- **Swappable language engine** (`src/brain/engine.ts`). Today: a **local model via Ollama** (free, private,
  offline), with her own tiny chat-brain as the fallback. A hosted model would be another `Engine`, with any API key
  kept in Electron's main process, never in the page.
- **She decides what to do herself**: drives + softmax (`src/brain/drives.ts`), not scripted rules.
- **No training on the desktop** (battery). She trains in her lab; her best brain is imported here.
- Stack: Electron + Vite + React 19 + TypeScript, TensorFlow.js (her chat-brain), three.js (her body).

## Layout
| Path | What |
|---|---|
| `electron/main.js` | Main process: front-app watching when *Notice which app I'm using* is on (macOS `lsappinfo` every 2 s, no permission; Windows a PowerShell foreground-window loop, untested, restarted 5 s after it exits or fails to start, at most 5 quick failures in a row), sending only the app's name + id on change; her memory file (`memory.json` in the app's data folder, atomic writes; a file that is unreadable *or the wrong shape* (`looksLikeMemory()`: an object with `version: 1` and array fields, so a hand edit that drops the version line, or a file of `42`, counts) is renamed to `memory.broken.json` (or `memory.broken-<time>.json`) before she starts fresh and says so; if it can't be moved, the page still loads her memory (reminders and conversation starters work) but `canSave` is off for the session and she warns once (a successful "Forget everything" turns it back on; if the delete fails, an error dialog shows and nothing is wiped); entries inside the lists are checked too (`clean()` in memory.ts drops e.g. `"facts": [42]`, facts without text, reminders without a numeric time, and fills in missing ids), so a hand edit can't put "undefined" into her prompt; tray → Her memory: open / forget everything with a confirmation); one transparent, click-through, always-on-top window over the primary display's work area; tray menu with **settings** (Style, Brain, Size, Speed, Personality, Replies, Summon shortcut, Stay put, Show her thoughts; Start at login once packaged) saved to `settings.json` in the app's data folder (`~/Library/Application Support/Mimi`, `%APPDATA%\Mimi`) and sent live to the page; hotkey (default `Cmd/Ctrl+Shift+Space`); OS senses → page: cursor anywhere (~30 Hz), idle seconds + `focus` (typing rhythm inferred from input while the cursor is still, never which keys), lock/sleep; the only route to Ollama (`mimi:ollama`, localhost:11434/api/chat only) and its warm-up |
| `electron/preload.cjs` | exposes only `window.desk` to the page (typed in `src/companion/desk.ts`; a no-op stub in a plain browser) |
| `src/companion/` | Her desktop body. `Companion.tsx` wires everything: hit-test → click-through, grab/throw, chat bubble, senses → mind, engine choice + fallback, body acts, settings, and the frame-rate budget `FPS` → `stage.setFps()` (60 moving / 40 cursor moving / 30 chatting / 24 hovering / 12 away / 10 asleep / 0 locked; each frame per second costs ~0.5% of a CPU core, mostly Chromium compositing the full-screen transparent window). `flight.ts` (hover / fly / held / thrown + lean), `life.ts` (plays her drives on screen; a 4×3 grid of last-visited areas; nap corner), `settings.ts` (what tray choices mean), `useReplyBrain.ts` (loads her chat-brain, replies only). Dev hook `window.__mimi` (`life`, `flight`, `stage()`, `s()`; `s().forceFps` pins the frame rate for measuring) |
| `src/brain/` | Her core. `mood.ts` (`Mind`: energy/happiness/patience), `behaviour.ts` (mood → reactions + posture), `intent.ts` + `intents.json` (her "ears": a tiny classifier), `drives.ts` (`Wants`: curiosity/company/space, softmax choice, `IMPULSIVENESS`; actions she can't do right now (moving while staying put, coming over when you're away) score -Infinity so softmax gives them zero chance, not just a small one), `engine.ts` (`Engine` interface), `persona.ts` (who she is for a language model: `PERSONA`, `stateNote()`, the `act` tool, `toActs()`/`tidy()`: `tidy()` strips emoji, turns `*hop*` into a real hop, and keeps her first `MAX_SENTENCES` (2) whole sentences within 200 characters), `engines.ts` (`OllamaEngine`: think off, `num_predict` 100 since only two sentences are shown; `TinyEngine`), `apps.ts` (opt-in app awareness: `kindOf()` maps an app's id/name to code/design/browser/call/present/chat/music/video/writing/game, short keys matched as whole words; `isQuietApp()` = call/present/video, when she never starts a conversation; `appNote()` for her prompt; `appTopic()` after 10+ min in one app; `asksWhatImDoing()` + `answerWhatImDoing()`: "what am i doing?"-type questions are answered by code when the app is known, because the small model used the app name in only 2–6 of 9–15 tries; the page asks main for the current app (`mimi:app-now`) on load, since the change event can arrive before it's listening), `moments.ts` (good morning / welcome back / late / lunch). **Companion memory:** `memory.ts` (`Memory`: name, facts with follow-ups, notes, to-dos, reminders; `apply()` returns `Kept` items: `said` for the model, `confirm` in her voice; a name only counts when the message introduces the speaker), `keeper.ts` (the "what should I keep?" step: the model fills a fixed JSON form via Ollama `format`, because form-filling was 12/12 reliable where tool calls fired 2/7), `when.ts` (`parseWhen()`: "at 3pm", "in 20 minutes", "tomorrow at 9", "friday" → a date; null means she asks), `initiative.ts` (`goodMoment()`: paused not typing, 8:00–23:00, cooldown 15–40 min by her company drive, ≤8 a day; `pickTopic()`: follow-up > to-do > ask name > something remembered > the app you're in > small talk). Each message: keep → reply knowing what was really saved (she confirms in her own words if the model only gestures); if nothing *could* be kept (little brain, or the local model down) but the message asks to keep something (`looksLikeKeeping()`: "remind me", "remember that/this/to", "note:", "add … to my list", "my name is"…; a plain "do you remember …?" doesn't count), her bubble says nothing was saved. Her memory file loads asynchronously: nothing is written until it has (`Memory.mergeLoaded()` adds anything kept in the meantime), so the empty starting copy can never overwrite it |
| `src/body/` | `stage.js` + `face.js`: her three.js body, with `hitTest()` (one-pixel GPU probe), `lookAt()`, `setFps()`, `setStyle('3d' \| 'pixel')`, `dragSpin` option. `pixel.js`: the pixel-art look, drawn from the same live body: flat **cel shading** (stage.js swaps her PBR material for a `MeshToonMaterial` with the 3-step `GRADIENT`, keeping face.js's eye-glow patch; pixel mode has its own key light 3.9 + ambient 0.3 so the bands land on the palette), a normals+depth pre-pass for **inner lines** (overlaps → line on the pixel behind, folds → normal change, mauve meeting stone → darker rim), her 8-colour `PALETTE` (screen colours, stored without three's linear conversion), a 1-px plum outline and a Bayer-dithered floor shadow, all at ~116×116 art px, scaled up by a whole number with `image-rendering: pixelated`; drawn at the same smooth rates as 3D (`PIXEL_FPS` 0; 12 would animate "on twos") and moved by `Companion` in whole screen pixels so the sprite never blurs. `gestures.ts` plays reactions/posture on the stage. `MimiView.tsx` |
| `src/mimi/useMimi.ts` | body + ears + mood wiring (`notice(sense)`, `hear(text)`, `setBusy`) |
| `src/chat-brain/` | her tiny transformer runtime (`transformer.ts`, `chatTrainer.ts`, `chats.ts`, `sample.ts`) and a load-only `memory.ts`. Must match the lab's model shape, or her saved brain won't load |
| `public/brain/mimi-chat.json` | her trained chat-brain (~5.5 MB, imported from the lab) |
| `public/models/mimi.glb` | her 3D model |
| `corpus/chats.txt` | her chats (needed to build the chat-brain's trainer; the lab owns the real one) |

## Model facts (from the Blender pipeline)
- Bones: `root, torso, head, eyes_look, eyeL, eyeR, earL, earR, armL, armR`.
- Clips: `blink, ear_wiggle, hop, idle, look_around, nod, point_left, point_right, settle, think, travel, wave`.
- Morph targets: `blink_L/R, happy_L/R, wide_L/R`.

## Commands
```
npm install
npm run dev                 # Vite (port 5180) + Electron with hot reload; add -- --remote-debugging-port=9229 to inspect
npm run build && npm start  # built version (dist/, served as app://mimi/)
npm run brain:import -- <path to the lab's public/brain/mimi-chat.json>
```
Ollama (for the local model): `brew install ollama`, `ollama serve` (or `brew services start ollama`),
`ollama pull bonsai-2:4b` (1.6 GB; ~1.2–1.7 s to the first word on an Apple M5).
