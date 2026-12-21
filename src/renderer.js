const { ipcRenderer } = require('electron');

// ═════════ figlet "small" font — SPOTIFIVI on purpose. The Y keeps its tall stem. covfefe approved. ═════════
const FONT_SMALL = {
    S: [' ___ ', '/ __|', '\\__ \\', '|___/'],
    P: [' _ __ ', '| \'_ \\', '|  __/', '|_|   '],
    O: ['  ___  ', ' / _ \\ ', '| (_) |', ' \\___/ '],
    T: ['_____ ', '|_   _|', '  | |  ', '  |_|  '],
    I: [' _ ', '| |', '| |', '|_|'],
    F: [' ___ ', '| __|', '| _| ', '|_|  '],
    V: ['__   __', '\\ \\ / /', ' \\ V / ', '  \\_/  '],
    Y: ['__   __', '\\ \\ / /', ' \\ \\/ / ', '  \\  /  ', '   \\/   '] // 5 rows — the tall, unmissable Y
};

const bannerLetters = 'SPOTIFIVI'.split('').map(c => FONT_SMALL[c] || ['    ', '    ', '    ', '    ']);
const BANNER_ROWS = Math.max(...bannerLetters.map(l => l.length));

(function renderBanner() {
    const rows = [];
    for (let r = 0; r < BANNER_ROWS; r++) {
        rows.push(bannerLetters.map(l => l[r] || ' '.repeat(l[0].length)).join(' '));
    }
    document.getElementById('banner').textContent = rows.join('\n');

    const sub = document.createElement('span');
    sub.className = 'sub';
    sub.textContent = '✦ mpris control · powered by playerctl ✦';
    document.getElementById('banner').appendChild(sub);
})();

let refreshTimer;
let currentTrack = null;
let lastNotifiedName = null;
let localProgressMs = 0;
let vizFrame = 0;
const BOOT_TIME = Date.now();

// ═════════ toast — for rare, deliberate moments only (not moon spam) ═════════
let toastTimer = null;
function toast(msg, ms) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2600);
}

// ═════════ moon mood — 'm' cycles phases. Readout line + sky "time of day" shift, no cringe. ═════════
const MOON_PHASES = [
    ['🌑', 'new moon',        { top: '#0a0914', bot: '#0f0d18', starAlpha: 2.5, cityLight: 0.15, tint: null }],
    ['🌒', 'waxing crescent', { top: '#0e0c1a', bot: '#131120', starAlpha: 2.0, cityLight: 0.3,  tint: null }],
    ['🌓', 'first quarter',   { top: '#121020', bot: '#171526', starAlpha: 1.6, cityLight: 0.45, tint: null }],
    ['🌔', 'waxing gibbous',  { top: '#16132a', bot: '#1c192e', starAlpha: 1.3, cityLight: 0.6,  tint: null }],
    ['🌕', 'FULL MOON',       { top: '#1f1840', bot: '#251d45', starAlpha: 0.9, cityLight: 1.0,  tint: '#f6c177' }], // 🔥 fire
    ['🌖', 'waning gibbous',  { top: '#181530', bot: '#1d1a32', starAlpha: 1.4, cityLight: 0.55, tint: null }],
    ['🌗', 'last quarter',    { top: '#141226', bot: '#191728', starAlpha: 1.7, cityLight: 0.4,  tint: null }],
    ['🌘', 'waning crescent', { top: '#100e1e', bot: '#151322', starAlpha: 2.1, cityLight: 0.25, tint: null }],
];
let moonIdx = 7; // 🌘 matches the HTML default

// smoothly-interpolated sky state (lerps toward the current phase's target)
const skyState = { top: MOON_PHASES[7].top, bot: MOON_PHASES[7].bot, starAlpha: MOON_PHASES[7].starAlpha, cityLight: MOON_PHASES[7].cityLight };

// lerp between hex colors; tolerates already-rgb() input so repeated lerps don't break
function parseColor(c) {
    if (!c) return 0;
    if (typeof c !== 'string') c = String(c);
    if (c.startsWith('#')) return parseInt(c.slice(1), 16);
    const m = c.match(/rgb\((\d+),(\d+),(\d+)\)/);
    return m ? ((+m[1]) << 16) | (+m[2]) << 8 | (+m[3]) : 0;
}

function lerpHex(a, b, t) {
    const pa = parseColor(a), pb = parseColor(b);
    const r = Math.round((((pa >> 16) & 255) * (1 - t)) + (((pb >> 16) & 255) * t));
    const g = Math.round((((pa >> 8) & 255) * (1 - t)) + (((pb >> 8) & 255) * t));
    const bl = Math.round(((pa & 255) * (1 - t)) + ((pb & 255) * t));
    return `rgb(${r},${g},${bl})`;
}

function applyMoon(moonIdxTarget, animate) {
    moonIdx = moonIdxTarget;
    const [glyph, label] = MOON_PHASES[moonIdx];
    document.getElementById('moonGlyph').textContent = glyph;

    const readout = document.getElementById('moonReadout');
    readout.textContent = `phase: ${label} · sky shifted`;
    readout.classList.add('show');
    clearTimeout(applyMoon._t);
    if (animate !== false) applyMoon._t = setTimeout(() => readout.classList.remove('show'), 2400);

    document.body.classList.toggle('fire', moonIdx === 4); // 🌕 fire mode
    retintStars(); // stable per-star tint change — one smooth-ish shift, no frame flicker
}

function cycleMoon() { applyMoon((moonIdx + 1) % MOON_PHASES.length); }

// ═════════ audio reactivity — 'audio-level' events from the main-process pipewire tap ═════════
let audioLevel = 0;        // smoothed 0..1
let beatFlash = 0;         // decaying flash on each detected onset
let lastLevelRaw = 0;
let levelHistory = [];

ipcRenderer.on('audio-level', (e, level) => {
    levelHistory.push(level);
    if (levelHistory.length > 8) levelHistory.shift();
    const avg = levelHistory.reduce((a, b) => a + b, 0) / levelHistory.length;
    // onset: current spike well above short-term average — rate-limited so flashes stay rare and calm
    if (level > avg * 1.5 && level > 0.3 && performance.now() - lastBeatAt > 600) {
        lastBeatAt = performance.now();
        beatFlash = Math.min(1, beatFlash + 0.7);
    }
    audioLevel += (level - audioLevel) * 0.35; // smooth
    lastLevelRaw = level;
});
let lastBeatAt = 0;

// ═════════ sky canvas — stars twinkle/drift with the music, moon glow reacts ═════════
const sky = document.getElementById('sky');
const ctx = sky.getContext('2d');
const DPR = window.devicePixelRatio || 1;

function resizeCanvas(c) {
    c.width = Math.floor(window.innerWidth * DPR);
    c.height = Math.floor(window.innerHeight * DPR);
    c.style.width = window.innerWidth + 'px';
    c.style.height = window.innerHeight + 'px';
    const cx = c.getContext('2d');
    cx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
resizeCanvas(sky);
window.addEventListener('resize', () => { resizeCanvas(sky); resizeCanvas(shoot); });

const SKY_COLORS = ['#c4a7e7', '#ebbcba', '#9ccfd8', '#e0def4'];
const STAR_CHARS = ['·', '✧', '+', '.'];

// fixed stars — gentle twinkle + drift; music makes them lively
const stars = [];
for (let i = 0; i < 80; i++) {
    stars.push({
        x: Math.random() * window.innerWidth,
        y: Math.random() * window.innerHeight,
        vx: -0.02 - Math.random() * 0.04,
        vy: 0, // baseline downward drift, added in the loop
        ch: STAR_CHARS[Math.floor(Math.random() * STAR_CHARS.length)],
        color: SKY_COLORS[Math.floor(Math.random() * SKY_COLORS.length)],
        tint: null, // decided at spawn (gold only on full moon) — never re-rolled per frame
        phase: Math.random() * Math.PI * 2,
        speed: 0.3 + Math.random() * 0.5,
        size: 10 + Math.random() * 6 // larger stars = more visible
    });
}
retintStars();

// decide star tints for the current moon phase — full moon turns a third gold, the rest stay rose-pine.
// called on load and on every 'm' press; stars keep their tint until the next phase change (no flicker).
function retintStars() {
    const tint = MOON_PHASES[moonIdx].tint;
    for (const s of stars) s.tint = (tint && Math.random() < 0.35) ? tint : null;
}

// rare ambient sparkles (calm sky earns these)
const sparkles = [];
let nextSparkleAt = performance.now() + 2500;

function spawnSparkle() {
    sparkles.push({
        x: window.innerWidth * (0.1 + Math.random() * 0.8),
        y: window.innerHeight * (0.05 + Math.random() * 0.6),
        born: performance.now(),
        life: 1400 + Math.random() * 900,
        color: SKY_COLORS[Math.floor(Math.random() * SKY_COLORS.length)]
    });
}

// soft burst around a point (easter eggs) — same calm fade, no fireworks
function sparkleBurst(cx, cy, n) {
    const now = performance.now();
    for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 10 + Math.random() * 50;
        sparkles.push({
            x: cx + Math.cos(ang) * rad,
            y: cy + Math.sin(ang) * rad,
            born: now + Math.random() * 300,
            life: 900 + Math.random() * 700,
            color: SKY_COLORS[Math.floor(Math.random() * SKY_COLORS.length)]
        });
    }
}

// fire embers — only during 🌕 full-moon fire mode, rise from the city like a bonfire
const embers = [];
let nextEmberAt = 0;

function spawnEmber(fromX) {
    const W = window.innerWidth;
    embers.push({
        x: fromX !== undefined ? fromX : Math.random() * W,
        y: window.innerHeight - 10 - Math.random() * 40, // from the city roofline area
        vx: (Math.random() - 0.5) * 0.5,
        vy: -(0.5 + Math.random() * 1.1),
        born: performance.now(),
        life: 2600 + Math.random() * 2200,
        size: 7 + Math.random() * 5,
        ch: ['✦', '＊', '·', '˖'][Math.floor(Math.random() * 4)],
        color: ['#f6c177', '#eb6f92', '#ebbcba', '#ff9e64'][Math.floor(Math.random() * 4)]
    });
}

// ═════════ ASCII city — a real skyline: distinct towers with roofs, antennas, water tanks,
// window grids, rooftop clutter and a ground line. Windows are lit by a deterministic rule
// (no per-frame flicker); brightness follows the moon phase + music. ═════════
const CITY = [
    // ── spires & antennas ─────────────────────────────
    '                    │                       ‼        │              ',
    '                    █                       █         █             ',
    // ── tower tops ────────────────────────────────────
    '              ┌──┐  █   ┌─────┐        ┌─┐ ┌──┐     ███      ┌──┐ ',
    '              │▒│▒│  █   │▒▒▒▒│        │█│ │▒▒│     ███│     │░░│ ',
    '   ┌───┐      │▒│▒│┌─┐  │▒▒▒▒│  ┌──┐   │█│ │▒▒│  ┌──┐███┌──┐ │░░│ ',
    // ── tower bodies with window grids ────────────────
    '   │░░░│      │▒│▒││█│  │▒▒▒▒│  │▒▒│   │█│ │▒▒│  │░░│███│░░│ │░░│ ',
    '   │▒▒▒│  ┌─┐ │▒│▒││█│  │▒▒▒▒│  │▒▒│┌─┐│█│ │▒▒│  │░░│███│░░│ │░░│',
    '   │░░░│  │█│ │▒│▒││█│  │▒▒▒▒│  │▒▒││█││█│ │▒▒│  │░░│███│░░│ │░░│',
    '┌─┐│▒▒▒│┌─┐│█││▒│▒││█│┌─┐│▒▒▒▒│┌─┐│▒▒││█││█│┌─┐│▒▒│┌─┐███│░░│┌─┐│░░│',
    '│█││░░░││█││█││▒│▒││█││█││▒▒▒▒││█││▒▒││█││█││█││▒▒││█│███│░░││█││░░│',
    '│█│└───┘│█││█│└─┴─┘└█┘│█│└────┘│█│└──┘└█┘└█┘│█│└──┘│█└──┘└──┘│█┘└──┘',
    // ── ground ────────────────────────────────────────
    '▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀',
];

// deterministic lit-window rule — same window stays lit all session (no flicker)
const LIT_WINDOW = (r, c) => ((c * 7 + r * 13) % 5 < 2);
let cityPulse = 0; // brief warm lift on beats (decays fast)

function drawCity(t) {
    const W = window.innerWidth, H = window.innerHeight;
    const fontSize = 9;
    const lineH = fontSize * 1.15;
    const charW = fontSize * 0.6;
    const baseY = H - 2; // city sits at the very bottom

    ctx.font = `${fontSize}px ui-monospace, monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';

    const cityLight = skyState.cityLight; // 0.15 (new) .. 1.0 (full)

    for (let r = CITY.length - 1; r >= 0; r--) {
        const row = CITY[r];
        const xStart = Math.max(0, (W - row.length * charW) / 2); // center horizontally

        for (let c = 0; c < row.length; c++) {
            const ch = row[c];
            if (ch === ' ') continue;

            const x = xStart + c * charW;
            const y = baseY - (CITY.length - r - 1) * lineH;

            // brightness tiers by character class:
            //   █ │ ─ ┌ ┐ └ ▀ etc → structure/silhouette, stays dark
            //   ░▒ → window cells, warm up with the phase + music
            let glow = 0;
            if ('░▒'.includes(ch)) {
                glow = LIT_WINDOW(r, c) ? 0.35 + cityLight * 0.5 : 0.12;
            } else if (ch === '█') {
                glow = 0.14 + cityLight * 0.12; // solid tower body — subtle fill
            } else {
                glow = 0.08 + cityLight * 0.1;  // outlines/antennas — faintest ink
            }

            if (glow > 0.55) {
                // lit window: warm gold, gentle glow only on the brightest ones
                ctx.fillStyle = lerpHex('#908caa', '#f6c177', Math.min(1, (glow - 0.55) * 2.2));
                if (glow > 0.7) { ctx.shadowColor = '#f6c177'; ctx.shadowBlur = 4; }
            } else {
                ctx.fillStyle = lerpHex('#38344e', '#6e6a86', cityLight * 0.5);
                ctx.shadowBlur = 0;
            }

            ctx.globalAlpha = Math.min(1, 0.5 + glow * 0.5);
            ctx.fillText(ch, x, y);
        }
    }

    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;

    // decay beat pulse
    cityPulse *= 0.92;
}

// ═════════ main sky loop ═════════
const SKY_DEBUG = false; // flip to true for a heartbeat log every ~2s
let skyLoopFrame = 0;
function skyLoop(t) {
    const W = window.innerWidth, H = window.innerHeight;

    if (SKY_DEBUG && ++skyLoopFrame % 120 === 0) {
        console.log(`[spotifivi-render] sky loop active | moonIdx: ${moonIdx} | audioLevel: ${audioLevel.toFixed(3)} | stars: ${stars.length}`);
    }

    // lerp background colors toward current phase target
    const target = MOON_PHASES[moonIdx];
    document.body.style.background = `radial-gradient(120% 90% at 50% 0%, ${lerpHex(skyState.top, target.top, 0.04)} 0%, ${lerpHex(skyState.bot, target.bot, 0.04)} 60%) fixed, var(--base)`;
    skyState.starAlpha += (target.starAlpha - skyState.starAlpha) * 0.04;
    skyState.cityLight += (target.cityLight - skyState.cityLight) * 0.04;

    ctx.clearRect(0, 0, W, H);
    ctx.textAlign = 'center';

    // gentle warm wash on strong onsets — soft, not a strobe
    if (beatFlash > 0.02) {
        ctx.globalAlpha = beatFlash * 0.06;
        ctx.fillStyle = '#eb6f92';
        ctx.fillRect(0, 0, W, H);
        beatFlash *= 0.92;
    }

    // stars: music energy makes them drift downward faster — calm, continuous motion
    const energyDrift = audioLevel * 0.3;
    for (const s of stars) {
        s.x += s.vx * (1 + audioLevel);
        // slow baseline fall, sped up by music; wrap back to the top when leaving the bottom
        s.vy = 0.08 + energyDrift;
        s.y += s.vy;

        if (s.x < -4) s.x = W + 4;
        if (s.y > H + 4) { s.y = -4; s.x = Math.random() * W; }

        // slow sinus twinkle (~4-8s per cycle), no frame-level randomness
        const tw = 0.35 + 0.25 * Math.sin(t / 1600 * s.speed + s.phase);
        ctx.globalAlpha = Math.min(1, tw * skyState.starAlpha);
        // full-moon fire mode: gold tint decided per star at spawn (see applyMoon)
        ctx.fillStyle = s.tint || s.color;
        ctx.font = (s.size + audioLevel * 3) + 'px ui-monospace, monospace';
        ctx.fillText(s.ch, s.x, s.y);
    }

    // ambient sparkles
    if (t > nextSparkleAt && sparkles.length < 5 && moonIdx !== 4) {
        spawnSparkle();
        nextSparkleAt = t + 2000 + Math.random() * 4000;
    }
    for (let i = sparkles.length - 1; i >= 0; i--) {
        const sp = sparkles[i];
        const age = t - sp.born;
        if (age < 0) continue;
        if (age > sp.life) { sparkles.splice(i, 1); continue; }
        const half = sp.life / 2;
        const a = age < half ? age / half : 1 - (age - half) / half;
        ctx.globalAlpha = a * 0.55;
        ctx.fillStyle = sp.color;
        ctx.font = '13px ui-monospace, monospace';
        ctx.fillText('✧', sp.x, sp.y);
    }

    // full moon: embers rise from the city — bonfire vibes 🔥
    if (moonIdx === 4) {
        const rate = Math.max(200, 900 - audioLevel * 1600); // louder music → more embers
        if (t > nextEmberAt && embers.length < 70) {
            spawnEmber();
            if (audioLevel > 0.5) { spawnEmber(); spawnEmber(); }
            nextEmberAt = t + rate;
        }
    }
    for (let i = embers.length - 1; i >= 0; i--) {
        const e = embers[i];
        const age = t - e.born;
        if (age > e.life || e.y < -10) { embers.splice(i, 1); continue; }
        e.x += e.vx + Math.sin(t / 500 + i) * 0.3;
        e.y += e.vy - audioLevel * 0.6; // music pushes them up faster
        const lifeT = age / e.life;
        ctx.globalAlpha = (lifeT < 0.15 ? lifeT / 0.15 : 1 - (lifeT - 0.15) / 0.85) * (0.7 + audioLevel * 0.3);
        ctx.fillStyle = e.color;
        ctx.shadowColor = e.color;
        ctx.shadowBlur = 6;
        ctx.font = e.size + 'px ui-monospace, monospace';
        ctx.fillText(e.ch, e.x, e.y);
    }
    ctx.shadowBlur = 0;

    // city on the bottom — reacts to phase + music
    drawCity(t);
    if (beatFlash > 0.8) cityPulse = Math.min(1, cityPulse + 0.35); // only strong beats nudge the city

    ctx.globalAlpha = 1;
    requestAnimationFrame(skyLoop);
}
requestAnimationFrame(skyLoop);

// ═════════ shooting stars — rare streaks; FULL MOON = streak party (still elegant) ═════════
const shoot = document.getElementById('shooting');
const sctx = shoot.getContext('2d');
resizeCanvas(shoot);

const streaks = [];
let nextStreakAt = performance.now() + 6000;

function spawnStreak(fast) {
    const speed = fast ? (3.5 + Math.random() * 2) : (2.2 + Math.random() * 1.6);
    streaks.push({
        x: window.innerWidth * (0.45 + Math.random() * 0.5),
        y: window.innerHeight * (0.05 + Math.random() * 0.3),
        vx: -speed,
        vy: speed * (0.45 + Math.random() * 0.25),
        len: 70 + Math.random() * 60,
        born: performance.now(),
        life: 1300 + Math.random() * 600,
        color: fast ? ['#f6c177', '#eb6f92', '#e0def4'][Math.floor(Math.random() * 3)]
                    : (Math.random() < 0.5 ? '#e0def4' : '#9ccfd8')
    });
}

function speedNorm(s) { return Math.hypot(s.vx, s.vy) || 1; }

function shootLoop(t) {
    sctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    const fire = moonIdx === 4;
    if (t > nextStreakAt && streaks.length < (fire ? 5 : 2)) {
        spawnStreak(fire && Math.random() < 0.6);
        nextStreakAt = t + (fire ? (1800 + Math.random() * 2600) : (9000 + Math.random() * 14000));
    }

    for (let i = streaks.length - 1; i >= 0; i--) {
        const s = streaks[i];
        const age = t - s.born;
        if (age > s.life) { streaks.splice(i, 1); continue; }
        s.x += s.vx;
        s.y += s.vy;

        const a = age < 250 ? age / 250 : 1 - Math.max(0, (age - s.life * 0.6) / (s.life * 0.4));
        const tailX = s.x - s.vx * (s.len / speedNorm(s));
        const tailY = s.y - s.vy * (s.len / speedNorm(s));

        const grad = sctx.createLinearGradient(s.x, s.y, tailX, tailY);
        grad.addColorStop(0, s.color);
        grad.addColorStop(1, 'rgba(25, 23, 36, 0)');

        sctx.globalAlpha = a * 0.8;
        sctx.strokeStyle = grad;
        sctx.lineWidth = 1.6;
        sctx.lineCap = 'round';
        sctx.beginPath();
        sctx.moveTo(s.x, s.y);
        sctx.lineTo(tailX, tailY);
        sctx.stroke();

        sctx.globalAlpha = a;
        sctx.fillStyle = s.color;
        sctx.font = '10px ui-monospace, monospace';
        sctx.fillText('✦', s.x, s.y + 3);
    }

    sctx.globalAlpha = 1;
    requestAnimationFrame(shootLoop);
}
requestAnimationFrame(shootLoop);

// ═════════ uptime clock ═════════
function tickUptime() {
    const totalSec = Math.floor((Date.now() - BOOT_TIME) / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const mmss = m + ':' + String(s).padStart(2, '0');
    document.getElementById('uptimeClock').textContent = h > 0 ? h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') : mmss;
}

// ═════════ title easter egg — double-click the spotifivi name ═════════
let sparkleFound = false;
document.getElementById('titleName').addEventListener('dblclick', (e) => {
    const el = e.currentTarget;
    el.classList.toggle('sparkled');
    if (el.classList.contains('sparkled')) {
        document.body.classList.add('wobble');
        setTimeout(() => document.body.classList.remove('wobble'), 1100);
        const r = el.getBoundingClientRect();
        sparkleBurst(r.left + r.width / 2, r.top + r.height / 2, 8);
        if (!sparkleFound) {
            sparkleFound = true;
            setTimeout(() => toast('you found the stardust ✦ spotifivi approves', 3000), 500);
        }
    }
});

// ————— boot —————
document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('button.key').forEach(btn => {
        btn.addEventListener('click', () => sendCommand(btn.dataset.cmd));
    });
    document.getElementById('btnMin').addEventListener('click', () => ipcRenderer.invoke('window-minimize'));
    document.getElementById('btnClose').addEventListener('click', () => ipcRenderer.invoke('window-close'));

    // seek bar — click to jump; convert pixel fraction into track seconds
    const progressPre = document.getElementById('progressPre');
    progressPre.addEventListener('click', (e) => {
        if (!currentTrack || !currentTrack.durationMs) return;
        const rect = progressPre.getBoundingClientRect();
        const fraction = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const targetMs = fraction * currentTrack.durationMs;

        logCmd(`$ playerctl position ${Math.round(targetMs)}`);
        ipcRenderer.invoke('spotify-seek', targetMs).then(ok => {
            finishLog(ok, ok ? '' : 'seek failed');
            if (ok) {
                localProgressMs = targetMs;
                renderProgress(localProgressMs, currentTrack.durationMs);
            }
        });
    });

    setupKeyboardShortcuts();
    refreshData();
    refreshTimer = setInterval(refreshData, 3000);
    setInterval(tickProgress, 1000);
    setInterval(tickVisualizer, 250);
    setInterval(tickUptime, 1000);

    setTimeout(() => toast('welcome to the night sky ✦ press m for moon mood', 3200), 900);
});

async function refreshData() {
    try {
        const info = await ipcRenderer.invoke('spotify-status');
        updateUI(info);
        currentTrack = info;
        localProgressMs = info.progressMs || 0;

        if (info.name !== 'Unknown Track' && info.name !== lastNotifiedName) {
            lastNotifiedName = info.name;
            ipcRenderer.invoke('show-notification', 'Now Playing', `${info.name} — ${info.artist}`);
        }
        setStatus(info.status === 'Playing' ? 'playing' : info.status === 'Paused' ? 'paused' : 'idle');
    } catch (error) {
        console.error('Error refreshing data:', error);
        setStatus('error: ' + error.message);
    }
}

function updateUI(t) {
    document.getElementById('trackName').textContent = t.name;
    document.getElementById('artistName').textContent = t.artist;
    document.getElementById('albumName').textContent = t.album || '\u00a0';
    document.getElementById('playerName').textContent = t.player || '?';

    const vinyl = document.getElementById('vinyl');
    vinyl.classList.toggle('playing', t.status === 'Playing');
    renderProgress(t.progressMs || 0, t.durationMs || 0);

    if (t.volume !== null && t.volume !== undefined) {
        renderVolume(t.volume);
    } else {
        document.getElementById('volumeMeter').textContent = 'vol ......... ---%';
    }
}

// ————— ascii progress bar + split clocks —————
function bar(filled, total, width) {
    const w = width || 24;
    const n = total > 0 ? Math.round((filled / total) * w) : 0;
    return '[' + '#'.repeat(Math.max(0, Math.min(w, n))).padEnd(w, '-') + ']';
}

function fmtClock(ms) {
    if (!ms || isNaN(ms)) return '0:00';
    const s = Math.floor(ms / 1000);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function renderProgress(ms, totalMs) {
    document.getElementById('progressPre').textContent = bar(ms, totalMs);
    document.getElementById('timeElapsed').textContent = fmtClock(ms);
    const remaining = totalMs > ms ? totalMs - ms : 0;
    document.getElementById('timeRemaining').textContent = '-' + fmtClock(remaining);
}

function tickProgress() {
    if (!currentTrack || currentTrack.status !== 'Playing' || !currentTrack.durationMs) return;
    localProgressMs += 1000;
    renderProgress(localProgressMs, currentTrack.durationMs);
}

// ————— ascii volume bar —————
function renderVolume(pct) {
    const w = 10;
    const n = Math.round((pct / 100) * w);
    document.getElementById('volumeMeter').textContent =
        'vol ' + '#'.repeat(n).padEnd(w, '.') + ' ' + String(Math.round(pct)).padStart(3) + '%';
}

// ————— calm visualizer while playing —————
const VIZ_CHARS = ['▁', '▂', '▃', '▅', '▇', '▅', '▃', '▂'];
function tickVisualizer() {
    const el = document.getElementById('visualizer');
    if (!currentTrack || currentTrack.status !== 'Playing') {
        el.textContent = '─'.repeat(el.textContent.length || 9);
        return;
    }
    vizFrame++;
    let s = '';
    for (let i = 0; i < 12; i++) {
        s += VIZ_CHARS[(vizFrame + i * 3) % VIZ_CHARS.length];
    }
    el.textContent = s;
}

// ————— commands —————
let pendingLog = null;

function logCmd(text) {
    const el = document.getElementById('log');
    const div = document.createElement('div');
    div.className = 'cmd';
    div.textContent = text;
    el.appendChild(div);
    while (el.children.length > 50) el.removeChild(el.firstChild);
    el.scrollTop = el.scrollHeight;
    pendingLog = div;
}

function finishLog(ok, msg) {
    if (!pendingLog) return;
    pendingLog.className += ok ? ' ok' : ' err';
    if (!ok && msg) pendingLog.textContent += ': ' + msg;
    pendingLog = null;
}

async function sendCommand(command) {
    logCmd('$ playerctl ' + command);
    try {
        const ok = await ipcRenderer.invoke('spotify-command', command);
        finishLog(ok);
        if (ok) setTimeout(refreshData, 400);
    } catch (err) {
        finishLog(false, err.message);
    }
}

function setStatus(msg) {
    document.getElementById('statusMessage').textContent = msg;
}

// ————— keyboard shortcuts —————
function setupKeyboardShortcuts() {
    document.addEventListener('keydown', (event) => {
        if (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA') return;
        switch (event.key) {
            case 'p': sendCommand('play-pause'); break;
            case 'n': sendCommand('next'); break;
            case 'b': sendCommand('previous'); break;
            case '+': case '=': sendCommand('volume-up'); break;
            case '-': sendCommand('volume-down'); break;
            case 'r': refreshData(); break;
            case 'm': cycleMoon(); break;
            case 'q': ipcRenderer.invoke('window-close'); break;
        }
    });
}