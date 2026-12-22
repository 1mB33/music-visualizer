# Spotifivi ☾

**A frameless, music-reactive night sky for Spotify on Linux.** ASCII stars, a procedural city skyline, and eight moon phases — each one its own theme with its own colors, glyphs, and physics. All visuals are driven by *real audio analysis* of your output, not hardcoded timings. Playback is real: `playerctl` + MPRIS.

[![License: MIT](https://img.shields.io/badge/license-MIT-ebbcba.svg)](LICENSE)
[![Electron](https://img.shields.io/badge/Electron-31-c4a7e7.svg)](https://www.electronjs.org/)
[![Linux](https://img.shields.io/badge/platform-Linux-9ccfd8.svg)](#)

<img src="docs/screenshot-theme-1.png" width="49%"> <img src="docs/screenshot-theme-2.png" width="49%">
<img src="docs/screenshot-theme-3.png" width="49%"> <img src="docs/screenshot-theme-4.png" width="49%">

## Why?

Because every Spotify Linux client looks the same, and a progress bar is not an experience. Spotifivi turns your desktop into a window onto a night sky that *listens*: kicks light up the city windows, beats sweep flash-waves across the stars, sustained loud passages keep the whole sky warm through drops. And when the moon is full, it burns.

## The eight moons

Every phase re-tints the palette, re-rolls the star glyphs, and flips one distinct behavior. Press `M` to cycle:

| Phase | Mood | What it does |
|---|---|---|
| 🌑 new moon | *the void holds its breath* | sparse grey stars; beats whisper — no waves, muted wash |
| 🌒 waxing crescent | *first light on the horizon* | teal dawn; stars drift **upward** |
| 🌓 first quarter | *storm front rolling in* | every beat fires **two** flash fronts from both sides |
| 🌔 waxing gibbous | *light spills over the rooftops* | constant ambient sparkle shower |
| 🌕 FULL MOON | *the sky catches fire* | fireworks + rave mode; city lights up fully |
| 🌖 waning gibbous | *ember snow over the city* | gold flakes sway sideways as they sink |
| 🌗 last quarter | *the sky has a heartbeat* | no sweep waves — the **whole sky** throbs with each kick |
| 🌘 waning crescent | *neon rain on a quiet street* | dense, fast meteor drizzle (the default) |

## It actually listens to your music

No fake BPM counters, no animation timers. The pipeline:

- A long-lived `ffmpeg` taps whichever **PipeWire/PulseAudio output monitor** is playing and pipes raw PCM; the main process computes RMS (~23 levels/sec over IPC).
- **Onset detection is delta-based**: a kick is *how far the level jumps above the recent local average in one step* — it works on quiet tracks and hot/clipping DACs alike. No absolute threshold to tune.
- All motion integrates against **real time** (`dt`), so visuals stay locked to the rhythm at any frame rate; renders are capped at 60 FPS with exponential-decay envelopes (not binary on/off, never a strobe).
- `[` / `]` tune detection sensitivity (×1.0–×1.8, default ×1.3) — soft ambient tracks and hard techno both read as rhythm.

If `ffmpeg` or an audio monitor isn't available, Spotifivi degrades silently to its calm idle look — playback control keeps working regardless.

## Playback, for real

- Targets the `spotify` MPRIS player explicitly (coexists with Firefox and other players; caches whatever else is around).
- Handles the classic footgun: `playerctl position` in **seconds** vs `mpris:length` in **microseconds**.
- Play/pause, next/previous, volume, seek, live track metadata, wall clock + song end time.
- System notifications on track change (optional).

## Controls

| Key | Action |
|---|---|
| `p` | play / pause |
| `n` / `b` | next / previous track |
| `+` `-` | volume up / down |
| `m` | cycle moon phase |
| `[` `]` | onset sensitivity −/＋ |
| `r` | refresh |
| `q` | quit |

Frameless window: drag it from the top strip; minimize/close float in the corner. Double-clicking the sky sprinkles stardust. (Easter eggs included, naturally.)

## Run it

```bash
npm install
npm start          # needs Spotify running with MPRIS (default), ffmpeg, and PipeWire/Pulse for the visuals
```

Build an AppImage:

```bash
npm run build      # electron-builder → ./dist/
```

Config lives at `~/.config/spotifivi/config.json` (created on first run); window geometry is remembered too.

## Stack

- **Electron** — frameless main window, IPC, tray
- **playerctl / MPRIS** — all playback commands
- **ffmpeg + Node** — PCM tap → RMS → onset detection → renderer
- **Vanilla canvas** — starfield, waves, meteors, fireworks; zero animation libraries
- **Rose Pine** palette (`#192028`-base with iris/rose/gold/foam accents), JetBrains Mono Nerd Font

## Credits & notes

- City skyline ASCII sourced from Manish Gupta (alt.ascii-art collection via asciiart.eu).
- The name is a tribute to every "Spotify" misspelling you've ever seen. The Y stays tall in the banner.
- MIT licensed. Made with ☾ by [1mb33](https://github.com/1mB33).

---

**v3.0.0** — Rose Pine Dark Edition · Electron + playerctl + a night sky that listens


***Disclaimer: This project was entirely Vibe coded***
