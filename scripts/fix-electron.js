#!/usr/bin/env node
// Fallback for environments where npm blocks the electron postinstall script.
// If Electron's binary wasn't extracted, extract it from the cached zip.

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const electronDir = path.join(__dirname, '..', 'node_modules', 'electron');
const distDir = path.join(electronDir, 'dist');
const binary = process.platform === 'win32'
  ? path.join(distDir, 'electron.exe')
  : path.join(distDir, 'electron');

if (fs.existsSync(binary)) {
  // Binary present — nothing to do.
  if (!fs.existsSync(path.join(electronDir, 'path.txt'))) {
    fs.writeFileSync(path.join(electronDir, 'path.txt'), process.platform === 'win32' ? 'electron.exe' : 'electron');
  }
  process.exit(0);
}

console.log('[fix-electron] Electron binary missing, attempting manual extraction...');

// Find the cached download zip (default cache locations)
const home = require('os').homedir();
const cacheCandidates = [
  process.env.ELECTRON_CACHE,
  path.join(home, '.cache', 'electron'),
  path.join(home, '.electron'),
  path.join(home, 'AppData', 'Local', 'electron', 'Cache') // Windows equivalent
].filter(Boolean);

let zipPath = null;
for (const dir of cacheCandidates) {
  if (!fs.existsSync(dir)) continue;
  const found = [];
  (function walk(d, depth) {
    if (depth > 3) return;
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else if (entry.name.endsWith('.zip')) found.push(full);
    }
  })(dir, 0);
  if (found.length > 0) {
    zipPath = found.sort()[found.length - 1];
    break;
  }
}

if (!zipPath) {
  console.error('[fix-electron] No cached Electron zip found and postinstall was blocked.');
  console.error('[fix-electron] Run: npm install-scripts approve electron && npm rebuild electron');
  process.exit(0); // Don't fail the whole install
}

fs.mkdirSync(distDir, { recursive: true });
try {
  execSync(`unzip -o "${zipPath}" -d "${distDir}"`, { stdio: 'inherit' });
  fs.writeFileSync(path.join(electronDir, 'path.txt'), process.platform === 'win32' ? 'electron.exe' : 'electron');
  console.log('[fix-electron] Electron extracted successfully.');
} catch (err) {
  console.error('[fix-electron] Extraction failed:', err.message);
  process.exit(0); // Don't fail the whole install
}