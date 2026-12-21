# Spotifivi ☄

A rose-pine-dark, ASCII-art Spotify controller for the MPRIS era. Built with Electron, driven by `playerctl`, and named exactly as many times as you've seen it misspelled — covfefe approved.

## Features

- **Rose Pine Dark Theme** — base `#191724` with iris/rose/gold/foam accents
- **ASCII Art Everything** — figlet banner, ascii progress bars, vinyl record art
- **Galaxy Fireworks** — twinkling starfield + ascii fireworks on canvas behind the UI
- **Custom Frame Glow** — animated rose-pine border with corner stars ✦✧
- **Real MPRIS Control** — targets `spotify` player explicitly via `playerctl --list-all`
- **Track Notifications** — system notification when track changes (optional)
- **Keyboard Shortcuts** — p/n/b/+/-/r/q for power users
- **KDE Plasma & Hyprland Friendly** — system tray icon, proper desktop entry

## Architecture

- **Frontend**: Vanilla HTML5/CSS3 with canvas animations
- **Backend**: Electron main process handles playerctl IPC calls
- **Player Detection**: `playerctl --list-all` to find available MPRIS clients (Firefox and Spotify coexist)
- **Time Units**: Correctly handles playerctl seconds output vs microseconds from `mpris:length`

## Quick Start

```bash
# install dependencies
npm install

# run the GUI
npm start
```

### First Run Notes

1. Spotify must be running with MPRIS enabled (it usually is by default)
2. If you use Firefox too, Spotifivi explicitly targets `-p spotify` — no conflicts
3. The app checks for available players and caches the first one found

## Commands

| Key | Command           |
| --- | ----------------- |
| p   | play/pause        |
| n   | next track        |
| b   | previous track    |
| +   | volume up         |
| -   | volume down       |
| r   | manual refresh    |
| q   | quit              |

## Configuration

Stored at `~/.config/spotifivi/config.json` (created automatically on first run):

```json
{
  "autoRefresh": true,
  "showNotifications": true,
  "theme": "rose-pine-dark"
}
```

## Building

```bash
npm run dist    # creates AppImage + package in ./dist/
```

The electron-builder config in `package.json` outputs to `./dist/` with proper Linux desktop integration.

## Assets

- `assets/icon.svg` — source SVG (Rose Pine nebula/vinyl design)
- Run: `rsvg-convert -w 256 -h 256 assets/icon.svg > assets/icon.png` for other sizes if needed

## Why "Spotifivi"?

Because people keep misspelling it anyway, and the Y stays really tall in the figlet banner. Uniqueness through intentional quirkiness. 🎵✨

---

**v3.0.0** — Rose Pine Dark Edition · Electron + playerctl · made with ☄ by 1mb33