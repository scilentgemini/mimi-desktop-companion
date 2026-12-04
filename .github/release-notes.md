## Install

**macOS** (12 or newer, Apple silicon or Intel): download `Mimi-*.dmg`, open it and drag Mimi into Applications.
The first time you open her, macOS says it can't verify the developer: open **System Settings → Privacy &
Security**, scroll down and click **Open Anyway**. She lives in the menu bar (a little robot head), not the Dock.
(The `.zip` and `.yml` files are for her in-app updates: you don't need them.)

**Windows** (10 or 11) · *preview: not yet tested on real hardware.* Download `Mimi-Setup-*.exe` and run it. If
Windows shows "Windows protected your PC", click **More info → Run anyway**. She lives in the system tray.
Please tell us how it went with the **Windows test report** form under Issues.
The new computer controls and quick answers (lock, sleep, dark mode, trash, quit an app, free space, memory…) are
written for Windows too but haven't been tried on it yet: if one doesn't work, that form is the place to say so.

## What's new

- **Fixed: "Couldn't check: GitHub said 403"** in Settings → General. On a Mac, Mimi now looks for updates through
  GitHub's releases feed instead of its API, which only allows a few checks an hour per internet address (so
  homes and offices sharing one address could run out).

Everything from 0.4.0 (finding files, computer controls, quick answers, hard moments, her new icon and more) is in
the [0.4.0 notes](https://github.com/scilentgemini/mimi-desktop-companion/releases/tag/v0.4.0).
