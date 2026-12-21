#!/usr/bin/env node

const { app, BrowserWindow, ipcMain, Menu, Tray, Notification, screen } = require('electron');
const path = require('path');
const fs = require('fs-extra');
const os = require('os');
const { exec, spawn } = require('child_process');

// Ensure config directory exists
const configDir = path.join(os.homedir(), '.config', 'spotifivi');
const configFile = path.join(configDir, 'config.json');

// Create config directory if it doesn't exist
fs.ensureDirSync(configDir);

// Default configuration
const defaultConfig = {
  theme: 'terminal',
  autoRefresh: true,
  refreshInterval: 5,
  notifications: true,
  kdeIntegration: true,
  hyprlandIntegration: true,
  showPlaylist: true,
  showProgress: true
};

// Load or create configuration
let config = defaultConfig;
try {
  if (fs.existsSync(configFile)) {
    const configData = fs.readFileSync(configFile, 'utf8');
    config = { ...defaultConfig, ...JSON.parse(configData) };
  } else {
    fs.writeFileSync(configFile, JSON.stringify(defaultConfig, null, 2));
  }
} catch (error) {
  console.error('Error loading configuration:', error);
}

// Keep a global reference of the window object
let mainWindow;
let tray = null;

function createWindow() {
  // Create the browser window
  // Roomy default, resizable — UI centers itself and the sky canvas follows the resize event.
  const windowOptions = {
    width: 920,
    height: 740,
    minWidth: 620,
    minHeight: 520,
    resizable: true,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      sandbox: false
    },
    title: 'Spotifivi ☄',
    backgroundColor: '#191724', // rose pine base — no white flash on load
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    frame: false // hide OS border — custom in-app titlebar with close button
  };

  // Window position AND size are remembered between launches.
  try {
    const windowStateFile = path.join(configDir, 'window-state.json');
    if (fs.existsSync(windowStateFile)) {
      const state = JSON.parse(fs.readFileSync(windowStateFile, 'utf8'));
      if (state.x !== undefined && state.y !== undefined) {
        windowOptions.x = state.x;
        windowOptions.y = state.y;
      }
      if (state.width !== undefined && state.height !== undefined) {
        windowOptions.width = state.width;
        windowOptions.height = state.height;
      }
    }
  } catch (error) {
    console.error('Error restoring window state:', error);
  }

  mainWindow = new BrowserWindow(windowOptions);

  // Forward renderer console output to the terminal for debugging
  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    const prefix = ['[renderer:log]', '[renderer:warning]', '[renderer:error]'][level] || '[renderer]';
    if (process.env.SUPPRESS_RENDERER_LOGS) return;
    console.log(`${prefix} ${message} (${sourceId}:${line})`);
  });

  // Load the index.html file
  mainWindow.loadFile(path.join(__dirname, '..', 'index.html'));

  // Open DevTools in development
  if (process.env.NODE_ENV === 'development') {
    mainWindow.webContents.openDevTools();
  }

  // Emitted when the window is closed
  mainWindow.on('closed', function () {
    mainWindow = null;
  });

  // Save window state when window is resized or moved
  mainWindow.on('resize', saveWindowState);
  mainWindow.on('move', saveWindowState);

  // Create system tray icon
  createTray();

  // Start tapping the audio output for the reactive sky
  startLevelMonitor();
}

// Remember position and size so the window comes back how you left it.
function saveWindowState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    const bounds = mainWindow.getBounds();
    const windowState = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };

    try {
      fs.writeFileSync(path.join(configDir, 'window-state.json'), JSON.stringify(windowState));
    } catch (error) {
      console.error('Error saving window state:', error);
    }
  }
}

function createTray() {
  const trayIcon = path.join(__dirname, '..', 'assets', 'tray-icon.png');
  
  tray = new Tray(trayIcon);
  const contextMenu = Menu.buildFromTemplate([
    { label: 'Show Window', click: () => mainWindow.show() },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() }
  ]);
  
  tray.setContextMenu(contextMenu);
  tray.setIgnoreDoubleClickEvents(true);
  
  tray.on('click', () => {
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    } else if (!mainWindow.isVisible()) {
      mainWindow.show();
    } else {
      mainWindow.hide();
    }
  });
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows
app.whenReady().then(createWindow);

// Quit when all windows are closed
app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', function () {
  if (mainWindow === null) {
    createWindow();
  }
});

// --- Spotify control via playerctl (works with spotify, librespot, etc.) ---

const PLAYERCTL = process.env.SPOTIFY_WRAPPER_PLAYERCTL || 'playerctl';

// Prefer Spotify explicitly — other MPRIS clients (e.g. Firefox) exist on this system.
// Falls back to the default player only if "spotify" isn't available.
let cachedPlayer = null;

// Runs raw playerctl shell text; resolves to trimmed stdout or null on failure.
function execPlayerctl(shellArgs) {
  return new Promise((resolve) => {
    exec(`${PLAYERCTL} ${shellArgs}`.trim(), { timeout: 5000 }, (error, stdout) => {
      resolve(error ? null : stdout.trim());
    });
  });
}

// All playerctl calls go through here; args is already-quoted shell text.
function runPlayerctl(args, player) {
  const flag = player ? `-p ${player}` : '';
  return execPlayerctl(`${flag} ${args}`);
}

async function resolvePlayer() {
  if (cachedPlayer !== null) return cachedPlayer;
  const list = await execPlayerctl('--list-all');
  if (!list) { cachedPlayer = ''; return ''; } // no players at all
  const players = list.split('\n').map(s => s.trim()).filter(Boolean);
  cachedPlayer = players.find(p => p === 'spotify' || p.startsWith('spotify.')) || players[0];
  console.log('[spotifivi] using MPRIS player:', cachedPlayer || '(none)', '| available:', players.join(', '));
  return cachedPlayer;
}

// playerctl's `position` returns SECONDS (as a float), unlike mpris:length which is microseconds.
function secondsToMs(v) {
  const secs = parseFloat(v);
  return isNaN(secs) ? 0 : Math.round(secs * 1000);
}

function msToClock(ms) {
  if (!ms || isNaN(ms)) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

// IPC handlers for Spotify control
ipcMain.handle('spotify-status', async () => {
  const player = await resolvePlayer();

  const [metadata, status, position, length, volume] = await Promise.all([
    runPlayerctl('metadata --format "{{title}}|{{artist}}|{{album}}"', player),
    runPlayerctl('status', player),
    runPlayerctl('position', player),
    runPlayerctl('metadata --format "{{mpris:length}}"', player),
    runPlayerctl('volume', player)
  ]);

  if (!metadata || metadata === '| |') {
    return {
      name: 'Unknown Track',
      artist: 'No MPRIS player found — is Spotify running?',
      album: '',
      status: 'Stopped',
      progress: '0:00',
      duration: '0:00',
      progressMs: 0,
      durationMs: 0,
      volume: null,
      player: player || 'none'
    };
  }

  const [name, artist, album] = metadata.split('|').map(s => s.trim());
  const positionMs = secondsToMs(position);          // playerctl position is in SECONDS
  const lengthMicros = parseFloat(length) || 0;     // mpris:length IS in microseconds
  const durationMs = Math.round(lengthMicros / 1000);

  return {
    name: name || 'Unknown Track',
    artist: artist || 'Unknown Artist',
    album: album || '',
    status: status === 'Playing' ? 'Playing' : (status === 'Paused' ? 'Paused' : 'Stopped'),
    progress: msToClock(positionMs),
    duration: msToClock(durationMs),
    progressMs: positionMs,
    durationMs: durationMs,
    volume: volume !== null && volume !== '' ? Math.round(parseFloat(volume) * 100) : null,
    player: player || 'unknown'
  };
});

ipcMain.handle('spotify-command', async (event, command) => {
  const player = await resolvePlayer();

  const commands = {
    'play-pause': 'play-pause',
    'play': 'play',
    'pause': 'pause',
    'next': 'next',
    'previous': 'previous',
    'stop': 'stop'
  };

  if (commands[command]) {
    const result = await runPlayerctl(commands[command], player);
    return result !== null; // play-pause returns no output but exits 0 on success
  }

  if (command === 'volume-up' || command === 'volume-down') {
    try {
      const current = await runPlayerctl('volume', player);
      let vol = parseFloat(current);
      if (isNaN(vol)) return false;
      vol += command === 'volume-up' ? 0.05 : -0.05;
      vol = Math.min(1, Math.max(0, vol));
      const setResult = await runPlayerctl(`volume ${vol.toFixed(2)}`, player);
      return setResult !== null;
    } catch (error) {
      console.error('Error adjusting volume:', error);
      return false;
    }
  }

  console.error('Unknown command:', command);
  return false;
});

ipcMain.handle('spotify-seek', async (event, targetMs) => {
  const player = await resolvePlayer();
  if (!player) return false;

  try {
    // mpris:length is microseconds — clamp target within [0, duration]
    const length = parseFloat(await runPlayerctl('metadata --format "{{mpris:length}}"', player));
    if (isNaN(length) || length <= 0) return false;

    const durationMs = Math.round(length / 1000);
    const clampedMs = Math.max(0, Math.min(durationMs, Math.round(targetMs)));
    // playerctl's `position SET` takes SECONDS (like its `position` output) — not ms, not µs
    await runPlayerctl(`position ${(clampedMs / 1000).toFixed(3)}`, player);
    console.log('[spotifivi] seek →', (clampedMs / 1000).toFixed(1) + 's');
    return true;
  } catch (error) {
    console.error('Error seeking:', error);
    return false;
  }
});

ipcMain.handle('get-config', async () => {
  return config;
});

ipcMain.handle('set-config', async (event, newConfig) => {
  try {
    config = { ...config, ...newConfig };
    fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
    return true;
  } catch (error) {
    console.error('Error saving configuration:', error);
    return false;
  }
});

ipcMain.handle('show-notification', async (event, title, body) => {
  if (config.notifications) {
    try {
      const notification = new Notification({
        title: title,
        body: body,
        icon: path.join(__dirname, '..', 'assets', 'notification-icon.png')
      });
      
      notification.show();
      return true;
    } catch (error) {
      console.error('Error showing notification:', error);
      return false;
    }
  }
  return false;
});

// ————— custom frameless window controls (titlebar buttons) —————
ipcMain.handle('window-minimize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
});

ipcMain.handle('window-close', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
});

// ═════════ audio level monitor — real music analysis via a PipeWire/PulseAudio output monitor ═════════
// Taps whichever output monitor is actually playing and feeds the renderer ~15 levels/second.
// If ffmpeg or a monitor source is unavailable, this simply stays silent and the UI keeps its calm idle look.

let levelProc = null;       // running ffmpeg process (if any)
let levelTimer = null;      // periodic "is anything playing?" checker
let currentMonitor = null;  // pulse source name in use

// One long-running ffmpeg pipes raw PCM; the renderer gets an 'audio-level' every ~2048 samples (~23/s @ 48k).
const AUDIO_DEBUG = process.env.SPOTIFIVI_AUDIO_DEBUG === '1';

function pickAudioMonitor() {
  return new Promise((resolve) => {
    exec('pactl list short sources', { timeout: 3000 }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      const rows = stdout.trim().split('\n').map(l => l.split('\t'));
      // NOTE: `pactl list short sources` is tab-separated as: index, name, PipeWire, specification, STATE.
      // So the state is field 5 → index 4, not index 3.
      // 1. RUNNING monitor — sound is flowing right now, tap it.
      const runningMonitor = rows.find(r => r[4] === 'RUNNING' && r[1].includes('.monitor'));
      if (runningMonitor) return resolve(runningMonitor[1]);
      // 2. Any non-suspended monitor output (suspended wakes up on first sound).
      const idleMonitor = rows.find(r => r[1].includes('.monitor') && r[4] !== 'SUSPENDED');
      if (idleMonitor) return resolve(idleMonitor[1]);
      // 3. Fall back to a suspended monitor anyway — better than nothing.
      const anyMonitor = rows.find(r => r[1].includes('.monitor'));
      resolve(anyMonitor ? anyMonitor[1] : null);
    });
  });
}

function startLevelMonitor() {
  stopLevelMonitor();
  exec('which ffmpeg', { timeout: 2000 }, (err, ffmpegPath) => {
    if (err || !ffmpegPath) return; // no ffmpeg — silent degradation, fine.
    currentMonitor = null;

    const spawnFor = (source) => {
      if (!source) return; // nothing to tap (no monitor found yet)
      // One long-running ffmpeg pipes raw s16le PCM to stdout; we compute RMS in Node.
      // (ffmpeg's stat filters buffer and only print on exit, so parsing stderr was too slow/janky.)
      const proc = spawn(ffmpegPath.trim(), [
        '-hide_banner', '-loglevel', 'quiet',
        '-f', 'pulse', '-i', source,
        '-af', 'asetnsamples=n=2048:p=0',
        '-f', 's16le', '-'   // raw little-endian 16-bit PCM to stdout
      ]);

      const samples = new Int16Array(1024); // scratch buffer
      let sampleCount = 0;
      let sumSq = 0;

      proc.stdout.on('data', (chunk) => {
        // chunk is a Buffer of raw s16le samples
        const view = new Int16Array(chunk.buffer, chunk.byteOffset, Math.floor(chunk.length / 2));
        for (let i = 0; i < view.length; i++) {
          const v = view[i];
          sumSq += v * v;
          sampleCount++;
          if (sampleCount >= 2048) {
            // ~23 updates/sec at 48 kHz with 2048-sample chunks — smooth without flooding IPC
            const rms = Math.sqrt(sumSq / sampleCount);
            let level = 0;
            if (rms > 1) {
              const db = 20 * Math.log10(rms / 32768); // full-scale s16 reference
              // map roughly [-50 dB .. -8 dB] → [0 .. 1]; silence clamps to 0
              level = Math.min(1, Math.max(0, (db + 50) / 42));
            }
            if (AUDIO_DEBUG) console.log('[spotifivi] audio-level rms=' + rms.toFixed(1) + ' → ' + level.toFixed(3));
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('audio-level', level);
            }
            sampleCount = 0;
            sumSq = 0;
          }
        }
      });

      proc.stderr.on('data', (d) => {
        const s = d.toString();
        if (/error|failed|not exist|refused/i.test(s)) console.warn('[spotifivi] ffmpeg:', s.trim());
      });

      proc.on('close', () => {
        if (levelProc === proc) levelProc = null;
      });
      levelProc = proc;
    };

    // Find a monitor now, then keep watching: sources suspend/resume, DACs come and go.
    const watch = async () => {
      try {
        const source = await pickAudioMonitor();
        if (!source) return;
        if (source !== currentMonitor || !levelProc) {
          if (source !== currentMonitor) {
            currentMonitor = source;
            console.log('[spotifivi] audio monitor:', source);
            if (levelProc) { try { levelProc.kill('SIGTERM'); } catch {} levelProc = null; }
          }
          spawnFor(source);
        }
      } catch { /* keep watching */ }
    };
    watch();
    // watchdog: respawn if ffmpeg died unexpectedly, re-pick if the active monitor changed
    levelTimer = setInterval(watch, 2000);
  });
}

let stopping = false;

function stopLevelMonitor() {
  stopping = true;
  if (levelTimer) { clearInterval(levelTimer); levelTimer = null; }
  if (levelProc) { try { levelProc.kill('SIGTERM'); } catch {} levelProc = null; }
  currentMonitor = null;
}

app.on('before-quit', stopLevelMonitor);

// Handle app quit
app.on('before-quit', () => {
  // Cleanup if needed
  saveWindowState();
});

// Handle system events for integration
app.on('browser-window-focus', () => {
  // Focus handling
});

app.on('browser-window-blur', () => {
  // Blur handling
});