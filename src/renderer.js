const { ipcRenderer } = require('electron');

// ═════════ Distant horizon skyline — sourced ASCII art, alt.ascii-art archive via asciiart.eu
// (Manish Gupta, 1994, "City Skyline", 77 wide; mirrored unchanged, credit retained per archive).
// Real line-drawn architecture: spires, window grids, rooftop detail. Reads as a city because it IS one.
const SKYLINE_ART = String.raw`
                                                                    ||
         *           +                 ___+                         ||
      ___|+__   _____|               /! # !                   ______||______
     | ''''' |\|     |\             !;! # !   ----------      \= = = = = = /
_________''''' | \  /|\|,\          !;! # !_/|"'"'"'"'"'|      \-_-_-_-_-_/
.........|\''' |-.\/ !:\,,\         !;! /|%/"|"'"'"'"'"'|         \|  |/
.........| \'' |-..\ |":|,|         !;!|%||""|"'"'"'"'"'|          |o |
.........|O \' |-.._|!:"!,|         !;!|%||""|"'"'"'"'"'|          |  |
.........|\O \ |-.._||":|,/         \;!|%/|""|"'"'"'"'"'!________  | o|
.........|O\O| |-.._|!:"|/           \!||.|""|"'"/|: !! :: !! :: | |  |
.........|\O\|_|-.._||" /             \||.|""|"'/:|: !! :: !! :: | |o |
.........|O\O|.\-.._|!:/               \|.|""|"/::|: !! :: !! :: | |  |
.........|\O\|:.\.._||/                 \ |""|/:::|: !! :: !! :: | | o|
.........|O\O|.:.| //                    \|""|::::|: !! :: !! :: | |  |
.........|\O\|:.:|//                      \\|::::|: !! :: !! :: |__________
.........|O\O|.://                         \\|::::|: !! :: !! :: |O O O O O
.........|\O\| //                           \\::::|: !! :: !! :: | o o o o o
.........|O:O|//                             \\:::|: !! :: !! :: |O O O O O
.........|: //                                \\::|: !! :: !! :: | o o o o o
.........| //                                  \\:|: !! :: !! :: |O O O O O
_________|//                                    \\|______________|_o_o_o_o_o
===========                                      \==========================
`;

let refreshTimer;
let currentTrack = null;
let lastNotifiedName = null;
let localProgressMs = 0;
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
// Every phase is its own little world: a sky gradient, a star palette (glyphs + colors), a wash
// color for the onset flash, and an `fx` descriptor that flips one distinct behavior on/off.
// fx flags: quiet (void — no waves, muted wash) · rise (stars drift UP) · double (always two
// wave fronts per beat) · shower (ambient sparkles rain constantly) · sway (slow lateral drift,
// ember-snow feel) · pulse (whole sky throbs with bassPush instead of sweeping waves) ·
// rain (dense fast meteor trickle) · fast (hot streak palette + long tails). Full moon keeps
// fireworks/rave — those stay keyed on moonIdx === 4 directly.
const MOON_PHASES = [
    // 🌑 THE VOID — lights out. Sparse grey stars barely crawl; beats whisper, they don't flash.
    ['🌑', 'new moon',        { top: '#050409', bot: '#0a0812', starAlpha: 2.5, cityLight: 0.12, tint: null,
        wash: '#6e6a86', mood: 'the void holds its breath',
        glyphs: ['+', '·'], stars: ['#6e6a86', '#908caa'], fx: { quiet: true } }],
    // 🌒 FIRST LIGHT — teal dawn. The sky turns over and the stars start RISING instead of falling.
    ['🌒', 'waxing crescent', { top: '#0b1420', bot: '#0f1a26', starAlpha: 2.0, cityLight: 0.3,  tint: '#9ccfd8',
        wash: '#9ccfd8', mood: 'first light on the horizon',
        glyphs: ['✧', '+'], stars: ['#9ccfd8', '#e0def4'], fx: { rise: true } }],
    // 🌗→🌓 STORM FRONT — foam palette; every beat fires a double flash front from both sides.
    ['🌓', 'first quarter',   { top: '#101a26', bot: '#152030', starAlpha: 1.6, cityLight: 0.45, tint: '#9ccfd8',
        wash: '#9ccfd8', mood: 'storm front rolling in',
        glyphs: ['＊', '✶'], stars: ['#9ccfd8', '#c4a7e7'], fx: { double: true } }],
    // 🌔 GLOW — iris spill. Gibbous light shakes loose a constant gentle sparkle shower.
    ['🌔', 'waxing gibbous',  { top: '#181230', bot: '#1e1838', starAlpha: 1.3, cityLight: 0.6,  tint: '#c4a7e7',
        wash: '#c4a7e7', mood: 'light spills over the rooftops',
        glyphs: ['✦', '✧'], stars: ['#c4a7e7', '#ebbcba'], fx: { shower: true } }],
    // 🌕 FULL MOON — 🔥 fireworks + rave (unchanged; keyed on moonIdx === 4).
    ['🌕', 'FULL MOON',       { top: '#1f1840', bot: '#251d45', starAlpha: 0.9, cityLight: 1.0,  tint: '#f6c177',
        wash: '#f6c177', mood: 'the sky catches fire', fast: true,
        glyphs: ['✦', '＊'], stars: ['#c4a7e7', '#ebbcba', '#9ccfd8', '#e0def4'], fx: {} }],
    // 🌖 EMBER SNOW — gold flakes. Stars sway sideways as they sink, warm ash over the city.
    ['🌖', 'waning gibbous',  { top: '#1c1428', bot: '#211a2e', starAlpha: 1.4, cityLight: 0.55, tint: '#f6c177',
        wash: '#ebbcba', mood: 'ember snow over the city',
        glyphs: ['✧', '·'], stars: ['#f6c177', '#ebbcba'], fx: { sway: true } }],
    // 🌗 HEARTBEAT — rose pulse. No sweep waves: the WHOLE sky surges with each kick, then eases.
    ['🌗', 'last quarter',    { top: '#1a1024', bot: '#20152c', starAlpha: 1.7, cityLight: 0.4,  tint: '#eb6f92',
        wash: '#eb6f92', mood: 'the sky has a heartbeat',
        glyphs: ['✶', '+'], stars: ['#eb6f92', '#ebbcba'], fx: { pulse: true } }],
    // 🌘 NEON RAIN — dense fast meteors on a wet-street night. The default, but make it pour.
    ['🌘', 'waning crescent', { top: '#100e1e', bot: '#151322', starAlpha: 2.1, cityLight: 0.25, tint: null,
        wash: '#9ccfd8', mood: 'neon rain on a quiet street', fast: true,
        glyphs: ['+', '✧'], stars: ['#9ccfd8', '#e0def4'], fx: { rain: true } }],
];
let moonIdx = 7; // 🌘 matches the HTML default

// phases are triples [glyph, label, palette]; pull the palette object out for direct property reads.
const phasePal = (i) => MOON_PHASES[i][2];

// smoothly-interpolated sky state (lerps toward the current phase's target)
const skyState = { top: phasePal(7).top, bot: phasePal(7).bot, starAlpha: phasePal(7).starAlpha, cityLight: phasePal(7).cityLight };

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
    readout.textContent = `☾ ${label} — ${phasePal(moonIdx).mood || 'sky shifted'}`;
    readout.classList.add('show');
    clearTimeout(applyMoon._t);
    if (animate !== false) applyMoon._t = setTimeout(() => readout.classList.remove('show'), 2400);

    document.body.classList.toggle('fire', moonIdx === 4); // 🌕 fire mode

    // one CSS hook per phase so the chrome (readout, eq bars) can tint to match its sky
    document.body.className = document.body.className.replace(/phase-\w+/g, '').trim();
    document.body.classList.add('phase-' + moonIdx);

    setSkyGradient(phasePal(moonIdx)); // one repaint per phase switch, CSS-transitioned (~1s) for smoothness
    retintStars(); // stable per-star tint change — one smooth-ish shift, no frame flicker
}

// paint the body gradient for a given phase; body has `transition: background 1s` so phase shifts glide
function setSkyGradient(phase) {
    document.body.style.background =
        `radial-gradient(120% 90% at 50% 0%, ${phase.top} 0%, ${phase.bot} 60%) fixed, var(--base)`;
}

function cycleMoon() { applyMoon((moonIdx + 1) % MOON_PHASES.length); }

// ═════════ audio reactivity — 'audio-level' events from the main-process pipewire tap (~45/s) ═════════
// Design rule: NOTHING in the visuals runs on a hardcoded timer. Every visual quantity is driven by
// the incoming level stream, integrated against real frame deltas (dt), so the sky breathes 1:1 with
// the music — no fixed "animation timings" anywhere. The only constants are physical ones (velocities,
// friction) and one adaptive onset-detector window that tracks whatever BPM the track actually has.
let audioLevel = 0;        // smoothed 0..1 (the visual "loudness" input)
let bassPush = 0;          // fast-decaying kick impulse: level minus its own slow mean → transients only
let lastLevelRaw = 0;

// detection sensitivity — cycles with '[' and ']': how far a transient must rise above the
// adaptive mean to count as a beat. Lower threshold = more beats detected (louder/hotter audio).
const SENSITIVITY_STEPS = [1.0, 1.15, 1.3, 1.5, 1.8]; // × the running mean
let sensIdx = 2;           // start at 1.3× — hot DAC output needs a lower bar than the old 1.4
function cycleSensitivity(dir) {
    sensIdx = (sensIdx + dir + SENSITIVITY_STEPS.length) % SENSITIVITY_STEPS.length;
    toast('beat sensitivity ×' + SENSITIVITY_STEPS[sensIdx].toFixed(2), 1500);
}

// adaptive onset detection — window length follows the music's own rhythm, never a fixed ms gap
const onset = { hist: [], mean: 0.15, prevAbove: false, lastAt: 0 };
let lastOnset = 0;      // timestamp of most recent detected beat (drives punch envelopes)
let lastBeatStrength = 0; // strength of that hit (0..1), for scaling the visual response
let raveBeatFlag = false; // one-shot: "a beat happened since the last render frame" for full-moon rave bursts

ipcRenderer.on('audio-level', (e, level) => {
    // slow reference mean (~2s window at ~45 events/s) — adapts to quiet/loud tracks on its own
    onset.mean += (level - onset.mean) * 0.012;

    // Transient detector: how far this frame jumps above the recent local average in one step.
    // Works regardless of absolute loudness — a kick is ALWAYS a jump, even on hot/clipping output.
    const delta = level - onset.prevLevel;
    onset.prevLevel = level;
    const rising = delta > Math.max(0.045, onset.mean * 0.18) / SENSITIVITY_STEPS[sensIdx];
    if (rising && !onset.prevAbove) {
        const now = performance.now();
        // refractory = 180ms (faster than any danceable beat), not a fixed beat cadence
        if (now - onset.lastAt > 180) {
            onset.lastAt = now;
            lastOnset = now;                       // punch envelope reference for EQ/stars/city
            lastBeatStrength = Math.min(1, delta * 6 + level * 0.4); // sharper jump → bigger punch
            raveBeatFlag = true;                  // one-shot latch consumed by the full-moon rave block
            bassPush = Math.min(1, bassPush + 0.6);
            const pal = phasePal(moonIdx);         // palette of the current moon
            const n = 2 + Math.round(level * 8); // gentle trickle on the beat — no random confetti spill
            for (let i = 0; i < n && streaks.length < 14; i++) spawnStreak(pal.fast || pal.fx?.rain, level);
            flickerCityWindows(level);             // city windows dance on the beat — state flips happen HERE only
            if (!pal.fx?.quiet && !pal.fx?.pulse) startBeatWave(now); // flash waves on every beat (void silent, heartbeat uses whole-sky throb instead)
        }
    }
    onset.prevAbove = rising;

    onset.hist.push(level);
    if (onset.hist.length > 8) onset.hist.shift();
    audioLevel += (level - audioLevel) * 0.25; // gentle smoothing — follow the music, don't lag behind
    lastLevelRaw = level;
    updateDropPulse(level, 22);                 // sustained-loudness glow for drops (called at event rate)
    pushVizLevel(level, performance.now());     // feed the strip-chart meter real history
});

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
// glyphs that actually READ at small sizes — '·' and '.' were subpixel smudges, invisible on dark skies
const STAR_CHARS = ['✦', '✧', '＊', '+', '✶'];

// fixed stars — each owns a real velocity vector; the music is a FORCE that accelerates them and
// physics (friction) brings them back down. No per-frame teleporting, no hardcoded animation clocks:
// positions are integrated from velocity × dt, so motion stays smooth at any frame rate.
const stars = [];
for (let i = 0; i < 80; i++) {
    stars.push({
        x: Math.random() * window.innerWidth,
        y: Math.random() * window.innerHeight,
        vx: -0.02 - Math.random() * 0.04, // base drift px/ms (leftward)
        vyBase: 0.03 + Math.random() * 0.05, // base fall speed px/ms — calm trickle even in silence
        vyMusic: 0, // EXTRA downward velocity the music adds; decays back to 0 between beats
        ch: STAR_CHARS[Math.floor(Math.random() * STAR_CHARS.length)],
        color: SKY_COLORS[Math.floor(Math.random() * SKY_COLORS.length)],
        tint: null, // decided at spawn (gold only on full moon) — never re-rolled per frame
        phase: Math.random() * Math.PI * 2,
        speed: 0.3 + Math.random() * 0.5,
        size: 10 + Math.random() * 6, // larger stars = more visible
        breathPhase: Math.random() * Math.PI * 2,
        breathRate: 0.5 + Math.random() * 1.2,
        presence: 1,
        lit: 0
    });
}

// cached font strings per size (avoid string concatenation in draw loop).
// identity mapping: index == pixel size, so the draw loop can index by bucket directly.
const starFonts = Array.from({ length: 31 }, (_, i) => `${i}px ui-monospace, monospace`);
retintStars();

// decide star tints for the current moon phase — full moon turns a third gold, the rest stay rose-pine.
// called on load and on every 'm' press; stars keep their tint until the next phase change (no flicker).
function retintStars() {
    const [glyph, label, pal] = MOON_PHASES[moonIdx];
    const tint = pal.tint;
    for (const s of stars) {
        // phase switch re-rolls glyph + color once (not per frame): each moon paints its own sky.
        s.ch = pal.glyphs[Math.floor(Math.random() * pal.glyphs.length)];
        s.color = pal.stars[Math.floor(Math.random() * pal.stars.length)];
        s.tint = (tint && Math.random() < 0.35) ? tint : null;
    }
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

// ═════════ beat wave — stars IGNITE in rhythm ═════════
// Every detected onset launches a horizontal flash wave across the sky. Stars whose x-position is
// inside the wavefront get lit (presence + brightness surge), so the flash travels with the beat
// instead of everyone blinking at once. The wave moves on real dt; ignition is additive and smooth,
// so even overlapping beats stay graceful — never a strobe.
const beatWaves = []; // { x, dir, strength } — vertical front sweeping across the viewport

function startBeatWave(now) {
    const W = window.innerWidth;
    const strength = Math.min(1, 0.35 + audioLevel * 0.65); // louder hit → stronger ignition
    beatWaves.push({ x: -20, dir: 1, strength });           // sweep left → right
    if (Math.random() < 0.4 || phasePal(moonIdx).fx?.double) { // storm-front phase ALWAYS fires both sides
        beatWaves.push({ x: W + 20, dir: -1, strength: strength * 0.8 });
    }
}

// drop pulse — sustained-loudness glow that rides through drops/loud sections. Delta detection only
// catches sharp transients; during a steady drop there are no jumps, so the sky would go dead for
// seconds. This tracks energy ABOVE the slow mean and glows while it stays high: re-triggered
// (not once-per-second), decays smoothly when the passage ends, never strobes.
let dropGlow = 0; // 0..1 current sustained-loudness energy

function updateDropPulse(level, dt) {
    const above = Math.max(0, level - onset.mean);       // how far above the ~2s average we are
    // soft-knee curve instead of a linear clamp: gentle rise at first, saturating gradually — no binary ON/OFF
    const target = 1 - Math.exp(-above * 4.5);
    // slow attack (~450ms) so single-frame level spikes can't snap it fully on ("randomly ON"),
    // very slow release (~2s) so it drifts out gently when the loud passage ends
    const rate = target > dropGlow ? dt / 450 : dt / 2000;
    dropGlow += (target - dropGlow) * Math.min(1, rate);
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

// full-moon "fire" — literal fireworks over the city, not a bonfire. Rockets launch from behind
// the skyline on hard kicks, climb fast, then burst into sparks that decelerate, fall under gravity,
// flicker out and die. Between bursts there is nothing in the sky: no continuous emission, no blobs.
const rockets = [];
const sparks = [];
let nextFireworkAt = 0;

function spawnRocket(fromX) {
    const W = window.innerWidth, H = window.innerHeight;
    rockets.push({
        x: fromX !== undefined ? fromX : W * (0.12 + Math.random() * 0.76),
        y: H - 8,                                    // launch point behind the roofline
        vy: -(9 + Math.random() * 3.5),            // climb speed px/frame — fast so the burst lands high on a short fuse
        vx: (Math.random() - 0.5) * 1.1,            // slight drift
        born: performance.now(),
        // short fuse: the burst must LAND near the kick that launched it. Rockets climb ~6px/frame,
        // so ~250-450ms puts the pop at a sensible height while still feeling beat-locked (the old
        // 650-1400ms fuse made shells detonate 1-3 beats after their trigger).
        fuse: 250 + Math.random() * 200,            // ms until it bursts mid-flight
        color: ['#f6c177', '#eb6f92', '#ebbcba'][Math.floor(Math.random() * 3)],
        size: 8 + Math.random() * 4
    });
}

// The burst is a FIRE plume, not a decorative shell: sparks spray up-and-out in a cone (like a
// bonfire throwing embers), each one decelerating, arcing under gravity and cooling gold → orange
// → dull ember-red as its life runs out. That temperature shift is what reads as "flame".
// After the main burst there's a crackle phase — the shell keeps spitting small sparks for ~500ms,
// so it sputters and hangs like real fire instead of popping out and dying instantly.
const crackles = []; // { x, y, until } — active bursts still throwing sparks

function burstFirework(x, y) {
    const count = 26 + Math.floor(Math.random() * 12);   // tighter shell — full but cheap to render
    for (let i = 0; i < count && sparks.length < 350; i++) {
        // upward fan: mostly straight up, spread ±~55° with jitter → plume shape that rises first
        const ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.9;
        const sp = 2.4 + Math.random() * 4.4;            // varied speeds → soft-edged flame cone
        sparks.push({
            x, y,
            vx: Math.cos(ang) * sp * (0.7 + Math.random() * 0.6),
            vy: Math.sin(ang) * sp,                      // negative = upward launch
            born: performance.now(),
            life: 1500 + Math.random() * 1700,          // long lives — sparks hang and drift like fire
            size: 6 + Math.random() * 4,
            ch: ['✦', '＊', '·', '˖'][Math.floor(Math.random() * 4)],
            seed: Math.random() * 100                    // per-spark twinkle phase — flicker, not strobe
        });
    }
    crackles.push({ x, y, until: performance.now() + 550 }); // fire keeps sputtering after the pop
}

// spark color by remaining life fraction — precomputed strings (no per-frame concat in the hot loop)
const EMBER_HOT = '#f6c177';   // freshly burst, white-hot gold
const EMBER_MID = '#ff9e64';   // cooling to orange
const EMBER_DEAD = '#eb6f92';  // dying embers — rose-red fade-out
function emberColor(lifeT) {
    if (lifeT < 0.35) return EMBER_HOT;
    if (lifeT < 0.65) return EMBER_MID;
    return EMBER_DEAD;
}

// ═════════ ASCII city — procedurally generated skyline: varied towers, rooftop antennas/tanks,
// window grids. Each tower gets a random width/height; windows are seeded at init and flicker on beats.
// Two depth layers (distant small-drawn behind, foreground large-drawn in front) create the 3D horizon. ═════════
const CITY_HEIGHT_MAX = 14;

function generateCityGrid() {
    const cols = Math.max(80, Math.ceil(window.innerWidth / (9 * 0.6))); // ~80-120 columns typical
    const grid = Array.from({ length: CITY_HEIGHT_MAX }, () => new Array(cols).fill(null));

    // place towers left→right with gaps; each tower = trunk + roof + optional antenna/tank/spire
    let col = 2 + Math.floor(Math.random() * 6);
    while (col < cols - 8) {
        const w = 3 + Math.floor(Math.random() * 4);          // trunk width 3-6 chars
        const h = 4 + Math.floor(Math.random() * 10);         // height 4-13 rows
        if (col + w >= cols - 2) break;

        for (let r = 0; r < h && r < CITY_HEIGHT_MAX; r++) {
            const row = grid[CITY_HEIGHT_MAX - 1 - r];
            if (r === h - 1) { // base row — solid
                for (let c = col; c < col + w; c++) row[c] = '█';
            } else {
                row[col] = '│';                                // left wall
                row[col + w - 1] = '│';                       // right wall
                for (let c = col + 1; c < col + w - 1; c++) {
                    const p = Math.random();
                    row[c] = p < 0.45 ? '░' : p < 0.7 ? '▒' : ' '; // window cells ~65% density
                }
            }
        }

        // rooftop decor: antenna (~35%), water tank (~25%), spire (~15%) — independent rolls
        const topRow = grid[CITY_HEIGHT_MAX - h];
        if (topRow) {
            const mid = col + Math.floor(w / 2);
            if (Math.random() < 0.35 && CITY_HEIGHT_MAX > h + 1) {
                topRow[mid] = '│';                            // antenna stem
                if (CITY_HEIGHT_MAX > h + 2 && Math.random() < 0.5)
                    grid[CITY_HEIGHT_MAX - h - 2][mid] = '▼'; // beacon tip
            }
            if (Math.random() < 0.25 && w >= 4 && col + w + 1 < cols) {
                topRow[col + w] = '▓';                        // water tank to the side
            }
            if (Math.random() < 0.15 && CITY_HEIGHT_MAX > h + 3) {
                for (let r = h; r < Math.min(h + 3, CITY_HEIGHT_MAX); r++)
                    grid[CITY_HEIGHT_MAX - 1 - r][mid] = '▲'; // spire stack
            }
        }

        col += w + 2 + Math.floor(Math.random() * 4);         // gap 2-5 cols between towers
    }

    // ground line across the full width
    const ground = grid[CITY_HEIGHT_MAX - 1];
    for (let c = 0; c < cols; c++) if (!ground[c]) ground[c] = '▀';

    return grid.map(row => row.map(v => v || ' ').join(''));
}

const CITY_GRID = generateCityGrid();

// per-cell lit state — seeded ~55% on, then windows toggle probabilistically when a beat lands.
// No per-frame randomness: toggles happen only inside the onset handler at most ~5×/s.
let cityLit = Array.from({ length: CITY_HEIGHT_MAX }, () => []);
for (let r = 0; r < CITY_HEIGHT_MAX; r++) {
    for (let c = 0; c < Math.max(120, window.innerWidth); c++)
        cityLit[r][c] = Math.random() < 0.55;
}
let cityPulse = 0; // brief warm lift on beats (decays fast)

// called from the audio-level onset handler: flip a fraction of windows on strong hits
function flickerCityWindows(strength) {
    const flips = Math.floor(3 + strength * 12);
    for (let i = 0; i < flips; i++) {
        const r = Math.floor(Math.random() * CITY_HEIGHT_MAX);
        const c = Math.floor(Math.random() * cityLit[r].length);
        cityLit[r][c] = !cityLit[r][c];
    }
}

function drawCity(t, dt) {
    const W = window.innerWidth, H = window.innerHeight;
    const fontSize = 9;
    const lineH = fontSize * 1.15;
    const charW = fontSize * 0.6;
    const baseY = H - 2; // city sits at the very bottom

    ctx.font = `${fontSize}px ui-monospace, monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';

    const cityLight = skyState.cityLight; // 0.15 (new) .. 1.0 (full)
    const rave = moonIdx === 4;           // 🌕 full moon: windows strobe with bassPush
    const pulseLift = cityPulse * 0.12;   // beats give the whole skyline a brief warm lift — it breathes

    for (let r = CITY_GRID.length - 1; r >= 0; r--) {
        const row = CITY_GRID[r];
        const xStart = Math.max(0, (W - row.length * charW) / 2); // center horizontally

        for (let c = 0; c < row.length; c++) {
            const ch = row[c];
            if (ch === ' ') continue;

            const x = xStart + c * charW;
            const y = baseY - (CITY_GRID.length - r - 1) * lineH;

            // brightness tiers by character class:
            //   █ ▀ │ ▲ ┌ ┐ etc → structure/silhouette, stays dark
            //   ░▒ → window cells: state from cityLit (toggled on beats only), warmth from phase + music
            let glow = pulseLift; // beats give the whole skyline a brief warm lift — it breathes with drops
            if ('░▒'.includes(ch)) {
                const isLit = cityLit[r]?.[c] ?? false;
                glow += isLit ? 0.35 + cityLight * 0.5 : 0.12;
                if (rave && isLit) glow += bassPush * 0.35; // full moon: lit windows surge on the drop
            } else if (ch === '█') {
                glow += 0.14 + cityLight * 0.12; // solid tower body — subtle fill
            } else {
                glow += 0.08 + cityLight * 0.1;  // outlines/antennas — faintest ink
            }

            if (glow > 0.55) {
                // lit window: warm gold, gentle glow only on the brightest ones
                ctx.fillStyle = lerpHex('#908caa', '#f6c177', Math.min(1, (glow - 0.55) * 2.2));
                if (glow > 0.7) { ctx.shadowColor = rave ? '#eb6f92' : '#f6c177'; ctx.shadowBlur = rave ? 6 : 4; }
            } else {
                ctx.fillStyle = lerpHex('#38344e', '#6e6a86', cityLight * 0.5);
                ctx.shadowBlur = 0;
            }

            ctx.globalAlpha = 1.0; // full opacity — the foreground is meant to read as solid, not ghostly
            ctx.fillText(ch, x, y);
        }
    }

    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
}

// draw the web-sourced skyline as a distant, depth-cued layer: smaller glyphs, faint ink, sitting
// just BEHIND the foreground city so rooftops peek out. Brightness follows the moon phase; no
// per-frame randomness — it's a static print that merely breathes with the sky.
function drawDistantSkyline() {
    const W = window.innerWidth, H = window.innerHeight;
    const fontSize = 6; // smaller than the foreground's 9px → reads as far away
    const lineH = fontSize * 1.05;
    const charW = fontSize * 0.6;
    const rows = SKYLINE_ART.split('\n').filter(r => r.trim().length);
    
    // place it behind the foreground rooftops — baseY matches drawCity's bottom, slightly elevated
    const fgLineH = 9 * 1.15; // foreground line height from drawCity()
    const baseY = H - 2 - (CITY_HEIGHT_MAX * fgLineH * 0.3); // sits about 1/3 up the foreground towers

    ctx.font = `${fontSize}px ui-monospace, monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.shadowBlur = 0;
    ctx.fillStyle = lerpHex('#2a2740', '#4a4668', skyState.cityLight * 0.5);
    ctx.globalAlpha = 0.3 + skyState.cityLight * 0.2; // quieter so it's a subtle backdrop, not competing with foreground

    // tile the pattern: measure its natural width, repeat it edge-to-edge with a small gap
    const patternW = Math.max(...rows.map(r => r.length)) * charW;
    const gap = charW * 4; // tighter spacing — reads as continuous city, not floating islands
    const tiles = Math.ceil((W + gap) / (patternW + gap));
    for (let r = 0; r < rows.length; r++) {
        const y = baseY - (rows.length - r - 1) * lineH;
        for (let t = 0; t < tiles; t++) {
            const x = t * (patternW + gap);
            ctx.fillText(rows[r], x, y); // whole row in one call — cheap and flicker-free
        }
    }
    ctx.globalAlpha = 1;
}

// ═════════ main sky loop — dt-integrated, 60 FPS cap for smooth rendering ═════════
const SKY_DEBUG = false; // flip to true for a heartbeat log every ~2s
let skyLoopFrame = 0;
let lastFrameT = performance.now();
let lastRenderT = performance.now();

function skyLoop(t) {
    const W = window.innerWidth, H = window.innerHeight;
    const elapsed = t - lastRenderT;
    
    // 60 FPS frame limiter: skip render if less than ~16.7ms elapsed
    if (elapsed < 16.667) {
        requestAnimationFrame(skyLoop);
        return;
    }
    
    // dt in ms, clamped so a backgrounded/throttled tab can't teleport everything on wake-up
    const dt = Math.min(50, elapsed);
    lastFrameT = t;
    lastRenderT = t - (elapsed % 16.667); // align to 60 FPS grid
    const dtf = dt / 16.667; // frame-normalized factor: velocities are px-per-60fps-frame at baseline

    if (SKY_DEBUG && ++skyLoopFrame % 120 === 0) {
        console.log(`[spotifivi-render] sky loop | moon: ${moonIdx} | level: ${audioLevel.toFixed(3)} | bassPush: ${bassPush.toFixed(2)} | streaks: ${streaks.length}`);
    }

    // lerp background colors toward current phase target (time-constant lerp, frame-rate independent).
    // NOTE: no more per-frame `document.body.style.background` writes — assigning it every frame forced
    // a full-document repaint (all DOM text re-rasterized) and was the main source of judder. The sky
    // gradient now changes only when the moon phase actually switches (a ~1s CSS transition smooths it).
    const target = phasePal(moonIdx);
    skyState.starAlpha += (target.starAlpha - skyState.starAlpha) * Math.min(1, dt / 600);
    skyState.cityLight += (target.cityLight - skyState.cityLight) * Math.min(1, dt / 600);

    ctx.clearRect(0, 0, W, H);
    ctx.textAlign = 'center';

    // onset wash — driven by bassPush, decays exponentially against real time (not per-frame counts).
    // dropGlow keeps the sky warm THROUGH sustained loud passages — not just on sharp transients.
    const wash = Math.min(1, bassPush + dropGlow * 0.6);
    if (wash > 0.02) {
        ctx.globalAlpha = wash * 0.06;
        ctx.fillStyle = target.wash || '#eb6f92'; // each phase flashes in its own color
        ctx.fillRect(0, 0, W, H);
    }
    bassPush *= Math.exp(-dt / 350); // ~350ms time constant — physical, not hardcoded frames
    cityPulse *= Math.exp(-dt / 250); // city's warm lift decays alongside its own beat envelope

    // per-phase motion flags (read once per frame)
    const fx = target.fx || {};
    // 🌗 HEARTBEAT — instead of a sweep wave, the whole sky surges with each kick and eases out.
    // Same onset envelope shape as starPunch (shared latch), so it stays locked to real beats.
    const heartbeat = fx.pulse && lastOnset ? Math.exp(-Math.max(0, t - lastOnset) / 280) : 0;

    // ── ambient per-phase skies: constant gentle sparkle shower on the gibbous glow, heavier neon rain ──
    if (fx.shower && t > nextSparkleAt && sparkles.length < 6) {
        spawnSparkle();
        nextSparkleAt = t + 500 + Math.random() * 900; // denser than the calm-sky trickle, still ambient
    }
    if (fx.rain && t > nextAmbientAt && streaks.length < 12) {
        spawnStreak(true, 0.4); // fast palette, steady drizzle between beats
        nextAmbientAt = t + 500 + Math.random() * 600;
    }

    // ── beat wave: advance fronts, remove ones that left the viewport ──
    for (let i = beatWaves.length - 1; i >= 0; i--) {
        const wv = beatWaves[i];
        wv.x += 0.9 * dt * wv.dir; // ~900 px/s sweep — fast enough to read as ONE flash per beat
        // visible shimmer: a soft vertical gold column marks the front as it travels
        if (wv.strength > 0.2) {
            const g = ctx.createLinearGradient(wv.x - 50, 0, wv.x + 50, 0);
            g.addColorStop(0, 'rgba(246,193,119,0)');
            g.addColorStop(0.5, `rgba(246,193,119,${0.07 * wv.strength})`);
            g.addColorStop(1, 'rgba(246,193,119,0)');
            ctx.fillStyle = g;
            ctx.fillRect(wv.x - 50, 0, 100, H);
        }
        if (wv.x < -60 || wv.x > W + 60) beatWaves.splice(i, 1);
    }
    if (beatWaves.length > 4) beatWaves.splice(0, beatWaves.length - 4);
    // ── stars: velocity integration + music-driven rhythmic fade ──
    const swell = 0.35 + audioLevel * 0.65;
    const litFloor = dropGlow * 0.35;
    // beat envelope shared by all stars (set in the audio handler on each detected onset, decays ~350ms)
    const starPunch = lastOnset ? Math.exp(-Math.max(0, t - lastOnset) / 280) : 0;
    for (let i = stars.length - 1; i >= 0; i--) {
        const s = stars[i];
        
        // physics: kicks from bassPush inject velocity; friction bleeds it back off over ~2s
        const musicForce = audioLevel * 0.14 + bassPush * 0.55;
        s.vyMusic += musicForce * dtf * 0.08;
        s.vyMusic *= Math.exp(-dt / 900);

        s.x += s.vx * dtf;
        s.y += (s.vyBase + s.vyMusic) * dtf;

        // 🌒 FIRST LIGHT — stars RISE like dawn embers instead of falling: flip the base drift.
        if (fx.rise) s.y -= 2 * (s.vyBase + Math.max(0, s.vyMusic)) * dtf;
        // 🌖 EMBER SNOW — slow sideways sway while sinking (seeded per star, smooth sine — no jitter).
        if (fx.sway) s.x += Math.sin(t / 1900 + s.breathPhase) * 0.22 * dtf;

        if (s.x < -4) s.x = W + 4;
        if (s.y > H + 4) { s.y = -4; s.x = Math.random() * W; }

        // BEAT IGNITION — fast path when no waves active. Pulse phase skips sweeps entirely;
        // the heartbeat envelope below carries its whole-sky beat response instead.
        if (!fx.pulse) {
            for (let j = 0; j < beatWaves.length; j++) {
                const wv = beatWaves[j];
                if (Math.abs(s.x - wv.x) < 60) s.lit = Math.min(1, s.lit + wv.strength * (dt / 90));
            }
        }
        s.lit = Math.max(s.lit * Math.exp(-dt / 1200), litFloor);

        // rhythmic fade — cached breathe value. The presence floor grows with loudness so hot tracks
        // (levels ~0.8+) can't pin stars into a binary visible/blink cycle: they twinkle ON TOP of a
        // steady glow instead of fading out entirely between breaths.
        const breathe = 0.5 + 0.5 * Math.sin(t / 2400 * s.breathRate + s.breathPhase);
        let targetPresence = swell * (0.55 + breathe * 0.7) - 0.15 + s.lit * 0.8 + dropGlow * 0.3;
        // beat punch: stars surge on EVERY detected kick, not just when a wave front happens to pass.
        // starPunch is the shared onset envelope (exponential decay from lastOnset), so this stays
        // locked to the track's actual rhythm instead of an idle breathing clock.
        targetPresence += starPunch * 0.35;
        // 🌗 HEARTBEAT — deeper punch rides on the same envelope; the whole sky breathes as one organ.
        if (fx.pulse) targetPresence += heartbeat * 0.45;
        const minPresence = 0.2 + swell * 0.35; // never fully vanish while music plays
        if (targetPresence < minPresence) targetPresence = minPresence;
        else if (targetPresence > 1) targetPresence = 1;
        // asymmetric attack: brighten FAST on a hit (~120ms), relax gently between them (~450ms).
        // The old symmetric dt/600 lerp was slower than a kick-to-kick gap, so beat flashes smeared.
        const rise = targetPresence > s.presence;
        s.presence += (targetPresence - s.presence) * Math.min(1, dt / (rise ? 120 : 450));

        if (s.presence < 0.02 && s.lit < 0.02) continue;

        const tw = 0.55 + 0.3 * Math.sin(t / 1600 * s.speed + s.phase);
        // alpha floor from presence: stars stay clearly visible whenever music plays; kicks brighten on top
        ctx.globalAlpha = Math.min(1, Math.max(s.presence * 0.85, s.lit));
        ctx.fillStyle = s.lit > 0.5 ? '#f6c177' : (s.tint || s.color);
        
        // cached font bucketing for speed (identity-indexed, sizes 8..30). Beat punch swells the glyph
        // briefly so kicks read as an actual pulse, not just a brightness bump.
        const szBucket = Math.min(30, Math.max(8, Math.round((s.size + audioLevel * 3) * (1 + s.lit * 0.4 + starPunch * 0.25))));
        ctx.font = starFonts[szBucket];
        ctx.fillText(s.ch, s.x, s.y);
    }


    // ambient sparkles — gated off during fire mode (the sky already burns); shower phase spawns its own above
    if (t > nextSparkleAt && sparkles.length < 5 && moonIdx !== 4 && !fx.shower) {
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

    // full moon: firework bursts behind the skyline — fire-looking ember plumes, never a bonfire stream.
    // Rockets climb from behind the roofs and burst into gravity-driven sparks; between shells nothing burns.
    if (moonIdx === 4) {
        const rate = Math.max(350, 1600 - audioLevel * 2200); // louder music → more frequent shells
        if (t > nextFireworkAt && rockets.length < 4 && sparks.length < 200) {
            spawnRocket();
            nextFireworkAt = t + rate;
        }
    }
    // rocket flight: fast climb with a tiny sparkle trail; burst at the end of the fuse
    for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        const age = t - r.born;
        if (age > r.fuse || r.y < window.innerHeight * 0.15) { burstFirework(r.x, r.y); rockets.splice(i, 1); continue; }
        r.x += r.vx * dtf;
        r.y += r.vy * dtf;
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = r.color;
        // no shadowBlur on rockets either — one glyph at a time, glow comes from color alone
        ctx.font = r.size + 'px ui-monospace, monospace';
        ctx.fillText('✦', r.x, r.y);          // the climb: one bright glyph, hot core
    }
    // sparks: decelerate, gravity arcs them down, they cool gold→orange→ember-red and flicker out.
    // Gravity is per-frame-normalized (dtf), NOT per-millisecond — the old 0.055*dt crush was ~16×
    // too strong and made plumes slam downward instantly instead of rising and hanging like fire.
    for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i];
        const age = t - p.born;
        if (age > p.life || p.y > window.innerHeight + 20) { sparks.splice(i, 1); continue; }
        const drag = Math.exp(-dt / 700);               // stronger drag — sparks slow, hang, then fall
        p.vx *= drag;
        p.vy = p.vy * drag + 0.045 * dtf;              // gentle gravity: rise first, arc down slowly
        p.x += p.vx * dtf;
        p.y += p.vy * dtf;
        const lifeT = age / p.life;
        // flicker: gentle per-spark twinkle (seeded, smooth) + fade-in/out envelope — fire-like shimmer
        const flicker = 0.75 + 0.25 * Math.sin(t / 60 + p.seed * 7);
        ctx.globalAlpha = (lifeT < 0.12 ? lifeT / 0.12 : 1 - (lifeT - 0.12) / 0.88) * flicker;
        ctx.fillStyle = emberColor(lifeT);
        // no per-spark shadowBlur — Canvas Gaussian blur on every glyph was the main frame cost.
        // The precomputed ember palette + twinkle still reads as glowing fire without it.
        ctx.font = p.size + 'px ui-monospace, monospace';
        ctx.fillText(p.ch, p.x, p.y);
    }
    // crackle phase: the burst keeps sputtering — small secondary sparks thrown from the shell's
    // position for ~550ms after the pop. This is what makes it read as fire, not a one-shot flash.
    for (let i = crackles.length - 1; i >= 0; i--) {
        const c = crackles[i];
        if (t > c.until) { crackles.splice(i, 1); continue; }
        if (sparks.length < 350 && Math.random() < 0.25) {
            const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.4; // mostly up, wider scatter
            const sp = 0.8 + Math.random() * 1.8;                   // slow dribble — fire crackling
            sparks.push({
                x: c.x + (Math.random() - 0.5) * 14,
                y: c.y + (Math.random() - 0.5) * 10,
                vx: Math.cos(ang) * sp,
                vy: Math.sin(ang) * sp,
                born: t,
                life: 500 + Math.random() * 600,
                size: 4 + Math.random() * 3,
                ch: ['·', '°', '˖'][Math.floor(Math.random() * 3)],
                seed: Math.random() * 100
            });
        }
    }
    ctx.shadowBlur = 0;

    // ── full-moon rave fire mode — tacky-but-tasteful on the drop 🔥🌕 ──
    // No literal flames, no epilepsy: cues fire only ON BEATS (bassPush peaks), then decay smoothly.
    // Everything keys off bassPush so the wash, embers and window strobe share one physical envelope.
    if (moonIdx === 4 && bassPush > 0.65) {
        const rave = Math.min(1, (bassPush - 0.65) / 0.35); // 0..1 — only hard kicks reach full tackiness

        // gust of fire on the drop: extra rockets launched straight from the roofline. Fires ONCE per
        // detected onset (raveBeatFlag, set in the audio handler), not every frame while bassPush stays
        // high — so launches land ON beats. The old code re-spawned ~24 times per beat = continuous launch.
        if (raveBeatFlag && rockets.length < 5 && sparks.length < 300) {
            for (let i = 0; i < Math.min(6, 2 + Math.floor(rave * 4)); i++) spawnRocket();
            // window strobe: hard hits flip extra windows — the city dances. Same once-per-onset gate.
            if (rave > 0.3) flickerCityWindows(rave);
        }
    }
    raveBeatFlag = false; // consumed this frame — next pulse waits for the next detected beat


    // city on the bottom — distant web-art skyline behind, detailed towers in front
    drawDistantSkyline();
    drawCity(t, dt);
    if (bassPush > 0.3) cityPulse = Math.min(1, cityPulse + bassPush * 0.4);

    ctx.globalAlpha = 1;
    requestAnimationFrame(skyLoop);
}
requestAnimationFrame(skyLoop);

// ═════════ shooting stars — rain-like meteors with real velocity physics ═════════
// Streaks fall as a coherent rain band: mostly straight down with a slight lean (±25°), so the sky
// reads as falling stars rather than chaotic sparks. Each one drifts at its own random angle within
// that band and fades out mid-sky after a random distance — but beats add fresh bursts on top, and
// an ambient trickle keeps the sky populated between hits so it never goes empty.
const shoot = document.getElementById('shooting');
const sctx = shoot.getContext('2d');
resizeCanvas(shoot);

const streaks = [];
let lastShootT = performance.now();
let lastShootRenderT = performance.now();
let nextAmbientAt = 0; // ambient spawner: keeps ~4-8 stars falling at all times

function spawnStreak(fast, level) {
    const W = window.innerWidth, H = window.innerHeight;
    // speed scales with how loud the triggering hit was — soft tap → lazy glide, hard drop → dart
    const base = (fast ? 2.6 : 1.8) + (level || 0.3) * 2.4;
    // coherent rain band: near-vertical with a small random lean (±25°) — same general direction,
    // each streak slightly different so it looks natural, not mechanical
    const ang = Math.PI / 2 + (Math.random() - 0.5) * 0.87; // 90° ± 25°
    streaks.push({
        x: W * (0.05 + Math.random() * 0.9),             // spawn anywhere across the width
        y: -10 - Math.random() * H * 0.25,              // start above the viewport so entry is graceful
        vx: Math.cos(ang) * base,
        vy: Math.sin(ang) * base,
        len: 70 + Math.random() * 60 + (level || 0) * 50, // louder hit → longer tail, instantly
        color: fast ? ['#f6c177', '#eb6f92', '#e0def4'][Math.floor(Math.random() * 3)]
                    : (Math.random() < 0.5 ? '#e0def4' : '#9ccfd8'),
        size: 9 + Math.random() * 4,
        fadeAt: 0.45 + Math.random() * 0.4              // fraction of viewport height where it starts fading (random)
    });
}

// seed a few streaks at boot so the sky never feels empty of them
for (let i = 0; i < 3; i++) {
    spawnStreak(!!phasePal(moonIdx).fast, 0.4);
    const s = streaks[streaks.length - 1];
    s.y = window.innerHeight * (0.05 + Math.random() * 0.5); // scatter them mid-flight at start
}

function speedNorm(s) { return Math.hypot(s.vx, s.vy) || 1; }

function shootLoop(t) {
    const W = window.innerWidth, H = window.innerHeight;
    const elapsed = t - lastShootRenderT;
    
    // 60 FPS frame limiter
    if (elapsed < 16.667) {
        requestAnimationFrame(shootLoop);
        return;
    }
    
    const dt = Math.min(50, elapsed);
    lastShootT = t;
    lastShootRenderT = t - (elapsed % 16.667); // align to 60 FPS grid
    const dtf = dt / 16.667;

    sctx.clearRect(0, 0, W, H);

    // ambient trickle: keep the sky populated between beats — a lazy star every ~1.2-2.5s
    // (🌘 NEON RAIN overrides with its own dense spawner in skyLoop)
    if (t > nextAmbientAt && streaks.length < 8 && !phasePal(moonIdx).fx?.rain) {
        spawnStreak(!!phasePal(moonIdx).fast, 0.25 + Math.random() * 0.3);
        nextAmbientAt = t + 1200 + Math.random() * 1300;
    }

    for (let i = streaks.length - 1; i >= 0; i--) {
        const s = streaks[i];

        // proportional friction — decay BOTH components equally so the heading never rotates.
        // (the old bug: equal absolute decay let vy fall below vx, so the velocity vector spun
        // toward horizontal and then vertical bobbing started)
        const fr = Math.exp(-dt / 1800);
        s.vx *= fr;
        s.vy *= fr;

        // gentle gravity pulls everything downward — keeps motion organic, no stalling or floating up
        s.vy += 0.035 * dtf;

        // music as force along the CURRENT heading only (no steering): kicks inject speed in-line
        const lift = audioLevel * 1.8;
        const n = speedNorm(s);
        s.vx += (s.vx / n) * lift * dtf * 0.05;
        s.vy += (s.vy / n) * lift * dtf * 0.05;

        s.x += s.vx * dtf;
        s.y += s.vy * dtf;

        // fade out as the streak approaches its random fade height, then remove — no respawning
        const progress = Math.min(1, s.y / (H * s.fadeAt));
        if (progress >= 1) { streaks.splice(i, 1); continue; }
        const alpha = progress < 0.75 ? 0.8 : 0.8 * (1 - (progress - 0.75) / 0.25);

        // leave the viewport horizontally → fade and remove too
        if (s.x < -40 || s.x > W + 40) { streaks.splice(i, 1); continue; }

        const tailX = s.x - s.vx * (s.len / n);
        const tailY = s.y - s.vy * (s.len / n);

        const grad = sctx.createLinearGradient(s.x, s.y, tailX, tailY);
        grad.addColorStop(0, s.color);
        grad.addColorStop(1, 'rgba(25, 23, 36, 0)');

        sctx.globalAlpha = alpha;
        sctx.strokeStyle = grad;
        sctx.lineWidth = 1.6;
        sctx.lineCap = 'round';
        sctx.beginPath();
        sctx.moveTo(s.x, s.y);
        sctx.lineTo(tailX, tailY);
        sctx.stroke();

        sctx.fillStyle = s.color;
        sctx.font = s.size + 'px ui-monospace, monospace';
        sctx.fillText('✦', s.x, s.y + 3);
    }

    sctx.globalAlpha = 1;
    requestAnimationFrame(shootLoop);
}
requestAnimationFrame(shootLoop);

// secret sparkle burst — double-click anywhere on the empty sky (outside interactive chrome)
let sparkleFound = false;
document.addEventListener('dblclick', (e) => {
    if (e.target.closest('.container, .win-buttons')) return; // let real UI stay usable
    document.body.classList.add('wobble');
    setTimeout(() => document.body.classList.remove('wobble'), 1100);
    sparkleBurst(e.clientX, e.clientY, 8);
    if (!sparkleFound) {
        sparkleFound = true;
        setTimeout(() => toast('you found the stardust ✦ spotifivi approves', 3000), 500);
    }
});

// ═════════ uptime clock ═════════
function tickUptime() {
    const totalSec = Math.floor((Date.now() - BOOT_TIME) / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const mmss = m + ':' + String(s).padStart(2, '0');
    document.getElementById('uptimeClock').textContent = h > 0 ? h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') : mmss;
}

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
    setInterval(tickStats, 500);
    setInterval(tickSpectrum, 50);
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

    const eq = document.getElementById('eq');
    eq.classList.toggle('playing', t.status === 'Playing');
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

// ————— audio history ring buffer — feeds the live spectrum strip below —————
const vizHistory = []; // { level, time } — recent audio levels with arrival timestamps

function pushVizLevel(level, now) {
    vizHistory.push({ level, time: now });
    if (vizHistory.length > 12) vizHistory.shift();
}

// ————— live spectrum strip (stage left) — real audio history as bars —————
// Bars are rebuilt from vizHistory on a fixed ~50ms UI cadence; heights ride CSS transitions so the
// 20Hz refresh reads smooth. Idle → flat stubs; paused → history decays and bars sink back down.
const EQ_BARS = 13;
const EQ_HEIGHT_MAX = 46;      // px — matches the old vinyl block's footprint
const eqBars = [];             // lazily built <span> children of #eq

function tickSpectrum() {
    const el = document.getElementById('eq');
    if (!eqBars.length) {
        for (let i = 0; i < EQ_BARS; i++) {
            const s = document.createElement('span');
            el.appendChild(s);
            eqBars.push(s);
        }
    }
    const playing = currentTrack && currentTrack.status === 'Playing';
    const now = performance.now();
    // beat punch envelope (fast attack from the detected onset, ~200ms decay): bars surge on kicks so
    // they react to the rhythm itself, not just to sustained loudness.
    const eqPunch = lastOnset ? Math.exp(-Math.max(0, now - lastOnset) / 200) * lastBeatStrength : 0;
    // spread the ~12 history samples across 13 bars: newest sample → tallest (right), oldest → left
    for (let i = 0; i < EQ_BARS; i++) {
        const h = vizHistory[vizHistory.length - 1 - Math.min(i, vizHistory.length - 1)];
        let frac = 0;
        if (playing && h) {
            // age fade like the strip chart: stale samples sink toward the floor instead of freezing tall
            const fresh = Math.max(0.25, 1 - (now - h.time) / 400);
            frac = Math.min(1, h.level * fresh);
            // newest bars (right side) get the strongest kick boost — reads as "the bar just hit"
            const proximity = 1 - i / (EQ_BARS - 1);
            frac = Math.min(1, frac + eqPunch * 0.55 * (0.4 + proximity * 0.6));
        }
        eqBars[i].style.height = Math.max(3, Math.round(frac * EQ_HEIGHT_MAX)) + 'px';
    }
}

// ————— compact playback stats: level meter · beats detected · wall clock + song end —————
// Replaces the old strip-chart visualizer. All values come from existing state — no new timers or
// fake data. Beat counter rides onset.lastAt (real transient detector), not a made-up cadence.
const LEVEL_BAR = 10;

function tickStats() {
    const el = document.getElementById('playStats');
    if (!currentTrack) { el.textContent = ''; return; }
    const playing = currentTrack.status === 'Playing';
    // live level bar from the smoothed audio-level stream
    const filled = Math.round(Math.min(1, audioLevel) * LEVEL_BAR);
    let s = '#'.repeat(filled).padEnd(LEVEL_BAR, '.') + ' lv';
    // beats since this track started (reset when the track changes; status payload has no id)
    const trackKey = currentTrack.name + '|' + currentTrack.artist;
    if (!tickStats.beatTrack || tickStats.beatTrack !== trackKey) {
        tickStats.beatTrack = trackKey;
        tickStats.beats = 0;
        tickStats.lastOnset = 0;
    }
    if (playing && onset.lastAt > tickStats.lastOnset) {
        tickStats.lastOnset = onset.lastAt;
        tickStats.beats++;
    }
    s += ` · ♪${tickStats.beats}`;
    // wall clock + when the track ends — only meaningful while a real track is loaded
    if (currentTrack.durationMs > 0) {
        const now = new Date();
        const hhmm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
        const end = new Date(now.getTime() + Math.max(0, currentTrack.durationMs - localProgressMs));
        const endHHMM = String(end.getHours()).padStart(2, '0') + ':' + String(end.getMinutes()).padStart(2, '0');
        s += ` · ${hhmm} → ${endHHMM}`;
    } else if (!playing) {
        s += ' · ⏸';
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
            case '[': cycleSensitivity(-1); break; // more sensitive → catches softer transients
            case ']': cycleSensitivity(1); break;  // less sensitive → only hard kicks count
            case 'q': ipcRenderer.invoke('window-close'); break;
        }
    });
}