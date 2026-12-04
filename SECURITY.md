# Security

Mimi is a small one-person project, but she runs on your computer, can use your microphone, opens apps and
websites for you and may hold an API key, so security reports are very welcome.

## Reporting a problem

Please **don't open a public issue** for a security problem. Use **Security → Report a vulnerability** on this
repository instead: only the maintainer sees it.

Helpful to include: what you found, how to reproduce it, which version and system (macOS or Windows), and what
someone could do with it. You'll get a reply as soon as possible. There's no fixed response time, but security
reports come first.

## Supported versions

Only the **latest release** gets fixes. Please check that the problem is still there in the newest version before
reporting.

## What matters most

Reports about any of these are especially useful:

- **Your Cloudflare key**: it's stored encrypted with your system keychain (Electron `safeStorage`) in Mimi's data
  folder and used only by the app's main process. It should never reach her page, a log or anywhere other than
  Cloudflare.
- **The page ↔ main process boundary**: her page only gets `window.desk` (`electron/preload.cjs`) and the Settings
  window only `window.panel` (`electron/settings-preload.cjs`). Anything that lets a page read files, run commands
  or reach other endpoints is a problem.
- **Opening apps and websites**: she asks the first time for each app or site and remembers your yes. Anything that
  makes her open something you didn't ask for, or skip that question, is a problem.
- **Finding files**: she only searches your home folder, from a query of plain words (never your sentence or a
  path), and opens a file only by its number in the list she just showed, never a path from her page. Programs and
  scripts are shown in their folder, never opened. Anything that makes her search elsewhere, open something you
  didn't click, run a program, or send file names to her brain is a problem.
- **The computer's controls**: lock, screen off, sleep, dark/light mode, empty the trash, quit an app, hide
  windows, and read-only answers (free space, online, memory, CPU). Fixed commands only; the one thing from your
  words that reaches them is an app's name, used only to find an app that's already open, and it's quit normally,
  never forced. Sleep and emptying the trash are asked first every time. Anything that makes her run another
  command, force-quit, or skip those questions is a problem.
- **Updates**: she only installs a version published on this repository's Releases page, and only after you say
  yes. On a Mac the download must match the SHA-512 listed in the release's `latest-mac.yml`. Anything that makes her
  install something else, or update without asking, is a problem.
- **The microphone**: listening for "mimi" happens on your computer; your sentence only leaves it if you chose
  Cloudflare hearing. Anything that records or sends audio otherwise is a problem.
- **Which app you're using** (off by default): she should only ever see the app's name, never window titles or
  contents, and never send it anywhere except her brain of choice.

## Good to know (not bugs)

- **Her memory is a plain file.** What she remembers about you (`memory.json`) is stored unencrypted in her data
  folder, like most app data, so anyone with access to your user account can read it. You can open or delete it from
  Settings → Privacy & memory.
- **The installers aren't code-signed yet**, which is why macOS and Windows warn you the first time. Only download
  Mimi from this repository's **Releases** page.
- If you choose the **Cloudflare** brain or hearing, your chats (and what she remembers about you) or your spoken
  sentence go to Cloudflare under your own account and its terms. That's a choice you make, not a leak.
