'use strict';
// Bounce Blocks: aim, fire a stream of balls, wear blocks down before they reach the floor.
// Coordinates are in grid cells: the field is COLS wide and ROWS+1 tall (last unit is launch space).

const COLS = 7, ROWS = 10;
const W = COLS, FLOOR = ROWS + 1;
const R = 0.13;               // ball radius
const SPEED = 16;             // cells per second
const TICK = 1 / 120;         // physics step
const LAUNCH_GAP = 0.075;     // seconds between balls
const MAX_STREAM = 10;        // the whole stream leaves the cannon within this many seconds: big shots fire faster
const TAIL_FROM = 20, TAIL_SHARE = 0.1, TAIL_MAX = 3;   // shots of 20+ balls: once 10% or fewer are left, ramp up to 3x
const M = 0.04;               // gap around each block
const ITEM_R = 0.3;           // trigger radius of specials
const SPLIT_MIN = 15 * Math.PI / 180;   // a splitter sends its two balls at least this far apart from vertical
const SPLIT_BOOST = 1.5;      // speed of balls a crowded splitter sends left and right
// the split halves mirror each other left-right, at least SPLIT_MIN either side of straight up or
// down, so a near-vertical ball still visibly splits. Sets the ball's speed to sp.
function splitAngle(o, sp) {
  const cur = Math.hypot(o.vx, o.vy) || 1, sx = Math.sin(SPLIT_MIN) * sp;
  o.vx *= sp / cur; o.vy *= sp / cur;
  if (Math.abs(o.vx) < sx) { o.vx = (o.vx < 0 ? -1 : 1) * sx; o.vy = (o.vy < 0 ? -1 : 1) * Math.cos(SPLIT_MIN) * sp; }
}
const strip = (k, v) => (k === 'poly' || k === 'flash' || k === 'squash') ? undefined : v;
const SAVE_KEY = 'bounceblocks.save.v1';
const BEST_KEY = 'bounceblocks.best.v1';

const ITEMS = {
  plus:    { good: true, tint: '#7ef0a8' },
  zapH:    { good: true, tint: '#7fdcff' },
  zapV:    { good: true, tint: '#7fdcff' },
  zapX:    { good: true, tint: '#7fdcff' },
  scatter: { good: true, tint: '#ff7ad9', icon: 'scatter', bg: '#4a1b3d' },
  fire:    { good: true, tint: '#ff8a3d', icon: 'fire', bg: '#4d2410' },
  life:    { good: true, tint: '#5fd4ff', icon: 'life', bg: '#103a4a' },
  split:   { good: true, tint: '#b9a8ff', icon: 'split', bg: '#2b2a55' },
  freeze:  { good: true, tint: '#9ad7ff', icon: 'freeze', bg: '#173450' },
  halve:   { good: true, tint: '#7ef0a8', text: '½', bg: '#1d3b2c', fg: '#7ef0a8' },
  hole:    { good: false },
  portalIn:  { good: true, tint: '#ff9a3d' },
  portalOut: { good: true, tint: '#5fd4ff' },
  double:  { good: false, tint: '#ff4a6a', text: '×2', bg: '#5a1020', fg: '#ff8a9a' },
  // power-ups hidden inside blocks: collect one and it lasts for your next 3 shots
  rocketPU:  { good: true, icon: 'rocket', bg: '#4a2410', pickup: true },
  missilePU: { good: true, icon: 'missile', bg: '#3a1420', pickup: true },
  steerPU:   { good: true, icon: 'steer', bg: '#123a3a', pickup: true },
};

// ---------- state ----------
let S;            // saved game state (plain JSON)
let undoSnap = null;
let best = +(localStorage.getItem(BEST_KEY) || 1);
let mode = 'aim'; // aim | run | over
let balls = [], queue = 0, launchTimer = 0, aimDir = null, firstLand = null;
let launchGap = LAUNCH_GAP, shotSize = 0, tailT = 0, lastShotT = -1;
let idleT = 0, runTime = 0, realTime = 0, speedMult = 1, fast = false, acc = 0, collected = 0, freezeNext = false;
let beams = [], parts = [], flashes = [];
let rockets = [], portalTurn = 0, portalBack = 0;
let paused = false, shake = 0, shx = 0, shy = 0;
let armed = false, freezeArmed = false, steerArmed = false, freezeSpent = false, doubleShot = false, clearedThisTurn = false, banner = null;

// ---------- stats ----------
// Each game keeps its own tallies in S.stats. When a game is finished with (a new game is
// started), they are added to the all-time record: best of each, running totals, games played.
const STATS_KEY = 'bounceblocks.stats.v1';
const STAT_DEFS = [
  ['level', 'Level reached'], ['maxBalls', 'Most balls'], ['shots', 'Shots fired'],
  ['blocks', 'Blocks destroyed'], ['damage', 'Damage dealt'], ['bestShot', 'Most blocks in one shot'],
  ['clears', 'Board clears'], ['bombs', 'Bombs set off'], ['zaps', 'Lightning strikes'],
  ['portals', 'Portal trips'], ['robots', 'Robots built'], ['ufos', 'UFOs shot down'],
  ['stolen', 'Balls stolen by UFOs'], ['chains', 'Chain reactions'], ['flamingos', 'Flamingos chased off'], ['eggs', 'Eggs cracked'], ['eaten', 'Balls eaten by flamingos'], ['rockets', 'Rocket balls fired'], ['missiles', 'Missiles fired'], ['beanstalks', 'Beanstalks grown'], ['leaves', 'Bean leaves cleared'], ['goldeggs', 'Golden eggs'], ['freezes', 'Freezes stored'], ['freezesUsed', 'Freezes used'], ['rescues', 'Last-row rescues'], ['moons', 'Doom Orbs destroyed'], ['printers', 'Printers jammed'], ['icecubes', 'Ice cubes broken'], ['icebonus', 'Ice bonuses'], ['cats', 'Cats freed'], ['pats', 'Balls patted by cats'], ['caught', 'Balls caught by cats and penguins'], ['wool', 'Balls tangled in wool'], ['untangles', 'Wool piles untangled'], ['penguins', 'Penguin visits'], ['snowballs', 'Snowballs thrown'], ['bricks', 'Igloo bricks laid'], ['splashes', 'Snowsplashes'], ['time', 'Time played'],
];
let shotBlocks = 0;
// Saved games and stats live in localStorage, which anyone with the device can edit, so anything
// read back from there is escaped before it goes into HTML.
const esc = v => String(v).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
function st(key, n = 1) { if (S && S.stats) S.stats[key] = (S.stats[key] || 0) + n; }
function loadAllTime() {
  try { const a = JSON.parse(localStorage.getItem(STATS_KEY)); if (a && a.best) return a; } catch (e) {}
  return { games: 0, best: {}, total: {} };
}
function gameStats() { return { ...S.stats, level: S.level, maxBalls: Math.max(S.stats.maxBalls || 0, S.balls) }; }
function commitGame() {
  if (!S || !S.stats || S.stats.committed || !(S.stats.shots > 0)) return;
  const a = loadAllTime(), g = gameStats();
  a.games++;
  for (const [k] of STAT_DEFS) {
    a.best[k] = Math.max(a.best[k] || 0, g[k] || 0);
    if (k !== 'level' && k !== 'maxBalls' && k !== 'bestShot') a.total[k] = (a.total[k] || 0) + (g[k] || 0);
  }
  S.stats.committed = true;
  try { localStorage.setItem(STATS_KEY, JSON.stringify(a)); } catch (e) {}
  // the last few games, newest first
  const h = loadHistory();
  h.unshift({ level: g.level, blocks: g.blocks || 0, time: g.time || 0, at: Date.now(), quit: mode !== 'over' });
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(h.slice(0, 10))); } catch (e) {}
}
const HISTORY_KEY = 'bounceblocks.history.v1';
function loadHistory() { try { const h = JSON.parse(localStorage.getItem(HISTORY_KEY)); if (Array.isArray(h)) return h; } catch (e) {} return []; }
function historyList(n) {
  const h = loadHistory().slice(0, n);
  if (!h.length) return '';
  const day = t => { const d = new Date(t), now = new Date(); const diff = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
    return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); };
  const top = Math.max(...h.map(g => g.level));
  return '<ol class="recent">' + h.map(g => `<li${g.level === top ? ' class="top"' : ''}><b>Level ${esc(g.level)}</b><span>${fmtStat('blocks', g.blocks)} blocks · ${fmtStat('time', g.time)}${g.quit ? ' · quit' : ''}</span><small>${day(g.at)}</small></li>`).join('') + '</ol>';
}
function fmtStat(k, v) {
  v = Math.round(v || 0);
  if (k === 'time') {
    const h = Math.floor(v / 3600), m = Math.floor(v / 60) % 60, sec = v % 60;
    return h ? `${h}h ${m}m` : `${m}:${String(sec).padStart(2, '0')}`;
  }
  return v.toLocaleString();
}
// Stats: four headline tiles (this game, with the record underneath), then the full table folded away.
// A star marks a new best.
const HEADLINE = ['level', 'blocks', 'bestShot', 'time'];
const SHORT = { level: 'Level', blocks: 'Blocks', bestShot: 'Best shot', time: 'Time', maxBalls: 'Balls' };
// gameOver: the level is already shown big above, so its tile gives way to the ball count
function statsTable(gameOver) {
  const a = loadAllTime(), g = gameStats(), done = S.stats.committed;
  const row = k => {
    const cur = g[k] || 0, prev = a.best[k] || 0;
    return { cur, isNew: !done && a.games > 0 && cur > prev, bestV: done ? prev : Math.max(prev, cur) };
  };
  let html = '<div class="tiles">';
  for (const k of gameOver ? ['blocks', 'bestShot', 'time', 'maxBalls'] : HEADLINE) {
    const r = row(k);
    html += `<div class="tile${r.isNew ? ' new' : ''}"><small>${SHORT[k]}</small><b>${fmtStat(k, r.cur)}${r.isNew ? ' ' + iconSVG('star') : ''}</b><span>best ${fmtStat(k, r.bestV)}</span></div>`;
  }
  html += '</div><details class="more"><summary>More stats</summary><table class="stats"><tr><th></th><th>This game</th><th>Best</th><th>All games</th></tr>';
  for (const [k, label] of STAT_DEFS) {
    const r = row(k);
    if (!r.cur && !(a.best[k] || 0) && !['level', 'shots', 'blocks', 'time'].includes(k)) continue;   // never happened yet
    const tot = (k === 'level' || k === 'maxBalls' || k === 'bestShot') ? '' : fmtStat(k, (a.total[k] || 0) + (done ? 0 : r.cur));
    html += `<tr class="${r.isNew ? 'new' : ''}"><td>${label}</td><td>${fmtStat(k, r.cur)}${r.isNew ? ' ' + iconSVG('star') : ''}</td><td>${fmtStat(k, r.bestV)}</td><td>${tot}</td></tr>`;
  }
  const games = a.games + (done ? 0 : 1);
  const recent = historyList(10);
  if (recent) html += `</table></details><details class="more"><summary>Recent games</summary>${recent}`;
  return html + `</table></details><p class="statfoot">Game ${esc(games.toLocaleString())} · ${iconSVG('star')} = new best</p>`;
}

function newGame() {
  commitGame();
  S = { level: 1, balls: 1, launchX: W / 2, nextId: 1, blocks: [], items: [], barrels: 0, robots: [], stats: {}, flamingos: [], eggs: [], power: { rocket: 0, missile: 0 } };
  armed = false; freezeArmed = false; steerArmed = false;
  spawnRow();
  rebuildMap();
  undoSnap = null;
  mode = 'aim';
  save();
}

function rnd(n) { return Math.floor(Math.random() * n); }
function chance(p) { return Math.random() < p; }
function pickWeighted(list) {
  let t = list.reduce((a, b) => a + b[1], 0), x = Math.random() * t;
  for (const [k, w] of list) { if ((x -= w) < 0) return k; }
  return list[0][0];
}

function spawnRow() {
  const L = S.level;
  // while the 3D printer is working, nothing new arrives in its columns
  const cols = [...Array(COLS).keys()].filter(c => !inPrinterZone(c, 0)).sort(() => Math.random() - 0.5);
  const nBlocks = Math.min(6, cols.length - 1, 2 + rnd(3) + (L > 15 ? 1 : 0) + (L > 40 ? 1 : 0));
  let i = 0;
  for (; i < nBlocks; i++) {
    const c = cols[i];
    let hp = chance(0.25) ? L * 2 : L;
    const b = { id: S.nextId++, c, r: 0, hp, shape: 'sq' };
    if (L > 2 && chance(0.15)) { b.shape = 'tri'; b.o = rnd(4); }
    else if (L >= SHAPE_FROM && chance(0.04)) { b.shape = chance(0.5) ? 'oct' : 'hex'; if (b.shape === 'hex') b.o = rnd(2); }
    else if (L > 3 && chance(0.07)) { b.bomb = L; b.bv = 2; }
    else if (L >= 15 && chance(0.04)) { b.robot = hp; }
    else if (L >= 10 && !S.cat && !S.peng && !S.blocks.some(x => x.cat || x.penguin) && chance(0.012)) { b.cat = true; }
    else if (L >= 12 && !S.cat && !S.peng && !S.blocks.some(x => x.cat || x.penguin) && chance(0.01)) { b.penguin = true; }
    S.blocks.push(b);
  }
  maybeBridge(L);
  // spore block: buds into a colony the first time it is hit
  const fresh = S.blocks.filter(b => b.r === 0 && !b.bridge);
  if (L >= 12 && !S.chain && !S.blocks.some(b => b.spore) && fresh.length && chance(0.05)) {
    const b = fresh[rnd(fresh.length)];
    delete b.bomb; delete b.bv; delete b.robot; delete b.cat; delete b.penguin; delete b.seed; b.shape = 'sq'; delete b.o; delete b.poly; b.spore = true;
  }
  // always one +1 ball
  S.items.push({ id: S.nextId++, c: cols[i++], r: 0, kind: 'plus' });
  // specials
  const nSpecial = (chance(Math.min(0.75, 0.35 + L * 0.01)) ? 1 : 0) + (L > 20 && chance(0.25) ? 1 : 0);
  for (let k = 0; k < nSpecial && i < cols.length; k++) {
    const table = [
      ['zapH', 10], ['zapV', 10], ['zapX', L > 10 ? 4 : 0], ['scatter', 8], ['fire', 7],
      ['life', 6], ['split', 6], ['freeze', L > 6 ? 3 : 0], ['halve', L > 5 ? 4 : 0],
      ['hole', L > 7 ? 5 + Math.min(10, L / 10) : 0], ['double', L > 4 ? 5 + Math.min(10, L / 10) : 0],
      ['portal', L >= 10 && !S.items.some(it => it.kind.startsWith('portal')) ? 2 : 0],
    ];
    const kind = pickWeighted(table), c = cols[i++];
    if (kind === 'portal') spawnPortals(c);
    else S.items.push({ id: S.nextId++, c, r: 0, kind });
  }
}
// an entry portal in the new row, plus one or two exits in empty cells further down
// a portal whose partners have all scrolled away is useless: it winks out
let winks = [];
function prunePortals() {
  const ins = S.items.some(i => i.kind === 'portalIn'), outs = S.items.some(i => i.kind === 'portalOut');
  if (ins === outs) return;
  S.items = S.items.filter(it => {
    if (it.kind !== 'portalIn' && it.kind !== 'portalOut') return true;
    winks.push({ x: it.c + 0.5, y: it.r + 0.5, into: it.kind === 'portalIn', t: 0.7 }); Sound.play('wink');
    return false;
  });
}
function spawnPortals(c) {
  S.items.push({ id: S.nextId++, c, r: 0, kind: 'portalIn' });
  const free = [];
  for (let r = 1; r <= ROWS - 4; r++) for (let x = 0; x < COLS; x++) {
    if (!S.blocks.some(b => b.c === x && b.r === r) && !S.items.some(it => it.c === x && it.r === r) && !inPrinterZone(x, r) && !inPrint(x, r)) free.push([x, r]);
  }
  const n = chance(0.3) ? 2 : 1;
  for (let k = 0; k < n && free.length; k++) {
    const [x, r] = free.splice(rnd(free.length), 1)[0];
    S.items.push({ id: S.nextId++, c: x, r, kind: 'portalOut' });
  }
}

// ---------- sound ----------
// Every effect is synthesised with Web Audio, so there are no sound files and it works offline.
// Busy effects (hits, pops, landings) are rate-limited so a stream of balls doesn't turn into noise.
const Sound = (() => {
  let ac = null, master = null, noiseBuf = null, echoIn = null, voices = 0, hum = null;
  let on = localStorage.getItem('bounceblocks.sound') !== '0';
  const last = {};
  let stale = false;
  function build() {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    ac = new AC(); hum = null; voices = 0;
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 6;
    master = ac.createGain(); master.gain.value = 0.55; master.connect(comp); comp.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // an echo for big sounds: a dark, fading repeat
    echoIn = ac.createGain(); const dl = ac.createDelay(1), fb = ac.createGain(), lp = ac.createBiquadFilter();
    dl.delayTime.value = 0.23; fb.gain.value = 0.42; lp.type = 'lowpass'; lp.frequency.value = 900;
    echoIn.connect(dl); dl.connect(lp); lp.connect(fb); fb.connect(dl); lp.connect(master);
  }
  // Called on every finished tap. iOS sometimes leaves a context stuck ('suspended' or 'interrupted')
  // even after resume(); when that happens the old context is thrown away and a fresh one built inside the tap.
  function unlock() {
    if (document.hidden) return;
    if (ac && stale && ac.state !== 'running') { try { ac.close(); } catch (e) {} ac = null; }
    stale = false;
    if (!ac) build();
    if (!ac) return;
    if (ac.state !== 'running') {
      ac.resume().catch(() => {});
      try { const b = ac.createBufferSource(); b.buffer = ac.createBuffer(1, 1, 22050); b.connect(ac.destination); b.start(0); } catch (e) {}
      const mine = ac;
      setTimeout(() => { if (ac === mine && ac.state !== 'running') stale = true; }, 300);
    }
  }
  function ready(key, ms, important) {
    if (!on || !ac || ac.state !== 'running') return false;
    if (!important && voices > 28) return false;
    if (key) { const t = performance.now(); if (last[key] && t - last[key] < ms) return false; last[key] = t; }
    return true;
  }
  function env(g, t0, vol, attack, dur) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  }
  function tone(f, dur, { type = 'sine', vol = 0.15, f2, when = 0, attack = 0.005, vib = 0, vibRate = 7, glide } = {}) {
    const t0 = ac.currentTime + when, o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t0);
    if (glide) for (const [t, fr] of glide) o.frequency.exponentialRampToValueAtTime(fr, t0 + t);
    else if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
    if (vib) { const l = ac.createOscillator(), lg = ac.createGain(); l.frequency.value = vibRate; lg.gain.value = vib; l.connect(lg); lg.connect(o.frequency); l.start(t0); l.stop(t0 + dur + 0.05); }
    env(g, t0, vol, attack, dur);
    o.connect(g); g.connect(master); voices++; o.onended = () => voices--;
    o.start(t0); o.stop(t0 + dur + 0.03);
  }
  function noise(dur, { vol = 0.1, f = 1000, f2, q = 1, type = 'bandpass', when = 0, attack = 0.003, echo } = {}) {
    const t0 = ac.currentTime + when, s = ac.createBufferSource(), fl = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noiseBuf; s.playbackRate.value = 0.8 + Math.random() * 0.4;
    fl.type = type; fl.Q.value = q; fl.frequency.setValueAtTime(f, t0);
    if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
    env(g, t0, vol, attack, dur);
    s.connect(fl); fl.connect(g); g.connect(master); if (echo) g.connect(echoIn); voices++; s.onended = () => voices--;
    if (dur > 0.5) s.loop = true;
    s.start(t0, Math.random() * 0.5); s.stop(t0 + dur + 0.03);
  }
  // a voice: a buzzy source through a moving "mouth" filter, for meows
  function voice(dur, { pitch, mouth, vol = 0.1, when = 0, q = 5, vib = 0, vibRate = 6, attack = 0.03 }) {
    const t0 = ac.currentTime + when, o = ac.createOscillator(), bp = ac.createBiquadFilter(), lp = ac.createBiquadFilter(), g = ac.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(pitch[0][1], t0);
    for (const [t, f] of pitch.slice(1)) o.frequency.exponentialRampToValueAtTime(f, t0 + t * dur);
    bp.type = 'bandpass'; bp.Q.value = q; bp.frequency.setValueAtTime(mouth[0][1], t0);
    for (const [t, f] of mouth.slice(1)) bp.frequency.exponentialRampToValueAtTime(f, t0 + t * dur);
    lp.type = 'lowpass'; lp.frequency.value = 3500;
    if (vib) { const l = ac.createOscillator(), lg = ac.createGain(); l.frequency.value = vibRate; lg.gain.value = vib; l.connect(lg); lg.connect(o.frequency); l.start(t0); l.stop(t0 + dur + 0.05); }
    env(g, t0, vol * 5, attack, dur);
    o.connect(bp); bp.connect(lp); lp.connect(g); g.connect(master); voices++; o.onended = () => voices--;
    o.start(t0); o.stop(t0 + dur + 0.05);
  }
  // a purr: low rumbling noise pulsing about 24 times a second
  function purr(dur, { vol = 0.25, when = 0 } = {}) {
    const t0 = ac.currentTime + when, s = ac.createBufferSource(), lp = ac.createBiquadFilter(), am = ac.createGain(), g = ac.createGain();
    const l = ac.createOscillator(), lg = ac.createGain();
    s.buffer = noiseBuf; s.loop = true; lp.type = 'lowpass'; lp.frequency.value = 160; lp.Q.value = 2;
    am.gain.value = 0.5; l.frequency.value = 24; lg.gain.value = 0.5; l.connect(lg); lg.connect(am.gain);
    env(g, t0, vol, 0.15, dur);
    s.connect(lp); lp.connect(am); am.connect(g); g.connect(master); voices++; s.onended = () => voices--;
    s.start(t0); s.stop(t0 + dur + 0.05); l.start(t0); l.stop(t0 + dur + 0.05);
  }
  // electric crackle: filtered noise whose volume jumps in random sharp spikes, like sparks arcing
  function crackle(dur, { vol = 0.3, f = 2500, q = 0.8, when = 0, density = 160, hpf = 900, rate = 1 } = {}) {
    const t0 = ac.currentTime + when, s = ac.createBufferSource(), hp = ac.createBiquadFilter(), bp = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noiseBuf; s.playbackRate.value = rate * (0.9 + Math.random() * 0.3);
    hp.type = 'highpass'; hp.frequency.value = hpf;
    bp.type = 'peaking'; bp.frequency.value = f; bp.Q.value = q; bp.gain.value = 10;
    g.gain.setValueAtTime(0, t0);
    let t = t0;
    while (t < t0 + dur) {
      const fade = 1 - (t - t0) / dur, v = vol * (0.25 + Math.random() * 0.75) * (0.3 + 0.7 * fade);
      g.gain.setValueAtTime(v, t);
      g.gain.exponentialRampToValueAtTime(0.0005, t + 0.003 + Math.random() * 0.012);
      t += -Math.log(1 - Math.random()) / density + 0.002;
    }
    g.gain.setValueAtTime(0, t0 + dur + 0.01);
    s.connect(hp); hp.connect(bp); bp.connect(g); g.connect(master); voices++; s.onended = () => voices--;
    s.start(t0, Math.random() * 0.5); s.stop(t0 + dur + 0.03);
  }
  const notes = (fs, step, opt) => fs.forEach((f, i) => tone(f, opt.dur || 0.14, { ...opt, when: i * step }));
  const FX = {
    hit: p => ready('hit', 28) && tone(240 + p * 700, 0.06, { type: 'triangle', vol: 0.1 }),
    pop: () => ready('pop', 35) && (tone(520, 0.09, { f2: 1100, vol: 0.14 }), noise(0.05, { f: 3500, type: 'highpass', vol: 0.05 })),
    // explosion: a sharp crack, a roaring blast that darkens as it fades, crackling debris and a low rumble underneath
    boom: big => ready('boom', 60, true) && (
      noise(0.09, { f: 1800, type: 'highpass', vol: 0.55, attack: 0.001 }),
      noise(big ? 1.3 : 0.9, { f: 6000, f2: 120, type: 'lowpass', q: 0.7, vol: big ? 0.9 : 0.7, attack: 0.002 }),
      noise(big ? 1.6 : 1.1, { f: 260, f2: 60, type: 'lowpass', vol: 0.5, attack: 0.02 }),
      crackle(big ? 0.9 : 0.6, { vol: 0.22, f: 1500, density: 70, when: 0.06 }),
      tone(90, 0.25, { f2: 40, vol: 0.28 })),
    launch: () => ready(null, 0, true) && noise(0.16, { f: 1400, f2: 400, vol: 0.09 }),
    shoot: () => ready('shoot', 70) && tone(900, 0.03, { f2: 600, vol: 0.035 }),
    land: () => ready('land', 90) && tone(170, 0.04, { vol: 0.035 }),
    bounce: () => ready('bounce', 60) && tone(260, 0.12, { f2: 620, vol: 0.09 }),
    ding: () => ready('ding', 40) && (tone(1320, 0.16, { vol: 0.12 }), tone(1980, 0.2, { vol: 0.06, when: 0.04 })),
    zap: () => ready('zap', 70) && (crackle(0.32, { vol: 0.1, f: 500 + Math.random() * 600, hpf: 150, rate: 0.3 }), noise(0.05, { f: 1500, type: 'highpass', vol: 0.03 }),
      noise(0.25, { f: 1100, f2: 220, q: 2, vol: 0.03 }), tone(50, 0.14, { f2: 32, type: 'square', vol: 0.025 })),
    scatter: () => ready('scatter', 60) && tone(300, 0.14, { f2: 800, vol: 0.12, vib: 40 }),
    fire: () => ready('fire', 60) && noise(0.28, { f: 350, f2: 2200, vol: 0.14 }),
    life: () => ready('life', 60) && notes([880, 1109, 1319], 0.05, { vol: 0.08, dur: 0.12 }),
    split: () => ready('split', 50) && (tone(700, 0.05, { type: 'square', vol: 0.05 }), tone(1050, 0.05, { type: 'square', vol: 0.05, when: 0.05 })),
    freeze: () => ready('freeze', 80, true) && (notes([2093, 2637, 3136], 0.03, { vol: 0.05, dur: 0.25 }), noise(0.35, { f: 6000, type: 'highpass', vol: 0.03 })),
    halve: () => ready('halve', 80, true) && notes([784, 587, 392], 0.06, { type: 'triangle', vol: 0.1, dur: 0.12 }),
    double: () => ready('double', 80, true) && notes([196, 262, 392], 0.06, { type: 'square', vol: 0.06, dur: 0.12 }),
    hole: () => ready('hole', 60) && tone(420, 0.25, { f2: 55, vol: 0.16 }),
    warp: () => ready('warp', 60) && (tone(220, 0.15, { f2: 1300, vol: 0.08 }), tone(1300, 0.15, { f2: 260, vol: 0.06, when: 0.1 })),
    clear: () => ready(null, 0, true) && (notes([523, 659, 784], 0.09, { type: 'triangle', vol: 0.14, dur: 0.14 }),
      tone(1047, 0.5, { type: 'triangle', vol: 0.16, when: 0.27 }), tone(1319, 0.5, { vol: 0.06, when: 0.27 })),
    firework: () => ready('firework', 45) && (noise(0.25, { f: 2600, q: 0.8, vol: 0.12 }), tone(1500, 0.1, { f2: 700, vol: 0.05 })),
    ufo: () => ready(null, 0, true) && (tone(420, 0.9, { f2: 900, vol: 0.09, vib: 30, attack: 0.08 }), tone(900, 0.6, { f2: 520, vol: 0.07, vib: 30, when: 0.8 })),
    abduct: () => ready('abduct', 50) && tone(500, 0.2, { f2: 1600, vol: 0.07 }),
    robot: () => ready(null, 0, true) && notes([300, 450, 600, 900], 0.06, { type: 'square', vol: 0.05, dur: 0.05 }),
    hop: () => ready('hop', 60) && tone(320, 0.08, { f2: 640, type: 'square', vol: 0.035 }),
    // bubbles rising as the spore bursts open
    bud: () => { let w = 0; for (let i = 0; i < 7; i++) { tone((150 + Math.random() * 100) * (1 + i * 0.12), 0.08, { f2: 700 + i * 80, vol: 0.15, attack: 0.002, when: w }); w += 0.05 + Math.random() * 0.04; } },
    gloop: () => ready('gloop', 90) && (noise(0.14, { f: 300, f2: 900, q: 8, vol: 0.4 }), tone(120, 0.1, { f2: 80, vol: 0.12 })),
    splat: () => ready('splat', 40) && (noise(0.09, { f: 500 + Math.random() * 300, q: 3, vol: 0.4, attack: 0.001 }), tone(140 + Math.random() * 40, 0.07, { f2: 70, vol: 0.15 })),
    chain: () => { [523, 659, 784, 1047, 1319].forEach((f, k) => tone(f, 0.18, { type: 'square', vol: 0.09, when: k * 0.06 })); noise(0.5, { f: 3000, type: 'highpass', vol: 0.12 }); },
    fever: () => { notes([523, 659, 784, 659, 880, 1047], 0.09, { type: 'triangle', vol: 0.12, dur: 0.12 }); tone(262, 0.6, { type: 'sine', vol: 0.08 }); },
    squawk: () => ready('squawk', 90) && (tone(820 + Math.random() * 200, 0.13, { f2: 520, type: 'sawtooth', vol: 0.07, vib: 60 }), noise(0.08, { f: 1600, q: 3, vol: 0.05 })),
    gulp: () => ready('gulp', 60) && (tone(320, 0.14, { f2: 110, type: 'sine', vol: 0.2 }), tone(160, 0.08, { f2: 90, type: 'triangle', vol: 0.1, when: 0.1 })),
    crack: () => ready('crack', 40) && (noise(0.05, { f: 4000, type: 'highpass', vol: 0.2, attack: 0.001 }), noise(0.08, { f: 1800, q: 4, vol: 0.12, when: 0.03 }), tone(1320, 0.1, { vol: 0.06, when: 0.05 })),
    flap: () => { for (let i = 0; i < 5; i++) noise(0.06, { f: 500, type: 'lowpass', vol: 0.18, when: i * 0.09 }); tone(700, 0.2, { f2: 1100, type: 'sawtooth', vol: 0.05, vib: 80 }); },
    hatch: () => ready('hatch', 80) && notes([1568, 1760, 1568], 0.07, { vol: 0.07, dur: 0.06 }),
    reveal: () => ready('reveal', 100) && notes([988, 1319, 1976], 0.05, { type: 'triangle', vol: 0.1, dur: 0.1 }),
    pickup: () => { notes([784, 988, 1175, 1568], 0.06, { type: 'square', vol: 0.07, dur: 0.1 }); },
    rocket: () => ready('rocket', 50) && noise(0.35, { f: 600, f2: 2500, q: 1.2, vol: 0.12 }),
    rocketHit: () => ready('rocketHit', 45) && (noise(0.16, { f: 2200, f2: 600, q: 1.5, vol: 0.22 }), tone(300, 0.09, { f2: 120, vol: 0.18 })),
    // two targeting beeps, then the blast
    missile: () => ready('missile', 40, true) && (tone(1800, 0.04, { type: 'square', vol: 0.04 }), tone(1800, 0.04, { type: 'square', vol: 0.04, when: 0.07 }),
      noise(0.06, { f: 3000, type: 'highpass', vol: 0.4, when: 0.14, attack: 0.001 }), noise(0.45, { f: 3000, f2: 150, type: 'lowpass', vol: 0.45, when: 0.14 }), tone(110, 0.25, { f2: 45, vol: 0.2, when: 0.14 })),
    bomb: () => ready('bomb', 60, true) && (tone(220, 0.5, { f2: 40, type: 'square', vol: 0.12 }), noise(0.8, { f: 1500, f2: 80, type: 'lowpass', vol: 0.7 }), tone(60, 0.6, { f2: 30, vol: 0.4 })),
    // picked on the sound audition page
    catIn: () => ready(null, 0, true) && voice(0.28, { pitch: [[0, 380], [0.5, 520], [1, 720]], mouth: [[0, 700], [1, 1600]], vib: 40, vibRate: 28, vol: 0.12 }),
    catOut: () => ready(null, 0, true) && voice(0.9, { pitch: [[0, 560], [0.2, 640], [1, 300]], mouth: [[0, 900], [0.25, 1700], [1, 450]], vol: 0.11, attack: 0.08 }),
    catIdle: () => ready('catIdle', 500) && (purr(0.9, { vol: 0.4 }), voice(0.3, { pitch: [[0, 750], [0.4, 900], [1, 650]], mouth: [[0, 1100], [0.5, 1900], [1, 1000]], vol: 0.07, when: 0.85 })),
    ufoOut: () => ready(null, 0, true) && tone(700, 1.2, { glide: [[0.4, 500], [1.2, 1600]], vol: 0.1, vib: 70, vibRate: 6 }),
    ufoIdle: () => ready('ufoIdle', 500) && tone(520, 0.7, { vol: 0.13, vib: 120, vibRate: 9 }),
    // the orb's dying blasts: deep thuds
    // a ball fed into the Doom Orb: a short roar that climbs as the belt fills
    orbFeed: () => ready('orbFeed', 45, true) && (tone(140 + 420 * orbHeat(), 0.12, { type: 'sawtooth', f2: 220 + 520 * orbHeat(), vol: 0.06 }), noise(0.14, { f: 1400, type: 'bandpass', vol: 0.05 })),
    orbThud: () => ready('orbThud', 60, true) && (tone(70 + Math.random() * 30, 0.4, { f2: 30, vol: 0.4 }), noise(0.5, { f: 700, f2: 80, type: 'lowpass', vol: 0.5 })),
    // the final blast: everything sucks inwards, then a huge echoing boom 0.92s later
    orbEnd: () => ready(null, 0, true) && (noise(0.9, { f: 200, f2: 4000, q: 1.5, vol: 0.4, attack: 0.85 }), tone(400, 0.9, { f2: 1600, vol: 0.06, attack: 0.85 }), FX.orbBoom(0.92)),
    orbBoom: (w = 0) => (noise(0.1, { f: 1500, type: 'highpass', vol: 0.55, when: w, attack: 0.001 }), tone(80, 2.4, { f2: 24, vol: 0.6, when: w }), noise(2.8, { f: 2500, f2: 45, type: 'lowpass', vol: 0.9, when: w, echo: true })),
    meow: () => (tone(620, 0.12, { f2: 900, type: 'sawtooth', vol: 0.05 }), tone(900, 0.3, { f2: 520, type: 'sawtooth', vol: 0.06, when: 0.1, vib: 25 }), tone(450, 0.3, { f2: 300, type: 'sine', vol: 0.06, when: 0.1 })),
    pounce: () => ready('pounce', 80) && (noise(0.2, { f: 800, f2: 2400, q: 1, vol: 0.12 }), tone(300, 0.12, { f2: 160, vol: 0.12, when: 0.18 })),
    pat: () => ready('pat', 50) && (tone(520, 0.05, { f2: 760, type: 'triangle', vol: 0.12 }), noise(0.03, { f: 2500, vol: 0.06 })),
    catland: () => noise(0.1, { f: 400, type: 'lowpass', vol: 0.2 }),
    // penguins and snow, picked on the sound audition page
    pengIn: () => [0, 0.18, 0.34].forEach((w, i) => voice(0.2, { pitch: [[0, 420 + i * 70], [0.4, 560 + i * 70], [1, 400 + i * 70]], mouth: [[0, 800], [0.4, 1500], [1, 900]], vol: 0.09, when: w })),
    pengLand: () => ready('pengLand', 60) && (noise(0.08, { f: 300, type: 'lowpass', vol: 0.2 }), tone(200, 0.12, { f2: 340, vol: 0.12, when: 0.02 })),
    pengIdle: () => ready('pengIdle', 300) && (voice(0.08, { pitch: [[0, 1300], [1, 1500]], mouth: [[0, 2200], [1, 2700]], vol: 0.06, q: 3, attack: 0.008 }), voice(0.08, { pitch: [[0, 1400], [1, 1650]], mouth: [[0, 2200], [1, 2700]], vol: 0.06, q: 3, attack: 0.008, when: 0.12 })),
    pengOut: () => (tone(1800, 0.7, { f2: 400, vol: 0.08, vib: 10 }), noise(0.8, { f: 1500, q: 2, vol: 0.07, attack: 0.1 })),
    throw: () => ready('throw', 60) && noise(0.15, { f: 2000, type: 'lowpass', vol: 0.2, attack: 0.01 }),
    brick: () => ready('brick', 60) && (noise(0.06, { f: 500, type: 'lowpass', vol: 0.25 }), tone(1800, 0.15, { type: 'triangle', vol: 0.06 }), tone(2700, 0.1, { vol: 0.03 })),
    iglooCrack: () => (noise(0.03, { f: 5000, type: 'highpass', vol: 0.35, attack: 0.001 }), notes([3520, 2960, 2489, 2093], 0.04, { type: 'triangle', vol: 0.03, dur: 0.15 })),
    // soft and wet, with ice crystals glittering in it
    snowsplash: () => { noise(0.25, { f: 700, q: 4, vol: 0.35, attack: 0.01 }); crackle(0.7, { vol: 0.07, f: 6000, density: 40, hpf: 4000, when: 0.05 });
      for (let i = 0; i < 6; i++) tone(3000 + Math.random() * 2500, 0.12 + Math.random() * 0.18, { type: Math.random() < 0.5 ? 'sine' : 'triangle', vol: 0.03, when: 0.05 + Math.random() * 0.5, attack: 0.002 }); },
    splash: () => (noise(0.7, { f: 4000, f2: 300, type: 'lowpass', vol: 0.45, attack: 0.005 }), notes([523, 659, 784, 1047], 0.07, { type: 'triangle', vol: 0.08, dur: 0.18 })),
    moon: () => { tone(70, 1.6, { f2: 45, type: 'sawtooth', vol: 0.12 }); noise(1.6, { f: 200, type: 'lowpass', vol: 0.25 }); },
    laser: () => (tone(1400, 0.45, { f2: 180, type: 'sawtooth', vol: 0.1 }), tone(700, 0.45, { f2: 90, type: 'square', vol: 0.06 })),
    goldegg: () => notes([784, 988, 1175, 1568, 1976], 0.08, { type: 'triangle', vol: 0.1, dur: 0.22 }),
    grow: () => { for (let i = 0; i < 8; i++) tone(220 * Math.pow(1.12, i), 0.18, { type: 'triangle', vol: 0.07, when: i * 0.17 }); noise(1.4, { f: 300, f2: 1200, q: 2, vol: 0.06 }); },
    stomp: () => ready('stomp', 60) && (noise(0.12, { f: 320, type: 'lowpass', vol: 0.25 }), tone(95, 0.12, { f2: 45, vol: 0.22 })),
    over: () => ready(null, 0, true) && notes([523, 392, 330, 262], 0.22, { type: 'triangle', vol: 0.13, dur: 0.3 }),
    undo: () => ready(null, 0, true) && tone(800, 0.09, { f2: 480, vol: 0.08 }),
    arm: () => ready(null, 0, true) && tone(600, 0.12, { f2: 1200, type: 'square', vol: 0.05 }),
    wink: () => ready('wink', 60, true) && tone(1500, 0.28, { f2: 260, vol: 0.08 }),
    // 3D printer: lowered in on a whine, a stepper-motor buzz each pass, a chime when done, grinding when jammed
    printerIn: () => (tone(160, 1.4, { f2: 420, type: 'sawtooth', vol: 0.05 }), noise(1.4, { f: 400, f2: 1200, q: 2, vol: 0.05 })),
    printPass: () => ready('printPass', 120) && (tone(190, 0.09, { type: 'square', vol: 0.03 }), tone(285, 0.07, { type: 'square', vol: 0.025, when: 0.08 })),
    printDone: () => notes([660, 880, 1320], 0.1, { type: 'triangle', vol: 0.1, dur: 0.16 }),
    // ice: a frosty crackle coming in, glassy clinks, a scrape as cubes slide, a crunch when one breaks
    iceIn: () => { crackle(1.1, { vol: 0.14, f: 6000, density: 70, hpf: 3500 }); notes([1568, 2093, 2637, 3136], 0.09, { type: 'triangle', vol: 0.05, dur: 0.35 }); },
    iceHit: () => ready('iceHit', 45) && tone(2200 + dripRand() * 1400, 0.09, { type: 'triangle', vol: 0.045, attack: 0.002 }),
    iceSlide: () => ready('iceSlide', 90) && noise(0.32, { f: 2600, f2: 1400, q: 3, vol: 0.07, attack: 0.02 }),
    iceLand: () => ready('iceLand', 70) && (tone(1700 + dripRand() * 500, 0.07, { type: 'triangle', vol: 0.04, attack: 0.002 }), noise(0.06, { f: 3000, q: 2, vol: 0.08 })),
    iceBreak: () => ready('iceBreak', 50) && (noise(0.14, { f: 5000, type: 'highpass', vol: 0.28, attack: 0.001 }), notes([3136, 2637, 2349], 0.035, { type: 'triangle', vol: 0.035, dur: 0.12 })),
    iceMelt: () => { noise(1.3, { f: 1400, f2: 250, type: 'lowpass', vol: 0.22, attack: 0.05 }); tone(900, 1.1, { f2: 260, vol: 0.05 }); },
    iceWin: () => notes([1047, 1319, 1568, 2093, 2637], 0.07, { type: 'triangle', vol: 0.09, dur: 0.3 }),
    jam: () => (crackle(0.9, { vol: 0.25, f: 900, density: 120, hpf: 300 }), tone(120, 0.9, { f2: 70, type: 'sawtooth', vol: 0.1, vib: 25 })),
  };
  // the UFO's beam hums while balls are flying
  function setHum(active) {
    if (!ac || !on) active = false;
    if (active && !hum && ac && ac.state === 'running') {
      const o = ac.createOscillator(), f = ac.createBiquadFilter(), g = ac.createGain(), l = ac.createOscillator(), lg = ac.createGain();
      o.type = 'sawtooth'; o.frequency.value = 95; f.type = 'lowpass'; f.frequency.value = 420;
      l.frequency.value = 5; lg.gain.value = 6; l.connect(lg); lg.connect(o.frequency);
      g.gain.value = 0.0001; g.gain.exponentialRampToValueAtTime(0.05, ac.currentTime + 0.3);
      o.connect(f); f.connect(g); g.connect(master); o.start(); l.start();
      hum = { o, l, g };
    } else if (!active && hum) {
      const h = hum; hum = null;
      h.g.gain.cancelScheduledValues(ac.currentTime); h.g.gain.setValueAtTime(h.g.gain.value, ac.currentTime);
      h.g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.25);
      h.o.stop(ac.currentTime + 0.3); h.l.stop(ac.currentTime + 0.3);
    }
  }
  return {
    unlock, setHum,
    pause(hidden) {
      if (!ac) return;
      if (hidden) { ac.suspend().catch(() => {}); return; }
      // coming back: try to resume; if iOS refuses, the next tap rebuilds the context
      ac.resume().catch(() => {}); const mine = ac;
      setTimeout(() => { if (ac === mine && ac.state !== 'running') stale = true; }, 300);
    },
    play(name, arg) { if (!on || !ac || ac.state !== 'running') return; try { if (FX[name]) FX[name](arg); } catch (e) {} },
    get on() { return on; },
    get running() { return !!ac && ac.state === 'running'; },
    // must be called from inside a tap, so iOS lets the audio start
    set(v) {
      on = v; localStorage.setItem('bounceblocks.sound', on ? '1' : '0');
      if (!on) { setHum(false); return on; }
      unlock();
      if (ac) { if (ac.state === 'running') FX.ding(); else ac.resume().then(() => { if (on) FX.ding(); }).catch(() => {}); }
      return on;
    },
    toggle() { return this.set(!on); },
  };
})();
// iOS only lets audio start from a finished tap (touchend/click), so listen for all of these
for (const ev of ['pointerup', 'touchend', 'click', 'keydown'])
  document.addEventListener(ev, () => Sound.unlock(), { capture: true, passive: true });
// go quiet when the app is in the background
document.addEventListener('visibilitychange', () => { if (document.hidden) Sound.setHum(false); Sound.pause(document.hidden); });

// ---------- saving ----------
function save() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ S, undo: undoSnap, over: mode === 'over' }, strip)); } catch (e) {}
  if (S.level > best) { best = S.level; localStorage.setItem(BEST_KEY, best); }
  updateHud();
}
// A saved game is only used if it has the basic shape of one; anything else starts a new game
function saneState(s) {
  const num = v => typeof v === 'number' && Number.isFinite(v);
  return !!s && typeof s === 'object' && num(s.level) && s.level >= 1 && num(s.balls) && Array.isArray(s.blocks)
    && s.blocks.every(b => b && typeof b === 'object' && num(b.c) && num(b.r) && num(b.hp));
}
function saneSnap(t) { try { return typeof t === 'string' && saneState(JSON.parse(t)) ? t : null; } catch (e) { return null; } }
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (d && saneState(d.S)) {
      S = d.S; S.barrels = S.barrels || 0; S.robots = S.robots || []; S.stats = S.stats || {}; S.flamingos = S.flamingos || []; S.eggs = S.eggs || []; S.power = S.power || { rocket: 0, missile: 0 }; oldChain();
      for (const b of S.blocks) if (b.bomb && !b.bv) { b.bomb = Math.max(b.bomb * 2, 2); b.bv = 2; } undoSnap = saneSnap(d.undo); mode = d.over ? 'over' : 'aim';
      return true;
    }
  } catch (e) {}
  return false;
}

// ---------- geometry ----------
// Now and then (from SHAPE_FROM) a block is a hexagon or an octagon instead. Their slanted faces
// turn a ball through set angles: an octagon's corners at 45 degrees, a hexagon's faces at 60
// degrees (flat top, points at the sides) or 30 degrees (point at the top and bottom).
const SHAPE_FROM = 6, HEX_K = 0.5 / Math.sqrt(3), OCT_K = 1 / (2 + Math.SQRT2);
function blockPoly(b) {
  if (b.ice) return icePoly(b);
  const x0 = b.c + M, x1 = b.c + (b.bridge ? 2 : 1) - M, y0 = b.r + M, y1 = b.r + 1 - M;
  if (b.shape === 'hex' || b.shape === 'oct') {
    const w = x1 - x0, xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
    if (b.shape === 'oct') { const k = w * OCT_K; return [[x0 + k, y0], [x1 - k, y0], [x1, y0 + k], [x1, y1 - k], [x1 - k, y1], [x0 + k, y1], [x0, y1 - k], [x0, y0 + k]]; }
    const k = w * HEX_K;
    return b.o ? [[x0, y0 + k], [xm, y0], [x1, y0 + k], [x1, y1 - k], [xm, y1], [x0, y1 - k]]   // point at the top
      : [[x0 + k, y0], [x1 - k, y0], [x1, ym], [x1 - k, y1], [x0 + k, y1], [x0, ym]];           // flat top
  }
  if (b.shape !== 'tri') return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  switch (b.o) {
    case 0: return [[x0, y0], [x1, y1], [x0, y1]]; // right angle bottom-left
    case 1: return [[x1, y0], [x1, y1], [x0, y1]]; // bottom-right
    case 2: return [[x0, y0], [x1, y0], [x1, y1]]; // top-right
    default: return [[x0, y0], [x1, y0], [x0, y1]]; // top-left
  }
}
function polyCentroid(p) {
  let x = 0, y = 0; for (const q of p) { x += q[0]; y += q[1]; } return [x / p.length, y / p.length];
}
// circle of radius rad vs convex polygon: returns {nx, ny, pen} or null
function collide(px, py, pts, rad = R) {
  const [cx, cy] = polyCentroid(pts);
  let inside = true, bestD = Infinity, qx = 0, qy = 0, minDepth = Infinity, enx = 0, eny = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const ex = b[0] - a[0], ey = b[1] - a[1], len = Math.hypot(ex, ey);
    let nx = ey / len, ny = -ex / len;
    if ((a[0] - cx) * nx + (a[1] - cy) * ny < 0) { nx = -nx; ny = -ny; }
    const sd = (px - a[0]) * nx + (py - a[1]) * ny;
    if (sd > 0) inside = false;
    if (-sd < minDepth) { minDepth = -sd; enx = nx; eny = ny; }
    let t = ((px - a[0]) * ex + (py - a[1]) * ey) / (len * len);
    t = Math.max(0, Math.min(1, t));
    const sx = a[0] + ex * t, sy = a[1] + ey * t, d = Math.hypot(px - sx, py - sy);
    if (d < bestD) { bestD = d; qx = sx; qy = sy; }
  }
  if (inside) return { nx: enx, ny: eny, pen: rad + minDepth };
  if (bestD < rad && bestD > 1e-9) return { nx: (px - qx) / bestD, ny: (py - qy) / bestD, pen: rad - bestD };
  return null;
}

// A convex polygon with each edge moved inwards by d.
function insetPoly(p, d) {
  const n = p.length, [cx, cy] = polyCentroid(p), lines = [];
  for (let i = 0; i < n; i++) {
    const a = p[i], b = p[(i + 1) % n], ex = b[0] - a[0], ey = b[1] - a[1], len = Math.hypot(ex, ey);
    let nx = ey / len, ny = -ex / len;
    if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) { nx = -nx; ny = -ny; }   // point the normal inwards
    lines.push([a[0] + nx * d, a[1] + ny * d, ex, ey]);
  }
  return lines.map((B, i) => {
    const A = lines[(i + n - 1) % n], t = ((B[0] - A[0]) * B[3] - (B[1] - A[1]) * B[2]) / (A[2] * B[3] - A[3] * B[2]);
    return [A[0] + A[2] * t, A[1] + A[3] * t];
  });
}
// Blocks are drawn with rounded corners (roundPoly), smaller on triangles so their points don't
// shrink away. A polygon rounded by r is its core, inset by r, grown by r all round, so a ball hits
// it when it comes within R + r of the core.
const CANDY_R = 0.14, CANDY_R_TRI = 0.05;
function candyRadius(p) { return p.length === 3 ? CANDY_R_TRI : CANDY_R; }
const corePolys = new WeakMap();
function coreOf(poly) {
  let q = corePolys.get(poly);
  if (!q) { q = insetPoly(poly, candyRadius(poly)); corePolys.set(poly, q); }
  return q;
}

let cellMap = new Map();
function rebuildMap() {
  cellMap = new Map();
  for (const b of S.blocks) { b.poly = blockPoly(b); cellMap.set(b.r * COLS + b.c, b); if (b.bridge) cellMap.set(b.r * COLS + b.c + 1, b); }
}
function blockAt(c, r) { return (c < 0 || c >= COLS || r < 0) ? null : cellMap.get(r * COLS + c) || null; }

// find deepest block contact for a ball position
function findHit(x, y, vy = 0) {
  const c0 = Math.floor(x), r0 = Math.floor(y);
  let best = null;
  for (let r = r0 - 1; r <= r0 + 1; r++) for (let c = c0 - 1; c <= c0 + 1; c++) {
    const b = blockAt(c, r);
    if (!b || b.ice) continue;
    // a bridge only stands in the way at its two ends: under (and over) the span is open
    if (b.bridge && x > b.c + M && x < b.c + 2 - M) continue;
    const h = b.bridge || b.leaf ? collide(x, y, b.poly) : collide(x, y, coreOf(b.poly), R + candyRadius(b.poly));
    if (h && (!best || h.pen > best.pen)) { best = h; best.b = b; if (b.bridge) best.side = Math.abs(h.nx) > 0.6; }
  }
  // ice cubes can be part-way between cells, so they are checked on their own
  if (iceScene()) for (const b of S.blocks) {
    if (!b.ice || Math.abs(b.c + 0.5 + (b.ice.dx || 0) - x) > 1.2 || Math.abs(b.r + 0.5 + (b.ice.dy || 0) - y) > 1.2) continue;
    const h = collide(x, y, b.poly || (b.poly = icePoly(b)));
    if (h && (!best || h.pen > best.pen)) { best = h; best.b = b; }
  }
  const mn = moon();
  if (mn && !mn.dying) {
    const [cx, cy] = moonCentre(mn), dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
    if (d < MOON_R + R && d > 1e-6) { const pen = MOON_R + R - d; if (!best || pen > best.pen) best = { nx: dx / d, ny: dy / d, pen, b: null }; }
  }
  const pp = printPoly();
  if (pp && x > PR_C0 - 1 && x < PR_C1 + 1) {
    const h = collide(x, y, pp);
    if (h && (!best || h.pen > best.pen)) { best = h; best.b = null; best.print = true; }
  }
  // fever ledges are one-way: balls pass up through them and only bounce when falling onto them
  if (S.fever && vy > 0) for (const L of S.fever.ledges) {
    if (y < L.y - 0.5 || y > L.y - LEDGE_T + 0.02) continue;
    const h = collide(x, y, L.poly ||= ledgePoly(L));
    if (h && (!best || h.pen > best.pen)) { best = h; best.b = null; }
  }
  return best;
}

function fixAngle(o) {
  // keep balls from travelling almost flat forever
  if (o.missile) return;
  const sp = o.boost ? Math.hypot(o.vx, o.vy) : SPEED, min = 0.12 * sp;   // a boosted ball keeps its speed
  if (Math.abs(o.vy) < min) {
    o.vy = o.vy <= 0 ? -min : min;
    o.vx = Math.sign(o.vx || 1) * Math.sqrt(sp * sp - min * min);
  }
}

// ---------- effects on blocks ----------
function damage(b, amt, goo, side) {
  if (!S.blocks.includes(b)) return;
  if (b.bridge && !side) return;   // a bridge only counts a ball hitting one of its ends
  if (b.spore === true) sporeBud(b);
  else if (!goo && b.goo && S.chain && b.goo === S.chain.id) gooPulse(b, amt);
  st('damage', Math.min(amt, Math.max(0, b.hp)));
  b.hp -= amt;
  b.flash = 0.12;
  if (b.hp <= 0) destroy(b);
}
function destroy(b) {
  const i = S.blocks.indexOf(b);
  if (i < 0) return;
  S.blocks.splice(i, 1);
  cellMap.delete(b.r * COLS + b.c);
  if (b.bridge) { cellMap.delete(b.r * COLS + b.c + 1); bridgeFall(b); }
  st('blocks'); shotBlocks++; if (b.bomb) st('bombs');
  if (b.robot) spawnRobot(b);
  if (b.cat) spawnCat(b);
  if (b.penguin) spawnPenguins(b);
  if (b.seed) dropSeed(b);
  if (b.leaf) { st('leaves'); burst(b.c + 0.5, b.r + 0.5, '#7be05a', 10); checkGoldenEgg(); }
  if (b.goo && S.chain && b.goo === S.chain.id) colonyLoss(b);
  if (S.blocks.length === 0 && mode === 'run' && !clearedThisTurn) boardCleared();
  burst(b.c + (b.bridge ? 1 : 0.5), b.r + 0.5, b.bomb ? '#ffb347' : b.ice ? '#bfe9ff' : colorFor(b), b.bomb ? 26 : 12);
  Sound.play(b.bomb ? 'bomb' : b.ice ? 'iceBreak' : 'pop');
  if (b.ice) iceGone(b);
  maybeReveal(b);
  if (b.bomb) {
    // two-ring blast: the 8 neighbours take 3x the bomb's level, the ring beyond takes 1x
    flashes.push({ c: b.c - 2, r: b.r - 2, w: 5, h: 5, color: '255,120,40', t: 0.25 });
    flashes.push({ c: b.c - 1, r: b.r - 1, w: 3, h: 3, color: '255,200,80', t: 0.4 });
    burst(b.c + 0.5, b.r + 0.5, '#ff6a2a', 30);
    shake = 0.25;
    if (ufoActive() && Math.abs(S.ufo.x - (b.c + 0.5)) < 2.6 && Math.abs(S.ufo.y - (b.r + 0.5)) < 2.6) ufoDestroyed();
    for (let r = b.r - 2; r <= b.r + 2; r++) for (let c = b.c - 2; c <= b.c + 2; c++) {
      const n = blockAt(c, r); if (!n) continue;
      const inner = Math.abs(r - b.r) <= 1 && Math.abs(c - b.c) <= 1;
      damage(n, inner ? b.bomb * 3 : b.bomb);
    }
  }
}
// ---------- chain sets ----------
// A spore block buds the first time anything hits it: gloopy strands reach out to four other blocks,
// taken from as many rows as there are. Hit any block in the colony and a blob of goo runs down the
// strands and hits every other block in it as hard. Wipe out the whole colony for a chain reaction.
const COLONY = 4, GOO = '#a6ff3d', GOO_DK = '#2f7a1f';
let chainFx = [], floats = [], gooPulses = [], gooSplats = [];
function floatText(x, y, s, color) { floats.push({ x, y, s, color, t: 0, life: 1.1 }); }
// saves from before colonies had numbered chain sets: drop them
function oldChain() {
  if (S.chain && !S.chain.ids) S.chain = null;
  for (const b of S.blocks) delete b.chain;
}
const blockDist = (a, b) => Math.hypot(a.c - b.c, a.r - b.r);
function colonyMembers() {
  if (!S.chain) return [];
  const out = [];
  for (const id of S.chain.ids) { const b = S.blocks.find(x => x.id === id); if (b) out.push(b); }
  return out;
}
function sporeBud(b) {
  b.spore = 'budded';
  const rows = {};
  for (const o of S.blocks) if (o !== b && !o.goo && !o.spore && !o.leaf && !o.ice && !o.bridge) (rows[o.r] ||= []).push(o);
  const keys = Object.keys(rows).sort(() => Math.random() - 0.5), pick = [];
  for (const k of keys) rows[k].sort(() => Math.random() - 0.5);
  // one from each row in turn, so the colony spreads up and down the board
  while (pick.length < COLONY && keys.some(k => rows[k].length))
    for (const k of keys) if (rows[k].length && pick.length < COLONY) pick.push(rows[k].pop());
  // thread them from the spore, always on to the nearest one left
  const path = [b];
  while (pick.length) { const at = path[path.length - 1]; pick.sort((x, y) => blockDist(at, x) - blockDist(at, y)); path.push(pick.shift()); }
  const id = S.nextId++;
  for (const o of path) o.goo = id;
  S.chain = { id, ids: path.map(o => o.id), grow: 0 };
  Sound.play('bud');
  burst(b.c + 0.5, b.r + 0.5, GOO, 18);
  floatText(b.c + 0.5, b.r + 0.2, 'It spreads!', '#c4ff8a');
}
// a hit on one colony block sends goo down the strands to all the others
function gooPulse(b, amt) {
  const ids = S.chain.ids, from = ids.indexOf(b.id);
  for (const o of colonyMembers()) {
    if (o === b) continue;
    const to = ids.indexOf(o.id);
    gooPulses.push({ id: S.chain.id, from, to, amt, t: 0, dur: Math.min(0.9, 0.18 * Math.abs(to - from) + 0.12) });
  }
  Sound.play('gloop');
}
function updateGoo(dt) {
  for (const p of gooPulses) {
    if ((p.t += dt) < p.dur) continue;
    p.done = true;
    if (!S.chain || S.chain.id !== p.id) continue;
    const o = S.blocks.find(x => x.id === S.chain.ids[p.to]);
    if (o) { burst(o.c + 0.5, o.r + 0.5, GOO, 6); damage(o, p.amt, true); }
  }
  gooPulses = gooPulses.filter(p => !p.done);
}
function colonyLoss(b) {
  burst(b.c + 0.5, b.r + 0.5, GOO, 14);
  if (!colonyMembers().length) chainReaction(b);
}
function chainReaction(b) {
  S.chain = null; gooPulses = []; st('chains');
  Sound.play('chain');
  banner = { t: 0, life: 2.4, title: 'CHAIN REACTION!', sub: 'Goo splashes the blocks nearby', hue: 95 };
  shake = 0.15;
  const x = b.c + 0.5, y = b.r + 0.5;
  burst(x, y, GOO, 30);
  // globs land on the blocks within two cells and take a fifth off each one's number
  const near = S.blocks.filter(o => !o.bridge && Math.hypot(o.c + 0.5 - x, o.r + 0.5 - y) <= 2.3).sort(() => Math.random() - 0.5);
  chainFx.push({ x, y, splash: near, left: near.length, t: 0.12, last: null, arcs: [] });
}
// one jump: arc to the nearest live block (not the one just hit) and damage it
function chainJump(fx) {
  if (fx.splash) {   // a goo splash: every glob flies out from the same spot
    fx.left--;
    const o = fx.splash.shift();
    if (!o || !S.blocks.includes(o)) return;
    const x = o.c + 0.5, y = o.r + 0.5;
    fx.arcs.push({ x0: fx.x, y0: fx.y, x1: x, y1: y, t: 0.35, seed: 0 });
    Sound.play('splat'); burst(x, y, GOO, 8);
    gooSplats.push({ c: o.c, r: o.r, born: performance.now() / 1000, drips: [0.15, 0.5, 0.82].map(u => ({ u: u + (Math.random() - 0.5) * 0.12, d: 0.35 + Math.random() * 0.5 })) });
    damage(o, Math.max(1, Math.ceil(o.hp * 0.2)));
    return;
  }
  let best = null, bd = 1e9;
  for (const o of S.blocks) {
    if (o === fx.last || o.bridge) continue;
    const d = Math.hypot(o.c + 0.5 - fx.x, o.r + 0.5 - fx.y);
    if (d < bd) { bd = d; best = o; }
  }
  fx.left--;
  if (!best) { fx.left = 0; return; }
  const x = best.c + 0.5, y = best.r + 0.5;
  fx.arcs.push({ x0: fx.x, y0: fx.y, x1: x, y1: y, t: 0.35, seed: Math.random() * 1e9 | 0 });
  Sound.play('zap');
  burst(x, y, GOO, 8);
  fx.x = x; fx.y = y; fx.last = best;
  damage(best, fx.dmg);
}
function updateChainFx(dt) {
  for (const fx of chainFx) {
    if (fx.left > 0 && (fx.t -= dt) <= 0) { fx.t += fx.splash ? 0.06 : 0.09; chainJump(fx); }
    fx.arcs = fx.arcs.filter(a => (a.t -= dt) > 0);
  }
  chainFx = chainFx.filter(fx => fx.left > 0 || fx.arcs.length);
}
// finish any reaction still running (turn ended early, or a robot set one off between turns)
function resolveChainFx() {
  for (const p of gooPulses) p.t = p.dur;
  updateGoo(0);
  for (const fx of chainFx) while (fx.left > 0) chainJump(fx);
  chainFx = [];
}
function areaBlocks(c, r) {
  const out = [];
  for (let y = r - 1; y <= r + 1; y++) for (let x = c - 1; x <= c + 1; x++) { const b = blockAt(x, y); if (b && !b.bridge) out.push(b); }
  return out;
}

function triggerItem(it, ball) {
  Sound.play({ plus: 'ding', zapH: 'zap', zapV: 'zap', zapX: 'zap', portalIn: 'warp', portalOut: 'warp', rocketPU: 'pickup', missilePU: 'pickup', steerPU: 'pickup' }[it.kind] || it.kind);
  const cx = it.c + 0.5, cy = it.r + 0.5;
  switch (it.kind) {
    case 'plus':
      collected++; removeItem(it); burst(cx, cy, '#7ef0a8', 8); break;
    case 'steerPU':
      S.power.steer = (S.power.steer || 0) + STEER_SHOTS; removeItem(it);
      burst(cx, cy, '#5ff0e0', 18);
      floatText(cx, cy - 0.3, `{steer} ${STEER_SHOTS} steers stored`, '#5ff0e0');
      updateHud(); break;
    case 'rocketPU': case 'missilePU': {
      const k = it.kind === 'rocketPU' ? 'rocket' : 'missile';
      S.power[k] = (S.power[k] || 0) + PU_SHOTS; removeItem(it);
      burst(cx, cy, '#ffd54a', 16);
      floatText(cx, cy - 0.3, k === 'rocket' ? `{rocket} 1 in ${ROCKET_EVERY} · ${PU_SHOTS} shots` : `{missile} 1 in ${MISSILE_EVERY}, max ${MISSILE_MAX} · ${PU_SHOTS} shots`, '#ffd54a');
      updateHud(); break;
    }
    case 'zapH': case 'zapV': case 'zapX': {
      it.used = true;
      const hits = [];
      if (it.kind !== 'zapV') { strike(true, it.r); for (const b of S.blocks) if (b.r === it.r && !b.bridge) hits.push(b); }
      if (it.kind !== 'zapH') { strike(false, it.c); for (const b of S.blocks) if (b.c === it.c && !b.bridge && !hits.includes(b)) hits.push(b); }
      st('zaps');
      for (const b of hits) { burst(b.c + 0.5, b.r + 0.5, '#9be7ff', 4); damage(b, ball.power); }
      break;
    }
    case 'scatter': {
      it.used = true;
      const a = (-Math.PI / 2) + (Math.random() - 0.5) * Math.PI * 0.85;
      ball.vx = Math.cos(a) * SPEED; ball.vy = Math.sin(a) * SPEED; fixAngle(ball);
      burst(cx, cy, '#ff7ad9', 6); break;
    }
    case 'fire': it.used = true; ball.power = Math.min(8, ball.power * 2); break;
    case 'life':
      // each ball can take lives from a given ring once, or a straight up-and-down ball would never stop
      if ((ball.rings ||= []).includes(it.id)) break;
      ball.rings.push(it.id); it.used = true; ball.lives += 2; break;
    case 'split': {
      // too many balls out to add more: the splitter stays put and splits the stream instead, sending
      // balls alternately left and right, and faster
      if (balls.length > 400) {
        it.flip = !it.flip;
        ball.boost = SPLIT_BOOST;
        splitAngle(ball, SPEED * SPLIT_BOOST);
        if (it.flip) ball.vx = -ball.vx;
        ball.color = '#b9a8ff';
        break;
      }
      if (ball.clone) break;
      it.used = true;
      splitAngle(ball, Math.hypot(ball.vx, ball.vy));
      balls.push({ x: ball.x, y: ball.y, vx: -ball.vx, vy: ball.vy, power: ball.power, lives: ball.lives,
        clone: true, inside: new Set([it.id]) });
      break;
    }
    case 'freeze':
      // stored for later (up to FREEZE_MAX); with a full store it freezes the next turn straight away
      removeItem(it); burst(cx, cy, '#9ad7ff', 14);
      if ((S.freezes || 0) < FREEZE_MAX) { S.freezes = (S.freezes || 0) + 1; st('freezes'); floatText(cx, cy - 0.3, '{freeze} Freeze stored', '#9ad7ff'); }
      else { freezeNext = true; floatText(cx, cy - 0.3, '{freeze} Frozen next turn', '#9ad7ff'); }
      break;
    case 'halve':
      for (const b of areaBlocks(it.c, it.r)) { b.hp = Math.ceil(b.hp / 2); b.flash = 0.2; }
      flashes.push({ c: it.c - 1, r: it.r - 1, w: 3, h: 3, color: '126,240,168', t: 0.35 });
      removeItem(it); break;
    case 'double':
      for (const b of areaBlocks(it.c, it.r)) { b.hp *= 2; b.flash = 0.2; }
      flashes.push({ c: it.c - 1, r: it.r - 1, w: 3, h: 3, color: '255,70,100', t: 0.35 });
      removeItem(it); break;
    case 'portalIn': case 'portalOut': {
      if (ball.missile) break;   // missiles fly straight over portals and black holes
      // two-way: orange sends to blue, blue sends back to orange. With several
      // portals on the other side, balls are shared out between them in turn.
      const into = it.kind === 'portalIn';
      const outs = S.items.filter(i => i.kind === (into ? 'portalOut' : 'portalIn'));
      if (!outs.length || (ball.tp || 0) >= 6) break;   // cap stops endless loops between portals
      ball.tp = (ball.tp || 0) + 1;
      const dst = outs[into ? portalTurn++ % outs.length : portalBack++ % outs.length];
      burst(ball.x, ball.y, into ? '#ff9a3d' : '#5fd4ff', 6);
      ball.x = dst.c + 0.5; ball.y = dst.r + 0.5; ball.trail = [];
      ball.inside.add(dst.id); st('portals');
      burst(ball.x, ball.y, into ? '#5fd4ff' : '#ff9a3d', 6);
      break;
    }
    case 'hole':
      if (ball.missile) break;
      ball.dead = true; burst(ball.x, ball.y, '#9b6bff', 5); break;
  }
}
function removeItem(it) { const i = S.items.indexOf(it); if (i >= 0) S.items.splice(i, 1); }

// ---------- board clear ----------
function boardCleared() {
  Sound.play('clear');
  clearedThisTurn = true;
  st('clears');
  S.barrels++;
  banner = { t: 0, life: 2.8, title: 'BOARD CLEARED!', sub: '+1 Double barrel {dbl}', clear: true };
  const cols = ['#ffd54a', '#ff7ad9', '#7ef0a8', '#5fd4ff', '#ff8a3d', '#b9a8ff', '#fff'];
  for (let i = 0; i < 160; i++) {
    parts.push({ x: Math.random() * W, y: -0.3 - Math.random() * 2, vx: (Math.random() - 0.5) * 2,
      vy: Math.random() * 2, t: 2.2 + Math.random() * 1.2, color: cols[i % cols.length],
      rot: Math.random() * 6, vr: (Math.random() - 0.5) * 12, conf: true });
  }
  for (let k = 0; k < 5; k++) burst(1 + Math.random() * 5, 2 + Math.random() * 6, cols[k], 18);
  // every ball in play shoots up and bursts like a firework; the turn then ends
  balls.forEach((o, i) => {
    if (i < 40) rockets.push({ x: o.x, y: o.y, vx: (Math.random() - 0.5) * 1.5, vy: -3 - Math.random() * 3,
      fuse: 0.25 + Math.random() * 0.9, color: o.color && o.color !== '#fff' ? o.color : cols[i % cols.length], trail: [] });
    else burst(o.x, o.y, cols[i % cols.length], 6);
    o.dead = true;
  });
  queue = 0;
}
function explodeRocket(k) {
  Sound.play('firework');
  const n = 46, palette = [k.color, '#fff', k.color, '#ffd54a'];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.2, sp = 2.2 + Math.random() * 1.6;
    parts.push({ x: k.x, y: k.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: 0.9 + Math.random() * 0.7,
      color: palette[i % palette.length], spark: true });
  }
  flashes.push({ c: k.x - 0.6, r: k.y - 0.6, w: 1.2, h: 1.2, color: '255,255,255', t: 0.12 });
}

// ---------- robots ----------
// A robot block that is destroyed turns into a robot. While balls are flying it hops
// from block to block, stomping each one it lands on. It runs out after 8 stomps.
const HOP = 0.42;
function spawnRobot(b) {
  Sound.play('robot');
  st('robots');
  S.robots = S.robots || [];
  S.robots.push({ id: S.nextId++, c: b.c, r: b.r, left: 8, power: Math.max(1, Math.ceil(b.robot / 2)), cd: 0.6, born: 0 });
  flashes.push({ c: b.c - 0.2, r: b.r - 0.2, w: 1.4, h: 1.4, color: '143,211,255', t: 0.35 });
  burst(b.c + 0.5, b.r + 0.5, '#8fd3ff', 20);
}
function robotTarget(rb) {
  const near = [];
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    if (!dr && !dc) continue;
    const b = blockAt(rb.c + dc, rb.r + dr); if (b && !b.bridge) near.push(b);   // robots can't hurt bridges
  }
  if (near.length) { const b = near[rnd(near.length)]; return [b.c, b.r]; }
  if (blockAt(rb.c, rb.r) && !blockAt(rb.c, rb.r).bridge) return [rb.c, rb.r];   // nothing next door: stomp again
  let best = null, bd = Infinity;                           // walk towards the nearest block
  for (const b of S.blocks) { if (b.bridge) continue; const d = Math.hypot(b.c - rb.c, b.r - rb.r); if (d < bd) { bd = d; best = b; } }
  if (!best) return null;
  return [rb.c + Math.sign(best.c - rb.c), rb.r + Math.sign(best.r - rb.r)];
}
function robotLand(rb) {
  const b = blockAt(rb.c, rb.r);
  if (b) {
    b.squash = 0.25; rb.left--; Sound.play('stomp');
    burst(rb.c + 0.5, rb.r + 0.2, '#cfd8e6', 8);
    // takes away 30% of the block's number; a block down to 20 or less is crushed outright
    damage(b, b.hp <= 20 ? b.hp : Math.ceil(b.hp * 0.3));
  }
  rb.hop = null; rb.cd = 0.18;
}
function updateRobots(dt) {
  if (!S.robots || !S.robots.length) return;
  for (const rb of S.robots) {
    rb.born = Math.min(1, (rb.born || 0) + dt * 2.5);
    if (rb.hop) { if ((rb.hop.t += dt / HOP) >= 1) robotLand(rb); continue; }
    if (rb.left <= 0) continue;
    if ((rb.cd -= dt) > 0) continue;
    const tgt = robotTarget(rb);
    if (!tgt) { rb.cd = 0.5; rb.hops = 99; continue; }
    rb.hops = (rb.hops || 0) + 1;
    rb.hop = { fc: rb.c, fr: rb.r, t: 0 }; Sound.play('hop');
    rb.c = Math.max(0, Math.min(COLS - 1, tgt[0])); rb.r = Math.max(0, Math.min(ROWS - 1, tgt[1]));
    rb.face = Math.sign(rb.c - rb.hop.fc) || rb.face || 1;
  }
  S.robots = S.robots.filter(rb => {
    if (rb.left > 0 || rb.hop) return true;
    burst(rb.c + 0.5, rb.r + 0.4, '#8fd3ff', 16); burst(rb.c + 0.5, rb.r + 0.4, '#ffd54a', 8);
    return false;
  });
}
function drawRobot(rb, time) {
  let x = rb.c + 0.5, y = rb.r + 0.5, hopT = 0;
  if (rb.hop) {
    hopT = rb.hop.t; const e = Math.min(1, hopT);
    x = rb.hop.fc + 0.5 + (rb.c - rb.hop.fc) * e;
    y = rb.hop.fr + 0.5 + (rb.r - rb.hop.fr) * e - Math.sin(Math.PI * e) * 0.6;
  }
  const crouch = rb.hop ? 0 : Math.max(0, 0.18 - rb.cd) * 0.4; // squat just before jumping
  const standing = !rb.hop && blockAt(rb.c, rb.r);
  const sc = (0.4 + 0.6 * (rb.born ?? 1)) * (standing ? 0.78 : 1);
  ctx.save(); ctx.translate(x, y + (standing ? -0.1 : 0.08)); ctx.scale(sc * (rb.face || 1), sc);
  // shadow
  if (!rb.hop) { ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(0, 0.33, 0.24, 0.05, 0, 0, Math.PI * 2); ctx.fill(); }
  const steel = ctx.createLinearGradient(-0.2, 0, 0.2, 0);
  steel.addColorStop(0, '#9aa7bb'); steel.addColorStop(0.5, '#e8eef7'); steel.addColorStop(1, '#7b879b');
  const leg = rb.hop ? 0.1 : 0.16 - crouch;
  // legs
  ctx.fillStyle = '#5d6879';
  ctx.fillRect(-0.12, 0.12, 0.07, leg); ctx.fillRect(0.05, 0.12, 0.07, leg);
  ctx.fillStyle = '#3c4555';
  ctx.fillRect(-0.15, 0.12 + leg, 0.11, 0.04); ctx.fillRect(0.04, 0.12 + leg, 0.11, 0.04);
  ctx.translate(0, crouch);
  // arms: up while jumping, swinging otherwise
  const swing = rb.hop ? -1.2 : Math.sin(time / 200) * 0.3;
  ctx.strokeStyle = '#5d6879'; ctx.lineWidth = 0.05; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-0.17, -0.02); ctx.lineTo(-0.17 - 0.12 * Math.cos(swing + 1.2), -0.02 + 0.14 * Math.sin(swing + 1.2)); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0.17, -0.02); ctx.lineTo(0.17 + 0.12 * Math.cos(-swing + 1.2), -0.02 + 0.14 * Math.sin(-swing + 1.2)); ctx.stroke();
  ctx.lineCap = 'butt';
  // body
  ctx.fillStyle = steel; roundRect(-0.17, -0.08, 0.34, 0.22, 0.05); ctx.fill();
  ctx.fillStyle = rb.left > 2 ? '#7ef0a8' : '#ff7a8a';
  ctx.fillRect(-0.09, -0.02, 0.18 * rb.left / 8, 0.04); // battery bar
  // head
  ctx.fillStyle = steel; roundRect(-0.15, -0.32, 0.3, 0.22, 0.06); ctx.fill();
  const blink = (time + rb.id * 700) % 2600 < 120;
  ctx.fillStyle = '#5fd4ff';
  if (blink) { ctx.fillRect(-0.09, -0.22, 0.06, 0.012); ctx.fillRect(0.03, -0.22, 0.06, 0.012); }
  else { ctx.beginPath(); ctx.arc(-0.06, -0.22, 0.035, 0, Math.PI * 2); ctx.arc(0.06, -0.22, 0.035, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = '#3c4555'; ctx.fillRect(-0.06, -0.15, 0.12, 0.02);
  // antenna
  ctx.strokeStyle = '#7b879b'; ctx.lineWidth = 0.02;
  ctx.beginPath(); ctx.moveTo(0, -0.32); ctx.lineTo(0, -0.4); ctx.stroke();
  ctx.fillStyle = Math.floor(time / 300) % 2 ? '#ff4a6a' : '#ffd54a';
  ctx.beginPath(); ctx.arc(0, -0.42, 0.03, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // stomps left
  text(String(rb.left), x + 0.32, y - (standing ? 0.36 : 0.28), 0.2, NUM, '#8fd3ff');
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// ---------- UFO hazard ----------
// From level 25 a flying saucer can arrive. It wanders slowly over the board for a
// few turns; balls that enter its tractor beam are pulled up and abducted.
// A bomb going off near it shoots it down.
const UFO_FROM = 25, BEAM_LEN = 4.6, BEAM_SPREAD = 0.36, REEL = 0.8;
let abducted = [];
function maybeSpawnUfo() {
  if (S.ufo || S.level < UFO_FROM || !chance(0.08)) return;
  const left = chance(0.5);
  S.ufo = { x: left ? -1.5 : W + 1.5, y: 1 + Math.random() * 2, tx: 1.5 + Math.random() * (W - 3),
    ty: 1.5 + Math.random() * 3, turns: 3 + rnd(3), t: 0 };
  Sound.play('ufo');
  banner = { t: 0, life: 2.6, title: 'UFO INCOMING!', sub: 'Its beam steals balls. Bombs shoot it down.', hue: 110 };
}
function ufoActive() { const u = S.ufo; return u && !u.leaving && u.x > 0.3 && u.x < W - 0.3; }
function updateUfo(dt) {
  const u = S.ufo; if (!u) return;
  if (!u.leaving && (ufoIdleT -= dt) <= 0) { ufoIdleT = 5 + Math.random() * 5; Sound.play('ufoIdle'); }
  u.t = (u.t || 0) + dt;
  if (u.leaving) {
    u.vy = (u.vy || 0) - 7 * dt; u.y += u.vy * dt;
    if (Math.random() < 0.6) parts.push({ x: u.x + (Math.random() - 0.5) * 0.6, y: u.y + 0.2, vx: 0, vy: 1, t: 0.35, color: '#9dff7a' });
    if (u.y < -2) S.ufo = null;
    return;
  }
  if (mode === 'run' && ufoActive() && Math.random() < 0.5) {
    const below = 0.6 + Math.random() * (BEAM_LEN - 0.6), off = (Math.random() - 0.5) * 2 * (below * BEAM_SPREAD + 0.3);
    parts.push({ x: u.x + off, y: u.y + below, vx: -off * 1.6, vy: -below * 1.6, t: 0.6, color: 'rgba(190,255,160,0.8)' });
  }
  const dx = u.tx - u.x, dy = u.ty - u.y, d = Math.hypot(dx, dy);
  const entering = u.x < 0.3 || u.x > W - 0.3;
  const sp = entering ? 3.2 : 0.55;
  if (entering && Math.random() < 0.7) parts.push({ x: u.x - Math.sign(dx) * 0.6, y: u.y, vx: -Math.sign(dx) * 0.5, vy: 0, t: 0.3, color: '#cfe8ff' });
  if (d < 0.08) { u.tx = 0.9 + Math.random() * (W - 1.8); u.ty = 1.2 + Math.random() * (ROWS - 5.5); }
  else {
    // ease in and out between waypoints
    const m = Math.min(d, sp * dt * Math.min(1, 0.35 + d / 1.5));
    u.x += dx / d * m; u.y += dy / d * m; u.vx = dx / d * sp;
  }
}
// tractor beam: a cone below the saucer
function tractor(o, h) {
  if (!ufoActive()) return false;
  const u = S.ufo, dx = u.x - o.x, dy = u.y - o.y, d = Math.hypot(dx, dy);
  const below = -dy;
  const inBeam = below > -0.3 && below < BEAM_LEN && Math.abs(dx) < Math.max(0, below) * BEAM_SPREAD + 0.4;
  if (inBeam) {
    // strong pull, strongest near the ship; time spent in the beam (weighted the same way) gets the ball caught
    const k = 1 - Math.max(0, below) / BEAM_LEN;
    const a = 75 * k * k + 10;
    o.vx += dx / d * a * h; o.vy += dy / d * a * h;
    const sp = Math.hypot(o.vx, o.vy); o.vx *= SPEED / sp; o.vy *= SPEED / sp;
    o.color = '#9dff7a';
    o.beamT = (o.beamT || 0) + h * (0.1 + k * k);
  }
  if (d < 0.5 || (o.beamT || 0) > 0.1) {
    // caught: it leaves play and is reeled up into the saucer
    o.dead = true;
    abducted.push({ x: o.x, y: o.y, t: REEL, ang: Math.random() * 6.28, color: o.color || '#fff' });
    return true;
  }
  return false;
}
function ufoDestroyed() {
  Sound.play('boom', true);
  const u = S.ufo;
  st('ufos');
  S.ufo = null; S.barrels = (S.barrels || 0) + 1;
  shake = 0.6;
  burst(u.x, u.y, '#ffffff', 30); burst(u.x, u.y, '#9dff7a', 30); burst(u.x, u.y, '#ffb347', 30);
  for (let i = 0; i < 24; i++) {
    const a = Math.random() * Math.PI * 2, sp = 1 + Math.random() * 3;
    parts.push({ x: u.x, y: u.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 1, t: 1 + Math.random(),
      color: i % 2 ? '#aab3c5' : '#6b7385', rot: Math.random() * 6, vr: (Math.random() - 0.5) * 14, conf: true });
  }
  flashes.push({ c: u.x - 1.5, r: u.y - 1.5, w: 3, h: 3, color: '200,255,170', t: 0.4 });
  // everything it stole (including balls still being reeled in) bursts back out into play
  const stolen = (u.eaten || 0) + abducted.length;
  abducted = [];
  const n = Math.min(stolen, 200);
  for (let i = 0; i < n; i++) {
    const a = (i / Math.max(1, n)) * Math.PI * 2 + Math.random() * 0.3;
    const o = { x: u.x, y: u.y, vx: Math.cos(a) * SPEED, vy: Math.sin(a) * SPEED, power: 1, lives: 0,
      clone: true, extra: true, inside: new Set(), color: '#9dff7a' };
    fixAngle(o); balls.push(o);
  }
  banner = { t: 0, life: 2.8, title: 'UFO DOWN!', sub: stolen ? `${stolen} stolen balls back · +1 Double barrel {dbl}` : '+1 Double barrel {dbl}' };
}

function drawBeam(u, time) {
  const run = mode === 'run', top = u.y + 0.12, bot = u.y + BEAM_LEN;
  const w0 = 0.35, w1 = BEAM_LEN * BEAM_SPREAD + 0.35;
  const g = ctx.createLinearGradient(0, top, 0, bot);
  const a = (run ? 0.32 : 0.16) + 0.05 * Math.sin(time / 120);
  g.addColorStop(0, `rgba(157,255,122,${a})`); g.addColorStop(1, 'rgba(157,255,122,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(u.x - w0, top); ctx.lineTo(u.x + w0, top); ctx.lineTo(u.x + w1, bot); ctx.lineTo(u.x - w1, bot); ctx.closePath(); ctx.fill();
  // rings rising up the beam
  ctx.lineWidth = 0.03;
  for (let k = 0; k < 4; k++) {
    const ph = ((time / 900) + k / 4) % 1, y = bot - ph * (bot - top), w = w0 + (w1 - w0) * (y - top) / (bot - top);
    ctx.strokeStyle = `rgba(200,255,180,${(run ? 0.5 : 0.25) * ph})`;
    ctx.beginPath(); ctx.ellipse(u.x, y, w * 0.95, 0.07 + 0.05 * (1 - ph), 0, 0, Math.PI * 2); ctx.stroke();
  }
}
function drawUfo(u, time) {
  const bob = Math.sin(time / 380) * 0.07, x = u.x, y = u.y + bob;
  const tilt = u.leaving ? 0 : Math.max(-0.18, Math.min(0.18, (u.vx || 0) * 0.12));
  const g = u.gulp > 0 ? Math.sin(u.gulp / 0.22 * Math.PI) * 0.18 : 0;
  ctx.save(); ctx.translate(x, y); ctx.rotate(tilt); ctx.scale(1 + g, 1 - g * 0.5);
  // glow
  const glow = ctx.createRadialGradient(0, 0.05, 0.1, 0, 0.05, 0.9);
  glow.addColorStop(0, 'rgba(157,255,122,0.25)'); glow.addColorStop(1, 'rgba(157,255,122,0)');
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0, 0.05, 0.9, 0, Math.PI * 2); ctx.fill();
  // dome with pilot
  const dome = ctx.createRadialGradient(-0.08, -0.25, 0.02, 0, -0.12, 0.32);
  dome.addColorStop(0, 'rgba(230,250,255,0.95)'); dome.addColorStop(1, 'rgba(90,170,220,0.55)');
  ctx.fillStyle = '#7dff6a';
  ctx.beginPath(); ctx.ellipse(0, -0.15, 0.1, 0.12, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#111';
  const blink = (time % 3000) < 120 ? 0.005 : 0.035;
  ctx.beginPath(); ctx.ellipse(-0.04, -0.16, 0.025, blink, -0.4, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(0.04, -0.16, 0.025, blink, 0.4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = dome; ctx.beginPath(); ctx.ellipse(0, -0.06, 0.28, 0.3, 0, Math.PI, 0); ctx.fill();
  // hull
  const hull = ctx.createLinearGradient(0, -0.15, 0, 0.17);
  hull.addColorStop(0, '#eef2f8'); hull.addColorStop(0.5, '#9aa3b5'); hull.addColorStop(1, '#4b5263');
  ctx.fillStyle = hull; ctx.beginPath(); ctx.ellipse(0, 0, 0.58, 0.16, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#3a4050'; ctx.beginPath(); ctx.ellipse(0, 0.1, 0.32, 0.09, 0, 0, Math.PI); ctx.fill();
  // chasing rim lights
  for (let i = 0; i < 7; i++) {
    const a = Math.PI * (0.08 + 0.84 * i / 6), lx = -Math.cos(a) * 0.46, ly = Math.sin(a) * 0.08;
    const on = Math.floor(time / 110) % 7 === i;
    ctx.fillStyle = on ? '#fff' : `hsl(${(time / 8 + i * 50) % 360},90%,60%)`;
    ctx.beginPath(); ctx.arc(lx, ly, on ? 0.05 : 0.035, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  // turns left
  if (!u.leaving && u.turns > 0) {
    for (let i = 0; i < u.turns; i++) {
      ctx.fillStyle = 'rgba(157,255,122,0.9)';
      ctx.beginPath(); ctx.arc(x + (i - (u.turns - 1) / 2) * 0.14, y + 0.33, 0.04, 0, Math.PI * 2); ctx.fill();
    }
  }
  if (u.eaten) text(`${u.eaten} stolen`, x, y - 0.55, 0.18, LABEL, '#9dff7a');
}

// ---------- power-ups: rocket balls and guided missiles ----------
// Now and then a destroyed block reveals a power-up. A ball that touches it collects it, and it
// lasts for your next 3 shots: 1 ball in 20 is a rocket (big damage), 1 in 30 a guided missile
// that homes in on a block and destroys it, wherever you aimed, up to MISSILE_MAX a shot.
const ROCKET_EVERY = 20, MISSILE_EVERY = 30, MISSILE_MAX = 3, PU_SHOTS = 3;
// Rarest of all: the steering joystick. It stores 2 steers; tap its button before a shot to use one,
// then drag while the stream is still coming out to change where the rest of the balls go. Random reveals are rare (0.25%), but if
// one hasn't turned up for STEER_GAP levels the next block destroyed is sure to hide one.
const STEER_SHOTS = 2, STEER_GAP = 70;
// freezes are stored when collected and used when the player chooses; at most this many at once
const FREEZE_MAX = 3;
let rocketShot = false, missileShot = false, steerShot = false, steering = false, launchIdx = 0;
function maybeReveal(b) {
  if (S.level < 8 || S.items.some(it => it.c === b.c && it.r === b.r)) return;
  const x = Math.random();
  if (S.lastSteer == null) S.lastSteer = S.level;
  const steerDue = S.level >= 20 && (x < 0.0025 || S.level - S.lastSteer >= STEER_GAP);
  const kind = steerDue ? 'steerPU' : x < 0.01 ? 'rocketPU' : (S.level >= 15 && x < 0.017) ? 'missilePU' : null;   // 1% rocket, 0.7% missile
  if (!kind) return;
  if (kind === 'steerPU') S.lastSteer = S.level;
  S.items.push({ id: S.nextId++, c: b.c, r: b.r, kind, born: 0 });
  Sound.play('reveal');
  burst(b.c + 0.5, b.r + 0.5, '#ffd54a', 10);
}
function rocketPower() { return Math.max(4, Math.ceil(S.level / 4)); }
// which balls in the stream are special: every Nth, and with a short stream the last one or two
function streamKind(i, total) {
  if (missileShot && ((i % MISSILE_EVERY === MISSILE_EVERY - 1 && i < MISSILE_EVERY * MISSILE_MAX) || (total < MISSILE_EVERY && i === total - 1))) return 'missile';
  if (rocketShot && (i % ROCKET_EVERY === ROCKET_EVERY - 1 || (total < ROCKET_EVERY && i === Math.max(0, total - (missileShot ? 2 : 1))))) return 'rocket';
  return null;
}
// the missile goes for the most dangerous block: the lowest one, nearest the launcher
function missileTarget(o) {
  let best = null, bs = -Infinity;
  for (const b of S.blocks) { if (b.bridge) continue; const sc = b.r * 10 - Math.abs(b.c + 0.5 - o.x); if (sc > bs) { bs = sc; best = b; } }
  return best;
}
function steerMissile(o, h) {
  if (!o.target || !S.blocks.includes(o.target)) { o.target = missileTarget(o); o.chase = 0; }
  o.age = (o.age || 0) + h; o.chase = (o.chase || 0) + h;
  // Something in the way (the orb, a ledge, a wall of blocks)? After a while chasing one block,
  // switch to the nearest other one; as a last resort, blow up the nearest block outright.
  if (o.target && o.chase > 1.2) {
    let best = null, bd = Infinity;
    for (const b of S.blocks) { if (b === o.target || b.bridge) continue; const d = Math.hypot(b.c + 0.5 - o.x, b.r + 0.5 - o.y); if (d < bd) { bd = d; best = b; } }
    if (best) { o.target = best; o.chase = 0; }
  }
  if (o.age > 3.5 && o.target) { missileBlast(o, o.target); return; }
  const t = o.target;
  if (!t) { o.missile = false; o.rocket = true; o.power = rocketPower(); fixAngle(o); return; }   // nothing left to chase
  const want = Math.atan2(t.r + 0.5 - o.y, t.c + 0.5 - o.x), cur = Math.atan2(o.vy, o.vx);
  let d = want - cur; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
  const rate = 7 + o.age * 8, turn = Math.max(-rate * h, Math.min(rate * h, d)), a = cur + turn, sp = SPEED * 0.75;
  o.vx = Math.cos(a) * sp; o.vy = Math.sin(a) * sp;
  if (Math.random() < 0.08) parts.push({ x: o.x - o.vx * 0.02, y: o.y - o.vy * 0.02, vx: (Math.random() - 0.5) * 0.4, vy: (Math.random() - 0.5) * 0.4, t: 0.5, color: 'rgba(210,210,225,0.6)' });
}
function missileBlast(o, b, side) {
  o.dead = true;
  Sound.play('missile');
  shake = Math.max(shake, 0.18);
  const L = S.level;
  // takes out the block it hits; the blocks either side take a light knock
  flashes.push({ c: b.c - 1, r: b.r + 0.1, w: 3, h: 0.8, color: '255,90,90', t: 0.25 });
  burst(b.c + 0.5, b.r + 0.5, '#ff5a5a', 22); burst(b.c + 0.5, b.r + 0.5, '#fff', 10);
  const next = [blockAt(b.c - 1, b.r), blockAt(b.c + (b.bridge ? 2 : 1), b.r)].filter(Boolean);
  damage(b, b.hp, false, side);
  for (const n of next) damage(n, Math.max(1, Math.ceil(L / 4)));
}

// ---------- bridges ----------
// A bridge spans two cells. Balls pass under the arch (and over the deck): only a ball that hits
// one of its two ends counts, so it has to be worn down from the side. Bombs, lightning, goo,
// robots, halvers and doublers leave it alone. Two looks: Venice's stone Rialto and Cambridge's
// wooden Mathematical Bridge.
const BRIDGE_FROM = 8, BRIDGE_MAX = 2;
function maybeBridge(L) {
  if (L < BRIDGE_FROM || S.scene || S.fever || S.blocks.filter(b => b.bridge).length >= BRIDGE_MAX || !chance(0.07)) return;
  const plain = b => b.r === 0 && b.shape === 'sq' && !b.bomb && !b.robot && !b.cat && !b.penguin && !b.bridge;
  const fresh = S.blocks.filter(plain), lefts = fresh.filter(a => fresh.some(o => o.c === a.c + 1));
  if (!lefts.length) return;
  const a = lefts[rnd(lefts.length)], o = fresh.find(x => x.c === a.c + 1);
  S.blocks.splice(S.blocks.indexOf(o), 1);
  a.bridge = chance(0.5) ? 'rialto' : 'math';
  a.hp = Math.max(a.hp, o.hp);
}
function bridgeFall(b) {
  const stone = b.bridge === 'rialto' ? ['#f4ecd8', '#cdbd98', '#9c8a66'] : ['#a07850', '#6e4f33', '#c9a06a'];
  for (let i = 0; i < 3; i++) burst(b.c + 0.35 + i * 0.65, b.r + 0.55, stone[i], 10);
  shake = Math.max(shake, 0.12);
}

// ---------- scenes ----------
// Every 50 levels, from level 50, a scene takes over for a few turns: one picked at random,
// never the same one twice running.
const SCENE_FROM = 50, SCENE_EVERY = 50, SCENES = ['fever', 'beanstalk', 'moon', 'printer', 'ice'];
function maybeStartScene() {
  if (S.fever || S.scene || S.level < SCENE_FROM || (S.level - SCENE_FROM) % SCENE_EVERY !== 0) return;
  const pool = SCENES.filter(k => k !== S.lastScene);
  startScene(pool[rnd(pool.length)]);
}
function startScene(kind) {
  S.lastScene = kind;
  if (kind === 'fever') startFever(); else if (kind === 'moon') startMoon(); else if (kind === 'printer') startPrinter(); else if (kind === 'ice') startIce(); else startBeanstalk();
}

// ---------- beanstalk scene ----------
// A block in the new row hides a magic bean. Break it and the bean drops to the floor, rolls to the
// nearer side and sprouts: a beanstalk winds up through the gaps (balls pass straight through it),
// wiping out black holes and lightning in its way and wrapping tendrils round some blocks. Bean leaves
// sprout into the empty spaces beside it: 20-point obstacles you have to clear to reach what's behind.
// Each stalk carries seed pods: hit one and its bean drops and sprouts another stalk (up to 3).
// Clear every leaf and a golden goose egg drops from the top of a stalk, smashing every block below it.
// Otherwise it keeps sprouting leaves for 4 turns, then withers.
const BEAN_TURNS = 4, LEAF_HP = 20, GROW_TIME = 1.6, MAX_STALKS = 3, POD_R = 0.24;
let beans = [], wither = null, goldEgg = null;   // falling beans, withering stalks, falling egg: animation only
function startBeanstalk() {
  const row = S.blocks.filter(b => b.r === 0 && !b.goo && !b.spore && !b.bomb && !b.robot && !b.cat && !b.penguin);
  const b = row.length ? row[rnd(row.length)] : S.blocks.filter(x => !x.goo && !x.spore)[0];
  if (!b) return;
  b.seed = true; delete b.o; b.shape = 'sq';
  S.scene = { kind: 'beanstalk', phase: 'seed', turns: BEAN_TURNS, stalks: [] };
  Sound.play('fever');
  banner = { t: 0, life: 3, title: 'MAGIC BEAN!', sub: 'Break the bean block to see what grows', hue: 110 };
}
function beanScene() { const sc = S.scene; if (!sc || sc.kind !== 'beanstalk') return null;
  if (!sc.stalks) sc.stalks = sc.path ? [{ col: sc.side, path: sc.path, grow: 1, tendrils: sc.tendrils || [], pods: [] }] : [];   // older saves
  return sc; }
function addBlock(b) { b.poly = blockPoly(b); S.blocks.push(b); cellMap.set(b.r * COLS + b.c, b); }
function dropSeed(b) {
  const sc = beanScene(); if (!sc) return;
  const col = b.c + 0.5 < W / 2 ? 0 : COLS - 1;
  beans.push({ x: b.c + 0.5, y: b.r + 0.5, vy: 0, rot: 0, col, roll: true });
  if (sc.phase === 'seed') sc.phase = 'falling';
  Sound.play('reveal');
}
// the stalk's route: from the floor in its column up to the top, stepping sideways into gaps
function stalkPath(col) {
  const path = []; let c = col;
  for (let r = ROWS - 1; r >= 0; r--) {
    if (blockAt(c, r) && !blockAt(c, r).leaf) {
      const opts = [c - 1, c + 1].filter(x => x >= 0 && x < COLS && !blockAt(x, r));
      if (opts.length) c = opts[rnd(opts.length)];
    }
    path.push([c, r]);
  }
  return path;
}
function clearStalkWay(st1) {
  const on = new Set(st1.path.map(([c, r]) => r * COLS + c));
  S.items = S.items.filter(it => {
    if (!on.has(it.r * COLS + it.c) || !(it.kind === 'hole' || it.kind.startsWith('zap'))) return true;
    burst(it.c + 0.5, it.r + 0.5, it.kind === 'hole' ? '#6b3cff' : '#7fdcff', 14); Sound.play('wink');
    return false;
  });
}
function sproutLeaves(st1, n) {
  const on = new Set(), spots = [];
  for (const k of beanScene().stalks) for (const [c, r] of k.path || []) on.add(r * COLS + c);
  for (const [c, r] of st1.path) for (const [dc, dr] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const x = c + dc, y = r + dr;
    if (x < 0 || x >= COLS || y < 0 || y > ROWS - 3 || on.has(y * COLS + x) || blockAt(x, y)) continue;
    if (S.items.some(it => it.c === x && it.r === y)) continue;
    if (!spots.some(q => q[0] === x && q[1] === y)) spots.push([x, y]);
  }
  for (let k = 0; k < n && spots.length; k++) {
    const [x, y] = spots.splice(rnd(spots.length), 1)[0];
    addBlock({ id: S.nextId++, c: x, r: y, hp: LEAF_HP, shape: 'sq', leaf: true, sprout: 0, flip: chance(0.5) });
  }
}
function pickTendrils(st1) {
  const near = [];
  for (const [c, r] of st1.path) for (const dc of [-1, 1]) { const b = blockAt(c + dc, r); if (b && !b.leaf) near.push([b.id, dc]); }
  st1.tendrils = near.filter(() => chance(0.5)).slice(0, 4);
}
// seed pods hang off a stalk part way up, on alternate sides
function addPods(st1) {
  st1.pods = [];
  if (beanScene().stalks.length >= MAX_STALKS) return;
  const idx = [...Array(ROWS - 3).keys()].map(i => i + 2).sort(() => Math.random() - 0.5).slice(0, 2);
  idx.forEach((i, k) => st1.pods.push({ id: S.nextId++, i, s: k % 2 ? 1 : -1 }));
}
function podPos(st1, pod) {
  const [c, r] = st1.path[pod.i];
  return [Math.max(0.25, Math.min(W - 0.25, c + 0.5 + pod.s * 0.32)), r + 0.62];
}
function growStalk(col) {
  const sc = beanScene();
  rebuildMap();
  const st1 = { col, path: stalkPath(col), grow: 0, tendrils: [], pods: [] };
  sc.stalks.push(st1); sc.phase = 'grown';
  st('beanstalks'); Sound.play('grow');
  if (sc.stalks.length === 1) banner = { t: 0, life: 2.6, title: 'BEANSTALK!', sub: `Clear every leaf for a golden egg`, hue: 110 };
  else floatText(col + 0.5, FLOOR - 1.2, 'Another beanstalk!', '#9cf07a');
  return st1;
}
function finishGrowing(st1, first) {
  st1.grow = 1; clearStalkWay(st1); pickTendrils(st1); addPods(st1); sproutLeaves(st1, first ? 5 + rnd(3) : 3 + rnd(2));
  checkGoldenEgg();
}
// a ball touching a seed pod knocks it off: its bean drops and sprouts another stalk
function podHit(o) {
  const sc = beanScene(); if (!sc || sc.phase !== 'grown') return;
  for (const st1 of sc.stalks) {
    if (st1.grow < 1 || !st1.pods) continue;
    for (const pod of st1.pods) {
      const [px, py] = podPos(st1, pod);
      if (Math.hypot(o.x - px, o.y - py) < POD_R + R) {
        st1.pods = st1.pods.filter(q => q !== pod);
        burst(px, py, '#9cf07a', 12); Sound.play('crack');
        if (sc.stalks.length + beans.length < MAX_STALKS) {
          // the bean pops out and rolls to a column well away from the other stalks
          const taken = sc.stalks.map(k => k.col).concat(beans.map(bn => bn.col));
          const far = [...Array(COLS).keys()].filter(c => taken.every(t => Math.abs(t - c) >= 2));
          const col = far.length ? far.sort((a, b) => Math.abs(a - px) - Math.abs(b - px))[0] : rnd(COLS);
          beans.push({ x: px, y: py, vy: -3, rot: 0, col, roll: true });
        }
        return;
      }
    }
  }
}
// every leaf gone: the golden goose egg drops from the top of a stalk
function checkGoldenEgg() {
  const sc = beanScene();
  if (!sc || sc.phase !== 'grown' || sc.egg || goldEgg || beans.length || sc.stalks.some(k => k.grow < 1)) return;
  if (S.blocks.some(b => b.leaf)) return;
  sc.egg = true;
  const st1 = sc.stalks[rnd(sc.stalks.length)], col = st1.path[st1.path.length - 1][0];
  goldEgg = { x: col + 0.5, y: -0.4, vy: 0, col, rot: 0 };
  Sound.play('goldegg');
  banner = { t: 0, life: 2.4, title: 'GOLDEN EGG!', sub: 'It smashes everything below it', hue: 48 };
}
function landGoldEgg() {
  const sc = beanScene();
  burst(goldEgg.x, FLOOR - 0.2, '#ffd54a', 30); burst(goldEgg.x, FLOOR - 0.2, '#fff6d8', 16);
  flashes.push({ c: goldEgg.col - 0.5, r: FLOOR - 1.5, w: 2, h: 1.5, color: '255,213,74', t: 0.4 });
  Sound.play('clear'); st('goldeggs');
  if (mode === 'run') collected += 10; else S.balls += 10;
  S.barrels = (S.barrels || 0) + 1;
  floatText(goldEgg.x, FLOOR - 1, '+10 balls · +1 {dbl}', '#ffd54a');
  goldEgg = null;
  if (sc) endBeanstalk('gold');
  updateHud();
}
function endBeanstalk(how) {
  const sc = beanScene(); if (!sc) return;
  wither = { stalks: sc.stalks.map(k => ({ path: k.path })), t: 1, gold: how === 'gold' };
  S.blocks = S.blocks.filter(b => { if (b.leaf) { burst(b.c + 0.5, b.r + 0.5, '#c9b458', 8); return false; } return true; });
  S.scene = null; beans = []; rebuildMap();
  if (how !== 'gold') banner = { t: 0, life: 2.4, title: 'THE BEANSTALK WITHERS', sub: 'The leaves fall away', hue: 50 };
}
function updateBean(dt) {
  if (wither && (wither.t -= dt) <= 0) wither = null;
  for (const b of S.blocks) if (b.leaf && b.sprout != null && b.sprout < 1) b.sprout = Math.min(1, b.sprout + dt * 3);
  const sc = beanScene(); if (!sc) return;
  beans = beans.filter(bn => {
    if (bn.y < FLOOR - 0.1) {
      bn.vy += 20 * dt; bn.y += bn.vy * dt; bn.rot += dt * 6;
      if (bn.y >= FLOOR - 0.1) { bn.y = FLOOR - 0.1; Sound.play('catland'); }
      return true;
    }
    const tx = bn.roll ? bn.col + 0.5 : bn.x, dx = tx - bn.x;
    bn.x += Math.sign(dx) * Math.min(Math.abs(dx), dt * 4); bn.rot += Math.sign(dx) * dt * 14;
    if (Math.abs(dx) > 0.02) return true;
    if (sc.stalks.length < MAX_STALKS) growStalk(bn.roll ? bn.col : Math.max(0, Math.min(COLS - 1, Math.floor(bn.x))));
    return false;
  });
  for (const st1 of sc.stalks) if (st1.grow < 1) {
    st1.grow = Math.min(1, st1.grow + dt / GROW_TIME);
    if (st1.grow >= 1) { st1.grow = 0.999; finishGrowing(st1, sc.stalks[0] === st1); Sound.play('pop'); }
  }
  if (goldEgg) {
    const e = goldEgg; e.vy = Math.min(9, e.vy + 12 * dt); e.y += e.vy * dt; e.rot = Math.sin(e.y * 3) * 0.2;
    if (Math.random() < 0.5) parts.push({ x: e.x + (Math.random() - 0.5) * 0.3, y: e.y - 0.2, vx: 0, vy: -0.5, t: 0.4, color: '#ffe680', spark: true });
    const b = blockAt(e.col, Math.floor(e.y + 0.2));
    if (b) { burst(b.c + 0.5, b.r + 0.5, '#ffd54a', 12); shake = Math.max(shake, 0.12); damage(b, b.hp); }
    if (e.y >= FLOOR - 0.25) landGoldEgg();
  }
}
// end of each turn while the beanstalk is up: finish anything mid-air, regrow through the new gaps
function beanTurn() {
  const sc = beanScene(); if (!sc) return;
  rebuildMap();
  for (const bn of beans) if (sc.stalks.length < MAX_STALKS) finishGrowing(growStalk(bn.roll ? bn.col : Math.max(0, Math.min(COLS - 1, Math.floor(bn.x)))), sc.stalks.length === 1);
  beans = [];
  for (const st1 of sc.stalks) if (st1.grow < 1) finishGrowing(st1, sc.stalks[0] === st1);
  if (goldEgg) {   // drop the rest of the way at once
    for (let r = Math.max(0, Math.floor(goldEgg.y)); r < ROWS; r++) { const b = blockAt(goldEgg.col, r); if (b) damage(b, b.hp); }
    landGoldEgg(); return;
  }
  // leaves that reach the danger row wilt rather than end the game
  S.blocks = S.blocks.filter(b => { if (b.leaf && b.r >= ROWS - 1) { burst(b.c + 0.5, b.r + 0.5, '#7be05a', 8); return false; } return true; });
  rebuildMap();
  if (sc.phase !== 'grown') return;
  if (--sc.turns <= 0) { endBeanstalk('wither'); return; }
  sc.stalks.forEach((st1, k) => { st1.path = stalkPath(st1.col); clearStalkWay(st1); pickTendrils(st1); sproutLeaves(st1, k ? 1 : 2 + rnd(2)); });
  checkGoldenEgg();
}
// drawing: stalks behind the blocks; tendrils, pods, beans and the egg on top
function stalkPoints(path) {
  const pts = [[path[0][0] + 0.5, FLOOR]];
  for (const [c, r] of path) pts.push([c + 0.5, r + 0.5]);
  pts.push([path[path.length - 1][0] + 0.5, -0.3]);
  return pts;
}
function drawStalk(time) {
  const sc = beanScene();
  const live = sc && sc.phase === 'grown';
  const list = live ? sc.stalks : wither ? wither.stalks : [];
  if (!list.length) return;
  const fade = live ? 1 : wither.t;
  ctx.save(); ctx.globalAlpha = fade; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const grownPts = [];
  for (const st1 of list) {
    if (!st1.path) continue;
    const pts = stalkPoints(st1.path), k = live ? Math.min(1, st1.grow) : 1;
    let total = 0; const seg = [];
    for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(l); total += l; }
    const left = total * (k * k * (3 - 2 * k));
    const trace = (w, col) => {
      ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath();
      let rem = left; ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length && rem > 0; i++) {
        const f = Math.min(1, rem / seg[i - 1]); rem -= seg[i - 1];
        const [x0, y0] = pts[i - 1], x1 = x0 + (pts[i][0] - x0) * f, y1 = y0 + (pts[i][1] - y0) * f;
        const sw = Math.sin(time / 600 + i) * 0.12;
        ctx.quadraticCurveTo((x0 + x1) / 2 + 0.25 * (i % 2 ? 1 : -1) + sw, (y0 + y1) / 2, x1, y1);
      }
      ctx.stroke();
    };
    const gold = !live && wither.gold;
    trace(0.2, live ? '#2f7d32' : gold ? '#8a7a2a' : '#7a6a3a');
    trace(0.11, live ? '#5fcf4f' : gold ? '#e8c84a' : '#a89a5a');
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      acc += seg[i - 1]; if (acc > left) break;
      const [x, y] = pts[i], side = i % 2 ? 1 : -1, sway = Math.sin(time / 500 + i) * 0.15;
      ctx.fillStyle = live ? '#4fbf3f' : '#9a8a4a';
      ctx.save(); ctx.translate(x, y + 0.2); ctx.rotate(side * (0.9 + sway));
      ctx.beginPath(); ctx.ellipse(0, -0.14, 0.06, 0.14, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
    if (live && st1.grow >= 0.999) for (let i = 1; i < pts.length - 1; i++) grownPts.push(pts[i]);
  }
  // stems from the nearest stalk out to each bean leaf, growing as the leaf sprouts
  if (live) for (const b of S.blocks) {
    if (!b.leaf) continue;
    const lx = b.c + 0.5, ly = b.r + 0.5;
    let best = null, bd = Infinity;
    for (const q of grownPts) { const d = Math.hypot(q[0] - lx, q[1] - ly); if (d < bd) { bd = d; best = q; } }
    if (!best || bd > 2.6) continue;
    const g = b.sprout == null ? 1 : b.sprout, dx = lx - best[0], dy = ly - best[1], d = Math.hypot(dx, dy) || 1;
    const ex = best[0] + dx * (1 - 0.32 / d) * g, ey = best[1] + dy * (1 - 0.32 / d) * g;
    const mx = (best[0] + ex) / 2 - dy / d * 0.12, my = (best[1] + ey) / 2 - 0.15 + dx / d * 0.05;
    for (const [w, col] of [[0.08, '#2f7d32'], [0.04, '#5fcf4f']]) {
      ctx.strokeStyle = col; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(best[0], best[1]); ctx.quadraticCurveTo(mx, my, ex, ey); ctx.stroke();
    }
  }
  ctx.restore();
}
function drawTendrils(time) {
  const sc = beanScene(); if (!sc || sc.phase !== 'grown') return;
  ctx.save(); ctx.lineCap = 'round';
  for (const st1 of sc.stalks) {
    if (st1.grow < 0.999) continue;
    ctx.strokeStyle = '#6fe05a'; ctx.lineWidth = 0.055; ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 3 * dpr;
    for (const [id, dc] of st1.tendrils || []) {
      const b = S.blocks.find(x => x.id === id); if (!b) continue;
      // a vine reaching over from the stalk side and curling round the block's top corner
      const x0 = dc < 0 ? b.c + 1 : b.c, sx = dc < 0 ? -1 : 1, y0 = b.r + 0.75;
      ctx.beginPath(); ctx.moveTo(x0 - sx * 0.1, y0);
      ctx.bezierCurveTo(x0 + sx * 0.15, y0 - 0.1, x0 + sx * 0.05, b.r + 0.15, x0 + sx * 0.3, b.r + 0.12);
      const cx = x0 + sx * 0.36, cy = b.r + 0.2, wob = Math.sin(time / 700 + id) * 0.3;
      for (let a = 0; a < 5.5; a += 0.3) ctx.lineTo(cx + Math.cos(a * sx + wob) * 0.13 * (1 - a / 7), cy - Math.sin(a + wob) * 0.13 * (1 - a / 7));
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
    // seed pods: a fat pea pod swinging from a short stem
    for (const pod of st1.pods || []) {
      const [px, py] = podPos(st1, pod), sw = Math.sin(time / 400 + pod.id) * 0.25;
      ctx.save(); ctx.translate(px - pod.s * 0.1, py - 0.3); ctx.scale(1.8, 1.8); ctx.rotate(sw * pod.s);
      ctx.strokeStyle = '#2f7d32'; ctx.lineWidth = 0.03; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(pod.s * 0.08, 0.1); ctx.stroke();
      ctx.translate(pod.s * 0.1, 0.24); ctx.rotate(pod.s * 0.5);
      const g = ctx.createLinearGradient(-0.08, 0, 0.08, 0); g.addColorStop(0, '#3f9a2f'); g.addColorStop(1, '#a6e86a');
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, 0, 0.08, 0.17, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(40,90,20,0.55)';
      for (const by of [-0.09, 0, 0.09]) { ctx.beginPath(); ctx.arc(0.02, by, 0.035, 0, Math.PI * 2); ctx.fill(); }
      ctx.strokeStyle = '#d6ff9a'; ctx.lineWidth = 0.015; ctx.beginPath(); ctx.ellipse(0, 0, 0.08, 0.17, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();
}
function drawGoldEgg() {
  if (!goldEgg) return;
  const e = goldEgg;
  ctx.save(); ctx.translate(e.x, e.y); ctx.rotate(e.rot); ctx.scale(1.5, 1.5);
  const glow = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 0.5); glow.addColorStop(0, 'rgba(255,220,90,0.5)'); glow.addColorStop(1, 'rgba(255,220,90,0)');
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0, 0, 0.5, 0, Math.PI * 2); ctx.fill();
  const g = ctx.createRadialGradient(-0.06, -0.08, 0.02, 0, 0, 0.26); g.addColorStop(0, '#fff6c0'); g.addColorStop(0.5, '#ffd54a'); g.addColorStop(1, '#c08a10');
  ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, 0, 0.19, 0.25, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.beginPath(); ctx.ellipse(-0.07, -0.1, 0.04, 0.07, -0.4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
function drawLeafBlock(b) {
  const k = b.sprout == null ? 1 : b.sprout, e = k < 1 ? Math.sin(k * Math.PI / 2) * (1 + 0.25 * Math.sin(k * Math.PI)) : 1;
  ctx.save(); ctx.translate(b.c + 0.5, b.r + 0.5); ctx.scale(e * (b.flip ? -1 : 1), e); ctx.rotate(-0.5);
  const g = ctx.createLinearGradient(-0.4, 0, 0.4, 0);
  g.addColorStop(0, b.flash > 0 ? '#b8ff9a' : '#3fae3a'); g.addColorStop(1, b.flash > 0 ? '#d8ffc8' : '#7be05a');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(-0.46, 0);
  ctx.bezierCurveTo(-0.25, -0.42, 0.3, -0.38, 0.46, 0); ctx.bezierCurveTo(0.3, 0.38, -0.25, 0.42, -0.46, 0); ctx.fill();
  ctx.strokeStyle = '#2a7a28'; ctx.lineWidth = 0.025;
  ctx.beginPath(); ctx.moveTo(-0.44, 0); ctx.lineTo(0.42, 0); ctx.stroke();
  for (const vx of [-0.2, 0, 0.2]) { ctx.beginPath(); ctx.moveTo(vx, 0); ctx.lineTo(vx + 0.12, -0.17); ctx.moveTo(vx, 0); ctx.lineTo(vx + 0.12, 0.17); ctx.stroke(); }
  ctx.restore();
}
function drawBeanShape(x, y, s, rot) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(s, s);
  const g = ctx.createRadialGradient(-0.04, -0.04, 0.01, 0, 0, 0.16);
  g.addColorStop(0, '#c7f07a'); g.addColorStop(1, '#4f9a2a');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.ellipse(0, 0, 0.15, 0.1, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#2f6a1a'; ctx.beginPath(); ctx.ellipse(0, 0.03, 0.04, 0.02, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.beginPath(); ctx.ellipse(-0.05, -0.04, 0.035, 0.018, -0.4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

// ---------- Doom Orb scene ----------
// A giant armoured moon, 3x3 cells, shoves its way in from one side. Blocks in its rows are pushed
// across, and any forced off the far edge are blasted by its laser. It then moves down a row each turn
// like a giant block; if it reaches the bottom the game is over. Balls bounce off it, except for one
// glowing slot on its top or sides. Each ball that goes in feeds flame into the belt round its middle,
// and the fire builds up over the turns. Once MOON_NEED of the balls in the launcher (counted when the
// orb arrives) have gone in, a chain of explosions destroys it and clears the whole board, for
// 5 Double barrels. A stray ball or two no longer finishes it off.
const MOON_NEED = 0.7;
function moonNeed(m = moon()) { return (m && m.need) || Math.max(1, Math.ceil((S.balls || 0) * MOON_NEED)); }
const MOON_R = 1.42, SLOT_HALF = 0.19, MOON_ENTRY = 1.8, MOON_BOOM = 1.5;
let moonEntry = null, moonBoom = null;
function moon() { const sc = S.scene; return sc && sc.kind === 'moon' ? sc : null; }
// it sits half a block in from the wall, so a slot on the wall side can still be reached
const MOON_IN = 0.42;
function moonCentre(m) {
  let x = m.c0 + 1.5 + m.side * MOON_IN;
  if (moonEntry) { const e = Math.min(1, moonEntry.t / MOON_ENTRY), k = 1 - Math.pow(1 - e, 3); x += (1 - k) * -m.side * 4.6; }
  return [x, m.r0 + 1.5];
}
function startMoon() {
  rebuildMap();
  const side = chance(0.5) ? 1 : -1;            // 1: comes in from the left
  const c0 = side > 0 ? 0 : COLS - 3, r0 = 1;
  // slot: somewhere across the top and down the sides (angles measured with y pointing down)
  // the slot is somewhere new every time the orb appears
  let slot, tries = 0;
  do { slot = -Math.PI - 0.35 + Math.random() * (Math.PI + 0.7); }
  while (S.lastSlot != null && Math.abs(slot - S.lastSlot) < 1.0 && ++tries < 50);
  S.lastSlot = slot;
  S.scene = { kind: 'moon', c0, r0, side, slot, seed: 1 + (Math.random() * 1e6 | 0) };
  S.scene.need = moonNeed(S.scene); S.scene.heat = 0;   // the target is fixed now, so the belt never drains as you gain balls   // seed: a different surface each time
  // whatever sits where the orb is heading gets shot out of the way by its death ray as it rolls in
  const lo = side > 0 ? c0 : c0 - 1;            // its edge pokes into a fourth column
  const inWay = (c, r) => c >= lo && c < lo + 4 && r >= r0 && r < r0 + 3;
  const targets = S.blocks.filter(b => inWay(b.c, b.r) || (b.bridge && inWay(b.c + 1, b.r)));
  S.items = S.items.filter(it => !inWay(it.c, it.r));
  for (const rb of S.robots || []) if (inWay(rb.c, rb.r)) rb.c = side > 0 ? lo + 4 : lo - 1;
  rebuildMap();
  moonEntry = { t: 0, targets, fired: false, beams: [], cool: 0 };
  Sound.play('moon');
  banner = { t: 0, life: 3, title: 'DOOM ORB!', sub: 'Fill its belt with fire: keep hitting the glowing slot', hue: 0 };
}
function moonShoot(b) {
  moonEntry.targets.splice(moonEntry.targets.indexOf(b), 1);
  const i = S.blocks.indexOf(b); if (i >= 0) S.blocks.splice(i, 1);
  rebuildMap();
  const x = b.c + 0.5, y = b.r + 0.5;
  moonEntry.beams.push({ x, y, t: 0.18 });
  burst(x, y, '#ff6a2a', 22); burst(x, y, '#ffd54a', 10); burst(x, y, colorFor(b), 8);
  flashes.push({ c: b.c, r: b.r, w: 1, h: 1, color: '255,140,60', t: 0.25 });
  Sound.play('laser'); setTimeout(() => Sound.play('boom'), 60); shake = Math.max(shake, 0.15);
}
function updateMoon(dt) {
  const m = moon();
  if (moonEntry) {
    moonEntry.t += dt;
    const e = Math.min(1, moonEntry.t / MOON_ENTRY), k = 1 - Math.pow(1 - e, 3);
    // shoot each block just before the orb's leading edge reaches it, one shot at a time
    moonEntry.cool -= dt;
    if (m) {
      const [cx] = moonCentre(m), lead = cx + m.side * MOON_R;
      const due = moonEntry.targets.filter(b => e >= 0.95 || (m.side > 0 ? lead + 1.1 >= b.c : lead - 1.1 <= b.c + 1));
      if (due.length && moonEntry.cool <= 0) {
        due.sort((a, b) => m.side * (a.c - b.c) || a.r - b.r);
        moonShoot(due[0]); moonEntry.cool = 0.08;
      }
      if (!moonEntry.fired && !moonEntry.targets.length && e > 0.5) moonEntry.fired = true;
    }
    for (const bm of moonEntry.beams) bm.t -= dt;
    moonEntry.beams = moonEntry.beams.filter(bm => bm.t > 0);
    if (e >= 1 && !moonEntry.targets.length && !moonEntry.beams.length) moonEntry = null;
  }
  if (moonBoom) {
    const prev = moonBoom.t; moonBoom.t += dt;
    const [cx, cy] = [moonBoom.x, moonBoom.y];
    if (Math.floor(moonBoom.t / 0.12) !== Math.floor(prev / 0.12) && moonBoom.t < MOON_BOOM) {
      const a = Math.random() * 6.28, d = Math.random() * MOON_R;
      burst(cx + Math.cos(a) * d, cy + Math.sin(a) * d, chance(0.5) ? '#ff6a2a' : '#ffd54a', 18);
      Sound.play('orbThud'); shake = 0.25;
    }
    // start the final sound early: it sucks inwards first, and its boom lands as the orb blows apart
    if (!moonBoom.snd && moonBoom.t >= MOON_BOOM - 0.92) { moonBoom.snd = true; Sound.play('orbEnd'); }
    if (moonBoom.t >= MOON_BOOM && !moonBoom.done) finishMoon();
    if (moonBoom.t >= MOON_BOOM + 0.8) moonBoom = null;
  }
}
// a ball that reaches the slot sets off the chain reaction
function moonSlot(o) {
  const m = moon(); if (!m || moonEntry || m.dying) return false;
  const [cx, cy] = moonCentre(m), dx = o.x - cx, dy = o.y - cy, d = Math.hypot(dx, dy);
  if (d > MOON_R + R) return false;
  let da = Math.atan2(dy, dx) - m.slot; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
  if (Math.abs(da) > SLOT_HALF) return false;
  // the ball is swallowed and feeds the fire in the belt
  o.dead = true;
  m.heat = (m.heat || 0) + 1;
  const sx = cx + Math.cos(m.slot) * MOON_R, sy = cy + Math.sin(m.slot) * MOON_R;
  burst(sx, sy, '#ffb040', 6);
  if (m.heat < moonNeed()) { Sound.play('orbFeed'); return true; }
  m.dying = true;
  moonBoom = { t: 0, x: cx, y: cy };
  Sound.play('laser');
  banner = { t: 0, life: 2, title: 'CRITICAL!', sub: 'Chain reaction…', hue: 30 };
  return true;
}
function finishMoon() {
  moonBoom.done = true;
  const { x, y } = moonBoom;
  flashes.push({ c: 0, r: 0, w: W, h: FLOOR, color: '255,230,200', t: 0.5 });
  for (let i = 0; i < 4; i++) burst(x, y, ['#fff', '#ffd54a', '#ff6a2a', '#aab3c5'][i], 40);
  shake = 0.8; if (!moonBoom.snd) Sound.play('orbBoom');
  st('moons');
  S.scene = null;
  for (const b of [...S.blocks]) damage(b, b.hp);
  S.barrels = (S.barrels || 0) + 5;
  banner = { t: 0, life: 3, title: 'DOOM ORB DESTROYED!', sub: 'Board cleared · +5 Double barrels {dbl}', clear: true };
  updateHud();
}
// end of turn: finish any explosion, then the moon moves down with the rows
function moonTurn() {
  if (moonEntry) { while (moonEntry.targets.length) moonShoot(moonEntry.targets[0]); moonEntry = null; }
  if (moonBoom && !moonBoom.done) finishMoon();
  const m = moon(); if (!m) return;
  if (!freezeNext) m.r0++;
  m.slot += (Math.random() - 0.5) * 0.6;   // it turns a little each turn
  m.slot = Math.max(-Math.PI - 0.35, Math.min(0.35, m.slot));
}
function moonOver() { const m = moon(); return m && m.r0 + 2 >= ROWS; }
function moonTurnsLeft() { const m = moon(); return m ? Math.max(0, ROWS - 3 - m.r0) : 0; }
// ---- Doom Orb artwork ----
// The orb turns about a vertical axis, so lines of latitude are straight across and anything on
// the surface is placed by longitude and latitude, then squashed towards the rim as it turns
// away. A shading pass over the top keeps it all lit like one ball.
let orbFeat = null, orbFeatSeed = -1;
function orbFeatures(seed) {
  let s = (seed * 7919 + 13) >>> 0 || 1;
  const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
  const out = [], D = Math.PI / 180;
  const add = (kind, n, latMin, latMax, size) => { for (let k = 0; k < n; k++) {
    const lat = (latMin + rnd() * (latMax - latMin)) * D * (rnd() < 0.5 ? -1 : 1);
    out.push({ kind, lon: rnd() * Math.PI * 2, lat, s: size[0] + rnd() * (size[1] - size[0]), ph: rnd() * 6 });
  } };
  add('crater', 12, 15, 65, [0.1, 0.22]);
  add('town', 9, 16, 50, [0.12, 0.16]);
  add('gear', 3, 30, 55, [0.14, 0.18]);
  add('dome', 8, 22, 55, [0.15, 0.22]);
  for (let k = 0; k < 3; k++) out.push({ kind: 'coil', lon: (k + rnd() * 0.5) * Math.PI * 2 / 3, lat: 0, s: 0.13, ph: rnd() * 6 });
  return out;
}
const BELT = 0.19, PIPE_LAT = 0.48;   // belt half-height (in radii), pipe latitude (radians)
function onOrb(cx, cy, lon, lat, rot, fn) {
  const a = lon + rot, x = Math.cos(lat) * Math.sin(a), y = Math.sin(lat), z = Math.cos(lat) * Math.cos(a);
  if (z < 0.04) return;
  ctx.save();
  ctx.translate(cx + x * MOON_R, cy + y * MOON_R);
  const ang = Math.atan2(y, x); ctx.rotate(ang); ctx.scale(z, 1); ctx.rotate(-ang);
  ctx.globalAlpha *= Math.min(1, z * 4);
  fn(z);
  ctx.restore();
}
function circle(x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); }
function drawOrbFeature(f, time, charge) {
  const s = f.s;
  switch (f.kind) {
    case 'crater': {
      const g = ctx.createRadialGradient(s * 0.25, s * 0.3, 0, 0, 0, s);
      g.addColorStop(0, 'rgba(36,30,44,0.7)'); g.addColorStop(1, 'rgba(36,30,44,0.3)');
      ctx.fillStyle = g; circle(0, 0, s); ctx.fill();
      ctx.lineWidth = 0.025;
      ctx.strokeStyle = 'rgba(36,30,44,0.5)'; ctx.beginPath(); ctx.arc(0, 0, s, Math.PI * 1.1, Math.PI * 2.1); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,245,235,0.45)'; ctx.beginPath(); ctx.arc(0, 0, s, Math.PI * 0.1, Math.PI * 1.1); ctx.stroke();
          break;
    }
    case 'dome': {
      ctx.fillStyle = '#4a4552'; circle(0, 0, s * 1.18); ctx.fill();
      ctx.strokeStyle = '#c8963e'; ctx.lineWidth = 0.03; circle(0, 0, s * 1.12); ctx.stroke();
      const g = ctx.createRadialGradient(-s * 0.35, -s * 0.4, s * 0.05, 0, 0, s);
      g.addColorStop(0, '#dafff8'); g.addColorStop(0.45, '#5fd0c6'); g.addColorStop(1, '#1d5f6a');
      ctx.fillStyle = g; circle(0, 0, s); ctx.fill();
      // little lights of the people living inside
      ctx.fillStyle = '#ffd36b';
      for (let k = 0; k < 3; k++) { circle(Math.cos(f.ph + k * 2.1) * s * 0.45, Math.sin(f.ph + k * 2.1) * s * 0.4 + s * 0.15, s * 0.09); ctx.fill(); }
      ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.beginPath(); ctx.ellipse(-s * 0.4, -s * 0.45, s * 0.22, s * 0.1, -0.6, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case 'town': {
      for (let k = 0; k < 3; k++) {
        const x = (k - 1) * s * 0.9, h = s * (0.7 + 0.3 * ((k + f.ph) % 2));
        ctx.fillStyle = '#5a5562'; roundRect(x - s * 0.38, -h / 2, s * 0.76, h, s * 0.12); ctx.fill();
        const lit = (Math.floor(time / 900 + f.ph * 3 + k) % 5) !== 0;
        ctx.fillStyle = lit ? '#ffd36b' : '#3b2c1c'; roundRect(x - s * 0.16, -h / 2 + s * 0.15, s * 0.32, s * 0.26, s * 0.06); ctx.fill();
      }
      break;
    }
    case 'gear': {
      ctx.save(); ctx.rotate(time / 1400 + f.ph);
      ctx.fillStyle = '#6e6a76'; ctx.beginPath();
      for (let k = 0; k < 20; k++) { const a = k * Math.PI / 10, r = k % 2 ? s : s * 0.8; ctx.lineTo(Math.cos(a - 0.12) * r, Math.sin(a - 0.12) * r); ctx.lineTo(Math.cos(a + 0.12) * r, Math.sin(a + 0.12) * r); }
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#3e3a46'; circle(0, 0, s * 0.55); ctx.fill();
      ctx.fillStyle = '#c8963e'; circle(0, 0, s * 0.25); ctx.fill();
      ctx.restore();
      break;
    }
    case 'coil': {
      ctx.fillStyle = '#3e3a46'; roundRect(-s * 0.7, -s * 1.5, s * 1.4, s * 3, s * 0.3); ctx.fill();
      const glow = 0.75 + 0.25 * Math.sin(time / 110 + f.ph) + charge * 0.5;
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, s * 2);
      g.addColorStop(0, `rgba(160,250,255,${Math.min(1, 0.7 * glow)})`); g.addColorStop(1, 'rgba(90,220,255,0)');
      ctx.fillStyle = g; circle(0, 0, s * 2); ctx.fill();
      ctx.fillStyle = '#e6feff'; roundRect(-s * 0.25, -s * 1.15, s * 0.5, s * 2.3, s * 0.2); ctx.fill();
      ctx.strokeStyle = '#c8963e'; ctx.lineWidth = 0.03;
      for (let k = -2; k <= 2; k++) { ctx.beginPath(); ctx.moveTo(-s * 0.45, k * s * 0.45); ctx.lineTo(s * 0.45, k * s * 0.45); ctx.stroke(); }
      break;
    }
  }
}
function drawOrbBody(cx, cy, m, time) {
  const R = MOON_R, rot = time / 7000 * (m ? -m.side : 1), charge = moonEntry && !moonEntry.fired ? 1 : 0;
  const seed = m ? m.seed || 1 : orbFeatSeed;
  if (!orbFeat || seed !== orbFeatSeed) { orbFeat = orbFeatures(seed); orbFeatSeed = seed; }
  // gunmetal and rock
  const g = ctx.createRadialGradient(cx - 0.5, cy - 0.6, 0.15, cx, cy, R);
  g.addColorStop(0, '#d2c9c0'); g.addColorStop(0.5, '#827a85'); g.addColorStop(1, '#3a3341');
  ctx.fillStyle = g; circle(cx, cy, R); ctx.fill();
  ctx.save(); circle(cx, cy, R - 0.005); ctx.clip();
  for (const f of orbFeat) if (f.kind === 'crater') onOrb(cx, cy, f.lon, f.lat, rot, () => drawOrbFeature(f, time, charge));
  // copper pipes round two latitudes, with brass joints
  for (const sgn of [-1, 1]) {
    const y = cy + Math.sin(PIPE_LAT) * R * sgn;
    ctx.strokeStyle = '#7a3f22'; ctx.lineWidth = 0.075; ctx.beginPath(); ctx.moveTo(cx - R, y); ctx.lineTo(cx + R, y); ctx.stroke();
    ctx.strokeStyle = '#d98a55'; ctx.lineWidth = 0.025; ctx.beginPath(); ctx.moveTo(cx - R, y - 0.015); ctx.lineTo(cx + R, y - 0.015); ctx.stroke();
    for (let k = 0; k < 12; k++) {
      const a = k * Math.PI / 6 + rot, z = Math.cos(a); if (z < 0.1) continue;
      ctx.fillStyle = '#c8963e'; ctx.fillRect(cx + Math.sin(a) * Math.cos(PIPE_LAT) * R - 0.03 * z, y - 0.06, 0.06 * z, 0.12);
    }
  }
  // the brass belt round the middle, with plate seams and windows
  const by = BELT * R;
  const bg = ctx.createLinearGradient(0, cy - by, 0, cy + by);
  bg.addColorStop(0, '#7a5522'); bg.addColorStop(0.25, '#e2b261'); bg.addColorStop(0.6, '#b07e34'); bg.addColorStop(1, '#5e3f18');
  ctx.fillStyle = bg; ctx.fillRect(cx - R, cy - by, R * 2, by * 2);
  ctx.fillStyle = 'rgba(40,24,8,0.6)'; ctx.fillRect(cx - R, cy - by, R * 2, 0.03); ctx.fillRect(cx - R, cy + by - 0.03, R * 2, 0.03);
  const N = 24;
  for (let k = 0; k < N; k++) {
    const a = k * Math.PI * 2 / N + rot, z = Math.cos(a); if (z < 0.05) continue;
    const x = cx + Math.sin(a) * R;
    ctx.fillStyle = 'rgba(60,36,10,0.55)'; ctx.fillRect(x - 0.012, cy - by, 0.024, by * 2);
    const a2 = a + Math.PI / N, z2 = Math.cos(a2); if (z2 < 0.1) continue;
    const wx = cx + Math.sin(a2) * R, lit = (Math.floor(time / 800) * 7 + k * 3) % 9 !== 0;
    ctx.fillStyle = lit ? '#ffd36b' : '#3b2c1c';
    roundRect(wx - 0.06 * z2, cy - 0.09, 0.12 * z2, 0.15, 0.03 * z2); ctx.fill();
    if (lit) { ctx.fillStyle = 'rgba(255,220,130,0.25)'; roundRect(wx - 0.09 * z2, cy - 0.12, 0.18 * z2, 0.21, 0.05 * z2); ctx.fill(); }
  }
  drawBeltFire(cx, cy, by, m, time);
  for (const f of orbFeat) if (f.kind !== 'crater') onOrb(cx, cy, f.lon, f.lat, rot, () => drawOrbFeature(f, time, charge));
  // shading over everything, so it reads as one lit ball
  const sh = ctx.createRadialGradient(cx - 0.45, cy - 0.55, R * 0.25, cx, cy, R);
  sh.addColorStop(0, 'rgba(255,255,255,0.12)'); sh.addColorStop(0.55, 'rgba(20,10,30,0)'); sh.addColorStop(1, 'rgba(20,10,30,0.6)');
  ctx.fillStyle = sh; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  ctx.restore();
  ctx.strokeStyle = 'rgba(20,12,26,0.7)'; ctx.lineWidth = 0.04; circle(cx, cy, R); ctx.stroke();
}
// How full the belt is (0..1); once it blows, it stays full.
function orbHeat(m = moon()) {
  if (!m) return moonBoom ? 1 : 0;
  return m.dying ? 1 : Math.min(1, (m.heat || 0) / moonNeed(m));
}
// Fire flowing along the belt round the middle, filling it from one side as balls go into the slot.
// The level eases towards the real value, so it surges up on each hit.
// (kept per orb, so the little orb on the help screen doesn't disturb the one in the game)
const beltShown = new WeakMap();
function drawBeltFire(cx, cy, by, m, time) {
  let f = 1;   // while it blows apart the orb is already gone from the scene: full of fire
  if (m) {
    const st = beltShown.get(m) || { v: 0, t: time }, dt = Math.min(0.1, Math.max(0, (time - st.t) / 1000)), target = orbHeat(m);
    st.v += (target - st.v) * Math.min(1, dt * (target > st.v ? 10 : 2.5)); st.t = time;
    beltShown.set(m, st); f = st.v;
  }
  if (!(f >= 0.004)) return;
  const R = MOON_R, side = m ? m.side || 1 : 1;   // fills from the side it came in from
  const len = 2 * R * f, x0 = side > 0 ? cx - R : cx + R, dir = side > 0 ? 1 : -1;
  const hot = f > 0.85 ? 0.5 + 0.5 * Math.sin(time / 70) : 0;
  ctx.save();
  // the burning part of the belt, with a ragged, flickering leading edge
  ctx.beginPath();
  ctx.moveTo(x0, cy - by);
  const lead = x0 + dir * len, n = 6;
  for (let k = 0; k <= n; k++) {
    const y = cy - by + (2 * by) * k / n;
    const tongue = (0.05 + 0.07 * Math.sin(time / 90 + k * 2.3) ** 2) * Math.min(1, f * 6);
    ctx.lineTo(lead + dir * tongue, y);
  }
  ctx.lineTo(x0, cy + by); ctx.closePath(); ctx.clip();
  const fg = ctx.createLinearGradient(0, cy - by, 0, cy + by);
  fg.addColorStop(0, '#7a1206'); fg.addColorStop(0.3, '#e2400e'); fg.addColorStop(0.5, `rgb(255,${150 + 60 * hot},40)`); fg.addColorStop(0.7, '#e2400e'); fg.addColorStop(1, '#6a1004');
  ctx.fillStyle = fg; ctx.fillRect(cx - R - 0.2, cy - by, 2 * R + 0.4, 2 * by);
  // bright streaks flowing along the belt towards the leading edge
  ctx.globalCompositeOperation = 'lighter';
  const step = 0.34, flow = (time / 260) % step;
  for (let d = -step + flow, k = 0; d < len + 0.2; d += step, k++) {
    const x = x0 + dir * d, wob = Math.sin(time / 120 + k * 1.7);
    const yy = cy + wob * by * 0.35, rx = 0.16 + 0.05 * Math.sin(time / 80 + k), ry = by * (0.35 + 0.15 * wob * wob);
    const sg = ctx.createRadialGradient(x, yy, 0, x, yy, rx);
    sg.addColorStop(0, `rgba(255,${230 + 25 * hot},150,${0.7 + 0.3 * hot})`); sg.addColorStop(1, 'rgba(255,120,30,0)');
    ctx.fillStyle = sg; ctx.beginPath(); ctx.ellipse(x, yy, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  // glow spilling over the hull above and below the fire, stronger near the critical point
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  const a = 0.18 + 0.3 * f * f + 0.2 * hot, mx = x0 + dir * len / 2, rx = len / 2 + 0.35, ry = by * 2.6;
  ctx.translate(mx, cy); ctx.scale(1, ry / rx);
  const gl = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  gl.addColorStop(0, `rgba(255,120,30,${a})`); gl.addColorStop(0.6, `rgba(255,100,25,${a * 0.6})`); gl.addColorStop(1, 'rgba(255,90,20,0)');
  ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(0, 0, rx, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
// smokestacks, a power mast and an antenna standing on top (left out where they'd cover the slot)
function drawOrbTop(cx, cy, m, time) {
  const R = MOON_R, charge = moonEntry && !moonEntry.fired ? 1 : 0;
  const clearOf = dx => { if (!m) return true; let da = Math.atan2(-R, dx) - m.slot; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; return Math.abs(da) > SLOT_HALF + 0.25; };
  const baseY = dx => cy - Math.sqrt(R * R - dx * dx) + 0.06;
  const iron = (x, w) => { const g = ctx.createLinearGradient(x - w / 2, 0, x + w / 2, 0); g.addColorStop(0, '#3a3644'); g.addColorStop(0.4, '#8d8898'); g.addColorStop(1, '#2e2a36'); return g; };
  for (const [dx, h] of [[-0.55, 0.32], [-0.3, 0.44]]) {
    if (!clearOf(dx)) continue;
    const x = cx + dx, b = baseY(dx), w = 0.15;
    // steam
    for (let k = 0; k < 4; k++) {
      const f = ((time / 1800 + k / 4 + dx) % 1 + 1) % 1, sx = x + f * 0.25, sy = b - h - 0.05 - f * 0.5, r = 0.06 + f * 0.1;
      const sg = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
      sg.addColorStop(0, `rgba(230,228,240,${0.55 * (1 - f)})`); sg.addColorStop(1, 'rgba(230,228,240,0)');
      ctx.fillStyle = sg; circle(sx, sy, r); ctx.fill();
    }
    ctx.fillStyle = iron(x, w); roundRect(x - w / 2, b - h, w, h, 0.03); ctx.fill();
    ctx.fillStyle = '#c8963e'; roundRect(x - w / 2 - 0.025, b - h - 0.02, w + 0.05, 0.05, 0.02); ctx.fill();
    ctx.fillRect(x - w / 2, b - h * 0.5, w, 0.03);
  }
  if (clearOf(0.4)) {
    const x = cx + 0.4, b = baseY(0.4), h = 0.62, tipY = b - h;
    ctx.strokeStyle = '#5d5868'; ctx.lineWidth = 0.025; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x - 0.13, b); ctx.lineTo(x, tipY); ctx.lineTo(x + 0.13, b); ctx.stroke();
    ctx.lineWidth = 0.015; ctx.beginPath();
    for (let k = 1; k < 5; k++) { const f = k / 5, w = 0.13 * (1 - f), y = b - h * f, w2 = 0.13 * (1 - f - 0.2), y2 = b - h * (f + 0.2); ctx.moveTo(x - w, y); ctx.lineTo(x + w, y); if (k < 4) { ctx.moveTo(x - w, y); ctx.lineTo(x + w2, y2); } }
    ctx.stroke();
    const glow = 0.75 + 0.25 * Math.sin(time / 90) + charge * 0.5;
    const gg = ctx.createRadialGradient(x, tipY, 0, x, tipY, 0.22 * glow);
    gg.addColorStop(0, 'rgba(200,255,255,0.95)'); gg.addColorStop(0.35, 'rgba(110,230,255,0.6)'); gg.addColorStop(1, 'rgba(90,200,255,0)');
    ctx.fillStyle = gg; circle(x, tipY, 0.22 * glow); ctx.fill();
    ctx.fillStyle = '#f2ffff'; circle(x, tipY, 0.05); ctx.fill();
    if (Math.random() < 0.2 + charge * 0.6) {   // crackle
      ctx.strokeStyle = 'rgba(210,255,255,0.9)'; ctx.lineWidth = 0.018; ctx.beginPath(); ctx.moveTo(x, tipY);
      let px = x, py = tipY; const a = -Math.random() * Math.PI;
      for (let k = 1; k <= 3; k++) { px += Math.cos(a) * 0.07 + (Math.random() - 0.5) * 0.05; py += Math.sin(a) * 0.07 + (Math.random() - 0.5) * 0.05; ctx.lineTo(px, py); }
      ctx.stroke();
    }
  }
  if (clearOf(0)) {
    const b = baseY(0);
    ctx.strokeStyle = '#5d5868'; ctx.lineWidth = 0.02; ctx.beginPath(); ctx.moveTo(cx, b); ctx.lineTo(cx, b - 0.3); ctx.stroke();
    const on = Math.floor(time / 450) % 2;
    if (on) { const rg = ctx.createRadialGradient(cx, b - 0.3, 0, cx, b - 0.3, 0.1); rg.addColorStop(0, 'rgba(255,90,70,0.9)'); rg.addColorStop(1, 'rgba(255,90,70,0)'); ctx.fillStyle = rg; circle(cx, b - 0.3, 0.1); ctx.fill(); }
    ctx.fillStyle = on ? '#ff6a50' : '#6a2020'; circle(cx, b - 0.3, 0.035); ctx.fill();
  }
}
// the death-ray emitter: riveted brass housing round a red lens
function drawOrbEye(ex, ey, time) {
  const charge = moonEntry && !moonEntry.fired ? 1 : 0, pulse = 0.5 + 0.5 * Math.sin(time / 300) + charge * 0.5;
  const rg = ctx.createRadialGradient(ex - 0.1, ey - 0.12, 0.05, ex, ey, 0.42);
  rg.addColorStop(0, '#f6d48a'); rg.addColorStop(0.6, '#c8963e'); rg.addColorStop(1, '#6a4818');
  ctx.fillStyle = rg; circle(ex, ey, 0.42); ctx.fill();
  ctx.fillStyle = '#5e3f18';
  for (let k = 0; k < 10; k++) { const a = k * Math.PI / 5; circle(ex + Math.cos(a) * 0.37, ey + Math.sin(a) * 0.37, 0.022); ctx.fill(); }
  ctx.fillStyle = '#16141c'; circle(ex, ey, 0.31); ctx.fill();
  const eg = ctx.createRadialGradient(ex, ey, 0.02, ex, ey, 0.27);
  eg.addColorStop(0, '#fff2e0'); eg.addColorStop(0.3, '#ff4a3a'); eg.addColorStop(1, 'rgba(120,0,0,0.9)');
  ctx.fillStyle = eg; circle(ex, ey, 0.24 + 0.03 * Math.min(1, pulse)); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.beginPath(); ctx.ellipse(ex - 0.09, ey - 0.1, 0.06, 0.03, -0.6, 0, Math.PI * 2); ctx.fill();
}

function drawMoon(time) {
  const m = moon(), boom = moonBoom && !moonBoom.done;
  if (!m && !boom) return;
  const [cx, cy] = m ? moonCentre(m) : [moonBoom.x, moonBoom.y];
  const flick = boom ? (Math.random() < 0.3 ? 0.5 : 1) : 1;
  ctx.save(); ctx.globalAlpha = flick;
  // shadow glow
  const halo = ctx.createRadialGradient(cx, cy, MOON_R * 0.8, cx, cy, MOON_R * 1.25);
  halo.addColorStop(0, 'rgba(255,80,60,0.25)'); halo.addColorStop(1, 'rgba(255,80,60,0)');
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, MOON_R * 1.25, 0, Math.PI * 2); ctx.fill();
  drawOrbBody(cx, cy, m, time);
  drawOrbTop(cx, cy, m, time);
  const ex = cx + (m ? m.side : 1) * 0.55, ey = cy + 0.35, pulse = 0.5 + 0.5 * Math.sin(time / 300);
  drawOrbEye(ex, ey, time);
  // death-ray shots at the blocks in its way
  if (moonEntry) for (const bm of moonEntry.beams) {
    const f = bm.t / 0.18;
    ctx.globalAlpha = flick * f; ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,60,40,0.35)'; ctx.lineWidth = 0.4; ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(bm.x, bm.y); ctx.stroke();
    ctx.strokeStyle = '#ff4a3a'; ctx.lineWidth = 0.16; ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(bm.x, bm.y); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.05; ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(bm.x, bm.y); ctx.stroke();
    ctx.globalAlpha = flick;
  }
  // the slot: a dark gash in the rim with a pulsing orange glow inside
  if (m && !m.dying) {
    const a0 = m.slot - SLOT_HALF, a1 = m.slot + SLOT_HALF;
    ctx.lineCap = 'butt';
    ctx.strokeStyle = '#0b0604'; ctx.lineWidth = 0.3; ctx.beginPath(); ctx.arc(cx, cy, MOON_R - 0.08, a0, a1); ctx.stroke();
    // light spilling out of the slot over the hull and the space around it
    const gx = cx + Math.cos(m.slot) * (MOON_R - 0.05), gy = cy + Math.sin(m.slot) * (MOON_R - 0.05), gr = 1.05 + 0.2 * pulse;
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const spill = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
    spill.addColorStop(0, `rgba(255,200,90,${0.85 + 0.15 * pulse})`); spill.addColorStop(0.3, `rgba(255,130,40,${0.45 + 0.2 * pulse})`); spill.addColorStop(1, 'rgba(255,90,20,0)');
    ctx.fillStyle = spill; ctx.beginPath(); ctx.arc(gx, gy, gr, 0, Math.PI * 2); ctx.fill();
    // flickering rays fanning out of the slot
    for (let k = -2; k <= 2; k++) {
      const a = m.slot + k * 0.09, len = 0.45 + 0.25 * Math.sin(time / 140 + k * 1.9) ** 2;
      const x0 = cx + Math.cos(a) * MOON_R, y0 = cy + Math.sin(a) * MOON_R;
      const rg = ctx.createLinearGradient(x0, y0, x0 + Math.cos(a) * len, y0 + Math.sin(a) * len);
      rg.addColorStop(0, `rgba(255,210,110,${0.5 + 0.3 * pulse})`); rg.addColorStop(1, 'rgba(255,140,40,0)');
      ctx.strokeStyle = rg; ctx.lineWidth = 0.07; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + Math.cos(a) * len, y0 + Math.sin(a) * len); ctx.stroke();
    }
    ctx.restore();
    // a glowing bar inside with a white-hot core
    ctx.save(); ctx.shadowColor = '#ffa030'; ctx.shadowBlur = (0.25 + 0.15 * pulse) * scale * dpr;
    ctx.strokeStyle = `rgba(255,${160 + 60 * pulse},50,1)`; ctx.lineWidth = 0.16;
    ctx.beginPath(); ctx.arc(cx, cy, MOON_R - 0.1, a0 + 0.02, a1 - 0.02); ctx.stroke();
    ctx.shadowBlur = 0; ctx.strokeStyle = `rgba(255,250,220,${0.7 + 0.3 * pulse})`; ctx.lineWidth = 0.05;
    ctx.beginPath(); ctx.arc(cx, cy, MOON_R - 0.1, a0 + 0.05, a1 - 0.05); ctx.stroke();
    ctx.restore();
    // little chevrons pointing in, so it's easy to spot
    const sx = cx + Math.cos(m.slot) * (MOON_R + 0.32 + 0.06 * pulse), sy = cy + Math.sin(m.slot) * (MOON_R + 0.32 + 0.06 * pulse);
    ctx.save(); ctx.translate(sx, sy); ctx.rotate(m.slot + Math.PI);
    ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 0.06; ctx.lineCap = 'round'; ctx.shadowColor = '#ffa030'; ctx.shadowBlur = 0.15 * scale * dpr;
    ctx.beginPath(); ctx.moveTo(-0.08, -0.1); ctx.lineTo(0.04, 0); ctx.lineTo(-0.08, 0.1); ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

// ---------- penguins ----------
// A rare penguin block. Break it and three penguins flap down to the floor. For a few turns they
// waddle after the balls coming back down. A caught ball is either thrown back up into play as a
// snowball or packed into an ice brick for their igloo. Once the igloo is finished, a returning ball
// that hits it sets off a snowsplash: 1 Double barrel, and the penguins start building again.
const PENG_TURNS = 5, IGLOO_HITS = 3, IGLOO_BRICKS = 6, IGLOO_R = 0.88, PENG_SCALE = 1.5;
// the igloo and the cat's wool sit a little further back than the floor the animals walk on
const BACK = FLOOR - 0.14;
function spawnPenguins(b) {
  st('penguins'); Sound.play('pengIn'); pengIdleT = 5 + Math.random() * 4;
  const x0 = b.c + 0.5;
  // the igloo goes on the roomier side of the floor, away from the launcher
  const ix = S.launchX < W / 2 ? W - 1.05 - Math.random() * 1.1 : 1.05 + Math.random() * 1.1;
  S.peng = { turns: PENG_TURNS, igloo: { x: ix, built: 0, wob: 0 }, birds: [-0.3, 0, 0.3].map((dx, i) => ({
    x: Math.max(0.4, Math.min(W - 0.4, x0 + dx)), dir: dx < 0 ? -1 : 1, face: dx < 0 ? -1 : 1, vx: 0, step: i,
    fall: { y: b.r + 0.5 - i * 0.15, vy: -2 - i }, carry: null, state: 'walk', t: 0, cool: 0.3 * i })) };
  burst(x0, b.r + 0.5, '#e8f6ff', 16);
  floatText(x0, b.r + 0.2, 'Squawk!', '#bfe6ff');
}
function iglooDone(p) { return p.igloo.built >= IGLOO_BRICKS; }
// ball vs penguins, from stepBall: true if a penguin caught it
function pengPlay(o) {
  const p = S.peng; if (!p || p.leave || o.vy <= 0 || o.y < FLOOR - 1.1 || o.missile) return false;
  for (const k of p.birds) {
    if (k.fall || k.carry || k.cool > 0 || Math.abs(o.x - k.x) > 0.55) continue;
    if (!chance(0.75)) { k.cool = 0.25; continue; }   // fumbled it
    o.dead = true; k.dir = Math.sign(o.x - k.x) || k.dir;
    // build while the igloo needs bricks (and no one else is already carrying the last one), else throw
    const carrying = p.birds.filter(q => q.carry === 'brick').length;
    k.carry = !iglooDone(p) && p.igloo.built + carrying < IGLOO_BRICKS && chance(0.65) ? 'brick' : 'snow';
    k.state = k.carry === 'snow' ? 'wind' : 'walk'; k.t = 0;
    Sound.play('pat'); st('caught');
    return true;
  }
  return false;
}
function throwSnowball(k) {
  const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.5;
  balls.push({ x: k.x, y: FLOOR - 0.6, vx: Math.cos(a) * SPEED, vy: Math.sin(a) * SPEED, power: 1, lives: 0,
    clone: false, extra: true, inside: new Set(), color: '#e8f6ff', snow: true });
  fixAngle(balls[balls.length - 1]);
  Sound.play('throw'); st('snowballs');
}
// a returning ball hitting the finished igloo
function iglooHit(o) {
  const p = S.peng; if (!p || !iglooDone(p) || o.vy <= 0 || o.dead) return;
  const ig = p.igloo, dx = o.x - ig.x, dy = o.y - BACK;
  if (dy > 0 || Math.hypot(dx, dy) > IGLOO_R + R || o.igloo) return;
  o.igloo = true;   // each ball counts once
  ig.hits = (ig.hits || 0) + 1;
  if (ig.hits < IGLOO_HITS) {
    ig.wob = 0.25; Sound.play('iglooCrack');
    burst(o.x, o.y, '#e8f6ff', 10);
    const left = IGLOO_HITS - ig.hits;
    floatText(ig.x, BACK - IGLOO_R - 0.2, left === 1 ? '1 more hit!' : left + ' more hits', '#bfe6ff');
    return;
  }
  ig.built = 0; ig.wob = 0; ig.hits = 0;
  S.barrels = (S.barrels || 0) + 1; st('splashes');
  for (let k = 0; k < 4; k++) burst(ig.x + (Math.random() - 0.5) * 0.8, FLOOR - 0.3 - Math.random() * 0.3, k % 2 ? '#ffffff' : '#9fdcff', 22);
  flashes.push({ c: ig.x - 1, r: FLOOR - 1.2, w: 2, h: 1.2, color: '200,235,255', t: 0.4 });
  shake = 0.25; Sound.play('snowsplash');
  banner = { t: 0, life: 2.2, title: 'SNOWSPLASH!', sub: '+1 Double barrel {dbl}', hue: 200 };
  for (const k of p.birds) if (!k.fall && !k.carry) { k.state = 'cheer'; k.t = 0; }   // not one mid-throw
  updateHud();
}
function pengBusy() { const p = S.peng; return !!p && !p.leave && p.birds.some(k => k.carry === 'snow' && !k.fall); }
let pengIdleT = 6;   // seconds to the penguins' next chirp
function updatePenguins(dt) {
  const p = S.peng; if (!p) return;
  if (!p.leave && !p.birds.some(k => k.fall) && (pengIdleT -= dt) <= 0) { pengIdleT = 6 + Math.random() * 6; Sound.play('pengIdle'); }
  if (p.igloo.wob > 0) p.igloo.wob -= dt;
  for (const k of p.birds) {
    k.t += dt; if (k.cool > 0) k.cool -= dt;
    if (k.fall) {   // flapping down
      const f = k.fall; f.vy += 14 * dt; f.vy = Math.min(f.vy, 7); f.y += f.vy * dt; k.flap = (k.flap || 0) + dt * 18;
      if (f.y >= FLOOR) { k.fall = null; k.land = 0.25; Sound.play('pengLand'); burst(k.x, FLOOR - 0.05, '#e8f6ff', 6); }
      continue;
    }
    if (k.land > 0) k.land -= dt;
    k.face += Math.max(-dt * 8, Math.min(dt * 8, k.dir - k.face));
    k.step += dt * (2 + Math.abs(k.vx) * 3);   // waddle cadence: about 1 step a second strolling, 4 when hurrying
    const ease = want => { k.vx += (want - k.vx) * Math.min(1, dt * 7); };
    if (p.leave) {   // belly-slide off the side
      k.dir = k.x < W / 2 ? -1 : 1; k.slide = true; ease(k.dir * 3.2);
      if (Math.abs(k.face - k.dir) < 0.3) k.x += k.vx * dt;
      continue;
    }
    if (k.carry === 'snow' && k.state !== 'wind') { k.state = 'wind'; k.t = 0; }   // holding a snowball: always throw it
    if (k.state === 'cheer') { ease(0); k.x += k.vx * dt; if (k.t > 1) { k.state = 'walk'; k.t = 0; } continue; }
    if (k.state === 'wind') {   // wind up and throw the snowball
      ease(0); k.x += k.vx * dt;
      if (k.t > 0.4) { throwSnowball(k); k.carry = null; k.state = 'walk'; k.t = 0; k.cool = 0.3; }
      continue;
    }
    let want;
    if (k.carry === 'brick') {
      // take it to the igloo and pack it on
      const tx = besideSpot(p.igloo.x, IGLOO_R + 0.1, k.x, 0.35), dx = tx - k.x;
      if (Math.abs(dx) > 0.08) { k.dir = Math.sign(dx); want = Math.sign(dx) * Math.min(1.6, Math.abs(dx) * 4); }
      else {
        want = 0; k.dir = Math.sign(p.igloo.x - k.x) || 1;
        if (Math.abs(k.face - k.dir) < 0.3) {
          k.carry = null; p.igloo.built = Math.min(IGLOO_BRICKS, p.igloo.built + 1); p.igloo.wob = 0.25; st('bricks');
          Sound.play('brick'); burst(p.igloo.x, FLOOR - 0.3, '#e8f6ff', 6);
          if (iglooDone(p)) { floatText(p.igloo.x, FLOOR - 1.1, 'Igloo built! Hit it!', '#bfe6ff'); Sound.play('pengIdle'); }
          k.cool = 0.3;
        }
      }
    } else {
      // chase the nearest ball coming down; otherwise potter about
      let tgt = null, bd = Infinity;
      if (mode === 'run') for (const o of balls) if (o.vy > 0 && o.y > FLOOR - 5) {
        const d = Math.abs(o.x - k.x) + (FLOOR - o.y) * 0.3;
        // leave balls to a nearer penguin
        if (d < bd && !p.birds.some(q => q !== k && !q.fall && !q.carry && Math.abs(o.x - q.x) < Math.abs(o.x - k.x))) { bd = d; tgt = o; }
      }
      if (tgt) { const dx = tgt.x - k.x; if (Math.abs(dx) > 0.15) k.dir = Math.sign(dx); want = Math.abs(dx) < 0.08 ? 0 : Math.sign(dx) * Math.min(2.4, Math.abs(dx) * 5); }
      else {
        if ((k.x < 0.5 && k.dir < 0) || (k.x > W - 0.5 && k.dir > 0)) k.dir = -k.dir;
        if (chance(dt * 0.4)) k.dir = -k.dir;
        want = k.dir * 0.35;
      }
    }
    if (Math.abs(k.face - k.dir) > 0.6) want = 0;   // turn round before setting off
    ease(want);
    k.x = Math.max(0.35, Math.min(W - 0.35, k.x + k.vx * dt));
  }
  if (p.leave && p.birds.every(k => k.x < -1 || k.x > W + 1)) S.peng = null;
}
function penguinTurn() {
  const p = S.peng; if (!p) return;
  for (const k of p.birds) {
    k.fall = null;
    if (k.carry === 'brick' && !iglooDone(p)) p.igloo.built++;
    k.carry = null; if (k.state === 'wind') k.state = 'walk';
  }
  if (p.leave) { S.peng = null; return; }
  if (--p.turns <= 0) {
    p.leave = true; floatText(W / 2, FLOOR - 1, 'Bye!', '#bfe6ff'); Sound.play('pengOut');
  }
}
// where to stand beside something: the near side, unless that is past the wall
function besideSpot(cx, gap, from, edge) {
  const near = cx + (from < cx ? -1 : 1) * gap, far = cx - (from < cx ? -1 : 1) * gap;
  return near >= edge && near <= W - edge ? near : far;
}
// a soft shadow on the floor, to sit things that are set back onto it
function groundShadow(x, r) {
  ctx.save(); ctx.translate(x, BACK + 0.02); ctx.scale(1, 0.18);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  g.addColorStop(0, 'rgba(0,0,0,0.45)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
function drawIgloo(p, time) {
  const ig = p.igloo, x = ig.x, n = ig.built, done = iglooDone(p);
  const wob = ig.wob > 0 ? Math.sin(ig.wob / 0.25 * Math.PI) * 0.04 : 0;
  groundShadow(x, IGLOO_R * 1.05);
  ctx.save(); ctx.translate(x, BACK); ctx.scale(1 + wob, 1 - wob);
  // outline of the igloo still to build
  ctx.setLineDash([0.06, 0.06]); ctx.strokeStyle = 'rgba(190,230,255,0.35)'; ctx.lineWidth = 0.025;
  ctx.beginPath(); ctx.arc(0, 0, IGLOO_R, Math.PI, 0); ctx.stroke(); ctx.setLineDash([]);
  // bricks: 3 in the bottom row, 2 in the middle, a cap on top
  const rows = [[0, 0.36, 3], [0.36, 0.7, 2], [0.7, 1, 1]];
  let i = 0;
  for (const [a, b, cnt] of rows) for (let j = 0; j < cnt; j++, i++) {
    if (i >= n) continue;
    const y0 = -IGLOO_R * a, y1 = -IGLOO_R * b;
    const w0 = Math.sqrt(Math.max(0, 1 - a * a)) * IGLOO_R, w1 = Math.sqrt(Math.max(0, 1 - b * b)) * IGLOO_R;
    const u0 = j / cnt, u1 = (j + 1) / cnt;
    ctx.beginPath();
    ctx.moveTo(-w0 + 2 * w0 * u0, y0); ctx.lineTo(-w0 + 2 * w0 * u1, y0);
    ctx.lineTo(-w1 + 2 * w1 * u1, y1); ctx.lineTo(-w1 + 2 * w1 * u0, y1); ctx.closePath();
    const g = ctx.createLinearGradient(-IGLOO_R * 0.6, -IGLOO_R, IGLOO_R * 0.6, 0);
    g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#bfe2f7');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#8cc4e6'; ctx.lineWidth = 0.02; ctx.stroke();
  }
  if (done && ig.hits) {
    // cracks from each hit so far
    ctx.strokeStyle = '#5d8fb3'; ctx.lineWidth = 0.025; ctx.lineJoin = 'round';
    const cracks = [[[-0.2, -0.75], [-0.28, -0.55], [-0.18, -0.42], [-0.3, -0.25]], [[0.25, -0.8], [0.18, -0.6], [0.32, -0.48], [0.26, -0.3], [0.4, -0.18]]];
    for (let c = 0; c < Math.min(ig.hits, cracks.length); c++) {
      ctx.beginPath(); cracks[c].forEach(([cx, cy], k) => k ? ctx.lineTo(cx * IGLOO_R, cy * IGLOO_R) : ctx.moveTo(cx * IGLOO_R, cy * IGLOO_R)); ctx.stroke();
    }
  }
  if (done) {
    // doorway, and a glow to show it can be hit
    ctx.fillStyle = '#2a4b66'; ctx.beginPath(); ctx.ellipse(0, 0, 0.16, 0.24, 0, Math.PI, 0); ctx.fill();
    const pu = 0.5 + 0.5 * Math.sin(time / 250);
    ctx.strokeStyle = `rgba(150,220,255,${0.35 + 0.45 * pu})`; ctx.lineWidth = 0.05;
    ctx.beginPath(); ctx.arc(0, 0, IGLOO_R + 0.06 + 0.03 * pu, Math.PI, 0); ctx.stroke();
  }
  ctx.restore();
}
function drawPenguin(k, time) {
  let y = FLOOR, sq = 0, lift = 0, rot = 0;
  if (k.fall) y = k.fall.y;
  if (k.land > 0) sq = Math.sin(k.land / 0.25 * Math.PI) * 0.22;
  if (k.state === 'cheer') lift = Math.abs(Math.sin(k.t * 9)) * 0.15;
  const fs = Math.sign(k.face) || 1, fw = Math.max(0.3, Math.abs(k.face));
  const moving = !k.fall && Math.abs(k.vx) > 0.05;
  if (k.slide) rot = fs * 1.35;   // belly-slide
  // waddle: rock from foot to foot about the floor, rising a little onto each foot as the other lifts
  const ph = k.step * 2.5, wad = moving && !k.slide ? Math.sin(ph) : 0;
  const bob = moving && !k.slide ? Math.abs(wad) * 0.035 : 0;
  ctx.save(); ctx.translate(k.x, y - lift - bob); ctx.rotate(rot + wad * 0.22);
  ctx.scale(PENG_SCALE * fs * fw * (1 + sq * 0.5), PENG_SCALE * (1 - sq));
  ctx.translate(0, k.slide ? -0.12 : 0);
  // feet
  ctx.fillStyle = '#ff9a2e';
  const upB = Math.max(0, wad * fs) * 0.07, upF = Math.max(0, -wad * fs) * 0.07;   // the foot off the ground
  ctx.beginPath(); ctx.ellipse(-0.06, -0.015 - upB, 0.06, 0.025, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(0.07, -0.015 - upF, 0.06, 0.025, 0, 0, Math.PI * 2); ctx.fill();
  // body
  const bg = ctx.createLinearGradient(-0.15, -0.45, 0.15, 0);
  bg.addColorStop(0, '#3a4256'); bg.addColorStop(1, '#151a26');
  ctx.fillStyle = bg; ctx.beginPath(); ctx.ellipse(0, -0.2, 0.15, 0.2, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(0.01, -0.39, 0.1, 0, Math.PI * 2); ctx.fill();
  // belly and face
  ctx.fillStyle = '#f4f8ff';
  ctx.beginPath(); ctx.ellipse(0.04, -0.18, 0.1, 0.16, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(0.05, -0.38, 0.055, 0.05, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#151a26'; ctx.beginPath(); ctx.arc(0.065, -0.4, 0.016, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ff9a2e'; ctx.beginPath(); ctx.moveTo(0.09, -0.385); ctx.lineTo(0.16, -0.37); ctx.lineTo(0.09, -0.355); ctx.closePath(); ctx.fill();
  // flipper: flaps when falling or cheering, swings back to throw
  let fa = moving && !k.slide ? 0.65 + wad * 0.3 : 0.25;   // flippers held out for balance
  if (k.fall) fa = 0.6 + Math.sin(k.flap || 0) * 0.7;
  if (k.state === 'cheer') fa = 1.2 + Math.sin(k.t * 18) * 0.4;
  if (k.state === 'wind') fa = k.t < 0.35 ? -1.2 * (k.t / 0.35) : 1.6;
  ctx.save(); ctx.translate(-0.06, -0.3); ctx.rotate(fa);
  ctx.fillStyle = '#232a3a'; ctx.beginPath(); ctx.ellipse(0, 0.09, 0.035, 0.1, 0, 0, Math.PI * 2); ctx.fill();
  if (k.carry === 'snow') { ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 0.2, 0.07, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
  // a brick carried in front
  if (k.carry === 'brick') {
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#8cc4e6'; ctx.lineWidth = 0.015;
    roundRect(0.08, -0.26, 0.14, 0.09, 0.02); ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}
function drawPenguins(time) {
  const p = S.peng; if (!p) return;
  if (!p.leave) drawIgloo(p, time);
  for (const k of p.birds) drawPenguin(k, time);
}

// ---------- the side launcher for rockets and missiles ----------
// While you hold rockets or missiles (or they are in this shot), a twin-tube launcher stands beside
// the cannon: the orange tube fires rockets, the red one missiles. They share it, firing in turn
// when you have both. It goes on the roomier side; the ball-count sign moves to the other.
const pod = { up: 0, kick: { rocket: 0, missile: 0 }, fx: [], ang: null };
const POD_S = 1.65;   // the side launcher is drawn this much bigger than its own units
const POD_PIV = 0.3 * POD_S;   // height of its pivot above the floor
// A missile leaves the side launcher pointing straight at its target, so the launcher swings round to
// face that block before one is due, then back to your aim for rockets.
function missileAim(x) {
  const t = missileTarget({ x }); if (!t) return null;
  const a = Math.atan2(t.r + 0.5 - (FLOOR - POD_PIV), t.c + 0.5 - x);
  return Math.max(-Math.PI + 0.14, Math.min(-0.14, a));
}
function nextSpecial() {
  for (let i = launchIdx; i < S.balls; i++) { const k = streamKind(i, S.balls); if (k) return k; }
  return null;
}
// a launch: flame and smoke out of the front of the tube, and a smaller back-blast
function podFire(kind) {
  pod.kick[kind] = 1;
  const x = podX(S.launchX), a = kind === 'missile' ? (missileAim(x) ?? cannon.ang) : cannon.ang, off = kind === 'rocket' ? -0.055 : 0.055;
  const at = u => [x + (u * Math.cos(a) - off * Math.sin(a)) * POD_S, FLOOR - 0.3 * POD_S + (u * Math.sin(a) + off * Math.cos(a)) * POD_S];
  const [mx, my] = at(0.44), [bx, by] = at(-0.1), ca = Math.cos(a), sa = Math.sin(a);
  for (let i = 0; i < 12; i++) {
    const sp = 0.5 + Math.random() * 1.3, j = (Math.random() - 0.5) * 0.9;
    pod.fx.push({ kind: 'flame', x: mx, y: my, vx: (ca - sa * j) * sp, vy: (sa + ca * j) * sp, t: 0, life: 0.3 + Math.random() * 0.2, r: 0.13 + Math.random() * 0.09 });
  }
  for (let i = 0; i < 5; i++) {
    const sp = 0.4 + Math.random() * 0.8, j = (Math.random() - 0.5) * 1.2;
    pod.fx.push({ kind: 'flame', x: bx, y: by, vx: -(ca - sa * j) * sp, vy: -(sa + ca * j) * sp, t: 0, life: 0.25, r: 0.1 });
  }
  for (let i = 0; i < 8; i++) {
    const [sx, sy] = i < 5 ? [mx, my] : [bx, by], d = i < 5 ? 1 : -1;
    pod.fx.push({ kind: 'smoke', x: sx, y: sy, vx: d * ca * (0.3 + Math.random() * 0.5) + (Math.random() - 0.5) * 0.5, vy: d * sa * 0.4 - 0.2, t: 0, life: 1.1 + Math.random() * 0.7, r: 0.13 + Math.random() * 0.08 });
  }
}
function drawPodFx(dt) {
  pod.fx = pod.fx.filter(f => (f.t += dt) < f.life);
  for (const f of pod.fx) {
    f.x += f.vx * dt; f.y += f.vy * dt;
    const u = f.t / f.life;
    if (f.kind === 'smoke') { f.vx *= 0.96; f.vy = f.vy * 0.96 - 0.6 * dt; }
    const r = f.kind === 'smoke' ? f.r * (1 + u * 2.5) : f.r * (1 - u * 0.5);
    const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
    if (f.kind === 'smoke') { g.addColorStop(0, `rgba(185,180,195,${0.7 * (1 - u)})`); g.addColorStop(1, 'rgba(170,165,180,0)'); }
    else { g.addColorStop(0, `rgba(255,250,210,${1 - u})`); g.addColorStop(0.4, `rgba(255,170,60,${0.9 * (1 - u)})`); g.addColorStop(1, 'rgba(255,80,30,0)'); }
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(f.x, f.y, r, 0, Math.PI * 2); ctx.fill();
  }
}
function podShown() { const pw = S.power || {}; return !!(pw.rocket || pw.missile || (mode === 'run' && (rocketShot || missileShot))); }
function podDir(x) { return W - x >= x ? 1 : -1; }
function podX(x) { return Math.max(0.3, Math.min(W - 0.3, x + podDir(x) * 0.75)); }
function signX(x) {
  if (!podShown() && pod.up <= 0) return x + (x > W - 1.45 ? -1 : 1) * 0.98;
  const d = podDir(x), other = d > 0 ? x : W - x;
  return other >= 1.3 ? x - d * 0.98 : x + d * 1.75;   // no room the other side: stand beyond the side launcher
}
function drawPod(time, dt) {
  pod.up += ((podShown() ? 1 : 0) - pod.up) * Math.min(1, dt * 5);
  for (const k in pod.kick) pod.kick[k] = Math.max(0, pod.kick[k] - dt * 6);
  if (pod.up < 0.02) return;
  const x = podX(cannon.x), pw = S.power || {}, live = mode === 'run';
  // follow the cannon, or turn to face the next missile's target
  let want = cannon.ang;
  if (live && missileShot && queue > 0 && nextSpecial() === 'missile') want = missileAim(podX(S.launchX)) ?? want;
  if (pod.ang == null) pod.ang = want;
  let da = want - pod.ang; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
  pod.ang += da * Math.min(1, dt * 9);
  const a = pod.ang;
  const hasR = pw.rocket > 0 || (live && rocketShot), hasM = pw.missile > 0 || (live && missileShot);
  ctx.save(); ctx.translate(0, (1 - pod.up) * 0.6); ctx.globalAlpha *= pod.up;
  ctx.translate(x, FLOOR); ctx.scale(POD_S, POD_S); ctx.translate(-x, -FLOOR);
  const py = FLOOR - 0.3;
  // an A-frame of riveted girders on two spoked wheels, to match the cannon
  const A = [[x - 0.17, FLOOR - 0.07], [x, py], [x + 0.17, FLOOR - 0.07]], mb = [x, FLOOR - 0.07];
  const lft = [x - 0.085, (py + FLOOR - 0.07) / 2], rgt = [x + 0.085, (py + FLOOR - 0.07) / 2];
  const beam = (a, b, w) => {
    ctx.lineWidth = w; ctx.strokeStyle = '#2c2934'; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    ctx.lineWidth = w * 0.45; ctx.strokeStyle = '#7a7686'; ctx.beginPath(); ctx.moveTo(a[0], a[1] - w * 0.18); ctx.lineTo(b[0], b[1] - w * 0.18); ctx.stroke();
  };
  ctx.lineCap = 'round';
  ctx.fillStyle = 'rgba(30,26,38,0.85)'; ctx.beginPath(); A.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.closePath(); ctx.fill();
  beam(mb, lft, 0.02); beam(mb, rgt, 0.02); beam(lft, rgt, 0.02);
  beam(A[0], A[1], 0.034); beam(A[1], A[2], 0.034); beam(A[2], A[0], 0.034);
  ctx.fillStyle = '#c8963e';
  for (const q of [A[0], A[2], mb, lft, rgt]) { ctx.beginPath(); ctx.arc(q[0], q[1], 0.014, 0, Math.PI * 2); ctx.fill(); }
  for (const wx of [-0.12, 0.12]) {
    ctx.save(); ctx.translate(x + wx, FLOOR - 0.045); ctx.rotate(cannon.roll * 1.3);
    ctx.strokeStyle = '#25222c'; ctx.lineWidth = 0.02; ctx.beginPath(); ctx.arc(0, 0, 0.035, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#5a5664'; ctx.lineWidth = 0.009; ctx.beginPath();
    for (let k = 0; k < 6; k++) { const t = k * Math.PI / 3; ctx.moveTo(0, 0); ctx.lineTo(Math.cos(t) * 0.032, Math.sin(t) * 0.032); }
    ctx.stroke();
    ctx.fillStyle = '#c8963e'; ctx.beginPath(); ctx.arc(0, 0, 0.013, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // twin tubes, aimed with the cannon
  ctx.save(); ctx.translate(x, py); ctx.rotate(a);
  const tube = (off, kind, on, band) => {
    const k = pod.kick[kind] * 0.06;
    ctx.save(); ctx.translate(-k, off);
    const g = ctx.createLinearGradient(0, -0.05, 0, 0.05);
    g.addColorStop(0, on ? '#8d8898' : '#5a5664'); g.addColorStop(1, on ? '#2e2a36' : '#25222c');
    ctx.fillStyle = g; roundRect(-0.08, -0.05, 0.42, 0.1, 0.03); ctx.fill();
    ctx.fillStyle = on ? band : '#3e3a46'; ctx.fillRect(0.02, -0.05, 0.05, 0.1); ctx.fillRect(0.24, -0.05, 0.04, 0.1);
    if (on) {   // warhead ready in the mouth
      ctx.fillStyle = kind === 'rocket' ? '#ff7a3d' : '#e8e8f0';
      ctx.beginPath(); ctx.moveTo(0.33, -0.035); ctx.lineTo(0.42, 0); ctx.lineTo(0.33, 0.035); ctx.closePath(); ctx.fill();
      if (kind === 'missile') { ctx.fillStyle = '#ff5a6e'; ctx.beginPath(); ctx.moveTo(0.39, -0.012); ctx.lineTo(0.42, 0); ctx.lineTo(0.39, 0.012); ctx.closePath(); ctx.fill(); }
    }
    if (pod.kick[kind] > 0.5) {   // muzzle flash
      ctx.fillStyle = `rgba(255,200,90,${pod.kick[kind] - 0.4})`; ctx.beginPath(); ctx.arc(0.44, 0, 0.08, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  };
  tube(-0.055, 'rocket', hasR, '#ff7a3d');
  tube(0.055, 'missile', hasM, '#ff5a6e');
  ctx.fillStyle = '#c8963e'; ctx.beginPath(); ctx.arc(0, 0, 0.05, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.restore();
}

// shading laid over every ball: a highlight up and to the left and a darker rim. Drawn once and
// see-through, so it suits any ball colour and costs one drawImage a ball
const ballShade = (() => {
  const n = 48, c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d'), h = n / 2;
  let gr = g.createRadialGradient(h, h, h * 0.55, h, h, h);
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.42)');
  g.fillStyle = gr; g.beginPath(); g.arc(h, h, h, 0, Math.PI * 2); g.fill();
  gr = g.createRadialGradient(h * 0.7, h * 0.62, 0, h * 0.7, h * 0.62, h * 0.55);
  gr.addColorStop(0, 'rgba(255,255,255,0.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.beginPath(); g.arc(h, h, h, 0, Math.PI * 2); g.fill();
  return c;
})();

// ---------- the launcher: a steampunk cannon ----------
// The cannon rolls to where the balls will be fired from and swings its barrel to follow your aim.
// Each shot kicks it back and puffs steam. A sign on a stake beside it shows how many balls you have
// (counting down as the stream goes out).
let cannonDt = 0;
let cannon = { x: null, ang: -Math.PI / 2, kick: 0, last: 0, puffs: [], roll: 0 };
const CAN_PIV = 0.27, CAN_LEN = 0.5;
function cannonShot() {
  cannon.kick = 1;
  if (Math.random() < 0.35) cannon.puffs.push({ x: (cannon.x ?? S.launchX) + 0.28, y: FLOOR - 0.4, t: 0 });
}
function drawCannon(time) {
  const c = cannon, dt = Math.min(0.05, Math.max(0, (time - (c.last || time)) / 1000)); c.last = time; cannonDt = dt;
  if (c.x == null) c.x = S.launchX;
  const px = c.x; c.x += (S.launchX - c.x) * Math.min(1, dt * 7); c.roll += (c.x - px) / 0.1;
  // barrel angle: your aim, the stream's direction, or where it last pointed
  let want = c.ang;
  if (mode === 'aim' && aim && aim.valid) want = Math.atan2(aim.dy, aim.dx);
  else if (mode === 'run' && aimDir && (queue > 0 || steering)) want = Math.atan2(aimDir[1], aimDir[0]);
  c.ang += (want - c.ang) * Math.min(1, dt * 18);
  c.kick = Math.max(0, c.kick - dt * 8);
  const x = c.x, py = FLOOR - CAN_PIV, a = c.ang, ca = Math.cos(a), sa = Math.sin(a);
  // steam puffs drift up and fade
  c.puffs = c.puffs.filter(pf => (pf.t += dt) < 0.9);
  for (const pf of c.puffs) {
    const f = pf.t / 0.9, r = 0.05 + f * 0.12, sx = pf.x + f * 0.08, sy = pf.y - f * 0.45;
    const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
    g.addColorStop(0, `rgba(235,232,245,${0.6 * (1 - f)})`); g.addColorStop(1, 'rgba(235,232,245,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
  }
  const twinOn = armed || (mode === 'run' && doubleShot && queue > 0);
  // the sign on a stake: how many balls. Above it, while you have any, a board for Double barrels:
  // tap either board to arm one (see the pointer handlers).
  const n = mode === 'run' && queue > 0 ? queue : S.balls, dim = mode === 'run' && queue === 0;
  const sx = signX(x), label = '×' + n;
  const bw = 0.24 + label.length * 0.12, bh = 0.3, by = FLOOR - 0.78;
  const nb = S.barrels || 0, showDbl = nb > 0 || twinOn, dl = '{dbl}' + nb, dw = 0.24 + (1 + String(nb).length) * 0.12, dy = by - 0.36;
  const top = showDbl ? dy : by;
  ctx.fillStyle = '#6a4423'; ctx.fillRect(sx - 0.03, top + 0.1, 0.06, FLOOR - top - 0.1);
  ctx.fillStyle = '#4a2e16'; ctx.beginPath(); ctx.moveTo(sx - 0.03, FLOOR); ctx.lineTo(sx, FLOOR + 0.04); ctx.lineTo(sx + 0.03, FLOOR); ctx.fill();
  const board = (cx, y0, w, lbl, gold, txt) => {
    const wg = ctx.createLinearGradient(0, y0, 0, y0 + bh);
    if (gold) { wg.addColorStop(0, '#ffe58a'); wg.addColorStop(1, '#d9a520'); } else { wg.addColorStop(0, '#d9a066'); wg.addColorStop(1, '#9a6334'); }
    ctx.fillStyle = wg; roundRect(cx - w / 2, y0, w, bh, 0.04); ctx.fill();
    ctx.strokeStyle = gold ? 'rgba(120,80,0,0.45)' : 'rgba(80,45,15,0.6)'; ctx.lineWidth = 0.015;
    ctx.beginPath(); ctx.moveTo(cx - w / 2 + 0.03, y0 + bh / 2); ctx.lineTo(cx + w / 2 - 0.03, y0 + bh / 2); ctx.stroke();
    ctx.strokeStyle = gold ? '#8a6200' : '#5e3a18'; ctx.lineWidth = 0.025; roundRect(cx - w / 2, y0, w, bh, 0.04); ctx.stroke();
    ctx.fillStyle = '#3a3640';
    for (const nx of [-1, 1]) { ctx.beginPath(); ctx.arc(cx + nx * (w / 2 - 0.05), y0 + 0.05, 0.015, 0, Math.PI * 2); ctx.fill(); }
    text(lbl, cx + 0.01, y0 + bh / 2 + 0.015, 0.22, NUM, gold ? 'rgba(255,255,255,0.35)' : 'rgba(60,30,8,0.5)');
    text(lbl, cx, y0 + bh / 2, 0.22, NUM, txt);
  };
  if (showDbl) {
    if (twinOn) {   // armed: the board glows
      const pu = 0.5 + 0.5 * Math.sin(time / 200);
      ctx.fillStyle = `rgba(255,213,74,${0.18 + 0.2 * pu})`; roundRect(sx - dw / 2 - 0.06, dy - 0.06, dw + 0.12, bh + 0.12, 0.08); ctx.fill();
    }
    board(sx, dy, dw, dl, twinOn, twinOn ? '#3a2600' : '#ffd54a');
  }
  board(sx, by, bw, label, false, dim ? '#e8d3b8' : '#fff8ec');
  c.hit = { x0: sx - Math.max(bw, showDbl ? dw : 0) / 2 - 0.08, x1: sx + Math.max(bw, showDbl ? dw : 0) / 2 + 0.08, y0: top - 0.08, y1: by + bh + 0.08 };
  // barrel, kicked back along its length on each shot; a second one slides out beside it for a Double barrel
  c.twin = (c.twin || 0) + ((twinOn ? 1 : 0) - (c.twin || 0)) * Math.min(1, dt * 10);
  const offs = c.twin > 0.02 ? [-0.105 * c.twin, 0.105 * c.twin] : [0];
  const loaded = mode !== 'run' || queue > 0;
  ctx.save(); ctx.translate(x - ca * c.kick * 0.07, py - sa * c.kick * 0.07); ctx.rotate(a);
  for (const off of offs) {
    ctx.save(); ctx.translate(0, off);
    const bg = ctx.createLinearGradient(0, -0.1, 0, 0.1);
    bg.addColorStop(0, '#f6d48a'); bg.addColorStop(0.45, '#c8963e'); bg.addColorStop(1, '#6a4818');
    ctx.fillStyle = bg;
    ctx.beginPath(); ctx.moveTo(0, -0.11); ctx.lineTo(CAN_LEN, -0.085); ctx.lineTo(CAN_LEN, 0.085); ctx.lineTo(0, 0.11); ctx.closePath(); ctx.fill();
    const ig = ctx.createLinearGradient(0, -0.12, 0, 0.12);
    ig.addColorStop(0, '#8d8898'); ig.addColorStop(0.5, '#4a4655'); ig.addColorStop(1, '#25222e');
    ctx.fillStyle = ig;
    for (const bx of [0.2, 0.34]) ctx.fillRect(bx, -0.105, 0.035, 0.21);
    if (loaded) {   // the next ball sits in the mouth, half out, sized to the bore
      const bc = c.twin > 0.5 ? ['#fff3c0', '#ffd54a', '#c99a10'] : ['#ffffff', '#e9e4f5', '#a99cc7'];
      const g = ctx.createRadialGradient(CAN_LEN + 0.03, -0.03, 0.01, CAN_LEN + 0.05, 0, 0.085);
      g.addColorStop(0, bc[0]); g.addColorStop(0.6, bc[1]); g.addColorStop(1, bc[2]);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(CAN_LEN + 0.05, 0, 0.082, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = ig;
    roundRect(CAN_LEN - 0.05, -0.115, 0.09, 0.23, 0.03); ctx.fill();   // muzzle ring, over the back of the ball
    if (!loaded) { ctx.fillStyle = '#1a1620'; ctx.beginPath(); ctx.ellipse(CAN_LEN + 0.04, 0, 0.02, 0.07, 0, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }
  if (c.twin > 0.02) {   // a brass yoke clamping the two barrels together
    ctx.fillStyle = '#c8963e'; ctx.fillRect(0.08, -0.105 * c.twin - 0.06, 0.06, 0.21 * c.twin + 0.12);
  }
  ctx.restore();
  drawPod(time, dt);
  // carriage: a pentagon frame of riveted girders, with cross-bracing, on three spoked wheels
  const P = [[-0.27, -0.1], [-0.33, -0.25], [0, -0.38], [0.33, -0.25], [0.27, -0.1]].map(([u, v]) => [x + u, FLOOR + v]);
  const mid = [x, FLOOR - 0.1];
  const beam = (a, b, w) => {
    ctx.lineWidth = w; ctx.strokeStyle = '#2c2934'; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    ctx.lineWidth = w * 0.45; ctx.strokeStyle = '#7a7686'; ctx.beginPath(); ctx.moveTo(a[0], a[1] - w * 0.18); ctx.lineTo(b[0], b[1] - w * 0.18); ctx.stroke();
  };
  ctx.lineCap = 'round';
  // backing plate, dark, so the frame reads as solid
  ctx.fillStyle = 'rgba(30,26,38,0.85)'; ctx.beginPath(); P.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.closePath(); ctx.fill();
  // cross-bracing: a truss from the bottom middle and the centre out to the corners
  for (const q of [P[1], P[2], P[3]]) beam(mid, q, 0.03);
  beam([P[1][0], P[1][1]], [P[3][0], P[3][1]], 0.03);
  // the outer girders
  for (let i = 0; i < 5; i++) beam(P[i], P[(i + 1) % 5], 0.055);
  // rivets at every joint
  ctx.fillStyle = '#c8963e';
  for (const q of [...P, mid]) { ctx.beginPath(); ctx.arc(q[0], q[1], 0.022, 0, Math.PI * 2); ctx.fill(); }
  // pressure gauge in the lower left of the frame: the needle drops as the stream goes out
  const gx = x - 0.15, gy = FLOOR - 0.175, full = mode === 'run' ? queue / Math.max(1, S.balls) : 1;
  ctx.fillStyle = '#c8963e'; ctx.beginPath(); ctx.arc(gx, gy, 0.058, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f2ead8'; ctx.beginPath(); ctx.arc(gx, gy, 0.045, 0, Math.PI * 2); ctx.fill();
  const na = Math.PI * (0.8 + 1.4 * full) + (c.kick > 0 ? Math.sin(time / 30) * 0.08 : 0);
  ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 0.014; ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + Math.cos(na) * 0.037, gy + Math.sin(na) * 0.037); ctx.stroke();
  // brass hub where the barrel pivots, at the top of the frame
  const hg = ctx.createRadialGradient(x - 0.03, py - 0.04, 0.01, x, py, 0.09);
  hg.addColorStop(0, '#f6d48a'); hg.addColorStop(1, '#8a5e20');
  ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(x, py, 0.085, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#4a3010'; ctx.beginPath(); ctx.arc(x, py, 0.025, 0, Math.PI * 2); ctx.fill();
  // steam valve on the right shoulder
  ctx.fillStyle = '#6e6a78'; ctx.fillRect(P[3][0] - 0.07, P[3][1] - 0.12, 0.035, 0.1);
  ctx.fillStyle = '#c8963e'; ctx.fillRect(P[3][0] - 0.085, P[3][1] - 0.14, 0.065, 0.03);
  // three spoked wheels
  for (const wx of [-0.22, 0, 0.22]) {
    ctx.save(); ctx.translate(x + wx, FLOOR - 0.075); ctx.rotate(c.roll * 1.3);
    ctx.strokeStyle = '#25222c'; ctx.lineWidth = 0.03; ctx.beginPath(); ctx.arc(0, 0, 0.06, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#8d8898'; ctx.lineWidth = 0.012; ctx.beginPath(); ctx.arc(0, 0, 0.068, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#5a5664'; ctx.lineWidth = 0.014; ctx.beginPath();
    for (let k = 0; k < 6; k++) { const t = k * Math.PI / 3; ctx.moveTo(0, 0); ctx.lineTo(Math.cos(t) * 0.055, Math.sin(t) * 0.055); }
    ctx.stroke();
    ctx.fillStyle = '#c8963e'; ctx.beginPath(); ctx.arc(0, 0, 0.022, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
}

// ---------- 3D printer scene ----------
// A giant 3D printer drops onto the middle three columns and prints a 3-wide, 2-tall block. While balls
// are flying the print head sweeps across, and every pass adds to the block's number and builds it a
// layer higher. Wear the number down to zero before the print is finished and the printer jams and blows
// up (+1 Double barrel, +5 balls). If the print finishes, the block drops into play with whatever number
// it has left and moves down with the rest. No new blocks arrive in those columns while it prints.
const PR_C0 = 2, PR_C1 = 5, PR_R0 = 1, PR_BED = 3;            // build area: columns 2-4, rows 1-2
const PR_PASSES = 30, PR_PASS_TIME = 0.7, PR_ENTRY = 1.6, PR_JAM = 1.0;
let printerEntry = null, printerBoom = null, printerLeave = null;
function printer() { const sc = S.scene; return sc && sc.kind === 'printer' ? sc : null; }
function printAdd() { return Math.max(2, Math.round(S.balls * 0.06)); }
function printing() { const p = printer(); return p && !p.done && !p.jammed ? p : null; }
function inPrint(c, r) { const p = printer(); return !!p && !!p.done && c >= PR_C0 && c < PR_C1 && r >= p.r0 && r < p.r0 + 2; }
function inPrinterZone(c, r) { return !!printing() && c >= PR_C0 && c < PR_C1 && r <= PR_BED; }
function startPrinter() {
  rebuildMap();
  // whatever is in the way is knocked aside by the landing
  const inWay = (c, r) => c >= PR_C0 && c < PR_C1 && r <= PR_BED;
  for (const b of S.blocks.filter(b => inWay(b.c, b.r) || (b.bridge && inWay(b.c + 1, b.r)))) { burst(b.c + 0.5, b.r + 0.5, colorFor(b), 10); S.blocks.splice(S.blocks.indexOf(b), 1); }
  S.items = S.items.filter(it => !inWay(it.c, it.r));
  S.robots = (S.robots || []).filter(rb => !inWay(rb.c, rb.r));
  if (S.chain && !colonyMembers().length) S.chain = null;
  prunePortals();
  S.scene = { kind: 'printer', passes: 0, hp: Math.round(S.level * 1.5), dir: 1, passT: 0 };
  rebuildMap();
  printerEntry = { t: 0 }; printerBoom = null; printerLeave = null;
  Sound.play('printerIn');
  banner = { t: 0, life: 3, title: '3D PRINTER!', sub: 'Hit its block down to 0 before the print is done', hue: 150 };
}
// top of the printed part: a thin first layer, a full block once all passes are done
function printTop(p) {
  if (p.done) return p.r0 + M;
  const f = Math.min(1, (p.passes + 1) / (PR_PASSES + 1));
  return PR_R0 + 2 - M - (2 - 2 * M) * f;
}
function printBottom(p) { return p.done ? p.r0 + 2 - M : PR_R0 + 2 - M; }
function printPoly() {
  const p = printer(); if (!p || printerEntry || (printerBoom && printerBoom.t >= PR_JAM)) return null;
  const y0 = printTop(p), y1 = printBottom(p);
  return y1 - y0 < 0.02 ? null : [[PR_C0 + M, y0], [PR_C1 - M, y0], [PR_C1 - M, y1], [PR_C0 + M, y1]];
}
function printHeadX(p) {
  const u = Math.min(1, p.passT), e = u * u * (3 - 2 * u), a = PR_C0 + 0.12, b = PR_C1 - 0.12;
  return p.dir > 0 ? a + (b - a) * e : b - (b - a) * e;
}
// fixed step, only while balls are flying: the head sweeps and each finished pass adds to the block
function printerTick(dt) {
  const p = printing(); if (!p || printerEntry) return;
  p.passT += dt / PR_PASS_TIME;
  if (p.passT < 1) return;
  p.passT = 0; p.dir = -p.dir; p.passes++;
  const add = printAdd(); p.hp += add; p.pop = 1;
  Sound.play('printPass');
  floatText(printHeadX(p), printTop(p) - 0.55, '+' + add, '#ffb347');
  if (p.passes >= PR_PASSES) {
    p.done = true; p.r0 = PR_R0; delete p.pop;
    printerLeave = { t: 0 };
    Sound.play('printDone');
    banner = { t: 0, life: 2.6, title: 'PRINT COMPLETE', sub: `A ${p.hp} block drops into play`, hue: 30 };
  }
}
function printHit(n) {
  const p = printer(); if (!p || p.jammed) return;
  st('damage', Math.min(n, Math.max(0, p.hp)));
  p.hp -= n; p.flash = 0.12;
  if (p.hp > 0) return;
  p.hp = 0;
  if (p.done) {   // the finished print is broken up like any other block
    burst((PR_C0 + PR_C1) / 2, p.r0 + 1, '#ff9a3d', 30); burst((PR_C0 + PR_C1) / 2, p.r0 + 1, '#fff', 12);
    shake = 0.3; Sound.play('boom'); st('blocks'); shotBlocks++;
    S.scene = null; printerLeave = null;
    return;
  }
  p.jammed = true; printerBoom = { t: 0 };
  shake = 0.4; Sound.play('jam');
  floatText(printHeadX(p), printTop(p) - 0.5, 'JAM!', '#ff6a5a');
}
// animation (entry, grinding jam, explosion, the empty printer lifting away)
function updatePrinter(dt) {
  const p = printer();
  if (p && p.flash > 0) p.flash -= dt;
  if (p && p.pop > 0) p.pop -= dt * 4;
  if (printerEntry && (printerEntry.t += dt) >= PR_ENTRY) { printerEntry = null; shake = 0.25; Sound.play('stomp'); }
  if (printerLeave && (printerLeave.t += dt) > 3.5) printerLeave = null;
  if (printerBoom) {
    const b = printerBoom, prev = b.t; b.t += dt;
    if (b.t < PR_JAM && p && Math.random() < dt * 30) {
      const x = printHeadX(p) + (Math.random() - 0.5) * 0.2, y = printTop(p) - 0.1;
      parts.push({ x, y, vx: (Math.random() - 0.5) * 4, vy: -1 - Math.random() * 2, t: 0.4, color: Math.random() < 0.7 ? '#ffd54a' : '#9aa3b5', spark: true });
    }
    if (prev < PR_JAM && b.t >= PR_JAM) finishPrinter();
    if (b.t >= PR_JAM + 1.2) { printerBoom = null; if (printer()) S.scene = null; }
  }
}
function finishPrinter() {
  if (!printerBoom || printerBoom.done) return;
  printerBoom.done = true; printerBoom.t = Math.max(printerBoom.t, PR_JAM);
  const cx = (PR_C0 + PR_C1) / 2;
  for (let i = 0; i < 6; i++) burst(PR_C0 + Math.random() * 3, 0.4 + Math.random() * 2.6, ['#ff6a2a', '#ffd54a', '#c9d1de', '#ff9a3d'][i % 4], 22);
  flashes.push({ c: PR_C0 - 0.5, r: 0, w: PR_C1 - PR_C0 + 1, h: PR_BED + 0.5, color: '255,200,120', t: 0.4 });
  shake = 0.7; Sound.play('boom', true);
  st('printers');
  S.barrels = (S.barrels || 0) + 1; S.balls += 5;
  banner = { t: 0, life: 3, title: 'PRINTER JAMMED!', sub: '+1 Double barrel {dbl} · +5 balls', clear: true };
  updateHud();
}
// end of each turn: a finished print moves down a row like a block
function printerTurn() {
  if (printerEntry) printerEntry = null;
  if (printerBoom) { finishPrinter(); printerBoom = null; if (printer()) S.scene = null; }
  const p = printer(); if (!p) return;
  if (p.done && !freezeNext) p.r0++;
}
function printerOver() { const p = printer(); return !!p && p.done && p.r0 + 1 >= ROWS; }

// layer 'back' (frame, bed, gantry bar) is drawn behind the blocks, 'front' (the print and the head) over them
function drawPrinter(time, live = mode === 'run', layer = 'both') {
  const p = printer();
  const leaving = printerLeave ? printerLeave.t : 0;
  if (!p && !leaving) return;
  // the printer frame: dropping in, shaking while jammed, falling apart after the blast, lifting away when done
  let drop = 0, alpha = 1, jx = 0;
  if (printerEntry) drop = -(1 - (1 - Math.pow(1 - Math.min(1, printerEntry.t / PR_ENTRY), 3))) * 4.5;
  if (leaving) drop = leaving < 0.8 ? 0 : -Math.pow(leaving - 0.8, 2) * 2.2;
  const boomT = printerBoom ? printerBoom.t - PR_JAM : -1;
  if (printerBoom && boomT < 0) jx = (Math.random() - 0.5) * 0.08;
  if (boomT >= 0) { alpha = Math.max(0, 1 - boomT * 1.6); drop = boomT * boomT * 3; }
  const working = p && !p.done;
  const showFrame = alpha > 0 && (working || leaving);
  const frac = p ? (p.done ? 1 : Math.min(1, (p.passes + 1) / (PR_PASSES + 1))) : 1;
  const active = live && p && !p.done && !p.jammed && !printerEntry;
  const err = p && p.jammed;
  if (showFrame && layer !== 'front') {
    ctx.save(); ctx.translate(jx, drop); ctx.globalAlpha = alpha;
    for (const x of [PR_C0 - 0.3, PR_C1 + 0.12]) {   // posts
      const g = ctx.createLinearGradient(x, 0, x + 0.18, 0);
      g.addColorStop(0, '#5d6678'); g.addColorStop(0.45, '#c9d1de'); g.addColorStop(1, '#4a5263');
      ctx.fillStyle = g; ctx.fillRect(x, 0.3, 0.18, PR_BED - 0.05);
      ctx.fillStyle = 'rgba(0,0,0,0.35)'; for (let y = 0.6; y < PR_BED + 0.1; y += 0.32) ctx.fillRect(x + 0.07, y, 0.04, 0.16);
    }
    const tb = ctx.createLinearGradient(0, 0.02, 0, 0.52);   // top beam
    tb.addColorStop(0, '#3a4152'); tb.addColorStop(1, '#1f2430');
    ctx.fillStyle = tb; roundRect(PR_C0 - 0.5, 0.02, PR_C1 - PR_C0 + 1, 0.5, 0.08); ctx.fill();
    ctx.strokeStyle = '#6d7891'; ctx.lineWidth = 0.025; ctx.stroke();
    ctx.fillStyle = '#0b1a14'; roundRect(2.4, 0.08, 2.2, 0.38, 0.05); ctx.fill();   // screen
    ctx.strokeStyle = err ? '#ff5a4a' : '#3dff9a'; ctx.lineWidth = 0.02; ctx.stroke();
    const scr = err ? (Math.floor(time / 180) % 2 ? 'ERROR: JAMMED' : '') : (!p || p.done) ? 'DONE' : `PRINTING ${Math.floor(frac * 100)}%`;
    if (scr) text(scr, 3.5, 0.21, 0.16, NUM, err ? '#ff6a5a' : '#5dffa8');
    ctx.fillStyle = 'rgba(61,255,154,0.2)'; ctx.fillRect(2.55, 0.34, 1.9, 0.06);
    ctx.fillStyle = err ? '#ff5a4a' : '#3dff9a'; ctx.fillRect(2.55, 0.34, 1.9 * frac, 0.06);
    const sx = PR_C0 - 0.12, sy = 0.27, spin = active ? time / 300 : 0;   // filament spool
    ctx.fillStyle = '#ff9a3d'; ctx.beginPath(); ctx.arc(sx, sy, 0.22, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#c2621a'; ctx.lineWidth = 0.02; for (let r = 0.1; r < 0.22; r += 0.045) { ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.stroke(); }
    ctx.fillStyle = '#2a2f3a'; ctx.beginPath(); ctx.arc(sx, sy, 0.09, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#9aa3b5'; ctx.lineWidth = 0.025;
    for (let i = 0; i < 3; i++) { const a = spin + i * 2.09; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + Math.cos(a) * 0.09, sy + Math.sin(a) * 0.09); ctx.stroke(); }
    const bg = ctx.createLinearGradient(0, PR_BED, 0, PR_BED + 0.24);   // heated bed
    bg.addColorStop(0, '#59606e'); bg.addColorStop(1, '#2a2f3a');
    ctx.fillStyle = bg; roundRect(PR_C0 - 0.35, PR_BED, PR_C1 - PR_C0 + 0.7, 0.22, 0.04); ctx.fill();
    ctx.fillStyle = `rgba(255,110,50,${0.5 + 0.2 * Math.sin(time / 400)})`; ctx.fillRect(PR_C0 - 0.25, PR_BED + 0.02, PR_C1 - PR_C0 + 0.5, 0.035);
    ctx.fillStyle = Math.floor(time / 500) % 2 ? '#ff3a2a' : '#5a1510'; ctx.beginPath(); ctx.arc(PR_C1 + 0.22, PR_BED + 0.13, 0.035, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // the block itself
  if (layer !== 'back' && p && !(boomT >= 0) && !printerEntry) {
    const x0 = PR_C0 + M, x1 = PR_C1 - M, y0 = printTop(p), y1 = printBottom(p);
    if (y1 - y0 > 0.02) {
      // same look as a normal block, with the shading stretched over its full height
      const [h, sat, l0, t] = blockTone({ hp: Math.max(0, p.hp) }), l = l0 + (p.flash > 0 ? 18 : 0);
      const g = ctx.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, `hsl(${h},${sat}%,${Math.min(85, l + 14)}%)`); g.addColorStop(0.55, `hsl(${h},${sat}%,${l}%)`); g.addColorStop(1, `hsl(${h},${sat}%,${Math.max(8, l - 14)}%)`);
      ctx.save();
      if (t > 0.6) { ctx.shadowColor = `hsl(${h},100%,60%)`; ctx.shadowBlur = (t - 0.6) * 0.5 * scale * dpr; }
      roundRect(x0, y0, x1 - x0, y1 - y0, 0.06); ctx.fillStyle = g; ctx.fill(); ctx.restore();
      roundRect(x0, y0, x1 - x0, y1 - y0, 0.06); ctx.lineWidth = 0.045; ctx.strokeStyle = `hsl(${h},${sat}%,${Math.min(88, l + 26)}%)`; ctx.stroke();
      ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
      ctx.strokeStyle = 'rgba(0,0,0,0.13)'; ctx.lineWidth = 0.012;   // layer lines
      for (let y = y1 - 0.06; y > y0; y -= 0.06) { ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); }
      if (!p.done) {   // infill on the unfinished top layer
        ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, 0.16); ctx.clip();
        ctx.fillStyle = 'rgba(10,6,24,0.55)'; ctx.fillRect(x0, y0, x1 - x0, 0.16);
        ctx.strokeStyle = `hsl(${h},${sat}%,${Math.min(85, l + 10)}%)`; ctx.lineWidth = 0.02;
        for (let x = x0 - 0.3; x < x1 + 0.3; x += 0.14) {
          ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x + 0.16, y0 + 0.16); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(x + 0.16, y0); ctx.lineTo(x, y0 + 0.16); ctx.stroke();
        }
      }
      ctx.restore();
      const s = String(Math.max(0, p.hp)), mid = (y0 + y1) / 2 + (p.done ? 0 : 0.06);
      const sz = Math.min(0.62, Math.max(0.2, (y1 - y0) * 0.55)) * (1 + 0.12 * Math.max(0, p.pop || 0));
      text(s, 3.5 + 0.02, mid + 0.03, sz, NUM, 'rgba(0,0,0,0.45)');
      text(s, 3.5, mid, sz, NUM, '#fff');
    }
  }
  // gantry bar and print head, riding just above the printed top
  if (showFrame) {
    const gy = (p && !p.done ? printTop(p) - 0.42 : 0.82) + drop;
    const hx = p && !p.done ? printHeadX(p) : 3.5;
    ctx.save(); ctx.translate(jx, 0); ctx.globalAlpha = alpha;
    if (layer !== 'front') {
      const gb = ctx.createLinearGradient(0, gy - 0.06, 0, gy + 0.06);
      gb.addColorStop(0, '#c9d1de'); gb.addColorStop(1, '#4a5263');
      ctx.fillStyle = gb; ctx.fillRect(PR_C0 - 0.3, gy - 0.06, PR_C1 - PR_C0 + 0.6, 0.12);
    }
    if (layer === 'back') { ctx.restore(); return; }
    ctx.strokeStyle = 'rgba(255,154,61,0.75)'; ctx.lineWidth = 0.035;   // filament feed
    ctx.beginPath(); ctx.moveTo(PR_C0 - 0.12, 0.27 + drop); ctx.bezierCurveTo(PR_C0 + 0.3, 0.7 + drop, hx - 0.4, gy - 0.6, hx, gy - 0.16); ctx.stroke();
    ctx.translate(hx, gy);
    const cg = ctx.createLinearGradient(-0.25, 0, 0.25, 0);
    cg.addColorStop(0, '#2c3140'); cg.addColorStop(0.5, '#4b5366'); cg.addColorStop(1, '#22262f');
    ctx.fillStyle = cg; roundRect(-0.25, -0.18, 0.5, 0.32, 0.05); ctx.fill();
    ctx.strokeStyle = '#7b879b'; ctx.lineWidth = 0.02; ctx.stroke();
    ctx.fillStyle = '#12151c'; ctx.beginPath(); ctx.arc(0, -0.02, 0.11, 0, Math.PI * 2); ctx.fill();   // fan
    ctx.fillStyle = '#5d6678';
    const fs = active ? time / 40 : time / 400;
    for (let i = 0; i < 5; i++) { const a = fs + i * 1.2566; ctx.beginPath(); ctx.ellipse(Math.cos(a) * 0.055, -0.02 + Math.sin(a) * 0.055, 0.045, 0.018, a, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = '#c0782f'; ctx.fillRect(-0.09, 0.14, 0.18, 0.1);   // heater block and nozzle
    ctx.fillStyle = '#e0b04a'; ctx.beginPath(); ctx.moveTo(-0.06, 0.24); ctx.lineTo(0.06, 0.24); ctx.lineTo(0.015, 0.33); ctx.lineTo(-0.015, 0.33); ctx.closePath(); ctx.fill();
    if (active) {
      const g = ctx.createRadialGradient(0, 0.34, 0, 0, 0.34, 0.12);
      g.addColorStop(0, 'rgba(255,220,120,0.95)'); g.addColorStop(1, 'rgba(255,120,40,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0.34, 0.12, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    if (active) {   // the hot line being laid this pass
      const ty = printTop(p) + 0.02, from = p.dir > 0 ? PR_C0 + 0.12 : PR_C1 - 0.12;
      ctx.save(); ctx.shadowColor = '#ffb347'; ctx.shadowBlur = 0.15 * scale * dpr;
      ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 0.035; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(from, ty); ctx.lineTo(hx, ty); ctx.stroke(); ctx.restore();
    }
  }
}

// ---------- ice scene ----------
// Ice cubes arrive in the new rows for the first 6 turns. They have numbers like any other block. One
// with nothing under it falls straight away until it lands. Cubes in the pile at the bottom don't slide,
// but a stack in it more than 3 high topples into an empty space beside it.
// While balls are flying they melt and get slippery: now and then a cube slides sideways into a space
// beside it with no block in it (bonuses and modifiers don't get in its way and are left where they are), and if it slides over a gap it drops until it lands on something. Cubes that land
// sit at an angle; on the bottom row, or on another cube there, they join the pile and no longer move
// down with the rows. Blocks moving down onto the pile crush the cubes in their way. As cubes melt they shrink
// and tip further, leaving gaps that balls can get into. Clear every cube once the last row of ice has
// arrived, within 10 turns, for a bonus (+1 Freeze, +1 Double barrel). When the 10 turns are up,
// whatever is left melts away and the bonus is lost. A Freeze holds the clock (and the melting) for a turn.
const ICE_TURNS = 10, ICE_ROWS = 6, ICE_SLIDE = 0.4, ICE_MOVES = 3, ICE_SLIDE_T = 0.32;
let iceMelts = [];   // cubes melting away when time runs out: animation only
// drips are drawn every frame, so they use their own random numbers: the game's own stay the same at any frame rate
let dripSeed = 1;
const dripRand = () => (dripSeed = (dripSeed * 16807) % 2147483647) / 2147483647;
function iceScene() { const sc = S.scene; return sc && sc.kind === 'ice' ? sc : null; }
function startIce() {
  S.scene = { kind: 'ice', turns: ICE_TURNS, rows: ICE_ROWS, made: 0 };
  addIceRow();
  rebuildMap();
  Sound.play('iceIn');
  banner = { t: 0, life: 3, title: 'BIG FREEZE!', sub: `Clear all the ice in ${ICE_TURNS} turns for a bonus`, hue: 195 };
}
// a few cubes in the free spaces of the top row; if it is full, plain blocks there turn to ice
function addIceRow() {
  const sc = iceScene(); if (!sc || sc.rows <= 0) return;
  sc.rows--;
  const hp = Math.max(1, Math.round(S.level * 0.7));
  let n = 3 + rnd(2);   // 3 or 4 a row
  const free = [...Array(COLS).keys()].filter(c => !blockAt(c, 0) && !S.blocks.some(b => b.c === c && b.r === 0) && !S.items.some(it => it.c === c && it.r === 0)).sort(() => Math.random() - 0.5);
  const cube = c => ({ id: S.nextId++, c, r: 0, hp, shape: 'sq', ice: { age: 0, cd: 0.4 + Math.random() * 1.5, moves: 0 } });
  while (n > 0 && free.length) { S.blocks.push(cube(free.pop())); n--; sc.made++; }
  if (n > 0) {
    const plain = S.blocks.filter(b => b.r === 0 && !b.ice && !b.bomb && !b.robot && !b.cat && !b.penguin && !b.spore && !b.seed && !b.goo);
    for (const b of plain.slice(0, n)) { delete b.o; b.shape = 'sq'; b.hp = hp; b.ice = cube(b.c).ice; sc.made++; }
  }
  rebuildMap();
  for (const b of S.blocks) if (b.ice && b.r === 0) dropNewIce(b);
}
// a new cube with nothing under it falls straight away, until it lands on a block, a cube or the bottom.
// Where it lands is settled at once; the fall itself is only shown.
function dropNewIce(b) {
  let r = b.r;
  while (iceFree(b.c, r + 1)) r++;
  if (r === b.r) return;
  const k = b.ice;
  k.dy = (k.dy || 0) - (r - b.r); k.vy = 0; k.fell = true;
  moveIce(b, b.c, r); settleIce(b);
}
// size and angle a cube is heading for: it shrinks as it melts, and cubes in the pile tip over
function iceTarget(b) {
  const k = b.ice, m = Math.min(1, (k.age || 0) / ICE_TURNS);
  const hs = (0.5 - M) * (1 - 0.42 * m);
  let a = k.settled ? (k.tilt || 0) : 0;
  // never wider than its own cell
  const fit = Math.min(1, 0.5 / (hs * Math.SQRT2)), amax = Math.asin(fit) - Math.PI / 4;
  if (fit >= 1) a = Math.max(-Math.PI / 4, Math.min(Math.PI / 4, a)); else a = Math.max(-amax, Math.min(amax, a));
  return [hs, a];
}
// where a cube is drawn and collides: centre, half-size, angle
function iceGeom(b) {
  const k = b.ice;
  if (k.hs == null) [k.hs, k.a] = iceTarget(b);
  const hs = k.hs, a = k.a || 0, ext = hs * (Math.abs(Math.cos(a)) + Math.abs(Math.sin(a)));
  const room = Math.max(0, 0.5 - M * 0.5 - ext);
  // piled cubes rest on whatever is below them, nudged to one side
  const sit = k.settled ? room : 0, lean = k.settled ? (k.lean || 0) * room : 0;
  return [b.c + 0.5 + (k.dx || 0) + lean, b.r + 0.5 + (k.dy || 0) + sit, hs, a];
}
function icePoly(b) {
  const [cx, cy, hs, a] = iceGeom(b), c = Math.cos(a), s = Math.sin(a);
  return [[-hs, -hs], [hs, -hs], [hs, hs], [-hs, hs]].map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
}
// a square with no block in it is free, even if a bonus or modifier is there: the cube slides over it
// and leaves it where it is
function iceFree(c, r) {
  return c >= 0 && c < COLS && r >= 0 && r < ROWS && !blockAt(c, r);
}
function moveIce(b, c, r) {
  if (cellMap.get(b.r * COLS + b.c) === b) cellMap.delete(b.r * COLS + b.c);
  b.c = c; b.r = r; cellMap.set(r * COLS + c, b);
}
// in the pile: on the bottom row, or on top of another cube
function settleIce(b) {
  const k = b.ice, below = blockAt(b.c, b.r + 1);
  const now = b.r >= ROWS - 1 || !!(below && (below.ice || k.fell));
  if (now && !k.settled) { k.tilt = (chance(0.5) ? -1 : 1) * (0.2 + Math.random() * 0.5); k.lean = Math.random() * 2 - 1; }
  k.settled = now;
}
// A stack in the pile more than ICE_STACK cubes high, with an empty space beside its top cube, topples:
// the top cube tips into that space and falls until it lands, so the pile spreads out rather than
// growing tall and thin. Where cubes end up is worked out at once (and so is any knock-on toppling);
// the slide and fall are only shown.
const ICE_STACK = 3;
function toppleIce() {
  for (let guard = 0; guard < 50; guard++) {
    const top = S.blocks.filter(b => b.ice && ROWS - b.r > ICE_STACK && inPile(b)).sort((x, y) => x.r - y.r)[0];
    if (!top) return;
    // to the side where it lands lower; if both are the same, one or the other by the cube's id
    const land = d => { if (!iceFree(top.c + d, top.r)) return -1; let r = top.r; while (iceFree(top.c + d, r + 1)) r++; return r; };
    const L = land(-1), Rt = land(1);
    if (L < 0 && Rt < 0) return;   // hemmed in on both sides: it stays
    const d = L > Rt ? -1 : Rt > L ? 1 : (top.id % 2 ? 1 : -1), r = Math.max(L, Rt), k = top.ice;
    k.dx = (k.dx || 0) - d; k.dy = (k.dy || 0) - (r - top.r); k.vy = 0; k.fell = true; k.settled = false;
    moveIce(top, top.c + d, r); settleIce(top);
    Sound.play('iceSlide');
  }
}
// part of the pile at the bottom: on the bottom row, or on a cube that is
function inPile(b) {
  for (let r = b.r; r < ROWS - 1; r++) { const u = blockAt(b.c, r + 1); if (!u || !u.ice) return false; }
  return true;
}
function iceMoving() { return S.blocks.some(b => b.ice && (b.ice.dx || b.ice.dy)); }
// fixed step, while balls are flying: cubes slide, drop and land
function iceTick(dt) {
  const sc = iceScene(); if (!sc) return;
  const flying = queue > 0 || balls.length > 0;
  for (const b of S.blocks) {
    const k = b.ice; if (!k) continue;
    if (k.dx) {   // sliding across
      k.dx = Math.sign(k.dx) * Math.max(0, Math.abs(k.dx) - dt / ICE_SLIDE_T);
      if (!k.dx && iceFree(b.c, b.r + 1)) {   // slid over a gap: it drops
        moveIce(b, b.c, b.r + 1); k.dy = -1; k.vy = 0; k.fell = true;
      } else if (!k.dx && !k.dy) { settleIce(b); Sound.play('iceLand'); }
    } else if (k.dy) {   // dropping
      k.vy = (k.vy || 0) + 22 * dt;
      k.dy = Math.min(0, k.dy + k.vy * dt);
      if (!k.dy && iceFree(b.c, b.r + 1)) { moveIce(b, b.c, b.r + 1); k.dy = -1; }   // nothing below yet: keep falling
      else if (!k.dy) { k.vy = 0; settleIce(b); b.squash = 0.2; Sound.play('iceLand'); burst(b.c + 0.5, b.r + 0.95, '#cfefff', 5); }
    } else if (k.fell && iceFree(b.c, b.r + 1)) {   // a cube that has fallen before falls again when what held it up is gone
      moveIce(b, b.c, b.r + 1); k.dy = -1; k.vy = 0;
    } else if (flying && k.moves < ICE_MOVES && !inPile(b) && (k.cd -= dt) <= 0) {
      k.cd = 0.6 + Math.random() * 1.2;
      const m = Math.min(1, (k.age || 0) / ICE_TURNS);
      if (!chance(ICE_SLIDE + 0.5 * m)) continue;
      const sides = [-1, 1].filter(d => iceFree(b.c + d, b.r));
      if (!sides.length) continue;
      const over = sides.filter(d => iceFree(b.c + d, b.r + 1));   // rather slide towards a gap
      const pick = over.length ? over : sides, d = pick[rnd(pick.length)];
      k.moves++; moveIce(b, b.c + d, b.r); k.dx = -d;
      Sound.play('iceSlide');
      for (let i = 0; i < 3; i++) parts.push({ x: b.c + 0.5 - d * 0.9, y: b.r + 0.9, vx: d * (0.5 + Math.random()), vy: -0.4 - Math.random() * 0.6, t: 0.35, color: '#bfe9ff' });
    }
    easeIce(b, dt);
    b.poly = icePoly(b);
  }
  toppleIce();
}
// a cube eases to its size and angle: in the fixed step while balls fly (its shape is part of the
// physics), every frame otherwise
function easeIce(b, dt) {
  const k = b.ice, [hs, a] = iceTarget(b);
  if (k.hs == null) { k.hs = hs; k.a = a; }
  const ease = Math.min(1, dt * 4);
  const nh = Math.abs(hs - k.hs) < 0.002 ? hs : k.hs + (hs - k.hs) * ease, na = Math.abs(a - (k.a || 0)) < 0.002 ? a : (k.a || 0) + (a - (k.a || 0)) * ease;
  if (nh !== k.hs || na !== k.a) { k.hs = nh; k.a = na; b.poly = icePoly(b); }
}
// the moment a shot is fired every cube takes its final shape, so a shot plays the same however soon it's fired
function snapIce() { toppleIce(); for (const b of S.blocks) if (b.ice) { b.ice.dx = 0; b.ice.dy = 0; b.ice.vy = 0; [b.ice.hs, b.ice.a] = iceTarget(b); b.poly = icePoly(b); } }
// every frame: cubes drip as they melt
function updateIce(dt) {
  if (!S.blocks) return;
  for (const b of S.blocks) {
    const k = b.ice; if (!k) continue;
    if (mode !== 'run') {
      easeIce(b, dt);
      if (k.dx) { k.dx = Math.sign(k.dx) * Math.max(0, Math.abs(k.dx) - dt / ICE_SLIDE_T); b.poly = icePoly(b); }   // tipping off a stack
      else if (k.dy < 0) {   // a cube falling into place
        k.vy = (k.vy || 0) + 22 * dt; k.dy = Math.min(0, k.dy + k.vy * dt);
        if (!k.dy) {   // landing puff: its own random numbers, since it happens between shots
          k.vy = 0; b.squash = 0.2; Sound.play('iceLand');
          for (let i = 0; i < 5; i++) parts.push({ x: b.c + 0.5 + (dripRand() - 0.5) * 0.6, y: b.r + 0.95, vx: (dripRand() - 0.5) * 3, vy: -1 - dripRand() * 2, t: 0.4, color: '#cfefff' });
        }
        b.poly = icePoly(b);
      }
    }
    const m = Math.min(1, (k.age || 0) / ICE_TURNS);
    if (mode !== 'over' && dripRand() < dt * (0.15 + 0.8 * m)) {
      const [cx, cy, h2] = iceGeom(b);
      parts.push({ x: cx + (dripRand() - 0.5) * h2, y: cy + h2, vx: 0, vy: 0.3, t: 0.45, color: 'rgba(140,210,255,0.8)' });
    }
  }
  iceMelts = iceMelts.filter(p => (p.t += dt) < 1.4);
}
// a ball hits a cube: a glassy clink
function iceHitSound() { Sound.play('iceHit'); }
// a cube is broken
function iceGone(b) {
  st('icecubes');
  burst(b.c + 0.5, b.r + 0.5, '#ffffff', 8);
  checkIceBonus();
}
function checkIceBonus() {
  const sc = iceScene();
  if (!sc || sc.rows > 0 || S.blocks.some(b => b.ice)) return;
  S.scene = null; st('icebonus');
  const fz = (S.freezes || 0) < FREEZE_MAX;
  if (fz) { S.freezes = (S.freezes || 0) + 1; st('freezes'); } else S.balls += 5;
  S.barrels = (S.barrels || 0) + 1;
  Sound.play('iceWin');
  flashes.push({ c: 0, r: 0, w: W, h: ROWS, color: '190,235,255', t: 0.35 });
  for (let i = 0; i < 5; i++) burst(0.5 + Math.random() * 6, 1 + Math.random() * 8, ['#ffffff', '#bfe9ff', '#7fd8ff'][i % 3], 16);
  banner = { t: 0, life: 3, title: 'ICE CLEARED!', sub: (fz ? '+1 Freeze {snow}' : '+5 balls') + ' · +1 Double barrel {dbl}', clear: true };
  updateHud();
}
// The rows move down. Cubes in the pile stay put (the lowest first, so a stack holds); anything else
// moves down. A block that moves onto a cube in the pile crushes it.
function shiftBlocks() {
  if (!S.blocks.some(b => b.ice)) { for (const b of S.blocks) b.r++; return; }
  const taken = new Map(), crushed = [];
  for (const b of [...S.blocks].sort((x, y) => y.r - x.r)) {
    if (b.ice) {
      const under = taken.get((b.r + 1) * COLS + b.c);
      if (!(b.r + 1 >= ROWS || (under && under.ice && under.r === b.r + 1 && under.ice.stay))) b.r++;
      else b.ice.stay = true;
    } else b.r++;
    for (let c = b.c; c <= b.c + (b.bridge ? 1 : 0); c++) {
      const key = b.r * COLS + c, there = taken.get(key);
      if (there && there.ice) crushed.push(there);
      taken.set(key, b);
    }
  }
  for (const b of S.blocks) if (b.ice) delete b.ice.stay;
  for (const b of crushed) {
    S.blocks.splice(S.blocks.indexOf(b), 1);
    st('icecubes'); burst(b.c + 0.5, b.r + 0.6, '#cfefff', 14); burst(b.c + 0.5, b.r + 0.6, '#ffffff', 6);
  }
  if (crushed.length) Sound.play('iceBreak');
}
// end of each turn
function iceTurn() {
  const sc = iceScene(); if (!sc) return;
  rebuildMap();
  for (const b of S.blocks) {
    const k = b.ice; if (!k) continue;
    k.dx = 0; k.dy = 0; k.vy = 0; k.moves = 0; k.cd = 0.3 + Math.random() * 1.5;
    if (!freezeNext) k.age = (k.age || 0) + 1;
    settleIce(b);
  }
  if (!freezeNext) { sc.turns--; addIceRow(); }
  toppleIce();
  if (sc.turns <= 0) meltIce();
  else checkIceBonus();
}
// time's up: what's left melts away
function meltIce() {
  const left = S.blocks.filter(b => b.ice);
  for (const b of left) {
    const [cx, cy, hs, a] = iceGeom(b);
    iceMelts.push({ x: cx, y: cy, hs, a, t: 0, hp: b.hp });
    for (let i = 0; i < 6; i++) parts.push({ x: cx + (Math.random() - 0.5) * hs * 2, y: cy + hs * 0.5, vx: (Math.random() - 0.5) * 0.6, vy: Math.random() * 0.5, t: 0.8, color: 'rgba(140,210,255,0.85)' });
  }
  S.blocks = S.blocks.filter(b => !b.ice);
  S.scene = null;
  Sound.play('iceMelt');
  banner = { t: 0, life: 2.8, title: 'THE ICE MELTED', sub: left.length ? `${left.length} cube${left.length === 1 ? '' : 's'} left · bonus lost` : 'Bonus lost', hue: 200 };
}
function drawIce(b, time) {
  const k = b.ice, [cx, cy, hs, a] = iceGeom(b), m = Math.min(1, (k.age || 0) / ICE_TURNS);
  const sq = b.squash > 0 ? Math.sin(b.squash / 0.2 * Math.PI) * 0.1 : 0;
  ctx.save(); ctx.translate(cx, cy + hs * sq); ctx.rotate(a); ctx.scale(1 + sq * 0.5, 1 - sq);
  const fl = b.flash > 0, rr = 0.07 + 0.1 * m;
  const g = ctx.createLinearGradient(-hs, -hs, hs, hs);
  g.addColorStop(0, fl ? 'rgba(255,255,255,0.98)' : 'rgba(228,248,255,0.92)');
  g.addColorStop(0.45, fl ? 'rgba(220,245,255,0.9)' : 'rgba(150,212,245,0.75)');
  g.addColorStop(1, 'rgba(62,140,205,0.85)');
  ctx.save(); ctx.shadowColor = 'rgba(140,220,255,0.7)'; ctx.shadowBlur = 0.12 * scale * dpr;
  roundRect(-hs, -hs, hs * 2, hs * 2, rr); ctx.fillStyle = g; ctx.fill(); ctx.restore();
  roundRect(-hs, -hs, hs * 2, hs * 2, rr); ctx.lineWidth = 0.035; ctx.strokeStyle = 'rgba(235,252,255,0.9)'; ctx.stroke();
  // frosted core, a few trapped bubbles and a shine on the top corner
  ctx.fillStyle = 'rgba(255,255,255,0.2)'; roundRect(-hs * 0.58, -hs * 0.58, hs * 1.16, hs * 1.16, rr * 0.6); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  for (let i = 0; i < 3; i++) { const u = ((b.id * 37 + i * 53) % 100) / 100, v = ((b.id * 61 + i * 29) % 100) / 100; ctx.beginPath(); ctx.arc((u - 0.5) * hs * 1.3, (v - 0.5) * hs * 1.3, 0.018 + i * 0.008, 0, Math.PI * 2); ctx.fill(); }
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 0.035; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-hs * 0.72, -hs * 0.3); ctx.lineTo(-hs * 0.3, -hs * 0.72); ctx.stroke();
  // meltwater pooling along the bottom edge
  if (m > 0) { ctx.fillStyle = `rgba(120,200,255,${0.25 + 0.3 * m})`; ctx.fillRect(-hs + rr * 0.5, hs - 0.05 - 0.06 * m, hs * 2 - rr, 0.05 + 0.06 * m); }
  ctx.restore();
  const s = String(b.hp), sz = (s.length > 3 ? 0.22 : 0.3) * Math.min(1, hs / 0.4 + 0.1);
  text(s, cx + 0.015, cy + 0.025, sz, NUM, 'rgba(10,40,80,0.55)');
  text(s, cx, cy, sz, NUM, '#fff');
}
// cubes collapsing into puddles when time runs out
function drawIceMelts() {
  for (const p of iceMelts) {
    const f = Math.min(1, p.t / 1.2), h = p.hs * (1 - f), w = p.hs * (1 + f * 0.6);
    ctx.save(); ctx.globalAlpha = 1 - f * 0.9; ctx.translate(p.x, p.y + p.hs - h); ctx.rotate(p.a * (1 - f));
    ctx.fillStyle = 'rgba(160,220,255,0.75)'; roundRect(-w, -h, w * 2, h * 2 + 0.02, Math.min(h, 0.12)); ctx.fill();
    ctx.restore();
  }
}

// ---------- the cat ----------
// A rare cat block. Break it and a cat drops out, twists upright in mid-air and lands on its feet.
// For a few turns it prowls the floor and plays with the balls coming back down: some it pats back
// up into play, some it pounces on and keeps (lost for that turn only).
const CAT_TURNS = 4, CAT_COATS = [['#f4a259', '#c96d2b', '#fff3e0'], ['#9aa3b5', '#6b7385', '#eef2f8'], ['#3a3340', '#1e1a24', '#f4f0ff']];
function spawnCat(b) {
  st('cats'); Sound.play('catIn'); catIdleT = 6 + Math.random() * 6;
  S.cat = { x: b.c + 0.5, dir: chance(0.5) ? 1 : -1, turns: CAT_TURNS, coat: rnd(CAT_COATS.length), held: 0,
    fall: { y: b.r + 0.5, vy: 0, rot: Math.PI }, state: 'walk', t: 0, cool: 0, sitT: 0,
    wool: { x: S.launchX < W / 2 ? W - 1 - Math.random() * 1.2 : 1 + Math.random() * 1.2, n: 0, wob: 0, seed: Math.random() * 1000 | 0 } };
  burst(b.c + 0.5, b.r + 0.5, '#ffc078', 14);
  floatText(b.c + 0.5, b.r + 0.2, 'Meow!', '#ffc078');
}
function catReady() { const k = S.cat; return k && !k.fall && !k.leave && !k.carry && k.cool <= 0 && k.state !== 'pounce'; }
// ball vs cat, called from stepBall when a ball is coming down near the floor; true if the cat took it
function catPlay(o) {
  const k = S.cat;
  if (!catReady() || o.vy <= 0 || o.y < FLOOR - 1.1 || Math.abs(o.x - k.x) > 0.7 || o.missile) return false;
  k.dir = Math.sign(o.x - k.x) || k.dir;
  if (k.held < 6 && chance(0.4)) {
    // pounce: a leap onto the ball, which it keeps
    o.dead = true; k.held++; st('caught'); k.ballColor = o.color;
    k.state = 'pounce'; k.t = 0; k.px = k.x; k.tx = Math.max(0.4, Math.min(W - 0.4, o.x)); k.cool = 0.9;
    Sound.play('pounce');
    return true;
  }
  // pat: a quick swipe that sends the ball back up at a random angle
  const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
  o.vx = Math.cos(a) * SPEED; o.vy = Math.sin(a) * SPEED; o.y = Math.min(o.y, FLOOR - 0.5); fixAngle(o);
  o.color = '#ffc078';
  k.state = 'pat'; k.t = 0; k.cool = 0.55; st('pats');
  Sound.play('pat');
  return false;
}
let catIdleT = 8, ufoIdleT = 5;   // seconds to the next now-and-then sound
function updateCat(dt) {
  const k = S.cat; if (!k) return;
  if (!k.leave && !k.fall && (catIdleT -= dt) <= 0) { catIdleT = 7 + Math.random() * 7; Sound.play('catIdle'); }
  k.t += dt; k.anim = (k.anim || 0) + dt;
  if (k.cool > 0) k.cool -= dt;
  if (k.fall) {   // falling: rights itself in the first half of the drop
    const f = k.fall; f.vy += 22 * dt; f.y += f.vy * dt; f.rot = Math.max(0, f.rot - dt * 9);
    if (f.y >= FLOOR) { k.fall = null; k.land = 0.25; Sound.play('catland'); burst(k.x, FLOOR - 0.05, '#cfc6ea', 8); }
    return;
  }
  if (k.land > 0) k.land -= dt;
  // facing turns smoothly (the drawing squeezes through side-on as it turns round)
  if (k.face == null) k.face = k.dir;
  k.face += Math.max(-dt * 7, Math.min(dt * 7, k.dir - k.face));
  k.vx = k.vx || 0;
  k.step = (k.step || 0) + dt * (2 + Math.abs(k.vx) * 7);   // leg cycle follows speed
  const ease = want => { k.vx += (want - k.vx) * Math.min(1, dt * 6); };
  if (k.leave) {
    ease(k.dir * 2.6); if (Math.abs(k.face - k.dir) < 0.3) k.x += k.vx * dt;
    if (k.x < -1.5 || k.x > W + 1.5) S.cat = null;
    return;
  }
  // a ball being patted along: it rolls and slows down
  if (k.ball) {
    const b = k.ball;
    b.vx *= Math.pow(0.3, dt); b.x += b.vx * dt; b.rot += b.vx * dt / R;
    if (b.x < R || b.x > W - R) { b.x = Math.max(R, Math.min(W - R, b.x)); b.vx = -b.vx * 0.4; }
    if (k.wool && Math.abs(b.x - k.wool.x) < woolR(k.wool) * 0.8 + R) {   // into the pile it goes
      k.ball = null; k.carry = false; k.wool.n = Math.min(WOOL_FULL, k.wool.n + 1); k.wool.wob = 0.3; st('wool');
      Sound.play('pat'); burst(b.x, FLOOR - R, '#ffb3d9', 6);
      if (k.wool.n === WOOL_FULL) { floatText(k.wool.x, FLOOR - 1, 'Tangled! Hit it!', '#ffb3d9'); Sound.play('meow'); }
    }
  }
  if (k.state === 'pounce') {
    const u = Math.min(1, k.t / 0.35), e = u * u * (3 - 2 * u); k.x = k.px + (k.tx - k.px) * e; k.vx = 0;
    if (e >= 1) {   // it lets the ball go in front of it, to pat it along to the wool pile
      k.state = 'walk'; k.t = 0; k.carry = !!k.wool;
      if (k.wool) { const to = Math.sign(k.wool.x - k.x) || 1; k.ball = { x: Math.max(0.2, Math.min(W - 0.2, k.x + to * 0.35)), vx: 0, rot: 0, color: k.ballColor || '#fff' }; k.cool = 0.25; }
    }
    return;
  }
  if (k.state === 'pat') { ease(0); k.x += k.vx * dt; if (k.t > 0.3) { k.state = 'walk'; k.t = 0; } return; }
  if (k.state === 'sit') { ease(0); k.x += k.vx * dt; if ((k.sitT -= dt) <= 0) { k.state = 'walk'; k.t = 0; } return; }
  // patting a caught ball along the floor to the wool pile
  if (k.ball) {
    const b = k.ball, to = Math.sign(k.wool.x - b.x) || 1, tx = Math.max(0.4, Math.min(W - 0.4, b.x - to * 0.42)), dx = tx - k.x;
    if (Math.abs(dx) > 0.1) { k.dir = Math.sign(dx); let want = Math.sign(dx) * Math.min(2, Math.abs(dx) * 4); if (Math.abs(k.face - k.dir) > 0.6) want = 0; ease(want); k.x = Math.max(0.4, Math.min(W - 0.4, k.x + k.vx * dt)); return; }
    k.dir = to; ease(0); k.x += k.vx * dt;
    if (Math.abs(k.face - k.dir) < 0.3 && Math.abs(b.vx) < 0.5 && k.cool <= 0) {
      b.vx = to * (2 + Math.random() * 0.8);
      k.state = 'pat'; k.t = 0; k.cool = 0.3; Sound.play('pat');
    }
    return;
  }
  if (k.carry && k.wool) { k.carry = false; }   // from an old save: nothing to roll
  // walking: chase the nearest ball that is coming down, otherwise wander and now and then sit
  let tgt = null, bd = Infinity;
  if (mode === 'run') for (const o of balls) if (o.vy > 0 && o.y > FLOOR - 5) { const d = Math.abs(o.x - k.x) + (FLOOR - o.y) * 0.3; if (d < bd) { bd = d; tgt = o; } }
  let want;
  if (tgt) {
    // chase, but don't flip round for a ball almost straight overhead; slow down on arrival
    const dx = tgt.x - k.x;
    if (Math.abs(dx) > 0.2) k.dir = Math.sign(dx);
    want = Math.abs(dx) < 0.1 ? 0 : Math.sign(dx) * Math.min(2.4, Math.abs(dx) * 5);
    k.run = true;
  } else {
    k.run = false;
    if ((k.x < 0.6 && k.dir < 0) || (k.x > W - 0.6 && k.dir > 0)) k.dir = -k.dir;
    want = k.dir * 0.45;
    if (chance(dt * 0.25)) { k.state = 'sit'; k.sitT = 1.5 + Math.random() * 2.5; }
  }
  // no walking backwards: hold still while turning round
  if (Math.abs(k.face - k.dir) > 0.6) want = 0;
  ease(want);
  k.x = Math.max(0.4, Math.min(W - 0.4, k.x + k.vx * dt));
}
function catTurn() {
  const k = S.cat; if (!k) return;
  if (k.fall) { k.fall = null; }
  if (k.carry && k.wool) { k.wool.n = Math.min(WOOL_FULL, k.wool.n + 1); k.carry = false; k.ball = null; }
  if (k.leave) { S.cat = null; return; }
  if (--k.turns <= 0) {
    k.leave = true; k.dir = k.x < W / 2 ? -1 : 1; k.state = 'walk';
    floatText(k.x, FLOOR - 1, k.held ? 'Bye! (kept ' + k.held + ')' : 'Bye!', '#ffc078');
    Sound.play('catOut');
  }
  k.held = 0;   // caught balls only count for the turn they were caught
}
// The cat hoards the balls it pounces on in a pile of tangled wool. Once the pile is big enough, a
// ball coming down onto it untangles the lot: 1 Double barrel, and the hoarding starts again.
const WOOL_FULL = 3, WOOL_COLS = ['#ff7eb6', '#ffd54a', '#7fd8ff', '#b47cff', '#9cf07a'];
function woolR(w) { return 0.22 + Math.min(w.n, WOOL_FULL) * 0.11; }
function woolHit(o) {
  const k = S.cat; if (!k || !k.wool || k.leave || k.wool.n < WOOL_FULL || o.vy <= 0 || o.dead) return;
  const w = k.wool, r = woolR(w);
  if (Math.hypot(o.x - w.x, o.y - (BACK - r)) > r + R) return;
  w.n = 0; w.wob = 0;
  S.barrels = (S.barrels || 0) + 1; st('untangles');
  for (let i = 0; i < 5; i++) burst(w.x, FLOOR - r, WOOL_COLS[i], 10);
  Sound.play('splash'); shake = 0.15;
  banner = { t: 0, life: 2, title: 'UNTANGLED!', sub: '+1 Double barrel {dbl}', hue: 320 };
  if (!k.fall) { k.state = 'sit'; k.t = 0; k.sitT = 1; }
  updateHud();
}
function drawWool(time) {
  const k = S.cat; if (!k || !k.wool || k.leave) return;
  const w = k.wool;
  if (w.wob > 0) w.wob = Math.max(0, w.wob - 1 / 60);
  const r = woolR(w), wob = w.wob > 0 ? Math.sin(w.wob / 0.3 * Math.PI) * 0.08 : 0, full = w.n >= WOOL_FULL;
  const cx = w.x, cy = BACK - r * (1 - wob);
  if (w.n > 0) groundShadow(cx, r * 1.1);
  if (w.n === 0) {   // just a loose strand to show where the pile will be
    ctx.strokeStyle = 'rgba(255,126,182,0.5)'; ctx.lineWidth = 0.03; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(cx - 0.3, BACK); ctx.quadraticCurveTo(cx, BACK - 0.15, cx + 0.3, BACK); ctx.stroke();
    return;
  }
  if (full) {
    const pu = 0.5 + 0.5 * Math.sin(time / 250);
    ctx.strokeStyle = `rgba(255,179,217,${0.35 + 0.45 * pu})`; ctx.lineWidth = 0.05;
    ctx.beginPath(); ctx.arc(cx, cy, r + 0.07 + 0.03 * pu, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.save(); ctx.translate(cx, cy); ctx.scale(1 + wob, 1 - wob);
  const g = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.1, 0, 0, r);
  g.addColorStop(0, '#ffc2dd'); g.addColorStop(1, '#c2457e');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
  // tangled strands in the colours of the balls it has hoarded
  ctx.save(); ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.clip();
  ctx.lineWidth = 0.022; ctx.lineCap = 'round';
  let sd = w.seed + 1;
  const rr = () => { sd = (sd * 16807) % 2147483647; return sd / 2147483647; };
  for (let i = 0; i < 4 + w.n * 3; i++) {
    ctx.strokeStyle = WOOL_COLS[i % Math.min(WOOL_COLS.length, w.n + 1)];
    const a = rr() * Math.PI * 2, b = a + 1 + rr() * 2, d = r * (0.3 + rr() * 0.8);
    ctx.beginPath(); ctx.ellipse(0, 0, d, d * (0.4 + rr() * 0.5), rr() * Math.PI, a, b); ctx.stroke();
  }
  ctx.restore();
  // a loose end trailing on the floor
  ctx.strokeStyle = WOOL_COLS[0]; ctx.lineWidth = 0.025;
  ctx.beginPath(); ctx.moveTo(r * 0.7, r * 0.6); ctx.quadraticCurveTo(r + 0.15, r * 0.9 + Math.sin(time / 400) * 0.03, r + 0.3, r * (1 - wob) - 0.02); ctx.stroke();
  ctx.restore();
}
function drawCatBall(k) {
  const b = k.ball; if (!b) return;
  const y = FLOOR - R;
  groundShadow(b.x, R * 1.2);
  ctx.save(); ctx.translate(b.x, y); ctx.rotate(b.rot);
  ctx.fillStyle = b.color && b.color !== '#fff' ? b.color : '#f3eefe'; ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 0.02; ctx.beginPath(); ctx.arc(0, 0, R * 0.6, -0.6, 0.9); ctx.stroke();   // a mark so the roll shows
  ctx.restore();
}
function drawCat(time) {
  const k = S.cat; if (!k) return;
  drawCatBall(k);
  const [fur, dark, light] = CAT_COATS[k.coat || 0];
  let x = k.x, y = FLOOR, rot = 0, sq = 0, lift = 0;
  if (k.fall) { y = k.fall.y; rot = k.fall.rot; }
  if (k.land > 0) sq = Math.sin(k.land / 0.25 * Math.PI) * 0.25;
  if (k.state === 'pounce') lift = Math.sin(Math.min(1, k.t / 0.35) * Math.PI) * 0.55;
  const sit = k.state === 'sit' && !k.fall && !k.leave;
  const walk = !k.fall && !sit && k.state !== 'pounce' && Math.abs(k.vx || 0) > 0.03;
  const ph = (k.step || 0) * 4;
  const face = k.face ?? (k.dir || 1), fs = Math.sign(face) || 1, fw = Math.max(0.25, Math.abs(face));
  ctx.save(); ctx.translate(x, y - lift); ctx.rotate(rot * fs); ctx.scale(1.4 * fs * fw * (1 + sq * 0.6), 1.4 * (1 - sq));
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // shadow
  if (!k.fall) { ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(0, -0.01 + lift, 0.3, 0.035, 0, 0, Math.PI * 2); ctx.fill(); }
  // tail: swishes, stands up when sitting
  const sw = Math.sin(time / (sit ? 320 : 180)) * 0.35;
  ctx.strokeStyle = fur; ctx.lineWidth = 0.065;
  ctx.beginPath(); ctx.moveTo(-0.24, sit ? -0.12 : -0.26);
  if (sit) ctx.bezierCurveTo(-0.42, -0.1, -0.42 + sw * 0.2, -0.02, -0.3 + sw * 0.2, -0.03);
  else ctx.bezierCurveTo(-0.38, -0.3, -0.42 + sw * 0.15, -0.5, -0.33 + sw * 0.2, -0.58);
  ctx.stroke();
  // legs
  ctx.strokeStyle = dark; ctx.lineWidth = 0.055;
  const legs = sit ? [[-0.14, 0], [0.12, 0]] : [[-0.17, Math.sin(ph) * 0.06], [-0.09, -Math.sin(ph) * 0.06], [0.1, -Math.sin(ph) * 0.06], [0.17, Math.sin(ph) * 0.06]];
  const pat = k.state === 'pat' ? Math.sin(Math.min(1, k.t / 0.3) * Math.PI) : 0;
  for (let i = 0; i < legs.length; i++) {
    const [lx, sx] = legs[i], front = i === legs.length - 1;
    ctx.beginPath(); ctx.moveTo(lx, sit ? -0.12 : -0.18);
    if (front && pat) ctx.lineTo(lx + 0.16 * pat, -0.18 - 0.2 * pat);   // swiping paw
    else ctx.lineTo(lx + (walk ? sx : 0), -0.02);
    ctx.stroke();
  }
  // body
  ctx.fillStyle = fur;
  if (sit) { ctx.beginPath(); ctx.ellipse(-0.04, -0.2, 0.19, 0.17, -0.3, 0, Math.PI * 2); ctx.fill(); }
  else { ctx.beginPath(); ctx.ellipse(0, -0.25, 0.25, 0.11, 0, 0, Math.PI * 2); ctx.fill(); }
  // stripes
  ctx.strokeStyle = dark; ctx.lineWidth = 0.025;
  for (const sx of sit ? [-0.1, -0.02] : [-0.1, 0, 0.1]) { ctx.beginPath(); ctx.moveTo(sx, sit ? -0.34 : -0.35); ctx.lineTo(sx - 0.02, sit ? -0.28 : -0.3); ctx.stroke(); }
  // head
  const hx = sit ? 0.1 : 0.24, hy = sit ? -0.4 : -0.36;
  ctx.fillStyle = fur; ctx.beginPath(); ctx.arc(hx, hy, 0.12, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(hx - 0.1, hy - 0.05); ctx.lineTo(hx - 0.08, hy - 0.2); ctx.lineTo(hx - 0.01, hy - 0.1); ctx.fill();
  ctx.beginPath(); ctx.moveTo(hx + 0.02, hy - 0.1); ctx.lineTo(hx + 0.09, hy - 0.2); ctx.lineTo(hx + 0.11, hy - 0.04); ctx.fill();
  ctx.fillStyle = light; ctx.beginPath(); ctx.ellipse(hx + 0.05, hy + 0.05, 0.06, 0.04, 0, 0, Math.PI * 2); ctx.fill();
  // eyes: slow blinks when sitting, wide when pouncing
  const blink = sit && (time % 2600) < 300;
  ctx.fillStyle = '#7dff6a';
  if (blink) { ctx.fillStyle = dark; ctx.fillRect(hx - 0.02, hy - 0.02, 0.05, 0.012); ctx.fillRect(hx + 0.06, hy - 0.02, 0.04, 0.012); }
  else {
    const er = k.state === 'pounce' ? 0.03 : 0.022;
    ctx.beginPath(); ctx.arc(hx + 0.005, hy - 0.015, er, 0, Math.PI * 2); ctx.arc(hx + 0.08, hy - 0.015, er * 0.85, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#111'; ctx.fillRect(hx, hy - 0.035, 0.01, 0.04); ctx.fillRect(hx + 0.075, hy - 0.035, 0.009, 0.04);
  }
  ctx.fillStyle = '#ff8fa8'; ctx.beginPath(); ctx.arc(hx + 0.1, hy + 0.03, 0.014, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 0.008;
  for (const wy of [0.03, 0.05]) { ctx.beginPath(); ctx.moveTo(hx + 0.1, hy + wy); ctx.lineTo(hx + 0.22, hy + wy - 0.02 + (wy - 0.04)); ctx.stroke(); }
  ctx.restore();
  // a caught ball held under a paw while it sits
  if (sit && k.held) { ctx.fillStyle = '#ffc078'; ctx.beginPath(); ctx.arc(x + fs * 0.42, FLOOR - R, R, 0, Math.PI * 2); ctx.fill(); }
  if (!k.fall && !k.leave && k.held) text(`${k.held} caught`, x, FLOOR - 0.95, 0.16, LABEL, '#ffc078');
}

// ---------- Flamingo Fever ----------
// In a flamingo scene, flamingos take over for 5 turns. Pink ledges appear for them
// to strut along. A ball that hits a flamingo's head is eaten and (unless it was a bonus ball) lost for good.
// Body hits wear it down; chase it off and it coughs up everything it ate. Their eggs hatch into more
// flamingos after 2 turns unless a ball cracks them first (+3 balls).
const FEVER_FROM = 100, FEVER_EVERY = 50, FEVER_TURNS = 5, LEDGE_T = 0.05, FLAM_SPEED = 0.45;
let folding = [];   // ledges folding away after the fever
function ledgeY(f) { return S.fever ? S.fever.ledges[f.li].y - LEDGE_T : 0; }
function ledgePoly(L) { return [[L.c0, L.y - LEDGE_T], [L.c1 + 1, L.y - LEDGE_T], [L.c1 + 1, L.y + LEDGE_T], [L.c0, L.y + LEDGE_T]]; }
function flamHp() { return Math.round(25 + S.level * 0.25); }
function maybeStartFever() {
  if (S.fever || S.level < FEVER_FROM || (S.level - FEVER_FROM) % FEVER_EVERY !== 0) return;
  startFever();
}
function startFever() {
  const ledges = [];
  for (const y of [3, 5, 7]) { const len = 3 + rnd(2), c0 = rnd(COLS - len + 1); ledges.push({ y, c0, c1: c0 + len - 1, grow: 0 }); }
  S.fever = { turns: FEVER_TURNS, ledges };
  S.flamingos = []; S.eggs = [];
  for (let i = 0; i < 3; i++) spawnFlamingo(flamHp(), null, i);
  Sound.play('fever');
  banner = { t: 0, life: 3, title: 'FLAMINGO FEVER!', sub: 'Head shots get eaten · hit bodies to chase them off', hue: 330 };
}
// a free place on a ledge: the cell above it has no block (falls back to any ledge cell)
function freeSpot(prefer) {
  const spots = [], any = [], roomy = [];
  const taken = (li, c) => (S.flamingos || []).some(f => !f.leave && f.li === li && Math.abs(f.x - (c + 0.5)) < 0.9);
  S.fever.ledges.forEach((L, li) => { for (let c = L.c0; c <= L.c1; c++) {
    any.push([li, c]); if (!blockAt(c, L.y - 1)) { spots.push([li, c]); if (!taken(li, c)) roomy.push([li, c]); } } });
  const list = roomy.length ? roomy : spots.length ? spots : any;
  if (prefer) { const same = list.filter(q => q[0] === prefer.li); if (same.length) return same[rnd(same.length)]; }
  return list[rnd(list.length)];
}
function spawnFlamingo(hp, from, li0) {
  const [li, c] = freeSpot(li0 != null ? { li: li0 } : null);
  const f = { id: S.nextId++, li, x: c + 0.5, dir: chance(0.5) ? 1 : -1, hp, maxHp: hp, ate: 0, owed: 0,
    peck: 0, peckIn: 1 + Math.random() * 3, gulp: 0, hurt: 0 };
  f.fly = from ? { x0: from[0], y0: from[1], t: 0 } : { x0: chance(0.5) ? -1 : W + 1, y0: -1 - Math.random(), t: 0 };
  S.flamingos.push(f);
  return f;
}
// head and body centres, in board units
function flamParts(f) {
  const ly = ledgeY(f), p = f.peck > 0 ? Math.sin(Math.min(1, f.peck / 0.6) * Math.PI) : 0;
  return {
    hx: f.x + f.dir * (0.1 + 0.25 * p), hy: ly - 0.98 + 0.72 * p,
    bx: f.x, by: ly - 0.52,
  };
}
function flamActive(f) { return !f.fly && !f.leave; }
// ball vs flamingos, called each physics step; returns true if the ball was eaten
function flamCollide(o) {
  if (!S.flamingos || !S.flamingos.length) return false;
  for (const f of S.flamingos) {
    if (!flamActive(f)) continue;
    const q = flamParts(f);
    if (o.missile && (Math.hypot(o.x - q.hx, o.y - q.hy) < 0.13 + R || Math.hypot(o.x - q.bx, (o.y - q.by) * 1.5) < 0.24 + R)) {
      o.dead = true; Sound.play('missile'); burst(o.x, o.y, '#ff5a5a', 20); hurtFlamingo(f, 10); return true;
    }
    const hd = Math.hypot(o.x - q.hx, o.y - q.hy);
    if (hd < 0.13 + R) {
      if (!(f.chew > 0)) { eatBall(f, o); return true; }
      // still chewing: the ball bounces off its head
      const nx = (o.x - q.hx) / (hd || 1), ny = (o.y - q.hy) / (hd || 1), vn = o.vx * nx + o.vy * ny;
      if (vn < 0) { o.vx -= 2 * vn * nx; o.vy -= 2 * vn * ny; fixAngle(o); }
      continue;
    }
    const dx = o.x - q.bx, dy = (o.y - q.by) * 1.5, d = Math.hypot(dx, dy);
    if (d < 0.24 + R) {
      const nx = dx / (d || 1), ny = dy / (d || 1), vn = o.vx * nx + o.vy * ny;
      o.x = q.bx + nx * (0.24 + R + 0.01); o.y = q.by + ny * (0.24 + R + 0.01) / 1.5;
      if (vn < 0) {
        o.vx -= 2 * vn * nx; o.vy -= 2 * vn * ny; fixAngle(o);
        o.color = '#ff8fc8';
        if (!(f.hurt > 0)) hurtFlamingo(f, o.power);   // a short flinch after each hit: about 7 hits a second at most
      }
    }
  }
  return false;
}
function eatBall(f, o) {
  o.dead = true; f.ate++; f.gulp = 0.45; f.chew = 0.8; f.peck = 0;
  if (!o.clone && !o.extra && S.balls > 1) { S.balls--; f.owed++; }
  st('eaten'); Sound.play('gulp');
  burst(o.x, o.y, '#ff8fc8', 4);
}
function hurtFlamingo(f, amt) {
  f.hp -= amt; f.hurt = 0.14;
  Sound.play('squawk');
  const q = flamParts(f);
  for (let i = 0; i < 2; i++) parts.push({ x: q.bx, y: q.by, vx: (Math.random() - 0.5) * 2, vy: -Math.random() * 1.5, t: 0.9, color: '#ffb0d6', rot: Math.random() * 6, vr: (Math.random() - 0.5) * 8, conf: true });
  if (f.hp <= 0) chaseOff(f);
}
function chaseOff(f) {
  const q = flamParts(f);
  st('flamingos'); Sound.play('flap');
  f.leave = { x: f.x, y: ledgeY(f), vx: f.dir * 1.5, vy: -1, t: 0 };
  S.balls += f.owed;
  const n = Math.min(f.ate, 200);
  for (let i = 0; i < n && mode === 'run'; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
    const o = { x: q.hx, y: q.hy, vx: Math.cos(a) * SPEED, vy: Math.sin(a) * SPEED, power: 1, lives: 0,
      clone: true, extra: true, inside: new Set(), color: '#ff8fc8' };
    fixAngle(o); balls.push(o);
  }
  burst(q.bx, q.by, '#ff8fc8', 24);
  floatText(q.bx, q.by - 0.6, f.ate ? `+${f.ate} back` : 'Shoo!', '#ffb0d6');
  f.ate = 0; f.owed = 0;
  if (S.fever && !S.flamingos.some(x => !x.leave) && !S.eggs.length) endFever(true);
}
function crackEgg(e) {
  S.eggs.splice(S.eggs.indexOf(e), 1);
  collected += 3; st('eggs'); Sound.play('crack');
  const y = S.fever ? S.fever.ledges[e.li].y - LEDGE_T - 0.13 : 0;
  burst(e.x, y, '#fff6d8', 10); burst(e.x, y, '#ffd54a', 6);
  floatText(e.x, y - 0.3, '+3', '#ffd54a');
  if (S.fever && !S.flamingos.some(x => !x.leave) && !S.eggs.length) endFever(true);
}
function eggCollide(o) {
  if (!S.eggs || !S.eggs.length || !S.fever) return;
  for (const e of S.eggs) {
    const y = S.fever.ledges[e.li].y - LEDGE_T - 0.13;
    if (Math.hypot(o.x - e.x, (o.y - y) * 0.85) < 0.11 + R) { crackEgg(e); return; }
  }
}
function endFever(won) {
  const lost = (S.flamingos || []).reduce((a, f) => a + (f.leave ? 0 : f.owed), 0);
  for (const f of S.flamingos) if (!f.leave) f.leave = { x: f.x, y: ledgeY(f), vx: f.dir * 1.5, vy: -1, t: 0, keep: true };
  for (const e of S.eggs) burst(e.x, S.fever.ledges[e.li].y - 0.2, '#fff6d8', 6);
  folding = S.fever.ledges.map(L => ({ ...L, t: 0.6 }));
  S.eggs = []; S.fever = null;
  if (won) {
    S.barrels = (S.barrels || 0) + 1; S.balls += 5;
    Sound.play('clear');
    banner = { t: 0, life: 2.8, title: 'FLAMINGOS FLED!', sub: '+5 balls · +1 Double barrel {dbl}', hue: 330 };
  } else {
    Sound.play('flap');
    banner = { t: 0, life: 2.8, title: 'FEVER OVER', sub: lost ? `The flamingos flew off with ${lost} ball${lost === 1 ? '' : 's'}` : 'The flamingos flew away', hue: 330 };
  }
  updateHud();
}
// end of each turn: eggs age and hatch, flamingos get out of the way of blocks and lay eggs
function feverTurn() {
  rebuildMap();
  if (!S.fever) { if (!S.scene) maybeStartScene(); return; }
  const F = S.fever;
  S.eggs = S.eggs.filter(e => {
    const L = F.ledges[e.li], c = Math.floor(e.x);
    if (blockAt(c, L.y - 1)) { burst(e.x, L.y - 0.2, '#fff6d8', 8); return false; }   // squashed by a block
    if (++e.age < 2) return true;
    if (S.flamingos.filter(f => !f.leave).length < 5) { const f = spawnFlamingo(Math.round(flamHp() * 0.6), [e.x, L.y - 0.2]); Sound.play('hatch'); f.fly.t = 0.5; }
    burst(e.x, L.y - 0.2, '#fff6d8', 10);
    return false;
  });
  for (const f of S.flamingos) {
    if (f.leave) continue;
    if (f.fly) { const [li, c] = freeSpot(); f.li = li; f.x = c + 0.5; f.fly = null; }
    const L = F.ledges[f.li];
    if (blockAt(Math.floor(f.x), L.y - 1)) {           // a block arrived on top of it: flap to a free spot
      const [li, c] = freeSpot(f); const from = [f.x, L.y - 0.5];
      f.li = li; f.x = c + 0.5; f.fly = { x0: from[0], y0: from[1], t: 0 };
    }
    if (S.eggs.length < 6 && chance(0.5)) {
      const ex = Math.max(L.c0 + 0.25, Math.min(L.c1 + 0.75, f.x - f.dir * 0.25));
      if (!blockAt(Math.floor(ex), L.y - 1) && !S.eggs.some(e => e.li === f.li && Math.abs(e.x - ex) < 0.35))
        S.eggs.push({ id: S.nextId++, li: f.li, x: ex, age: 0 });
    }
  }
  if (--F.turns <= 0) endFever(false);
}
function updateFlamingos(dt) {
  if (S.fever) for (const L of S.fever.ledges) L.grow = Math.min(1, (L.grow ?? 1) + dt * 2.5);
  folding = folding.filter(L => (L.t -= dt) > 0);
  if (!S.flamingos || !S.flamingos.length) return;
  for (const f of S.flamingos) {
    f.t = (f.t || 0) + dt;
    if (f.gulp > 0) f.gulp -= dt;
    if (f.chew > 0) f.chew -= dt;
    if (f.hurt > 0) f.hurt -= dt;
    if (f.leave) {
      const v = f.leave; v.t += dt; v.vy -= 3 * dt; v.x += v.vx * dt; v.y += v.vy * dt;
      continue;
    }
    if (f.fly) { f.fly.t = Math.min(1, f.fly.t + dt / 1.1); if (f.fly.t >= 1) f.fly = null; continue; }
    if (f.peck > 0) { f.peck -= dt; continue; }
    if ((f.peckIn -= dt) <= 0) { f.peck = 0.6; f.peckIn = 1.5 + Math.random() * 3; continue; }
    const L = S.fever.ledges[f.li];
    const nx = f.x + f.dir * FLAM_SPEED * dt, ahead = Math.floor(nx + f.dir * 0.3);
    const crowd = S.flamingos.some(g => g !== f && !g.leave && !g.fly && g.li === f.li && (g.x - f.x) * f.dir > 0 && Math.abs(g.x - f.x) < 0.75);
    if (crowd || nx < L.c0 + 0.3 || nx > L.c1 + 0.7 || (ahead !== Math.floor(f.x) && blockAt(ahead, L.y - 1))) f.dir = -f.dir;
    else f.x = nx;
  }
  S.flamingos = S.flamingos.filter(f => !f.leave || (f.leave.y > -2 && f.leave.x > -2 && f.leave.x < W + 2));
}
function drawLedges(time) {
  const draw1 = (L, k) => {
    const w = (L.c1 + 1 - L.c0) * k, x = L.c0 + (L.c1 + 1 - L.c0 - w) / 2, y = L.y - LEDGE_T;
    const g = ctx.createLinearGradient(0, y, 0, y + LEDGE_T * 2);
    g.addColorStop(0, '#ffc2e0'); g.addColorStop(1, '#c2457f');
    ctx.fillStyle = g; roundRect(x, y, w, LEDGE_T * 2, 0.03); ctx.fill();
    ctx.fillStyle = 'rgba(120,20,70,0.8)';
    for (let c = 0.25; c < w; c += 0.5) { ctx.beginPath(); ctx.arc(x + c, L.y, 0.016, 0, Math.PI * 2); ctx.fill(); }
  };
  if (S.fever) for (const L of S.fever.ledges) { const k = L.grow ?? 1; draw1(L, 1 - (1 - k) * (1 - k)); }
  for (const L of folding) draw1(L, L.t / 0.6);
}
function drawEgg(e, time) {
  const L = S.fever.ledges[e.li], y = L.y - LEDGE_T - 0.13;
  const wob = e.age >= 1 ? Math.sin(time / 70) * 0.18 * (Math.floor(time / 900) % 2) : 0;
  ctx.save(); ctx.translate(e.x, y + 0.12); ctx.rotate(wob); ctx.translate(0, -0.12);
  const g = ctx.createRadialGradient(-0.03, -0.05, 0.01, 0, 0, 0.14);
  g.addColorStop(0, '#fffdf4'); g.addColorStop(1, '#f2c9d9');
  ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, 0, 0.095, 0.125, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e7a0be';
  for (const [sx, sy] of [[-0.03, -0.04], [0.04, 0.01], [-0.01, 0.05], [0.03, -0.07]]) { ctx.beginPath(); ctx.arc(sx, sy, 0.012, 0, Math.PI * 2); ctx.fill(); }
  if (e.age >= 1) {   // cracking: about to hatch
    ctx.strokeStyle = '#7a3c55'; ctx.lineWidth = 0.012;
    ctx.beginPath(); ctx.moveTo(-0.09, -0.01); ctx.lineTo(-0.04, 0.02); ctx.lineTo(0, -0.02); ctx.lineTo(0.04, 0.02); ctx.lineTo(0.09, -0.01); ctx.stroke();
  }
  ctx.restore();
}
function drawFlamingo(f, time) {
  let x = f.x, ly = ledgeY(f), flying = false, flap = 0;
  if (f.fly) {
    const e = f.fly.t, k = 1 - (1 - e) * (1 - e);
    x = f.fly.x0 + (f.x - f.fly.x0) * k; ly = f.fly.y0 + (ly - f.fly.y0) * k - Math.sin(Math.PI * e) * 0.8;
    flying = e < 0.92; flap = Math.sin(time / 50);
  } else if (f.leave) { x = f.leave.x; ly = f.leave.y; flying = true; flap = Math.sin(time / 45); }
  const dir = f.leave ? Math.sign(f.leave.vx) || f.dir : f.dir;
  const p = f.peck > 0 ? Math.sin(Math.min(1, f.peck / 0.6) * Math.PI) : 0;
  const hurt = f.hurt > 0;
  const pink = hurt ? '#fff' : '#ff7eb6', deep = hurt ? '#ffd0e4' : '#e0508f';
  ctx.save(); ctx.translate(x, ly); ctx.scale(dir, 1);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // legs: one tucked up now and then while standing
  const tuck = !flying && Math.floor((time + f.id * 1300) / 2600) % 3 === 0;
  ctx.strokeStyle = '#e86a9e'; ctx.lineWidth = 0.035;
  if (flying) {
    ctx.beginPath(); ctx.moveTo(-0.05, -0.45); ctx.lineTo(-0.38, -0.4); ctx.stroke();
  } else {
    const step = Math.sin(f.t * 9) * (f.peck > 0 ? 0 : 0.06);
    ctx.beginPath(); ctx.moveTo(0, -0.42); ctx.lineTo(step, -0.2); ctx.lineTo(0.0 + step * 0.5, 0); ctx.stroke();
    if (tuck) { ctx.beginPath(); ctx.moveTo(0.02, -0.42); ctx.lineTo(0.12, -0.27); ctx.lineTo(0.02, -0.25); ctx.stroke(); }
    else { ctx.beginPath(); ctx.moveTo(0.02, -0.42); ctx.lineTo(0.05 - step, -0.2); ctx.lineTo(0.06 - step * 0.5, 0); ctx.stroke(); }
    ctx.fillStyle = '#e86a9e';
    ctx.beginPath(); ctx.ellipse(0.03 + step * 0.5, -0.005, 0.05, 0.015, 0, 0, Math.PI * 2); ctx.fill();
  }
  // body and tail
  const bg = ctx.createLinearGradient(0, -0.66, 0, -0.38);
  bg.addColorStop(0, pink); bg.addColorStop(1, deep);
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.ellipse(0, -0.52, 0.24, 0.14, -0.12, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-0.18, -0.58); ctx.lineTo(-0.34, -0.6); ctx.lineTo(-0.2, -0.46); ctx.closePath(); ctx.fill();
  // wing: flapping while flying, folded otherwise
  ctx.fillStyle = deep;
  ctx.save(); ctx.translate(-0.02, -0.56); ctx.rotate(flying ? -0.4 + flap * 0.9 : 0.15);
  ctx.beginPath(); ctx.ellipse(-0.06, flying ? -0.1 : 0, 0.15, flying ? 0.16 : 0.07, 0, 0, Math.PI * 2); ctx.fill();
  if (flying) { ctx.fillStyle = '#2a1030'; ctx.beginPath(); ctx.ellipse(-0.15, -0.2, 0.06, 0.05, 0, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
  // neck: an S-curve from the chest to the head, with a lump sliding down after a gulp
  const hx = 0.1 + 0.25 * p, hy = -0.98 + 0.72 * p;
  const neck = [[0.16, -0.6], [0.3 - 0.05 * p, -0.72 + 0.2 * p], [-0.05 + 0.3 * p, -0.82 + 0.4 * p], [hx - 0.02, hy + 0.06]];
  ctx.strokeStyle = pink; ctx.lineWidth = 0.07;
  ctx.beginPath(); ctx.moveTo(neck[0][0], neck[0][1]); ctx.bezierCurveTo(neck[1][0], neck[1][1], neck[2][0], neck[2][1], neck[3][0], neck[3][1]); ctx.stroke();
  if (f.gulp > 0) {
    const tt = 1 - f.gulp / 0.45, u = 1 - tt;   // lump travels from head to body
    const bx = u * u * u * neck[3][0] + 3 * u * u * tt * neck[2][0] + 3 * u * tt * tt * neck[1][0] + tt * tt * tt * neck[0][0];
    const by = u * u * u * neck[3][1] + 3 * u * u * tt * neck[2][1] + 3 * u * tt * tt * neck[1][1] + tt * tt * tt * neck[0][1];
    ctx.fillStyle = pink; ctx.beginPath(); ctx.arc(bx, by, 0.065, 0, Math.PI * 2); ctx.fill();
  }
  // head, eye, bent beak with a dark tip
  ctx.fillStyle = pink; ctx.beginPath(); ctx.arc(hx, hy, 0.08, 0, Math.PI * 2); ctx.fill();
  const blink = (time + f.id * 900) % 3000 < 110;
  ctx.fillStyle = '#2a1030';
  if (blink) ctx.fillRect(hx + 0.005, hy - 0.025, 0.04, 0.01);
  else { ctx.beginPath(); ctx.arc(hx + 0.025, hy - 0.02, 0.018, 0, Math.PI * 2); ctx.fill(); }
  const open = f.gulp > 0.3 ? 0.05 : 0;
  ctx.fillStyle = '#fff1df';
  ctx.beginPath(); ctx.moveTo(hx + 0.06, hy - 0.03); ctx.lineTo(hx + 0.16, hy + 0.0); ctx.lineTo(hx + 0.15, hy + 0.08 + open); ctx.lineTo(hx + 0.06, hy + 0.04); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#2a1030';
  ctx.beginPath(); ctx.moveTo(hx + 0.13, hy - 0.005); ctx.lineTo(hx + 0.16, hy + 0.0); ctx.lineTo(hx + 0.15, hy + 0.08 + open); ctx.lineTo(hx + 0.12, hy + 0.06); ctx.closePath(); ctx.fill();
  ctx.restore();
  if (!f.leave && !f.fly) {
    const q = flamParts(f);
    text(String(Math.max(0, f.hp)), q.bx - dir * 0.05, q.by + 0.01, 0.17, NUM, '#fff');
    if (f.ate) text(`${f.ate} eaten`, x, ly - 1.12, 0.15, LABEL, '#ffb0d6');
  }
}

// ---------- turn flow ----------
function fire(dx, dy) {
  if (moonEntry || printerEntry) return;   // wait for the moon or printer to finish arriving
  undoSnap = JSON.stringify(S, strip);
  save();
  st('shots'); shotBlocks = 0; Sound.play('launch');
  const l = Math.hypot(dx, dy);
  aimDir = [dx / l, dy / l];
  queue = S.balls; launchTimer = 0; balls = []; firstLand = null;
  idleT = 0; runTime = 0; realTime = 0; acc = 0; collected = 0; freezeNext = false; clearedThisTurn = false;
  for (const rb of S.robots || []) rb.hops = 0;
  S.power ||= { rocket: 0, missile: 0 };
  rocketShot = S.power.rocket > 0; if (rocketShot) S.power.rocket--;
  missileShot = S.power.missile > 0; if (missileShot) S.power.missile--;
  steerShot = steerArmed && S.power.steer > 0; if (steerShot) S.power.steer--; steering = false; steerArmed = false;
  launchIdx = 0;
  doubleShot = armed && S.barrels > 0;
  if (doubleShot) S.barrels--;
  armed = false;
  launchGap = Math.min(LAUNCH_GAP, MAX_STREAM / S.balls);
  shotSize = S.balls * (doubleShot ? 2 : 1); tailT = 0; lastShotT = -1;
  freezeSpent = freezeArmed && S.freezes > 0;
  if (freezeSpent) { S.freezes--; freezeNext = true; st('freezesUsed'); }
  freezeArmed = false;
  mode = 'run'; speedMult = 1;
  snapIce();
  rebuildMap();
  updateHud();
}

function endTurn() {
  balls = []; queue = 0;
  resolveChainFx();
  S.stats.bestShot = Math.max(S.stats.bestShot || 0, shotBlocks); shotBlocks = 0;
  S.items = S.items.filter(it => !it.used);
  S.balls += collected;
  if (firstLand != null) S.launchX = Math.max(R, Math.min(W - R, firstLand));
  // a freeze is wasted on an empty board: always bring in a new row then, and give back a stored one
  if (S.blocks.length === 0) {
    if (freezeSpent) { S.freezes++; S.stats.freezesUsed = Math.max(0, (S.stats.freezesUsed || 0) - 1); }
    freezeNext = false;
  }
  freezeSpent = false;
  if (freezeNext) {
    // free turn: nothing moves, nothing new arrives
  } else {
    S.level++;
    shiftBlocks();
    for (const it of S.items) it.r++;
    // items that reach the floor: +1 balls are collected, the rest vanish
    S.items = S.items.filter(it => {
      if (it.r < ROWS) return true;
      if (it.kind === 'plus') S.balls++;
      return false;
    });
    prunePortals();
    spawnRow();
  }
  S.robots = (S.robots || []).filter(rb => {
    if (rb.hop) robotLand(rb);
    if (!freezeNext) rb.r++;
    return rb.r < ROWS && rb.left > 0;
  });
  if (S.ufo && !S.ufo.leaving && --S.ufo.turns <= 0) { S.ufo.leaving = true; Sound.play('ufoOut'); }
  catTurn();
  penguinTurn();
  if (!S.fever && !S.scene) maybeSpawnUfo();   // one hazard at a time
  beanTurn();
  moonTurn();
  printerTurn();
  iceTurn();
  feverTurn();
  resolveChainFx();
  if (S.chain && !colonyMembers().length) S.chain = null;
  S.stats.maxBalls = Math.max(S.stats.maxBalls || 0, S.balls);
  rebuildMap();
  mode = S.blocks.some(b => b.r >= ROWS) || moonOver() || printerOver() ? 'over' : 'aim';
  save();
  if (mode === 'over') showOver();
  updateHud();
}

function recall() { if (mode === 'run') { queue = 0; balls = []; endTurn(); } }

function undo() {
  if (!undoSnap || mode === 'run') return;
  Sound.play('undo');
  S = JSON.parse(undoSnap); S.barrels = S.barrels || 0; S.stats = S.stats || {}; S.flamingos = S.flamingos || []; S.eggs = S.eggs || []; S.power = S.power || { rocket: 0, missile: 0 }; oldChain(); undoSnap = null; mode = 'aim'; armed = false; freezeArmed = false; steerArmed = false;
  rebuildMap(); save(); hide('over'); hide('rescue'); rescueDeclined = false;
}

// ---------- simulation ----------
function tick(dt) {
  runTime += dt;
  updateUfo(dt);
  updateRobots(dt);
  if (queue > 0) launchTimer -= dt;
  // the gap can be shorter than a tick, so several balls may leave in one tick; each gets a head start
  // of however long ago it left, so a dense stream stays spread out along its path
  while (queue > 0 && launchTimer <= 0) {
    const lead = Math.min(dt, -launchTimer);
    launchTimer += launchGap; queue--;
    if (!queue && steerShot) { steering = false; aim = null; updateHud(); }
    const off = doubleShot ? 0.17 : 0;
    const special = streamKind(launchIdx++, S.balls);
    for (const side of doubleShot ? [-1, 1] : [0]) {
      const x = Math.max(R, Math.min(W - R, S.launchX - aimDir[1] * off * side));
      const y = FLOOR - R + aimDir[0] * off * side * 0.3;
      if (runTime - lastShotT >= 0.06 || lastShotT < 0) { Sound.play('shoot'); cannonShot(); lastShotT = runTime; }   // no machine-gun noise on dense streams
      balls.push({ lead, x, y: Math.min(FLOOR - R, y), vx: aimDir[0] * SPEED, vy: aimDir[1] * SPEED,
        power: 1, lives: 0, clone: false, extra: side === 1, inside: new Set(),
        color: doubleShot ? '#ffd54a' : undefined });
      const nb = balls[balls.length - 1];
      if (special && side !== 1) {
        nb.x = podX(S.launchX); nb.y = FLOOR - POD_PIV; podFire(special);   // specials come out of the side launcher
        if (special === 'missile') { const ma = missileAim(nb.x); if (ma != null) { nb.vx = Math.cos(ma) * SPEED; nb.vy = Math.sin(ma) * SPEED; } }
        if (special === 'rocket') { nb.spiral = 0; nb.rocket = true; nb.power = rocketPower(); nb.color = '#ff7a3d'; st('rockets'); Sound.play('rocket'); }
        else { nb.missile = true; nb.color = '#e8e8f0'; st('missiles'); Sound.play('rocket'); }
      }
    }
  }
  const steps = Math.ceil(SPEED * dt / (R * 0.5));
  const h = dt / steps;
  for (const o of balls) {
    const tp = o.spiral != null ? rocketPos(o) : [o.x, o.y];
    (o.trail ||= []).push(tp[0], tp[1]); if (o.trail.length > 12) o.trail.splice(0, 2);
    if (o.lead != null) {   // launched during this tick: only move it as far as it has had time to go
      const n = Math.ceil(o.lead / h), hl = n ? o.lead / n : 0; delete o.lead;
      for (let s = 0; s < n && !o.dead && !o.done; s++) stepBall(o, hl);
      continue;
    }
    const n = o.boost ? Math.ceil(steps * o.boost) : steps, hb = dt / n;   // faster balls take smaller steps
    for (let s = 0; s < n && !o.dead && !o.done; s++) stepBall(o, hb);
  }
  balls = balls.filter(o => !o.dead && !o.done);
  idleT = queue === 0 && balls.length === 0 ? idleT + dt : 0;
  // the tail of a big shot: only a few balls still out, so hurry them along
  tailT = queue === 0 && shotSize >= TAIL_FROM && balls.length <= Math.ceil(shotSize * TAIL_SHARE) ? tailT + dt : 0;
  updateChainFx(dt);
  updateGoo(dt);
  printerTick(dt);
  iceTick(dt);
  // robots get at least 3 hops each turn, even if the balls are already back
  // after a board clear, let the celebration play out (fireworks done, banner fading) before the next row arrives
  const celebrating = rockets.length > 0 || !!moonBoom || !!printerBoom || (banner && banner.clear && banner.t < banner.life - 0.6);
  if (queue === 0 && balls.length === 0 && chainFx.length === 0 && !gooPulses.length && !goldEgg && !beans.length && !celebrating && !iceMoving() && !(pengBusy() && idleT < 1.5) && !(S.robots || []).some(rb => rb.hop || (rb.left > 0 && (rb.hops || 0) < 3))) endTurn();
}

function stepBall(o, h) {
  if (o.missile) steerMissile(o, h);
  o.x += o.vx * h; o.y += o.vy * h;
  if (o.spiral != null) o.spiral += h * 14;   // rockets are drawn corkscrewing around their path (see rocketPos)
  if (o.x < R) { o.x = R; o.vx = Math.abs(o.vx); }
  if (o.x > W - R) { o.x = W - R; o.vx = -Math.abs(o.vx); }
  if (o.y < R) { o.y = R; o.vy = Math.abs(o.vy); }
  if (!o.missile && tractor(o, h)) return;
  if (S.scene && moonSlot(o)) return;
  for (let k = 0; k < 2; k++) {
    const hit = findHit(o.x, o.y, o.vy);
    if (!hit) break;
    o.x += hit.nx * hit.pen; o.y += hit.ny * hit.pen;
    const vn = o.vx * hit.nx + o.vy * hit.ny;
    if (vn < 0) {
      o.vx -= 2 * vn * hit.nx; o.vy -= 2 * vn * hit.ny;
      fixAngle(o);
      if (hit.print) {   // the 3D printer's block
        if (o.missile) { o.dead = true; burst(o.x, o.y, '#ff5a5a', 16); Sound.play('missile'); printHit(rocketPower() * 2); return; }
        o.color = '#ffb347'; if (o.rocket) Sound.play('rocketHit'); else Sound.play('hit', 0.6); printHit(o.power); continue;
      }
      if (!hit.b) { Sound.play('hit', 0.9); continue; }   // a fever ledge: just bounce
      if (o.missile) { missileBlast(o, hit.b, hit.side); return; }
      if (o.rocket) burst(o.x, o.y, '#ffb347', 5);
      o.color = hit.b.bridge ? (hit.side ? '#ffe7a8' : o.color) : hit.b.bomb ? '#ffb347' : hit.b.leaf ? '#9cf07a' : hit.b.ice ? '#bfe9ff' : (([h, , l]) => `hsl(${h},90%,${Math.min(78, l + 22)}%)`)(blockTone(hit.b));
      if (o.rocket) Sound.play('rocketHit'); else if (hit.b.ice) Sound.play('iceHit'); else Sound.play('hit', 1 - Math.min(1, hit.b.hp / Math.max(2, S.level * 2)));
      if (hit.b.bridge && hit.side) burst(o.x, o.y, '#f3e6c8', 3);
      damage(hit.b, o.power, false, hit.side);
    }
  }
  if (flamCollide(o)) return;
  eggCollide(o);
  if (S.scene) podHit(o);
  if (S.cat) { woolHit(o); if (catPlay(o)) return; }
  if (S.peng) { iglooHit(o); if (pengPlay(o)) return; }
  if (o.y >= FLOOR - R && o.vy > 0) {
    if (o.lives > 0) { Sound.play('bounce'); o.lives--; o.y = FLOOR - R; o.vy = -Math.abs(o.vy); burst(o.x, FLOOR, '#5fd4ff', 10); flashes.push({ c: o.x - 0.5, r: FLOOR - 0.12, w: 1, h: 0.12, color: '95,212,255', t: 0.3 }); }
    else { Sound.play('land'); o.done = true; if (!o.clone && !o.extra && firstLand == null) firstLand = o.x; return; }
  }
  // specials
  for (const it of S.items) {
    const d = Math.hypot(o.x - (it.c + 0.5), o.y - (it.r + 0.5));
    const hitR = it.kind === 'hole' ? ITEM_R * 0.9 + R : ITEM_R + R;
    if (d < hitR) {
      if (!o.inside.has(it.id)) { o.inside.add(it.id); if (ITEMS[it.kind].tint) o.color = ITEMS[it.kind].tint; triggerItem(it, o); if (o.dead) return; }
    } else if (o.inside.has(it.id)) o.inside.delete(it.id);
  }
}

// aim preview: trace a ghost ball until a little after its first bounce off a block
function afterBounceLength() {
  // how far the line carries on after its first bounce:
  // about 4 cells at the start, shrinking to 0.5 by around level 100
  return Math.max(0.5, 4 - (S.level - 1) * 0.035);
}
// Trace a ghost ball. The line always reaches its first wall or block; the part
// after that bounce gets shorter as the levels go up. Each point is [x, y, fade].
function tracePath(dx, dy) {
  const after = afterBounceLength(), step = 0.04;
  const l = Math.hypot(dx, dy);
  const o = { x: S.launchX, y: FLOOR - R, vx: dx / l, vy: dy / l };
  const pts = [];
  let bounced = -1;
  for (let i = 1; i < 1200; i++) {
    o.x += o.vx * step; o.y += o.vy * step;
    let b = false;
    if (o.x < R) { o.x = R; o.vx = Math.abs(o.vx); b = true; }
    if (o.x > W - R) { o.x = W - R; o.vx = -Math.abs(o.vx); b = true; }
    if (o.y < R) { o.y = R; o.vy = Math.abs(o.vy); b = true; }
    const hit = findHit(o.x, o.y, o.vy);
    if (hit) {
      o.x += hit.nx * hit.pen; o.y += hit.ny * hit.pen;
      const vn = o.vx * hit.nx + o.vy * hit.ny;
      if (vn < 0) { o.vx -= 2 * vn * hit.nx; o.vy -= 2 * vn * hit.ny; }
      b = true;
    }
    if (b && bounced < 0) { bounced = i; pts.push([o.x, o.y, 1]); continue; }
    const past = bounced < 0 ? 0 : (i - bounced) * step;
    if (past > after || o.y > FLOOR - R) break;
    if (i % 6 === 0) pts.push([o.x, o.y, bounced < 0 ? 1 : 1 - past / after]);
  }
  return pts;
}

// ---------- particles ----------
function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, s = 1 + Math.random() * 3;
    parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, t: 0.4 + Math.random() * 0.3, color });
  }
  if (parts.length > 1800) parts.splice(0, parts.length - 1800);
}

// ---------- rendering ----------
// The status bar is built here, not in index.html, so a stale cached page can never leave the game
// without it (an old page with new code used to break the layout).
fillIcons();   // the icons in index.html (pause, undo, help text…)
(function ensureStatusBar() {
  if (document.getElementById('status')) return;
  const old = document.getElementById('dblBtn'); if (old) old.remove();   // button from older pages
  const st = document.createElement('style');
  st.textContent = "  #status { width:100%; max-width:var(--w,480px); display:flex; align-items:center; gap:6px; padding:0 12px 6px; min-height:34px; overflow:hidden; }\n  #chips { display:flex; gap:6px; flex:1 1 auto; min-width:0; overflow-x:auto; scrollbar-width:none; -webkit-overflow-scrolling:touch; }\n  #chips::-webkit-scrollbar { display:none; }\n  #chips.more { -webkit-mask-image:linear-gradient(to right, #000 calc(100% - 28px), transparent); mask-image:linear-gradient(to right, #000 calc(100% - 28px), transparent); }\n  #status.compact .chip { padding:3px 6px 3px 5px; gap:3px; }\n  #status.compact .chip small { display:none; }\n  #chips .chip { cursor:pointer; }\n  #chipTip { position:fixed; z-index:5; left:0; right:0; margin:0 auto; width:fit-content; max-width:min(92vw, 420px); padding:8px 12px; border-radius:12px;\n    background:#1d1636; border:1px solid #3a2f5c; color:var(--text); font-size:14px; line-height:1.3; text-align:center; pointer-events:none;\n    opacity:0; transition:opacity .15s; box-shadow:0 6px 20px rgba(0,0,0,.5); }\n  #chipTip.show { opacity:1; }\n  .chip { display:flex; align-items:center; gap:5px; padding:3px 9px 3px 6px; border-radius:10px; font-size:12px; line-height:1;\n    background:#1d1636; border:1px solid #3a2f5c; color:var(--muted); white-space:nowrap; flex:0 0 auto; }\n  .chip b { font-family:'Russo One', sans-serif; font-weight:400; font-size:14px; color:var(--text); }\n  .chip small { font-size:10px; text-transform:uppercase; letter-spacing:.04em; }\n  .chip .ci { font-size:15px; }\n  #dblBtn { font-weight:400; }\n  #dblBtn.empty { opacity:.4; }\n  #dblBtn.ready { border-color:#ffd54a; color:#ffd54a; box-shadow:0 0 0 1px rgba(255,213,74,.25); }\n  #dblBtn.armed { background:#ffd54a; border-color:#ffd54a; color:#1a1300; }\n  #dblBtn.armed b { color:#1a1300; }\n  #frzBtn { font-weight:400; flex:0 0 auto; }\n  #frzBtn.off { display:none; }\n  #frzBtn.ready { border-color:#9ad7ff; color:#bfe6ff; }\n  #frzBtn.danger { animation:frzPulse 1s ease-in-out infinite; }\n  @keyframes frzPulse { 50% { box-shadow:0 0 0 3px rgba(154,215,255,.55); } }\n  #frzBtn.armed { background:#9ad7ff; border-color:#9ad7ff; color:#0d2236; animation:none; }\n  #frzBtn.armed b { color:#0d2236; }\n  #strBtn { font-weight:400; flex:0 0 auto; }\n  #strBtn.off { display:none; }\n  #strBtn.ready { border-color:#5ff0e0; color:#9ff7ee; }\n  #strBtn.armed { background:#5ff0e0; border-color:#5ff0e0; color:#0b2a28; }\n  #strBtn.armed b { color:#0b2a28; }\n  .chip.ufo { border-color:#7fdc5c; color:#9dff7a; }\n  .chip.fever { border-color:#ff7eb6; color:#ff9fc9; }\n  .chip.chain { border-color:#8fe03a; color:#c4ff8a; }\n  .chip.cat { border-color:#ffc078; color:#ffd3a3; }\n  .chip.peng { border-color:#8fd3ff; color:#bfe6ff; }\n  .chip.bean { border-color:#5fcf4f; color:#9cf07a; }\n  .chip.moon { border-color:#ff5a4a; color:#ff9a8a; }\n  .chip.printer { border-color:#3dff9a; color:#9dffc8; }\n  .chip.ice { border-color:#9ad7ff; color:#cfefff; }\n  .chip.rocket { border-color:#ff7a3d; color:#ffab7a; }\n  .chip.missile { border-color:#ff5a6e; color:#ff9aa6; }\n  .chip.steer { border-color:#5ff0e0; color:#9ff7ee; }\n";
  document.head.appendChild(st);
  document.getElementById('hud').insertAdjacentHTML('afterend', '<div id="status">\n    <button id="dblBtn" class="chip" aria-label="Double barrel: tap to arm"><span class="ci">' + iconSVG('dbl') + '</span><span><b id="dblN">0</b> <small>Double barrel</small></span></button>\n    <button id="frzBtn" class="chip" aria-label="Freeze: tap to use on this shot"><span class="ci">' + iconSVG('snow') + '</span><span><b id="frzN">0</b> <small>Freeze</small></span></button>\n    <button id="strBtn" class="chip off" aria-label="Steer: tap to use on this shot"><span class="ci">' + iconSVG('steer') + '</span><span><b id="strN">0</b> <small>Steer</small></span></button>\n    <span id="chips"></span>\n  </div>');
  document.body.insertAdjacentHTML('beforeend', '<div id="chipTip" role="status" aria-live="polite"></div>');
})();
const cv = document.getElementById('c');
let ctx = cv.getContext('2d');   // let: the help screen icons borrow the drawing code with their own canvas
let scale = 40, dpr = 1;

function resize() {
  window.scrollTo(0, 0);
  const hud = document.getElementById('hud').offsetHeight + document.getElementById('status').offsetHeight, bar = document.getElementById('bar').offsetHeight;
  // leave out the notch / home-bar areas the page pads for, or the board spills over the bars on iPhones
  const bs = getComputedStyle(document.body);
  const padV = parseFloat(bs.paddingTop) + parseFloat(bs.paddingBottom), padH = parseFloat(bs.paddingLeft) + parseFloat(bs.paddingRight);
  const availW = window.innerWidth - padH, availH = window.innerHeight - padV - hud - bar - 12;
  scale = Math.max(10, Math.min(availW / W, availH / FLOOR));
  dpr = window.devicePixelRatio || 1;
  cv.style.width = (W * scale) + 'px'; cv.style.height = (FLOOR * scale) + 'px';
  cv.width = Math.round(W * scale * dpr); cv.height = Math.round(FLOOR * scale * dpr);
  document.documentElement.style.setProperty('--w', Math.max(320, W * scale) + 'px');
}

// Block colour by strength: weak blocks are deep, cool and dim; strong ones run through
// green, gold and orange to hot pink and get brighter as they go. [t, hue, sat, light]
const TONES = [[0, 232, 62, 34], [0.18, 200, 75, 38], [0.34, 165, 72, 40], [0.48, 112, 68, 42],
  [0.6, 52, 92, 47], [0.72, 28, 95, 51], [0.85, -12, 92, 56], [1, -38, 100, 63]];
function blockTone(b) {
  const raw = b.hp / Math.max(2, S.level * 2), t = Math.max(0, Math.min(1, raw));
  let i = 1; while (i < TONES.length - 1 && TONES[i][0] < t) i++;
  const A = TONES[i - 1], B = TONES[i], f = (t - A[0]) / (B[0] - A[0] || 1);
  const h = A[1] + (B[1] - A[1]) * f, sat = A[2] + (B[2] - A[2]) * f;
  let l = A[3] + (B[3] - A[3]) * f;
  if (raw > 1) l = Math.min(74, l + (raw - 1) * 10);   // doubled blocks glow white-hot
  return [(h + 360) % 360, sat, l, Math.min(1.5, raw)];
}
function colorFor(b) { const [h, sat, l] = blockTone(b); return `hsl(${h},${sat}%,${l + (b.flash > 0 ? 18 : 0)}%)`; }
// Candy look: rounded corners (see candyRadius), a radial body lit from the top-left, a glossy
// shine over the top half, a soft shadow inside the bottom edge and a light rim.
// a polygon's outline with its corners rounded to radius r
function roundPoly(p, r) {
  const n = p.length, a = p[n - 1], b = p[0];
  ctx.beginPath(); ctx.moveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  for (let i = 0; i < n; i++) { const q = p[i], q2 = p[(i + 1) % n]; ctx.arcTo(q[0], q[1], q2[0], q2[1], r); }
  ctx.closePath();
}
function drawBlockBody(b, p) {
  const [h, sat, l0, t] = blockTone(b), l = l0 + (b.flash > 0 ? 18 : 0), r = candyRadius(p);
  const [cx, cy] = polyCentroid(p);
  const g = ctx.createRadialGradient(cx - 0.1, cy - 0.15, 0.05, cx, cy, 0.75);
  g.addColorStop(0, `hsl(${h},${sat}%,${Math.min(85, l + 16)}%)`);
  g.addColorStop(0.6, `hsl(${h},${sat}%,${l}%)`);
  g.addColorStop(1, `hsl(${h},${sat}%,${Math.max(8, l - 16)}%)`);
  ctx.save();
  if (t > 0.6) { ctx.shadowColor = `hsl(${h},100%,60%)`; ctx.shadowBlur = (t - 0.6) * 0.5 * scale * dpr; }
  roundPoly(p, r); ctx.fillStyle = g; ctx.fill();
  ctx.restore();
  ctx.save(); roundPoly(p, r); ctx.clip();
  // the shine: a pale ellipse over the top half, fading downwards
  const sg = ctx.createLinearGradient(0, b.r, 0, b.r + 0.5);
  sg.addColorStop(0, 'rgba(255,255,255,0.55)'); sg.addColorStop(1, 'rgba(255,255,255,0.05)');
  ctx.fillStyle = sg; ctx.beginPath(); ctx.ellipse(b.c + 0.5, b.r - 0.02, 0.62, 0.42, 0, 0, Math.PI * 2); ctx.fill();
  // soft shadow just inside the bottom edge
  ctx.translate(0, -0.03); roundPoly(p, r);
  ctx.lineWidth = 0.08; ctx.strokeStyle = `hsla(${h},${sat}%,${Math.max(0, l - 22)}%,0.6)`; ctx.stroke();
  ctx.restore();
  roundPoly(p, r); ctx.lineWidth = 0.03; ctx.strokeStyle = `hsla(${h},${sat}%,${Math.min(100, l + 30)}%,0.9)`; ctx.stroke();
  if (p.length === 4) {   // a glint in the top-left corner
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.arc(p[0][0] + 0.14, p[0][1] + 0.14, 0.035, 0, Math.PI * 2); ctx.fill();
  }
}

// The two ends are the only part a ball can hurt, so they carry the strength colour; the span
// between keeps its own stone or timber colours.
function drawBridgeEnd(b, x, y0, y1, w) {
  const [h, sat, l0] = blockTone(b), l = l0 + (b.flash > 0 ? 18 : 0);
  const g = ctx.createLinearGradient(x, 0, x + w, 0);
  g.addColorStop(0, `hsl(${h},${sat}%,${Math.min(85, l + 12)}%)`); g.addColorStop(1, `hsl(${h},${sat}%,${Math.max(8, l - 10)}%)`);
  ctx.fillStyle = g; ctx.fillRect(x, y0, w, y1 - y0);
  ctx.strokeStyle = `hsl(${h},${sat}%,${Math.min(90, l + 28)}%)`; ctx.lineWidth = 0.035; ctx.strokeRect(x, y0, w, y1 - y0);
  // coursed stones
  ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 0.018;
  ctx.beginPath();
  for (let y = y0 + 0.14, k = 0; y < y1 - 0.02; y += 0.14, k++) {
    ctx.moveTo(x, y); ctx.lineTo(x + w, y);
    const jx = x + w * (k % 2 ? 0.35 : 0.65); ctx.moveTo(jx, y); ctx.lineTo(jx, Math.min(y1, y + 0.14));
  }
  ctx.stroke();
}
function drawBridge(b, time) {
  const X0 = b.c + M, X1 = b.c + 2 - M, Y0 = b.r + M, Y1 = b.r + 1 - M, cx = (X0 + X1) / 2, PW = 0.2;
  const fl = b.flash > 0 ? 1 : 0;
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  if (b.bridge === 'math') drawMathBridge(X0, X1, Y0, Y1, cx, PW, fl);
  else drawRialto(X0, X1, Y0, Y1, cx, PW, fl);
  const deckY = b.bridge === 'math' ? Y0 + 0.52 : Y0 + 0.47;
  drawBridgeEnd(b, X0, deckY, Y1, PW);
  drawBridgeEnd(b, X1 - PW, deckY, Y1, PW);
  ctx.restore();
  // the number sits under the arch
  const s = String(b.hp), sz = s.length > 3 ? 0.22 : 0.27, ty = Y1 - 0.2;
  text(s, cx + 0.015, ty + 0.025, sz, NUM, 'rgba(0,0,0,0.5)');
  text(s, cx, ty, sz, NUM, '#fff');
}
// Rialto: one white stone arch under a humped deck, with a covered arcade of shops either side
// of a central portico.
function drawRialto(X0, X1, Y0, Y1, cx, PW, fl) {
  const hw = (X1 - X0) / 2, deck = x => Y0 + 0.47 - 0.11 * (1 - ((x - cx) / hw) ** 2);   // top of the deck: a gentle hump
  const archW = hw - PW - 0.02, archH = 0.44;
  const stone = fl ? ['#fffaf0', '#eadfc4'] : ['#f2e9d4', '#c8b78f'];
  // the body: deck down to the water, with the arch cut out of it
  ctx.beginPath();
  ctx.moveTo(X0, Y1); ctx.lineTo(X0, deck(X0));
  for (let i = 1; i <= 16; i++) { const x = X0 + (X1 - X0) * i / 16; ctx.lineTo(x, deck(x)); }
  ctx.lineTo(X1, Y1); ctx.lineTo(cx + archW, Y1);
  ctx.ellipse(cx, Y1, archW, archH, 0, 0, Math.PI, true);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, Y0 + 0.3, 0, Y1);
  g.addColorStop(0, stone[0]); g.addColorStop(1, stone[1]);
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = '#8f7d5a'; ctx.lineWidth = 0.025; ctx.stroke();
  // the arch ring: a band of wedge stones round the opening
  ctx.strokeStyle = 'rgba(120,100,65,0.75)'; ctx.lineWidth = 0.018;
  ctx.beginPath(); ctx.ellipse(cx, Y1, archW + 0.07, archH + 0.07, 0, Math.PI, 0); ctx.stroke();
  ctx.beginPath();
  for (let i = 1; i < 11; i++) {
    const a = Math.PI + Math.PI * i / 11, ca = Math.cos(a), sa = Math.sin(a);
    ctx.moveTo(cx + ca * archW, Y1 + sa * archH); ctx.lineTo(cx + ca * (archW + 0.07), Y1 + sa * (archH + 0.07));
  }
  ctx.stroke();
  // keystone
  ctx.fillStyle = stone[0]; ctx.fillRect(cx - 0.035, Y1 - archH - 0.08, 0.07, 0.09);
  ctx.strokeStyle = '#8f7d5a'; ctx.lineWidth = 0.015; ctx.strokeRect(cx - 0.035, Y1 - archH - 0.08, 0.07, 0.09);
  // balustrade along the deck edge
  ctx.strokeStyle = 'rgba(110,90,60,0.6)'; ctx.lineWidth = 0.014;
  ctx.beginPath();
  for (let x = X0 + PW + 0.04; x < X1 - PW - 0.02; x += 0.055) { const y = deck(x) + 0.02; ctx.moveTo(x, y); ctx.lineTo(x, y + 0.05); }
  ctx.moveTo(X0 + PW, deck(X0 + PW) + 0.075);
  for (let i = 1; i <= 10; i++) { const x = X0 + PW + (X1 - X0 - 2 * PW) * i / 10; ctx.lineTo(x, deck(x) + 0.075); }
  ctx.stroke();
  // the two arcades of shops, stepping up the hump, under grey lead roofs
  for (const dir of [-1, 1]) {
    const xa = cx + dir * 0.19, xb = cx + dir * (hw - PW - 0.02), sh = 0.15;
    const xs = [xa, xb].sort((p, q) => p - q), [l, r] = xs;
    ctx.beginPath();
    ctx.moveTo(l, deck(l)); ctx.lineTo(r, deck(r)); ctx.lineTo(r, deck(r) - sh); ctx.lineTo(l, deck(l) - sh); ctx.closePath();
    ctx.fillStyle = fl ? '#fff6e0' : '#e6dbbf'; ctx.fill(); ctx.strokeStyle = '#8f7d5a'; ctx.lineWidth = 0.014; ctx.stroke();
    // arched shop openings
    ctx.fillStyle = '#3b2c22';
    for (let k = 0; k < 4; k++) {
      const x = l + (r - l) * (k + 0.5) / 4, y = deck(x);
      ctx.beginPath(); ctx.moveTo(x - 0.035, y - 0.01); ctx.lineTo(x - 0.035, y - 0.08); ctx.arc(x, y - 0.08, 0.035, Math.PI, 0); ctx.lineTo(x + 0.035, y - 0.01); ctx.closePath(); ctx.fill();
    }
    // roof
    ctx.beginPath();
    ctx.moveTo(l - 0.02, deck(l) - sh); ctx.lineTo(r + 0.02, deck(r) - sh); ctx.lineTo(r - 0.03, deck(r) - sh - 0.06); ctx.lineTo(l + 0.03, deck(l) - sh - 0.06); ctx.closePath();
    ctx.fillStyle = '#8b939e'; ctx.fill(); ctx.strokeStyle = '#59606b'; ctx.lineWidth = 0.012; ctx.stroke();
  }
  // central portico: a tall arch with a pediment on top
  const py = deck(cx), pw = 0.17, ph = 0.3;
  ctx.beginPath(); ctx.rect(cx - pw, py - ph, pw * 2, ph);
  ctx.fillStyle = fl ? '#fffaf0' : '#efe5cc'; ctx.fill(); ctx.strokeStyle = '#8f7d5a'; ctx.lineWidth = 0.016; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx - pw - 0.03, py - ph); ctx.lineTo(cx, Math.max(Y0 - 0.02, py - ph - 0.12)); ctx.lineTo(cx + pw + 0.03, py - ph); ctx.closePath();
  ctx.fillStyle = '#d9ccad'; ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#3b2c22';
  ctx.beginPath(); ctx.moveTo(cx - 0.07, py); ctx.lineTo(cx - 0.07, py - 0.15); ctx.arc(cx, py - 0.15, 0.07, Math.PI, 0); ctx.lineTo(cx + 0.07, py); ctx.closePath(); ctx.fill();
}
// Mathematical Bridge: an arch made only of straight timbers, laid as tangents and radials, with a
// trussed handrail.
function drawMathBridge(X0, X1, Y0, Y1, cx, PW, fl) {
  const a = (X1 - X0) / 2 - PW + 0.03, yEnd = Y0 + 0.6, yTop = Y0 + 0.36, sag = yEnd - yTop;
  const Ri = (a * a + sag * sag) / (2 * sag), cy = yTop + Ri, half = Math.asin(a / Ri);
  const N = 7, ang = i => -Math.PI / 2 - half + 2 * half * i / N;
  const pt = (r, i) => [cx + Math.cos(ang(i)) * r, cy + Math.sin(ang(i)) * r];
  const Ro = Ri + 0.13, Rr = Ri + 0.4;
  const wood = fl ? ['#e2c193', '#b08a5e', '#7a5a3a'] : ['#c39a68', '#8f6a44', '#5c4029'], dark = '#33231a';
  const band = (r0, r1) => {
    ctx.beginPath();
    for (let i = 0; i <= N; i++) { const [x, y] = pt(r1, i); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    for (let i = N; i >= 0; i--) { const [x, y] = pt(r0, i); ctx.lineTo(x, y); }
    ctx.closePath();
  };
  // raking struts from the abutments up under the arch
  ctx.strokeStyle = wood[2]; ctx.lineWidth = 0.045;
  ctx.beginPath();
  const [lx, ly] = pt(Ri, 1), [rx, ry] = pt(Ri, N - 1);
  ctx.moveTo(lx, ly); ctx.lineTo(X0 + PW, Y1 - 0.12); ctx.moveTo(rx, ry); ctx.lineTo(X1 - PW, Y1 - 0.12); ctx.stroke();
  // the truss between deck and handrail: a lattice of straight timbers, each a tangent to the arch,
  // so they cross one another all the way along (the bridge's famous look)
  ctx.strokeStyle = wood[1]; ctx.lineWidth = 0.032;
  ctx.beginPath();
  for (let i = 0; i < N; i++) {
    const [ax, ay] = pt(Ro, i), [bx, by] = pt(Rr, i + 1), [cx2, cy2] = pt(Rr, i), [dx, dy] = pt(Ro, i + 1);
    ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.moveTo(cx2, cy2); ctx.lineTo(dx, dy);
  }
  ctx.stroke();
  ctx.strokeStyle = dark; ctx.lineWidth = 0.01; ctx.stroke();
  // radial posts
  ctx.strokeStyle = wood[0]; ctx.lineWidth = 0.03; ctx.beginPath();
  for (let i = 0; i <= N; i++) { const [x0, y0] = pt(Ri, i), [x1, y1] = pt(Rr + 0.02, i); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); }
  ctx.stroke();
  // the arch itself: inner and outer chords of straight timbers, planked deck between
  band(Ri, Ro);
  const g = ctx.createLinearGradient(0, yTop, 0, yEnd + 0.1);
  g.addColorStop(0, wood[0]); g.addColorStop(1, wood[1]);
  ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = dark; ctx.lineWidth = 0.022; ctx.stroke();
  ctx.strokeStyle = 'rgba(40,25,15,0.55)'; ctx.lineWidth = 0.014; ctx.beginPath();
  for (let i = 1; i < N; i++) { const [x0, y0] = pt(Ri, i), [x1, y1] = pt(Ro, i); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); }
  ctx.stroke();
  // top handrail
  ctx.beginPath();
  for (let i = 0; i <= N; i++) { const [x, y] = pt(Rr, i); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  ctx.strokeStyle = dark; ctx.lineWidth = 0.055; ctx.stroke();
  ctx.strokeStyle = wood[0]; ctx.lineWidth = 0.032; ctx.stroke();
}

function drawBlock(b, time) {
  if (b.ice) { drawIce(b, time); return; }
  if (b.bridge) { drawBridge(b, time); return; }
  const p = b.poly || blockPoly(b);
  roundPoly(p, candyRadius(p));
  const sq = b.squash > 0 ? Math.sin(b.squash / 0.25 * Math.PI) * 0.12 : 0;
  if (sq) { ctx.save(); ctx.translate(0, (b.r + 1) * sq); ctx.scale(1, 1 - sq); }
  if (b.bomb || b.robot || b.cat || b.penguin || b.spore) {
    ctx.fillStyle = b.bomb ? '#3a2410' : b.cat ? '#3a2a1c' : b.penguin ? '#16324a' : b.spore ? '#15301a' : '#26344a'; ctx.fill();
    ctx.lineWidth = 0.05; ctx.strokeStyle = b.bomb ? '#ffb347' : b.cat ? '#ffc078' : b.penguin ? '#cfeeff' : b.spore ? GOO : '#8fd3ff'; ctx.stroke();
  } else if (b.leaf) drawLeafBlock(b);
  else drawBlockBody(b, p);
  if (sq) ctx.restore();
  let [tx, ty] = b.shape === 'tri' ? polyCentroid(p) : [b.c + 0.5, b.r + 0.5];
  if (b.bomb) {
    icon('bomb', b.c + 0.5, b.r + 0.3, 0.32);
    ty = b.r + 0.68;
  } else if (b.robot) {
    icon('robot', b.c + 0.5, b.r + 0.3, 0.32);
    ty = b.r + 0.68;
  } else if (b.cat) {
    icon('cat', b.c + 0.5, b.r + 0.3, 0.32);
    ty = b.r + 0.68;
  } else if (b.penguin) {
    icon('penguin', b.c + 0.5, b.r + 0.3, 0.32);
    ty = b.r + 0.68;
  } else if (b.spore) {
    drawSporeCell(b.c + 0.5, b.r + 0.33, 0.19, time, b.id);
    ty = b.r + 0.7;
  } else if (b.seed) {
    const glow = 0.5 + 0.5 * Math.sin(time / 250);
    ctx.fillStyle = `rgba(160,255,120,${0.15 + 0.2 * glow})`; ctx.beginPath(); ctx.arc(b.c + 0.5, b.r + 0.3, 0.2, 0, Math.PI * 2); ctx.fill();
    drawBeanShape(b.c + 0.5, b.r + 0.3, 1, -0.3);
    ty = b.r + 0.68;
  }
  const s = String(b.hp);
  if ((S.robots || []).some(rb => !rb.hop && rb.c === b.c && rb.r === b.r)) {
    text(s, b.c + 0.5, b.r + 0.8, 0.22, NUM, '#fff');   // robot standing here: number moves to the bottom
  } else {
    const sz = s.length > 3 ? 0.24 : b.shape === 'tri' ? 0.26 : 0.34;
    text(s, tx + 0.015, ty + 0.025, sz, NUM, 'rgba(0,0,0,0.45)');
    text(s, tx, ty, sz, NUM, '#fff');
  }
}
// ---------- performance panel ----------
// Open the game with #perf on the address, or tap Level 5 times quickly, to show a panel with the
// frame rate and where each frame's time goes: physics, drawing (split by layer) and the rest.
// The ms figures are the script's own time. Phones draw on the graphics chip after the script has
// run, so a layer can be cheap here and still slow the game down: tap a layer to stop drawing it
// and watch whether the frame rate recovers.
const PERF_LAYERS = ['background', 'scenes', 'lightning', 'blocks', 'items', 'effects', 'particles', 'balls', 'launcher', 'overlay'];
const perf = { on: false, cur: null, t: 0, acc: {}, sim: 0, js: 0, frames: 0, worst: 0, since: 0, prev: 0, off: new Set(), real: null, sink: null, el: null };
function pmark(name) {
  if (!perf.on) return;
  const n = performance.now();
  if (perf.cur) perf.acc[perf.cur] = (perf.acc[perf.cur] || 0) + n - perf.t;
  perf.cur = name; perf.t = n;
  if (name === 'background') perf.real = ctx;
  if (!perf.real) return;
  // a hidden layer still runs its code but draws into a 1-pixel canvas, so nothing reaches the screen
  if (name && perf.off.has(name)) { perf.sink ||= document.createElement('canvas').getContext('2d'); perf.sink.setTransform(perf.real.getTransform()); ctx = perf.sink; }
  else ctx = perf.real;
  if (!name) perf.real = null;
}
function perfShow(on) {
  perf.on = on; perf.acc = {}; perf.sim = perf.js = perf.frames = perf.worst = 0; perf.since = performance.now(); perf.off.clear();
  if (on && !perf.el) {
    const el = perf.el = document.createElement('div');
    el.style.cssText = 'position:fixed;left:6px;top:calc(env(safe-area-inset-top) + 56px);z-index:60;background:rgba(10,6,24,0.86);color:#e8e4f5;font:11px/1.35 ui-monospace,Menlo,monospace;padding:6px 8px;border-radius:8px;white-space:pre;user-select:none;-webkit-user-select:none;pointer-events:none';
    el.addEventListener('click', e => {
      const l = e.target.closest('[data-l]')?.dataset.l; if (!l || l === 'background') return;   // hiding it would leave old frames smeared
      if (perf.off.has(l)) perf.off.delete(l); else perf.off.add(l);
      perfPanel();
    });
    document.body.appendChild(el);
  }
  if (perf.el) perf.el.style.display = on ? '' : 'none';
}
function perfFrame(t, simMs, jsMs) {
  if (!perf.on) return;
  const gap = perf.prev ? t - perf.prev : 0; perf.prev = t;
  perf.frames++; perf.sim += simMs; perf.js += jsMs; perf.worst = Math.max(perf.worst, gap);
  if (t - perf.since >= 1000) perfPanel(t);
}
let perfLast = '';
function perfPanel(t) {
  if (t) {
    const f = perf.frames || 1, secs = (t - perf.since) / 1000, draw = PERF_LAYERS.reduce((n, l) => n + (perf.acc[l] || 0), 0) / f;
    perfLast = `<b>${(perf.frames / secs).toFixed(0)} fps</b>  worst ${perf.worst.toFixed(0)} ms\n` +
      `script ${(perf.js / f).toFixed(2)} ms a frame\n  physics    ${(perf.sim / f).toFixed(2).padStart(6)}\n  drawing    ${draw.toFixed(2).padStart(6)}\n  other      ${Math.max(0, perf.js / f - perf.sim / f - draw).toFixed(2).padStart(6)}\n` +
      `drawing by layer (tap to hide)` + '%ROWS%' +
      `balls ${balls.length}  sparks ${parts.length}  blocks ${S.blocks.length}`;
    perf.lastRows = PERF_LAYERS.map(l => [l, (perf.acc[l] || 0) / f]);
    perf.acc = {}; perf.sim = perf.js = perf.frames = perf.worst = 0; perf.since = t;
  }
  if (perf.el && perfLast) perf.el.innerHTML = perfLast.replace('%ROWS%', (perf.lastRows || []).map(([l, ms]) => `<div data-l="${l}" style="pointer-events:auto;padding:1px 0;${perf.off.has(l) ? 'opacity:.45;text-decoration:line-through' : ''}">  ${l.padEnd(11)}${ms.toFixed(2).padStart(6)}</div>`).join(''));
}
addEventListener('hashchange', () => { if (location.hash === '#perf' || perf.on) perfShow(location.hash === '#perf'); });

function draw(time) {
  pmark('background');
  const sk = shake > 0 ? shake * 0.35 * scale * dpr : 0;
  shx = (Math.random() - 0.5) * sk; shy = (Math.random() - 0.5) * sk;
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, shx, shy);
  const g = ctx.createLinearGradient(0, 0, 0, FLOOR);
  g.addColorStop(0, '#2a1052'); g.addColorStop(1, '#130b26');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, FLOOR);

  // danger row
  ctx.fillStyle = 'rgba(255,60,90,0.07)'; ctx.fillRect(0, ROWS - 1, W, 1);
  if (S.blocks.some(b => b.r === ROWS - 1 && !b.ice) || (printer() && printer().done && printer().r0 + 1 === ROWS - 1)) {
    ctx.fillStyle = `rgba(255,60,90,${0.12 + 0.08 * Math.sin(time / 150)})`; ctx.fillRect(0, ROWS - 1, W, 1);
  }

  pmark('scenes');
  drawStalk(time);

  // lightning guides
  pmark('lightning');
  for (const it of S.items) {
    if (!it.kind.startsWith('zap')) continue;
    const rnd2 = seeded(Math.floor(time / 110) * 31 + it.id);
    const a = 0.16 + 0.1 * rnd2();
    if (it.kind !== 'zapV') lineBolt('guide', true, it.r + 0.5, a, rnd2);
    if (it.kind !== 'zapH') lineBolt('guide', false, it.c + 0.5, a, rnd2);
  }

  // blocks
  pmark('blocks');
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const b of S.blocks) if (!b.ice && !b.bridge) drawBlock(b, time);
  drawIceMelts();

  // items, then ice cubes, which slide over them
  pmark('items');
  for (const it of S.items) drawItem(it, time);
  pmark('blocks');
  for (const b of S.blocks) if (b.ice) drawBlock(b, time);
  pmark('scenes');
  drawTendrils(time);
  drawMoon(time);
  drawPrinter(time, mode === 'run');   // the whole printer sits in front of the blocks beside it
  for (const bn of beans) drawBeanShape(bn.x, bn.y, 1.4, bn.rot);
  drawGoldEgg();
  drawChain(time);
  if (ufoActive()) drawBeam(S.ufo, time);
  // portal links: a swaying energy stream with sparks flowing both ways
  const outs = S.items.filter(i => i.kind === 'portalOut');
  for (const a of S.items) if (a.kind === 'portalIn') for (const o of outs) drawPortalLink(a, o, time);
  for (const w of winks) drawWink(w);
  for (const rb of S.robots || []) drawRobot(rb, time);
  drawWool(time);
  drawCat(time);
  drawPenguins(time);
  drawLedges(time);
  if (S.fever) for (const e of S.eggs || []) drawEgg(e, time);
  for (const f of S.flamingos || []) drawFlamingo(f, time);

  // flashes and beams
  pmark('effects');
  drawChainFx();
  for (const f of flashes) { ctx.fillStyle = `rgba(${f.color},${f.t * 1.5})`; ctx.fillRect(f.c, f.r, f.w, f.h); }
  pmark('lightning');
  for (const bm of beams) {
    const f = bm.t / (bm.life || 0.3);
    // a fresh jagged shape every frame makes it crackle
    // a soft haze that fades out across the line, so it never shows the cell edges
    const m = (bm.h ? bm.r : bm.c) + 0.5, sp = 0.85;
    const g = bm.h ? ctx.createLinearGradient(0, m - sp, 0, m + sp) : ctx.createLinearGradient(m - sp, 0, m + sp, 0);
    g.addColorStop(0, 'rgba(120,210,255,0)'); g.addColorStop(0.5, `rgba(120,210,255,${0.13 * f})`); g.addColorStop(1, 'rgba(120,210,255,0)');
    ctx.fillStyle = g;
    if (bm.h) ctx.fillRect(0, m - sp, W, sp * 2); else ctx.fillRect(m - sp, 0, sp * 2, FLOOR);
    lineBolt('strike', bm.h, m, f * 0.85, Math.random);
  }

  // particles
  pmark('particles');
  for (const p of parts) {
    ctx.globalAlpha = Math.min(1, p.t * 2); ctx.fillStyle = p.color;
    if (p.conf) {
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(1, Math.cos(p.rot * 1.7));
      ctx.fillRect(-0.08, -0.04, 0.16, 0.08); ctx.restore();
    } else if (p.spark) {
      ctx.beginPath(); ctx.arc(p.x, p.y, 0.045, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha *= 0.4; ctx.fillRect(p.x - p.vx * 0.04, p.y - p.vy * 0.04, 0.05, 0.05);
    } else ctx.fillRect(p.x - 0.04, p.y - 0.04, 0.08, 0.08);
  }
  ctx.globalAlpha = 1;

  // balls. A crowded stream keeps fewer trail dots (none past 500 balls), so the balls stay apart
  // and there is less to draw
  pmark('balls');
  const nb = balls.length, keepTrail = nb <= 120 ? 12 : nb <= 300 ? 6 : nb <= 500 ? 2 : 0;
  for (const o of balls) {
    if (o.power > 1 && !o.rocket) {
      ctx.beginPath(); ctx.arc(o.x, o.y, R * 1.7, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,120,40,0.45)'; ctx.fill();
    }
    const col = o.color || '#fff';
    if (o.trail && keepTrail) for (let i = Math.max(0, o.trail.length - keepTrail); i < o.trail.length; i += 2) {
      const f = (i + 2) / (o.trail.length + 2);
      ctx.globalAlpha = 0.35 * f; ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(o.trail[i], o.trail[i + 1], R * (0.5 + 0.5 * f), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (o.rocket || o.missile) { drawRocket(o, time); continue; }
    ctx.beginPath(); ctx.arc(o.x, o.y, R, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill();
    ctx.drawImage(ballShade, o.x - R, o.y - R, R * 2, R * 2);
    if (o.lives > 0) drawLives(o);
  }

  // bridges sit over the balls, which pass underneath
  pmark('blocks');
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const b of S.blocks) if (b.bridge) drawBlock(b, time);

  // launcher, aim
  pmark('launcher');
  drawCannon(time);
  drawPodFx(Math.min(0.05, cannonDt));
  if (mode === 'run' && firstLand != null) {
    ctx.beginPath(); ctx.arc(firstLand, FLOOR - R, R, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.fill();
  }
  if (mode === 'run' && steerShot && queue > 0) {
    // a pulsing ring on the launcher shows the stream can still be steered
    const pu = 0.5 + 0.5 * Math.sin(time / 160);
    ctx.strokeStyle = `rgba(95,240,224,${0.4 + 0.5 * pu})`; ctx.lineWidth = 0.05;
    ctx.beginPath(); ctx.arc(cannon.x ?? S.launchX, FLOOR - CAN_PIV, 0.36 + 0.06 * pu, 0, Math.PI * 2); ctx.stroke();
  }
  if ((mode === 'aim' || (steering && queue > 0)) && aim && aim.valid) {
    const pts = tracePath(aim.dx, aim.dy);
    // The path is worked out from where the balls really start (just above the floor). Drawn, it
    // starts at the cannon's muzzle: dots inside the barrel are left out, and the first stretch is
    // eased across from the muzzle onto the true line.
    const l = Math.hypot(aim.dx, aim.dy), ux = aim.dx / l, uy = aim.dy / l;
    const sx0 = S.launchX, sy0 = FLOOR - R, cx0 = cannon.x ?? S.launchX;
    const mx = cx0 + ux * (CAN_LEN + 0.14), my = FLOOR - CAN_PIV + uy * (CAN_LEN + 0.14);
    const dm = (mx - sx0) * ux + (my - sy0) * uy, ox = mx - (sx0 + ux * dm), oy = my - (sy0 + uy * dm);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (const p of pts) {
      let x = p[0], y = p[1];
      const along = (x - sx0) * ux + (y - sy0) * uy, off = Math.abs((x - sx0) * uy - (y - sy0) * ux);
      if (off < 1e-3) {   // still on the first straight line
        if (along < dm) continue;
        const f = Math.max(0, 1 - (along - dm) / 1.2); x += ox * f; y += oy * f;
      }
      ctx.globalAlpha = 0.15 + 0.85 * p[2]; ctx.beginPath(); ctx.arc(x, y, 0.05, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  pmark('overlay');
  for (const a of abducted) {
    const u = S.ufo, f = a.t / REEL, p = 1 - f, e = p * p;
    let ax = a.x, ay = a.y;
    if (u) {
      // spiral up the beam, slow at first then sucked in
      ax = a.x + (u.x - a.x) * e + Math.cos(a.ang + p * 14) * 0.28 * f;
      ay = a.y + (u.y + 0.1 - a.y) * e + Math.sin(a.ang + p * 14) * 0.1 * f;
    }
    ctx.globalAlpha = 0.35; ctx.fillStyle = '#9dff7a';
    ctx.beginPath(); ctx.arc(ax, ay, R * 1.8 * (0.4 + 0.6 * f), 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1; ctx.fillStyle = p > 0.6 ? '#9dff7a' : a.color;
    ctx.beginPath(); ctx.arc(ax, ay, R * (p > 0.8 ? (1 - p) * 5 : 1), 0, Math.PI * 2); ctx.fill();
  }
  if (S.ufo) drawUfo(S.ufo, time);
  for (const k of rockets) {
    ctx.fillStyle = k.color;
    for (let i = 0; i < k.trail.length; i += 2) {
      ctx.globalAlpha = 0.5 * (i + 2) / (k.trail.length + 2);
      ctx.beginPath(); ctx.arc(k.trail[i], k.trail[i + 1], 0.04, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1; ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(k.x, k.y, R * 0.8, 0, Math.PI * 2); ctx.fill();
  }
  if (banner) drawBanner();
  pmark(null);
}

// where a rocket is drawn: swung to the side of its real path, kept inside the walls
function rocketPos(o) {
  const sp = Math.hypot(o.vx, o.vy) || 1, off = 0.28 * Math.sin(o.spiral);
  return [Math.max(R, Math.min(W - R, o.x - o.vy / sp * off)), o.y + o.vx / sp * off];
}
// rocket balls: a red rocket with a flickering flame; missiles: a grey body, red nose and fins
function drawRocket(o, time) {
  const a = Math.atan2(o.vy, o.vx), m = o.missile;
  const depth = o.spiral != null ? 1 + 0.22 * Math.cos(o.spiral) : 1;
  const [px, py] = o.spiral != null ? rocketPos(o) : [o.x, o.y];
  ctx.save(); ctx.translate(px, py); ctx.rotate(a); ctx.scale(1.6 * depth, 1.6 * depth);
  const fl = 0.16 + 0.08 * Math.sin(time / 25 + o.x * 9);
  const g = ctx.createLinearGradient(-0.12 - fl, 0, -0.1, 0);
  g.addColorStop(0, 'rgba(255,80,20,0)'); g.addColorStop(0.5, '#ff7a1a'); g.addColorStop(1, '#fff2a8');
  ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(-0.1, -0.06); ctx.lineTo(-0.12 - fl, 0); ctx.lineTo(-0.1, 0.06); ctx.closePath(); ctx.fill();
  ctx.fillStyle = m ? '#c63a4a' : '#ffd54a';
  ctx.beginPath(); ctx.moveTo(-0.06, -0.05); ctx.lineTo(-0.15, -0.11); ctx.lineTo(-0.11, -0.03); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-0.06, 0.05); ctx.lineTo(-0.15, 0.11); ctx.lineTo(-0.11, 0.03); ctx.closePath(); ctx.fill();
  ctx.fillStyle = m ? '#d9dce6' : '#ff4a3a'; roundRect(-0.12, -0.055, 0.2, 0.11, 0.04); ctx.fill();
  ctx.fillStyle = m ? '#e0283c' : '#fff';
  ctx.beginPath(); ctx.moveTo(0.07, -0.055); ctx.quadraticCurveTo(0.18, 0, 0.07, 0.055); ctx.closePath(); ctx.fill();
  if (!m) { ctx.fillStyle = '#8fdcff'; ctx.beginPath(); ctx.arc(0.0, 0, 0.025, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}
// life ring: one segment per floor bounce left, counting down as they are used
function drawLives(o) {
  const n = o.lives, rr = R * 1.9;
  ctx.lineWidth = 0.055; ctx.lineCap = 'round'; ctx.strokeStyle = '#5fd4ff';
  if (n <= 8) {
    const gap = n > 1 ? 0.5 : 0, seg = (Math.PI * 2) / n;
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + i * seg + gap / 2;
      ctx.beginPath(); ctx.arc(o.x, o.y, rr, a, a + seg - gap); ctx.stroke();
    }
  } else {
    ctx.beginPath(); ctx.arc(o.x, o.y, rr, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.lineCap = 'butt';
}

// a wobbly cell: a lumpy see-through membrane, a dark nucleus and a few specks drifting inside
function drawSporeCell(x, y, r, time, seed) {
  const t = time / 1000, n = 28;
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const a = i / n * Math.PI * 2, rr = r * (1 + 0.09 * Math.sin(a * 3 + t * 2.3 + seed) + 0.06 * Math.sin(a * 5 - t * 3.1));
    i ? ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r * 1.1);
  g.addColorStop(0, 'rgba(220,255,170,0.85)'); g.addColorStop(0.6, 'rgba(140,230,60,0.6)'); g.addColorStop(1, 'rgba(60,150,30,0.5)');
  ctx.shadowColor = GOO; ctx.shadowBlur = 0.12 * scale * dpr;
  ctx.fillStyle = g; ctx.fill();
  ctx.shadowBlur = 0; ctx.lineWidth = 0.025; ctx.strokeStyle = '#dcffb0'; ctx.stroke();
  const nx = x + Math.cos(t * 0.9 + seed) * r * 0.18, ny = y + Math.sin(t * 1.1 + seed) * r * 0.18;
  ctx.fillStyle = 'rgba(40,90,20,0.85)'; ctx.beginPath(); ctx.arc(nx, ny, r * 0.36, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(200,255,150,0.7)'; ctx.beginPath(); ctx.arc(nx - r * 0.1, ny - r * 0.1, r * 0.1, 0, Math.PI * 2); ctx.fill();
  for (let k = 0; k < 4; k++) {
    const a = t * (0.7 + k * 0.2) + k * 1.7 + seed, d = r * (0.55 + 0.15 * Math.sin(t * 1.7 + k));
    ctx.fillStyle = 'rgba(240,255,210,0.8)'; ctx.beginPath(); ctx.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, r * 0.07, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}
// a point on the strand from block a to block b, f from 0 to 1; it sags and sways
function strandPt(a, b, f, t) {
  const x0 = a.c + 0.5, y0 = a.r + 0.5, x1 = b.c + 0.5, y1 = b.r + 0.5;
  const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len, sd = (a.id * 7 + b.id * 3) % 10;
  const off = Math.sin(f * Math.PI) * (0.12 * Math.sin(t * 1.3 + sd) + 0.05 * len * 0.1) + Math.sin(f * 9 + t * 2.5 + sd) * 0.025 * Math.sin(f * Math.PI);
  return [x0 + dx * f + nx * off, y0 + dy * f + ny * off + Math.sin(f * Math.PI) * 0.12];
}
// how far along the strand it leaves block a's square and enters block b's
function strandEnds(a, b) {
  const dx = b.c - a.c, dy = b.r - a.r, len = Math.hypot(dx, dy) || 1, e = 0.44 / Math.max(Math.abs(dx), Math.abs(dy)) * 1;
  return [Math.min(0.45, e), Math.max(0.55, 1 - e)];
}
// thick goo with bulges that run along it, a dark skin and a wet highlight
function drawStrand(a, b, t, grow, alpha) {
  const [f0, f1] = strandEnds(a, b), fe = f0 + (f1 - f0) * grow, N = 18, pts = [];
  for (let i = 0; i <= N; i++) { const f = f0 + (fe - f0) * i / N; pts.push([...strandPt(a, b, f, t), f]); }
  const w = f => 0.14 + 0.06 * Math.sin(f * 13 - t * 4.5) - 0.04 * Math.sin(f * Math.PI);
  ctx.save(); ctx.globalAlpha = alpha; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const [col, add, k] of [[GOO_DK, 0.05, 1], [GOO, 0, 1], ['rgba(240,255,210,0.55)', 0, 0.3]]) {
    ctx.strokeStyle = col;
    for (let i = 0; i < N; i++) {
      const p = pts[i], q = pts[i + 1], dy = k < 1 ? -0.03 : 0;
      ctx.lineWidth = (w(p[2]) + add) * k;
      ctx.beginPath(); ctx.moveTo(p[0], p[1] + dy); ctx.lineTo(q[0], q[1] + dy); ctx.stroke();
    }
  }
  // drops that hang from the strand, stretch, and snap back
  if (grow >= 1) for (let d = 0; d < 2; d++) {
    const f = 0.3 + d * 0.4, [x, y] = strandPt(a, b, f0 + (f1 - f0) * f, t), sd = (a.id + b.id * 5 + d * 3) % 7;
    const ph = (t * 0.45 + sd / 7) % 1, len = 0.05 + ph * ph * 0.28, rr = 0.045 + ph * 0.03;
    ctx.fillStyle = GOO; ctx.strokeStyle = GOO; ctx.lineWidth = 0.05 * (1 - ph * 0.6);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + len); ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y + len, rr, 0, Math.PI * 2); ctx.fill();
  }
  // blobs where it sticks to each block
  ctx.fillStyle = GOO;
  const s0 = pts[0]; ctx.beginPath(); ctx.arc(s0[0], s0[1], 0.12, 0, Math.PI * 2); ctx.fill();
  if (grow >= 1) { const s1 = pts[N]; ctx.beginPath(); ctx.arc(s1[0], s1[1], 0.12, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}
// goo dripping over the top edge of a colony block
function drawGooCoat(b, t) {
  ctx.save(); ctx.fillStyle = 'rgba(166,255,61,0.85)'; ctx.strokeStyle = GOO_DK; ctx.lineWidth = 0.02;
  ctx.beginPath(); ctx.moveTo(b.c + 0.06, b.r + 0.04);
  for (let k = 0; k <= 4; k++) {
    const x = b.c + 0.1 + k * 0.2, d = 0.08 + 0.1 * (0.5 + 0.5 * Math.sin(t * 1.6 + k * 2.1 + b.id));
    ctx.quadraticCurveTo(x - 0.06, b.r + 0.08, x, b.r + 0.06 + d);
    ctx.quadraticCurveTo(x + 0.06, b.r + 0.08, x + 0.1, b.r + 0.07);
  }
  ctx.lineTo(b.c + 0.94, b.r + 0.04); ctx.quadraticCurveTo(b.c + 0.5, b.r - 0.03, b.c + 0.06, b.r + 0.04);
  ctx.fill(); ctx.restore();
}
function drawChain(time) {
  if (!S.chain) return;
  const t = time / 1000, ids = S.chain.ids, grow = S.chain.grow ?? 9;
  const all = ids.map(id => S.blocks.find(b => b.id === id) || null);
  const live = all.filter(Boolean);
  for (const b of live) if (!b.spore) drawGooCoat(b, t);
  // strands between living neighbours along the thread; a block that dies lets the strand rejoin
  for (let i = 0; i < live.length - 1; i++) {
    const k = ids.indexOf(live[i].id), g = Math.max(0, Math.min(1, grow - k));
    if (g > 0) drawStrand(live[i], live[i + 1], t, g, 0.92);
  }
  // pulses: a bright blob running along the strands
  for (const p of gooPulses) {
    if (p.id !== S.chain.id) continue;
    const span = all.slice(Math.min(p.from, p.to), Math.max(p.from, p.to) + 1).filter(Boolean);
    if (p.from > p.to) span.reverse();
    if (span.length < 2) continue;
    const s = Math.min(0.999, p.t / p.dur) * (span.length - 1), k = Math.floor(s);
    const [x, y] = strandPt(span[k], span[k + 1], s - k, t);
    ctx.save(); ctx.shadowColor = GOO; ctx.shadowBlur = 0.2 * scale * dpr;
    ctx.fillStyle = '#eaffc8'; ctx.beginPath(); ctx.arc(x, y, 0.15, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }
}
// a glob that hit a block: it smothers the whole block, then slides off and drips to the floor
function drawGooSplats() {
  const now = performance.now() / 1000;
  gooSplats = gooSplats.filter(sp => now - sp.born < 3.2);
  for (const sp of gooSplats) {
    const a = now - sp.born, x0 = sp.c - 0.05, x1 = sp.c + 1.05, bot = sp.r + 1.04;
    const grow = Math.min(1, a / 0.12), slide = Math.max(0, Math.min(1, (a - 0.6) / 1.1));
    ctx.save();
    if (slide < 1) {
      // the coat: swells over the block, then its top edge slides down as the goo runs off
      const top = sp.r - 0.06 + slide * 1.1, cx = sp.c + 0.5;
      ctx.globalAlpha = 0.9 * grow * (1 - slide * 0.4);
      ctx.beginPath();
      ctx.moveTo(cx + (x0 - cx) * grow, top + 0.06);
      for (let i = 0; i <= 6; i++) { const x = cx + (x0 - cx + (x1 - x0) * i / 6) * grow; ctx.lineTo(x, top + Math.sin(i * 2.3 + a * 6) * 0.03); }
      ctx.lineTo(cx + (x1 - cx) * grow, bot);
      for (let i = 6; i >= 0; i--) { const x = cx + (x0 - cx + (x1 - x0) * i / 6) * grow; ctx.lineTo(x, bot + (i % 2 ? 0.08 + 0.06 * Math.sin(a * 5 + i) : 0.02)); }
      ctx.closePath();
      ctx.fillStyle = GOO; ctx.fill(); ctx.strokeStyle = GOO_DK; ctx.lineWidth = 0.03; ctx.stroke();
      ctx.fillStyle = 'rgba(240,255,210,0.5)'; ctx.beginPath(); ctx.ellipse(cx - 0.18, top + 0.18, 0.16 * grow, 0.06, -0.3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // drips: each hangs from the bottom edge, stretches, lets go and falls to a puddle on the floor
    for (const d of sp.drips) {
      const x = x0 + (x1 - x0) * d.u, t = a - d.d;
      if (t < 0) continue;
      const hang = Math.min(t, 0.35), fallT = t - 0.35, y = fallT > 0 ? bot + 0.12 + 4.5 * fallT * fallT : bot + hang * 0.3;
      if (y < FLOOR - 0.04) {
        const v = fallT > 0 ? 9 * fallT : 0, len = 0.06 + Math.min(0.25, v * 0.05);
        ctx.fillStyle = GOO;
        if (fallT <= 0) { ctx.strokeStyle = GOO; ctx.lineWidth = 0.04; ctx.beginPath(); ctx.moveTo(x, bot); ctx.lineTo(x, y); ctx.stroke(); }
        ctx.beginPath(); ctx.ellipse(x, y, 0.055, len, 0, 0, Math.PI * 2); ctx.fill();
      } else {
        // puddle on the floor, spreading and fading
        const land = Math.sqrt((FLOOR - 0.04 - bot - 0.12) / 4.5) + 0.35, p = Math.min(1, (t - land) / 0.25), fade = Math.max(0, 1 - (t - land) / 1.4);
        if (fade <= 0) continue;
        ctx.globalAlpha = fade * 0.9; ctx.fillStyle = GOO;
        ctx.beginPath(); ctx.ellipse(x, FLOOR - 0.03, 0.06 + 0.14 * p, 0.035, 0, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
  }
}
function drawChainFx() {
  drawGooSplats();
  for (const fx of chainFx) for (const a of fx.arcs) {
    // a glob of goo flung from block to block, with a trail that thins as it fades
    const f = a.t / 0.35, k = Math.min(1, (1 - f) * 3), n = 12;
    const mx = (a.x0 + a.x1) / 2, my = Math.min(a.y0, a.y1) - 0.35 - Math.hypot(a.x1 - a.x0, a.y1 - a.y0) * 0.15;
    const at = u => [(1 - u) * (1 - u) * a.x0 + 2 * (1 - u) * u * mx + u * u * a.x1, (1 - u) * (1 - u) * a.y0 + 2 * (1 - u) * u * my + u * u * a.y1];
    ctx.save(); ctx.globalAlpha = Math.min(1, f * 1.6); ctx.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const u0 = i / n * k, u1 = (i + 1) / n * k, [x0, y0] = at(u0), [x1, y1] = at(u1);
      ctx.strokeStyle = GOO; ctx.lineWidth = 0.04 + 0.08 * (u1 / Math.max(k, 0.01));
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }
    const [hx, hy] = at(k); ctx.fillStyle = '#eaffc8'; ctx.beginPath(); ctx.arc(hx, hy, 0.1, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  for (const f of floats) {
    const k = f.t / f.life;
    ctx.save(); ctx.globalAlpha = Math.min(1, (1 - k) * 2);
    text(f.s, f.x, f.y - k * 0.6, 0.26, LABEL, f.color);
    ctx.restore();
  }
}
function drawBanner() {
  const t = banner.t, life = banner.life;
  const pop = t < 0.35 ? 0.6 + 0.4 * Math.sin((t / 0.35) * Math.PI / 2) * 1.15 : 1 + 0.03 * Math.sin(t * 6);
  const alpha = Math.min(1, t / 0.15, (life - t) / 0.5);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = 'rgba(14,11,26,0.55)'; ctx.fillRect(0, FLOOR * 0.36, W, 2.2);
  ctx.translate(W / 2, FLOOR * 0.36 + 1.1); ctx.scale(pop, pop); ctx.translate(-W / 2, -(FLOOR * 0.36 + 1.1));
  const hue = banner.hue != null ? banner.hue : (t * 240) % 360;
  const light = banner.hue != null ? 62 + 10 * Math.sin(t * 10) : 70;
  text(banner.title, W / 2, FLOOR * 0.36 + 0.8, banner.title.length > 14 ? 0.6 : 0.68, LABEL, `hsl(${hue},95%,${light}%)`);
  text(banner.sub, W / 2, FLOOR * 0.36 + 1.55, banner.sub.length > 24 ? 0.24 : 0.34, LABEL, '#ffd54a');
  ctx.restore();
}

// Draw text centred on (x, y) in cell units. Works in device pixels and centres on the
// glyph's actual ink, so emoji and numbers sit in the middle on every platform.
// Text on the canvas, centred on (x, y). {name} in the text draws that icon from icons.js inline.
function text(str, x, y, size, font, color) {
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, shx, shy);
  ctx.font = font.replace('SIZE', (size * scale).toFixed(1) + 'px');
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  if (color) ctx.fillStyle = color;
  if (str.includes('{')) { textWithIcons(str, x, y, size); ctx.restore(); return; }
  const m = ctx.measureText(str);
  const w = m.actualBoundingBoxRight - m.actualBoundingBoxLeft;
  const h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  const px = x * scale - w / 2 + m.actualBoundingBoxLeft;
  const py = y * scale + h / 2 - m.actualBoundingBoxDescent;
  ctx.fillText(str, px, py);
  ctx.restore();
}
function textWithIcons(str, x, y, size) {
  const parts = str.split(/\{(\w+)\}/), px = size * scale, iw = px * 1.1, gap = px * 0.1;
  const widths = parts.map((t, i) => i % 2 ? iw + 2 * gap : t ? ctx.measureText(t).width : 0);
  // line the words up as the plain-text version does; the icons sit centred on the same line
  const ref = ctx.measureText(parts.filter((t, i) => i % 2 === 0).join('') || 'H');
  const h = ref.actualBoundingBoxAscent + ref.actualBoundingBoxDescent;
  const py = y * scale + h / 2 - ref.actualBoundingBoxDescent;
  let cx = x * scale - widths.reduce((a, b) => a + b, 0) / 2;
  parts.forEach((t, i) => {
    if (i % 2) drawIconPx(ctx, t, cx + gap + iw / 2, py - h / 2, iw, ctx.fillStyle);
    else if (t) ctx.fillText(t, cx, py);
    cx += widths[i];
  });
}
// an icon from icons.js on the board, centred on (x, y), size in board units
function icon(name, x, y, size, color) {
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, shx, shy);
  drawIconPx(ctx, name, x * scale, y * scale, size * scale, color);
  ctx.restore();
}
const NUM = 'SIZE "Russo One", -apple-system, system-ui, sans-serif';      // numbers
const LABEL = 'SIZE "Lilita One", -apple-system, system-ui, sans-serif';   // words
// small seeded random, so idle sparks change a few times a second instead of every frame
function seeded(n) {
  let t = (n * 2654435761) >>> 0;
  return () => { t = (t + 0x6D2B79F5) >>> 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
}
// jagged electric line from (x0,y0) to (x1,y1) with a blue glow and white core; forks if asked
// a strike along a row or column. A stream of balls through the same lightning keeps one strike
// going rather than stacking a new one per ball, which drew dozens of glowing bolts at once
function strike(h, k) {
  const bm = beams.find(x => x.h === h && (h ? x.r : x.c) === k);
  if (bm) bm.t = bm.life; else beams.push(h ? { h, r: k, t: 0.3, life: 0.3 } : { h, c: k, t: 0.3, life: 0.3 });
}
// ---------- pre-drawn lightning ----------
// A glowing bolt is slow to draw (the glow is a blur), and lightning lines are drawn every frame, so a
// few shapes of each kind are drawn once into small canvases and the frames flick between them.
// They are redrawn if the pixel size of a cell changes (rotating, resizing, the help icons).
const BOLT_VARIANTS = 6, boltSprites = new Map();
let boltPx = 1;   // device pixels per cell of the sprite being drawn
function boltSprite(id, v, w, h, paint) {
  // capped, so a 3x phone screen doesn't hold several megabytes of lightning; the glow hides the softening
  const px = Math.min(scale * dpr, 130), key = id + ':' + v + ':' + px.toFixed(2);
  let c = boltSprites.get(key);
  if (!c) {
    if (boltSprites.size > 120) boltSprites.clear();
    c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w * px)); c.height = Math.max(1, Math.ceil(h * px));
    const keep = ctx; ctx = c.getContext('2d'); ctx.setTransform(px, 0, 0, px, 0, 0); boltPx = px;
    try { paint(seeded(v * 7919 + [...id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) | 0, 7))); } finally { ctx = keep; }
    boltSprites.set(key, c);
  }
  return c;
}
// a bolt the length of a row (h) or column, centred on line m: 'guide' is the faint standing line,
// 'strike' the forked flash when lightning goes off
function lineBolt(kind, h, m, alpha, rand) {
  const strike = kind === 'strike', pad = strike ? 1 : 0.3, len = h ? W : FLOOR;
  const v = Math.floor(rand() * (strike ? 4 : BOLT_VARIANTS));
  const c = boltSprite(kind + (h ? 'H' : 'V'), v, h ? len + pad * 2 : pad * 2, h ? pad * 2 : len + pad * 2, r => {
    const x0 = pad, x1 = h ? len + pad : pad, y0 = pad, y1 = h ? pad : len + pad;
    if (strike) { bolt(x0, y0, x1, y1, h ? 16 : 22, 0.2, 1, 0.05, r, true); bolt(x0, y0, x1, y1, h ? 16 : 22, 0.2, 0.59, 0.035, r, true); }
    else bolt(x0, y0, x1, y1, h ? 18 : 22, 0.07, 1, 0.025, r);
  });
  const base = ctx.globalAlpha; ctx.globalAlpha = base * alpha;
  if (h) ctx.drawImage(c, -pad, m - pad, len + pad * 2, pad * 2); else ctx.drawImage(c, m - pad, -pad, pad * 2, len + pad * 2);
  ctx.globalAlpha = base;
}
function bolt(x0, y0, x1, y1, segs, amp, alpha, width, rand, forks, glow = '#3fb8ff', branch = '#8fdcff') {
  const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy), nx = -dy / len, ny = dx / len;
  const pts = [[x0, y0]];
  for (let i = 1; i < segs; i++) {
    const f = i / segs, o = (rand() - 0.5) * 2 * amp;
    pts.push([x0 + dx * f + nx * o, y0 + dy * f + ny * o]);
  }
  pts.push([x1, y1]);
  const path = () => { ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (const q of pts) ctx.lineTo(q[0], q[1]); };
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.shadowColor = glow; ctx.shadowBlur = width * 6 * boltPx;
  ctx.globalAlpha = alpha; ctx.strokeStyle = glow; ctx.lineWidth = width * 2.2; path(); ctx.stroke();
  ctx.shadowBlur = 0; ctx.strokeStyle = '#e8f9ff'; ctx.lineWidth = width * 0.8; path(); ctx.stroke();
  if (forks) {
    for (let k = 0; k < 3; k++) {
      const p0 = pts[1 + Math.floor(rand() * (pts.length - 2))], l = 0.3 + rand() * 0.5, a = Math.atan2(dy, dx) + (rand() < 0.5 ? 1 : -1) * (0.6 + rand() * 0.6);
      ctx.strokeStyle = branch; ctx.lineWidth = width * 0.7; ctx.beginPath(); ctx.moveTo(p0[0], p0[1]);
      let qx = p0[0], qy = p0[1];
      for (let j = 0; j < 3; j++) { qx += Math.cos(a) * l / 3 + (rand() - 0.5) * 0.1; qy += Math.sin(a) * l / 3 + (rand() - 0.5) * 0.1; ctx.lineTo(qx, qy); }
      ctx.stroke();
    }
  }
  ctx.restore();
}
function drawZap(it, x, y, time, pulse) {
  const rand = seeded(Math.floor(time / 70) * 17 + it.id);
  const g = ctx.createRadialGradient(x, y, 0.03, x, y, 0.34);
  g.addColorStop(0, '#16426e'); g.addColorStop(0.75, '#0b1f3d'); g.addColorStop(1, 'rgba(63,184,255,0.0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 0.34, 0, Math.PI * 2); ctx.fill();
  const base = ctx.globalAlpha, ringA = 0.65 + 0.35 * rand(), rs = 0.45 * pulse;
  ctx.globalAlpha = base * ringA;
  ctx.drawImage(boltSprite('ring', 0, 0.9, 0.9, () => {
    ctx.shadowColor = '#3fb8ff'; ctx.shadowBlur = 0.15 * boltPx;
    ctx.lineWidth = 0.035; ctx.strokeStyle = 'rgb(110,210,255)';
    ctx.beginPath(); ctx.arc(0.45, 0.45, 0.29, 0, Math.PI * 2); ctx.stroke();
  }), x - rs, y - rs, rs * 2, rs * 2);
  // crackling arcs round the rim, and the bolt itself showing which way it strikes
  ctx.globalAlpha = base;
  ctx.drawImage(boltSprite(it.kind, Math.floor(rand() * BOLT_VARIANTS), 0.9, 0.9, r => {
    for (let k = 0; k < 2; k++) {
      const a = r() * Math.PI * 2, b = a + 0.5 + r() * 0.6;
      bolt(0.45 + Math.cos(a) * 0.3, 0.45 + Math.sin(a) * 0.3, 0.45 + Math.cos(b) * 0.3, 0.45 + Math.sin(b) * 0.3, 4, 0.05, 0.8, 0.018, r);
    }
    if (it.kind !== 'zapV') bolt(0.23, 0.45, 0.67, 0.45, 5, 0.07, 1, 0.03, r);
    if (it.kind !== 'zapH') bolt(0.45, 0.23, 0.45, 0.67, 5, 0.07, 1, 0.03, r);
  }), x - 0.45, y - 0.45, 0.9, 0.9);
}

function drawPortalLink(a, o, time) {
  const ax = a.c + 0.5, ay = a.r + 0.5, bx = o.c + 0.5, by = o.r + 0.5;
  const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
  const strands = [[0.22, 700, 0], [-0.16, 1100, 2]];
  const ptOn = (u, cx, cy) => {      // point on the quadratic curve
    const v = 1 - u; return [v * v * ax + 2 * v * u * cx + u * u * bx, v * v * ay + 2 * v * u * cy + u * u * by];
  };
  const grad = ctx.createLinearGradient(ax, ay, bx, by);
  grad.addColorStop(0, 'rgba(255,154,61,0.35)'); grad.addColorStop(1, 'rgba(95,212,255,0.35)');
  let cx0 = 0, cy0 = 0;
  strands.forEach(([amp, per, ph], si) => {
    const bend = amp * len * Math.sin(time / per + ph + a.id);
    const cx = (ax + bx) / 2 + nx * bend, cy = (ay + by) / 2 + ny * bend;
    if (!si) { cx0 = cx; cy0 = cy; }
    ctx.strokeStyle = grad; ctx.lineWidth = si ? 0.018 : 0.035; ctx.globalAlpha = si ? 0.6 : 1;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(cx, cy, bx, by); ctx.stroke();
  });
  ctx.globalAlpha = 1;
  // sparks: orange ones head for the blue portal, blue ones head back
  ctx.save(); ctx.shadowBlur = 0.12 * scale * dpr;
  for (let k = 0; k < 5; k++) {
    const u = ((time / 1500) + k / 5) % 1, fade = Math.sin(u * Math.PI);
    let [px, py] = ptOn(u, cx0, cy0);
    ctx.globalAlpha = fade; ctx.fillStyle = ctx.shadowColor = '#ffb46b';
    ctx.beginPath(); ctx.arc(px, py, 0.045, 0, Math.PI * 2); ctx.fill();
    [px, py] = ptOn(1 - ((u + 0.1) % 1), cx0, cy0);
    ctx.fillStyle = ctx.shadowColor = '#8fe2ff';
    ctx.beginPath(); ctx.arc(px, py, 0.04, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}
function drawWink(w) {
  const f = w.t / 0.7, col = w.into ? '255,154,61' : '95,212,255';
  // collapses with a fast spin, then a ring of light flashes outwards
  if (f > 0.35) {
    const k = (f - 0.35) / 0.65;
    ctx.save(); ctx.translate(w.x, w.y); ctx.rotate((1 - k) * 12); ctx.scale(k, k);
    ctx.lineWidth = 0.05; ctx.strokeStyle = `rgb(${col})`;
    ctx.beginPath(); ctx.arc(0, 0, 0.3, 0, Math.PI * 1.6); ctx.stroke();
    ctx.restore();
  }
  const ring = 1 - f;
  ctx.globalAlpha = f; ctx.lineWidth = 0.03; ctx.strokeStyle = `rgb(${col})`;
  ctx.beginPath(); ctx.arc(w.x, w.y, 0.1 + ring * 0.6, 0, Math.PI * 2); ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawItem(it, time) {
  const x = it.c + 0.5, y = it.r + 0.5, def = ITEMS[it.kind];
  const pulse = 1 + 0.06 * Math.sin(time / 220 + it.id);
  ctx.globalAlpha = it.used ? 0.45 : 1;
  if (it.kind === 'plus') {
    ctx.beginPath(); ctx.arc(x, y, 0.24 * pulse, 0, Math.PI * 2); ctx.lineWidth = 0.06; ctx.strokeStyle = '#e9e4f5'; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 0.11, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
  } else if (it.kind === 'portalIn' || it.kind === 'portalOut') {
    const into = it.kind === 'portalIn', col = into ? '255,154,61' : '95,212,255';
    const g = ctx.createRadialGradient(x, y, 0.02, x, y, 0.38);
    g.addColorStop(0, `rgba(${col},0.9)`); g.addColorStop(0.5, `rgba(${col},0.25)`); g.addColorStop(1, `rgba(${col},0)`);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 0.38, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 0.04; ctx.strokeStyle = `rgb(${col})`;
    ctx.beginPath(); ctx.ellipse(x, y, 0.3 * pulse, 0.3 * pulse, 0, 0, Math.PI * 2); ctx.stroke();
    // spiral arms turning inward for an entry, outward for an exit
    ctx.lineWidth = 0.028; ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    const spin = (into ? 1 : -1) * time / 260;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      for (let j = 0; j <= 12; j++) {
        const f = j / 12, a = spin + k * 2.09 + f * 2.4, rr = 0.05 + f * 0.24;
        const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
        j ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
      ctx.stroke();
    }
  } else if (it.kind.startsWith('zap')) {
    drawZap(it, x, y, time, pulse);
  } else if (it.kind === 'hole') {
    const g = ctx.createRadialGradient(x, y, 0.02, x, y, 0.38);
    g.addColorStop(0, '#000'); g.addColorStop(0.55, '#000'); g.addColorStop(0.8, '#6b3cff'); g.addColorStop(1, 'rgba(107,60,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 0.4, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 0.035; ctx.strokeStyle = 'rgba(200,170,255,0.8)';
    for (let k = 0; k < 3; k++) {
      const a = time / 300 + k * 2.09;
      ctx.beginPath(); ctx.arc(x, y, 0.27, a, a + 0.9); ctx.stroke();
    }
  } else if (def.pickup) {
    const k = it.born == null ? 1 : Math.min(1, it.born), pop = k < 1 ? Math.sin(k * Math.PI / 2) * (1 + 0.3 * Math.sin(k * Math.PI)) : 1;
    ctx.save(); ctx.translate(x, y); ctx.scale(pop, pop);
    const g = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 0.42);
    g.addColorStop(0, 'rgba(255,213,74,0.45)'); g.addColorStop(1, 'rgba(255,213,74,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 0.42, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, 0.29 * pulse, 0, Math.PI * 2); ctx.fillStyle = def.bg; ctx.fill();
    ctx.lineWidth = 0.045; ctx.strokeStyle = '#ffd54a'; ctx.setLineDash([0.12, 0.07]); ctx.lineDashOffset = -time / 300; ctx.stroke(); ctx.setLineDash([]);
    ctx.restore();
    icon(def.icon, x, y, 0.36 * pop);
  } else {
    ctx.beginPath(); ctx.arc(x, y, 0.3 * pulse, 0, Math.PI * 2); ctx.fillStyle = def.bg; ctx.fill();
    ctx.lineWidth = 0.035; ctx.strokeStyle = def.good ? 'rgba(255,255,255,0.5)' : '#ff4a6a'; ctx.stroke();
    if (def.icon) icon(def.icon, x, y, 0.38);
    else text(def.text, x, y, 0.26, NUM, def.fg);
  }
  ctx.globalAlpha = 1;
}

// ---------- input ----------
let aim = null;
function toGame(e) {
  const r = cv.getBoundingClientRect();
  return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale];
}
function setAim(e) {
  const [x, y] = toGame(e);
  let dx = x - S.launchX, dy = y - (FLOOR - R);
  const valid = dy < -0.2;
  if (valid) {
    // keep at least ~8 degrees above horizontal
    const a = Math.atan2(-dy, dx), min = 0.14;
    const ca = Math.max(min, Math.min(Math.PI - min, a));
    dx = Math.cos(ca); dy = -Math.sin(ca);
  }
  aim = { dx, dy, valid };
}
function steerTo() {
  if (!steering || !aim || !aim.valid || queue <= 0) return;
  const l = Math.hypot(aim.dx, aim.dy); aimDir = [aim.dx / l, aim.dy / l];
}
// A press that starts on the Double barrel sign beside the cannon only ever arms or disarms it:
// it never starts an aim, so it can't fire a shot by accident. Let go on the sign to toggle;
// slide off it first to cancel.
let signPress = false;
function onSign(e, pad = 0) {
  const h = cannon.hit; if (!h) return false;
  const [x, y] = toGame(e);
  return x > h.x0 - pad && x < h.x1 + pad && y > h.y0 - pad && y < h.y1 + pad;
}
cv.addEventListener('pointerdown', e => {
  if (paused) return;
  if (mode === 'run' && steerShot && queue > 0) { steering = true; cv.setPointerCapture(e.pointerId); setAim(e); steerTo(); return; }
  if (mode !== 'aim') return;
  cv.setPointerCapture(e.pointerId);
  if ((S.barrels > 0 || armed) && onSign(e)) { signPress = true; aim = null; return; }
  setAim(e);
});
cv.addEventListener('pointermove', e => { if (aim) { setAim(e); steerTo(); } });
cv.addEventListener('pointerup', e => {
  if (signPress) { signPress = false; if (onSign(e, 0.15)) toggleDouble(); return; }
  if (!aim) return;
  if (steering) { steering = false; aim = null; return; }
  const a = aim; aim = null;
  if (mode === 'aim' && a.valid) fire(a.dx, a.dy);
});
cv.addEventListener('pointercancel', () => { aim = null; steering = false; signPress = false; });

// ---------- UI ----------
const $ = id => document.getElementById(id);
function show(id) { $(id).classList.add('show'); }
function hide(id) { $(id).classList.remove('show'); }
function updateHud() {
  $('level').textContent = S.level;
  $('best').textContent = best;
  // Undo is hidden (not just greyed) when there is nothing to undo; it keeps its space so the hint doesn't jump
  $('undoBtn').disabled = !undoSnap || mode === 'run';
  $('undoBtn').classList.toggle('none', !undoSnap);
  $('fastBtn').style.display = $('recallBtn').style.display = mode === 'run' ? '' : 'none';
  $('undoBtn').style.display = mode === 'run' ? 'none' : '';
  // a toggle: gold and "on" while fast mode is on. The actual speed (fast mode times the
  // automatic speed-up of long turns) shows in the hint text instead of on the button.
  $('fastBtn').classList.toggle('on', fast);
  $('fastBtn').setAttribute('aria-pressed', fast);
  $('fastLbl').textContent = fast ? 'Fast: on' : 'Fast: off';
  const spd = speedMult.toFixed(1).replace('.0', '') + '×';
  const speedNote = fast ? 'Speed ' + spd : speedMult > 1.05 ? 'Speeding up ' + spd : '';
  updateStatus();
  $('hint').textContent = mode === 'run' ? (steerShot && queue > 0 ? 'Drag to steer the stream' : doubleShot ? 'Double barrel!' : speedNote) : mode === 'over' ? 'Game over'
    : armed && freezeArmed ? 'Double barrel and freeze ready' : armed ? 'Double barrel ready: aim and fire'
    : freezeArmed ? 'Freeze ready: nothing moves after this shot'
    : steerArmed ? 'Steer ready: fire, then drag to steer the stream' : 'Drag to aim, let go to fire';
}
// Last chance: when blocks come off the bottom and you hold more than RESCUE_MIN Double barrels,
// you're offered to spend RESCUE_COST of them to blast those blocks away and keep playing.
// (Not for the Doom Orb: if it reaches the bottom the game is over.)
const RESCUE_MIN = 20, RESCUE_COST = 10;
let rescueDeclined = false;
const canRescue = () => (S.barrels || 0) > RESCUE_MIN && !moonOver() && (S.blocks.some(b => b.r >= ROWS) || printerOver());
function offerRescue() {
  Sound.play('over');
  $('rescueInfo').innerHTML = `Blocks have reached the bottom. You have <b>${esc(S.barrels)}</b> ${iconSVG('dbl')} Double barrels.`;
  $('rescueUndoBtn').style.display = undoSnap ? '' : 'none';
  show('rescue');
}
function rescue() {
  hide('rescue');
  S.barrels -= RESCUE_COST; st('rescues');
  const gone = S.blocks.filter(b => b.r >= ROWS);
  S.blocks = S.blocks.filter(b => b.r < ROWS);
  for (const b of gone) {
    st('blocks');
    if (b.goo && S.chain && b.goo === S.chain.id) colonyLoss(b);
    burst(b.c + 0.5, ROWS - 0.5, '#ffd54a', 18); burst(b.c + 0.5, ROWS - 0.5, colorFor(b), 12);
  }
  if (S.chain && !colonyMembers().length) S.chain = null;
  if (printerOver()) { for (let c = PR_C0; c < PR_C1; c++) burst(c + 0.5, ROWS - 0.5, '#ffd54a', 18); S.scene = null; st('blocks'); }   // the finished print goes too
  flashes.push({ c: 0, r: ROWS - 1, w: COLS, h: 1, color: '255,213,74', t: 0.5 });
  shake = 0.5; Sound.play('bomb');
  banner = { t: 0, life: 2.6, title: 'RESCUED!', sub: `Bottom row cleared · -${RESCUE_COST} Double barrels {dbl}`, hue: 45 };
  rebuildMap();
  mode = 'aim'; save(); updateHud();
}
function showOver() {
  if (!rescueDeclined && canRescue()) { offerRescue(); return; }
  rescueDeclined = false;
  Sound.play('over');
  // level reached and best level side by side; a new record lights up
  const prevBest = Math.max(loadAllTime().best.level || 0, ...loadHistory().map(g => g.level));
  const isNew = prevBest > 0 && S.level > prevBest, top = Math.max(best, S.level, prevBest);
  $('overInfo').innerHTML = `<div class="scores"><div class="bestline"><small>Level reached</small><b class="cur">${esc(S.level)}</b></div>`
    + `<div class="bestline"><small>Best level</small><b>${esc(top)}</b></div></div>${isNew ? '<p class="newbest">' + iconSVG('star') + ' New best level!</p>' : ''}`;
  $('overStats').innerHTML = statsTable(true);
  $('overUndoBtn').style.display = undoSnap ? '' : 'none';
  show('over');
}
function openMenu() {
  paused = true; aim = null;
  $('menuInfo').textContent = `Level ${S.level} · ${S.balls} balls · Best ${best}`;
  show('menu');
}
$('pauseBtn').onclick = openMenu;
$('resumeBtn').onclick = () => { hide('menu'); paused = false; };
$('helpBtn').onclick = () => show('help');
$('statsBtn').onclick = () => { $('statsBody').innerHTML = statsTable(); show('statsOv'); };
$('statsClose').onclick = () => hide('statsOv');
$('helpClose').onclick = () => hide('help');
// help tabs
for (const t of document.querySelectorAll('#help .tabs button')) t.onclick = () => {
  for (const u of document.querySelectorAll('#help .tabs button')) u.classList.toggle('on', u === t);
  for (const pn of document.querySelectorAll('#help .panel')) pn.classList.toggle('on', pn.dataset.panel === t.dataset.tab);
  document.querySelector('#help .card').scrollTop = 0;
};
$('newBtn').onclick = () => show('confirm');
$('confirmNo').onclick = () => hide('confirm');
$('confirmYes').onclick = () => { hide('confirm'); hide('menu'); paused = false; resetRun(); newGame(); };
$('againBtn').onclick = () => { hide('over'); resetRun(); newGame(); };
$('overUndoBtn').onclick = undo;
$('rescueYes').onclick = rescue;
$('rescueUndoBtn').onclick = undo;
$('rescueNo').onclick = () => { hide('rescue'); rescueDeclined = true; showOver(); };
$('undoBtn').onclick = undo;
$('fastBtn').onclick = () => { fast = !fast; updateHud(); };
$('recallBtn').onclick = recall;
function toggleDouble() { if (mode === 'aim' && S.barrels > 0) { armed = !armed; if (armed) Sound.play('arm'); updateHud(); } }
$('dblBtn').onclick = toggleDouble;
function toggleFreeze() { if (mode === 'aim' && S.freezes > 0) { freezeArmed = !freezeArmed; if (freezeArmed) Sound.play('freeze'); updateHud(); } }
$('frzBtn').onclick = toggleFreeze;
function toggleSteer() { if (mode === 'aim' && S.power && S.power.steer > 0) { steerArmed = !steerArmed; if (steerArmed) Sound.play('arm'); updateHud(); } }
$('strBtn').onclick = toggleSteer;
function soundLabel() { $('soundBtn').innerHTML = Sound.on ? iconSVG('soundOn') + ' Sound: on' : iconSVG('soundOff') + ' Sound: off'; }
$('soundBtn').onclick = () => { Sound.toggle(); soundLabel(); };
soundLabel();
function resetRun() { iceMelts = []; gooPulses = []; gooSplats = []; moonEntry = null; moonBoom = null; printerEntry = null; printerBoom = null; printerLeave = null; beans = []; goldEgg = null; wither = null; folding = []; chainFx = []; floats = []; winks = []; abducted = []; rockets = []; balls = []; queue = 0; steering = false; steerShot = false; beams = []; parts = []; flashes = []; aim = null; banner = null; armed = false; }

document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'run') { /* simulation simply pauses */ } });
// iOS reports the new size late after a rotation, so measure again a moment later too
const relayout = () => { resize(); setTimeout(resize, 120); setTimeout(resize, 400); };
window.addEventListener('resize', relayout);
window.addEventListener('orientationchange', relayout);
if (window.visualViewport) visualViewport.addEventListener('resize', relayout);

// header chip: how many balls have extra lives and how many floor bounces they have between them
let lifeShown = '';
// status bar: stored power-ups and anything currently on the board that runs for a number of turns
let statusShown = '';
function updateStatus() {
  if (!S) return;
  // most urgent first: things on the board that can end the game or take balls, then scenes, then stored power-ups.
  // Each chip: [class, icon, number, short label, what it means (shown when tapped)]
  const n = S.barrels || 0, chips = [];
  const turns = (k, one, many) => k === 1 ? one : many;
  if (moon()) chips.push(['moon', 'orb', moonTurnsLeft(), turns(moonTurnsLeft(), 'turn left', 'turns left'), `Doom Orb: fill its belt with fire before it reaches the bottom. ${(moon().heat || 0)} of ${moonNeed()} balls in its glowing slot so far`]);
  if (printing()) { const pct = Math.floor(Math.min(1, (printer().passes + 1) / (PR_PASSES + 1)) * 100); chips.push(['printer', 'printer', pct + '%', 'printed', `3D printer: hit its block down to 0 before the print is done. ${pct}% printed`]); }
  if (S.ufo && !S.ufo.leaving) chips.push(['ufo', 'ufo', S.ufo.turns, turns(S.ufo.turns, 'turn', 'turns'), 'UFO: beams up your balls. Set off a bomb near it to get them back']);
  if (S.fever) chips.push(['fever', 'flamingo', S.fever.turns, turns(S.fever.turns, 'turn', 'turns'), 'Flamingo Fever: a ball that hits a flamingo\'s head is eaten. Chase them all off']);
  if (S.chain) { const c = colonyMembers().length; chips.push(['chain', 'spore', c, turns(c, 'block left', 'blocks left'), 'Spore colony: wipe out every linked block for a chain reaction']); }
  if (S.cat && !S.cat.leave) chips.push(['cat', 'cat', S.cat.turns, turns(S.cat.turns, 'turn', 'turns'), 'Cat: hit its pile of wool on the way down for a Double barrel']);
  if (S.peng && !S.peng.leave) chips.push(['peng', 'penguin', S.peng.turns, turns(S.peng.turns, 'turn', 'turns'), 'Penguins: hit the finished igloo three times for a Double barrel']);
  if (iceScene()) { const sc = iceScene(), n = S.blocks.filter(b => b.ice).length; chips.push(['ice', 'ice', sc.turns, turns(sc.turns, 'turn', 'turns'), `Ice: ${n} ${turns(n, 'cube', 'cubes')} left${sc.rows ? ', more on the way' : ''}. Clear them all within ${sc.turns} ${turns(sc.turns, 'turn', 'turns')} for +1 Freeze and +1 Double barrel`]); }
  if (S.scene && S.scene.kind === 'beanstalk') { const g = S.scene.phase === 'grown'; chips.push(['bean', 'bean', g ? S.scene.turns : '?', g ? turns(S.scene.turns, 'turn', 'turns') : 'find the bean', g ? 'Beanstalk: clear its leaves for a golden egg' : 'Beanstalk: a block hides a magic bean. Break it to grow the stalk']); }
  const pw = S.power || {}, live = mode === 'run';
  if (pw.rocket || (live && rocketShot)) chips.push(['rocket', 'rocket', pw.rocket, turns(pw.rocket, 'shot', 'shots') + ' left', 'Rocket balls: 1 ball in 20 hits much harder']);
  if (pw.missile || (live && missileShot)) chips.push(['missile', 'missile', pw.missile, turns(pw.missile, 'shot', 'shots') + ' left', 'Guided missiles: 1 ball in 30 hunts down a block, up to 3 a shot']);
  const cls = n === 0 ? 'empty' : armed ? 'armed' : mode === 'aim' ? 'ready' : '';
  // freeze button: only while one is stored; it pulses when the bottom row is in danger
  const fz = S.freezes || 0, m = moon();
  const danger = mode === 'aim' && (S.blocks.some(b => b.r >= ROWS - 1 && !b.ice) || (m && m.r0 + 3 >= ROWS) || (printer() && printer().done && printer().r0 + 2 >= ROWS));
  const fcls = fz === 0 ? 'off' : freezeArmed ? 'armed' : mode === 'aim' ? 'ready' + (danger ? ' danger' : '') : '';
  // steer button: only while one is stored, or while a steered stream is still coming out
  const sn = pw.steer || 0, scls = steerArmed ? 'armed' : sn === 0 && !(live && steerShot) ? 'off' : mode === 'aim' ? 'ready' : live && steerShot ? 'armed' : '';
  const key = n + cls + fz + fcls + sn + scls + JSON.stringify(chips);
  if (key === statusShown) return;
  const grew = chips.length > chipTips.length;
  statusShown = key;
  chipTips = chips.map(c => c[4]);
  $('dblN').textContent = n;
  $('dblBtn').className = 'chip ' + cls;
  $('frzN').textContent = fz;
  $('frzBtn').className = 'chip ' + fcls;
  $('strN').textContent = sn;
  $('strBtn').className = 'chip ' + scls;
  $('chips').innerHTML = chips.map(([k, ic, v, l, tip], i) =>
    `<span class="chip ${k}" data-i="${i}" role="button" tabindex="0" aria-label="${esc(v)} ${l}. ${esc(tip)}"><span class="ci">${iconSVG(ic)}</span><span><b>${esc(v)}</b> <small>${l}</small></span></span>`).join('');
  if (grew) $('chips').scrollLeft = 0;   // a new arrival may be urgent: show the start of the row
  fitStatus();
}
// Full labels when they fit; icon and number only when they don't; if even that is too wide the row
// scrolls sideways with a fade at the right edge. The row never wraps, so the board doesn't jump.
let chipTips = [];
function fitStatus() {
  const st = $('status'), row = $('chips');
  if (!st || !row) return;
  st.classList.remove('compact');
  if (row.scrollWidth > row.clientWidth + 1) st.classList.add('compact');
  row.classList.toggle('more', row.scrollWidth > row.clientWidth + 1 && row.scrollLeft + row.clientWidth < row.scrollWidth - 1);
}
$('chips').addEventListener('scroll', () => {
  const row = $('chips');
  row.classList.toggle('more', row.scrollLeft + row.clientWidth < row.scrollWidth - 1);
}, { passive: true });
window.addEventListener('resize', () => setTimeout(fitStatus, 450));
if (document.fonts) document.fonts.ready.then(fitStatus);
// tap a chip to see what it means
let chipTipTimer = 0;
function showChipTip(text) {
  const tip = $('chipTip'), r = $('status').getBoundingClientRect();
  tip.textContent = text;
  tip.style.top = (r.bottom + 4) + 'px';
  tip.classList.add('show');
  clearTimeout(chipTipTimer);
  chipTipTimer = setTimeout(() => tip.classList.remove('show'), 2800);
}
function onChipTap(e) {
  const c = e.target.closest('#chips .chip');
  if (c && chipTips[c.dataset.i]) showChipTip(chipTips[c.dataset.i]);
}
$('chips').addEventListener('click', onChipTap);
$('chips').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChipTap(e); } });
function updateLifeChip() {
  let n = 0, left = 0;
  if (mode === 'run') for (const o of balls) if (o.lives > 0) { n++; left += o.lives; }
  const key = n + '/' + left;
  if (key === lifeShown) return;
  const chip = $('lifeChip');
  if (n > 0) {
    $('lifeBalls').textContent = n; $('lifeBallsLbl').textContent = n === 1 ? 'ball' : 'balls';
    $('lifeLeft').textContent = left; $('lifeLeftLbl').textContent = left === 1 ? 'bounce' : 'bounces';
    chip.classList.add('show');
    chip.classList.add('bump'); setTimeout(() => chip.classList.remove('bump'), 150);
  } else chip.classList.remove('show');
  lifeShown = key;
}

// ---------- help screen icons ----------
// Each icon on the How to play screen is a tiny board drawn by the same code as the game, so it looks
// and moves the same. While the help is open, each frame swaps in the icon's own canvas and a small
// stand-in game state, draws, then puts everything back.
const helpItem = kind => ({ view: 1, setup: () => ({ items: [{ id: 7, c: 0, r: 0, kind }] }) });
const helpBlock = extra => ({ view: 1, setup: () => ({ blocks: [{ id: 7, c: 0, r: 0, hp: 20, shape: 'sq', ...extra }] }) });
const HELP_ICONS = {
  plus: helpItem('plus'), scatter: helpItem('scatter'), fire: helpItem('fire'), life: helpItem('life'),
  split: helpItem('split'), freeze: helpItem('freeze'), halve: helpItem('halve'), double: helpItem('double'),
  rocket: helpItem('rocketPU'), steer: helpItem('steerPU'), missile: helpItem('missilePU'),
  portal: helpItem('portalIn'), hole: helpItem('hole'),
  // lightning takes turns showing a row, a column and both
  zap: { ...helpItem('zapH'), tick: (w, t) => { w.items[0].kind = ['zapH', 'zapV', 'zapX'][Math.floor(t / 1500) % 3]; } },
  robot: helpBlock({ robot: 20 }), cat: helpBlock({ cat: true }), penguin: helpBlock({ penguin: true }), bomb: helpBlock({ bomb: 20, bv: 2 }), bean: helpBlock({ seed: true }),
  chain: helpBlock({ spore: true }),
  bridge: { view: 2.1, origin: [-0.05, -0.55], setup: () => ({ blocks: [{ id: 7, c: 0, r: 0, hp: 20, shape: 'sq', bridge: 'rialto' }] }),
    tick: (w, t) => { w.blocks[0].bridge = Math.floor(t / 2500) % 2 ? 'math' : 'rialto'; } },
  // an ice cube in the pile, tipping back and forth as it melts
  ice: { ...helpBlock({ ice: { age: 3, settled: true, tilt: 0.4, lean: 0 } }), tick: (w, t) => { const k = w.blocks[0].ice; k.age = 2 + 3 * (0.5 + 0.5 * Math.sin(t / 900)); k.tilt = 0.5 * Math.sin(t / 1300); k.hs = null; delete w.blocks[0].poly; } },
  orb: { view: 3.2, setup: () => ({ scene: { kind: 'moon', c0: 0.1 - MOON_IN, r0: 0.1, side: 1, slot: -Math.PI / 2, seed: 4242 } }) },
  ufo: { view: 1.6, setup: () => ({ ufo: { x: 0.8, y: 0.55, turns: 0, t: 0 } }) },
  // the printer prints a few passes, then starts again
  printer: {
    view: 4.2, origin: [1.4, -0.25], setup: () => ({ scene: { kind: 'printer', passes: 8, hp: 60, dir: 1, passT: 0 } }),
    tick: (w, t) => { const n = Math.floor(t / (PR_PASS_TIME * 1000)), p = w.scene; p.passT = (t / (PR_PASS_TIME * 1000)) % 1; p.dir = n % 2 ? -1 : 1; p.passes = 6 + n % 14; p.hp = 60 + 4 * (n % 14); },
  },
  flamingo: {
    view: 1.25, setup: () => ({ fever: { ledges: [{ y: 1.17, c0: 0, c1: 0, grow: 1 }] },
      flamingos: [{ id: 7, li: 0, x: 0.55, dir: 1, hp: 50, maxHp: 50, ate: 0, peck: 0, gulp: 0, hurt: 0 }] }),
    tick: (w, t) => { const ph = (t / 1000) % 3; w.flamingos[0].peck = ph < 0.6 ? 0.6 - ph : 0; },   // pecks every 3 seconds
  },
};
function drawHelpIcons(time) {
  const keep = { S, ctx, scale, dpr, cellMap, moonEntry, moonBoom, printerEntry, printerBoom, printerLeave, shx, shy };
  try {
    for (const c of document.querySelectorAll('#help canvas[data-icon]')) {
      const def = HELP_ICONS[c.dataset.icon]; if (!def) continue;
      const css = c.clientWidth, d = window.devicePixelRatio || 1;
      if (!css) continue;
      if (c.width !== Math.round(css * d)) c.width = c.height = Math.round(css * d);
      def.w ||= { level: 20, blocks: [], items: [], robots: [], flamingos: [], eggs: [], stats: {}, power: {}, ...def.setup() };
      if (def.tick) def.tick(def.w, time);
      S = def.w; ctx = c.getContext('2d'); dpr = d; scale = css / def.view; moonEntry = moonBoom = printerEntry = printerBoom = printerLeave = null;
      const [ox, oy] = def.origin || [0, 0]; shx = -ox * scale * dpr; shy = -oy * scale * dpr;
      rebuildMap();
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale, shx, shy);
      const g = ctx.createLinearGradient(0, oy, 0, oy + def.view);
      g.addColorStop(0, '#2a1052'); g.addColorStop(1, '#1a0d33');
      ctx.fillStyle = g; ctx.fillRect(ox, oy, def.view, def.view);
      for (const b of S.blocks) drawBlock(b, time);
      for (const it of S.items) drawItem(it, time);
      drawChain(time);
      drawMoon(time);
      drawPrinter(time, true);
      if (S.ufo) { drawBeam(S.ufo, time); drawUfo(S.ufo, time); }
      drawLedges(time);
      for (const f of S.flamingos) drawFlamingo(f, time);
    }
  } finally {
    ({ S, ctx, scale, dpr, cellMap, moonEntry, moonBoom, printerEntry, printerBoom, printerLeave, shx, shy } = keep);
  }
}

// ---------- main loop ----------
let last = performance.now();
function frame(t) {
  const js0 = perf.on ? performance.now() : 0; let simMs = 0;
  let dt = Math.min(0.05, (t - last) / 1000); last = t;
  if (document.hidden) dt = 0;
  if (!paused && mode === 'run') {
    realTime += dt;
    // after 10s start speeding up slowly: 1.5x at 15s, 2x at 20s, capped at 2.5x
    const auto = Math.min(2.5, 1 + Math.max(0, realTime - 10) / 10);
    const tail = Math.min(TAIL_MAX, 1 + tailT * 2);   // ramps in over a second of game time
    const mult = Math.min(4, auto * (fast ? 2 : 1)) * tail;
    if (Math.abs(mult - speedMult) > 0.05) { speedMult = mult; updateHud(); }
    acc += dt * mult;
    let n = 0; const s0 = perf.on ? performance.now() : 0;
    while (acc >= TICK && n < 120 && mode === 'run') { tick(TICK); acc -= TICK; n++; }
    if (perf.on) simMs = performance.now() - s0;
    if (n >= 120) acc = 0;
  }
  if (!paused && S.chain && S.chain.grow < 9) S.chain.grow += dt * 3.5;   // strands reach out
  if (!paused && mode !== 'over' && S.stats) S.stats.time = (S.stats.time || 0) + dt;
  if (!paused) {
    for (const b of S.blocks) { if (b.flash > 0) b.flash -= dt; if (b.squash > 0) b.squash -= dt; }
    beams = beams.filter(b => (b.t -= dt) > 0);
    floats = floats.filter(f => (f.t += dt) < f.life);
    flashes = flashes.filter(f => (f.t -= dt) > 0);
    parts = parts.filter(p => {
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.spark) { p.vx *= 0.96; p.vy = p.vy * 0.96 + 2.2 * dt; }
      else if (p.conf) { p.vy = Math.min(p.vy + 3 * dt, 3); p.rot += p.vr * dt; p.vx *= 0.99; } else p.vy += 6 * dt;
      return (p.t -= dt) > 0;
    });
    if (banner && (banner.t += dt) > banner.life) banner = null;
    rockets = rockets.filter(k => {
      k.trail.push(k.x, k.y); if (k.trail.length > 16) k.trail.splice(0, 2);
      k.x += k.vx * dt; k.y += k.vy * dt; k.vy += 2 * dt;
      if ((k.fuse -= dt) <= 0 || k.y < 0.3) { explodeRocket(k); return false; }
      return true;
    });
    if (shake > 0) shake -= dt;
    if (mode !== 'run') updateUfo(dt);
    abducted = abducted.filter(a => {
      if ((a.t -= dt) > 0) return true;
      const u = S.ufo;   // gulp
      if (u) { u.gulp = 0.22; u.eaten = (u.eaten || 0) + 1; Sound.play('abduct'); st('stolen'); burst(u.x, u.y + 0.1, '#9dff7a', 5); }
      return false;
    });
    if (S.ufo && S.ufo.gulp > 0) S.ufo.gulp -= dt;
    updateFlamingos(dt);
    updateCat(dt);
    updatePenguins(dt);
    updateBean(dt);
    updateMoon(dt);
    updatePrinter(dt);
    updateIce(dt);
    for (const it of S.items) if (it.born != null && it.born < 1) it.born = Math.min(1, it.born + dt * 3);
    winks = winks.filter(w => {
      const before = w.t; w.t -= dt;
      if (before > 0.25 && w.t <= 0.25) burst(w.x, w.y, w.into ? '#ff9a3d' : '#5fd4ff', 12);
      return w.t > 0;
    });
  }
  Sound.setHum(!paused && mode === 'run' && ufoActive());
  updateStatus();
  updateLifeChip();
  checkTips(Math.min(0.05, dt || 0.016));
  draw(t);
  if ($('help').classList.contains('show')) drawHelpIcons(t);
  if (perf.on) perfFrame(t, simMs, performance.now() - js0);
  requestAnimationFrame(frame);
}

if (!load()) newGame();
// testing: add ?moon, ?beanstalk, ?fever, ?printer or ?ice to the address to start that scene straight away,
// or ?spore, ?penguins or ?cat for those. Only these fixed names are recognised; nothing from the address is shown.
{
  const want = k => new RegExp('[?&]' + k + '(?:[=&]|$)').test(location.search);
  if (mode === 'aim') {
    for (const k of ['moon', 'beanstalk', 'fever', 'printer', 'ice']) if (want(k) && !S.scene && !S.fever) { rebuildMap(); startScene(k); save(); }
    if (want('spore') && S.blocks.length && !S.blocks.some(b => b.spore) && !S.chain) { const b = S.blocks[0]; delete b.bomb; delete b.bv; delete b.robot; delete b.cat; delete b.penguin; delete b.seed; b.shape = 'sq'; delete b.o; delete b.poly; b.spore = true; save(); }
    if (want('penguins') && !S.peng && !S.cat) { spawnPenguins({ c: 3, r: 2 }); save(); }
    if (want('cat') && !S.cat && !S.peng) { spawnCat({ c: 3, r: 2 }); save(); }
  }
}
rebuildMap();
resize();
updateHud();
// ---------- first-time tips ----------
// A small bubble that points at something the first time it matters: how to aim, each special on the
// board, each power-up, the buttons and the scenes. Each tip shows once (remembered on the device),
// at most one per turn, never over a banner or a card, and never stops play: a tap anywhere closes it.
// "More in How to play" opens the matching help entry (help: the icon name of that entry).
const TIP_KEY = 'bounceblocks.tips.v1';
const tipsSeen = (() => {
  try { const a = JSON.parse(localStorage.getItem(TIP_KEY)); if (Array.isArray(a)) return new Set(a.filter(x => typeof x === 'string')); } catch (e) {}
  return new Set();
})();
function saveTips() { try { localStorage.setItem(TIP_KEY, JSON.stringify([...tipsSeen])); } catch (e) {} }
// what a tip can point at: a spot on the board, or something in the page
const atBoard = (x, y) => ({ x, y });
const atEl = el => el && el.offsetParent !== null ? { el } : null;
const atItem = kinds => { const it = S.items.find(i => !i.used && kinds.includes(i.kind)); return it ? atBoard(it.c + 0.5, it.r + 0.5) : null; };
const atBlock = test => { const b = S.blocks.find(test); return b ? atBoard(b.c + 0.5, b.r + 0.5) : null; };
const atChip = k => atEl(document.querySelector('#chips .chip.' + k));
const shots = () => (S.stats && S.stats.shots) || 0;
// in order of importance; run: shown while the balls are flying rather than while aiming
const TIPS = [
  { id: 'aim', basic: true, help: 'basics', text: 'Drag anywhere to aim, let go to fire. Each hit takes 1 off a block\'s number.',
    when: () => shots() === 0 && atBlock(() => true) },
  { id: 'orb', help: 'orb', text: 'Doom Orb! Hit its glowing slot. Every ball that goes in fills its belt with fire; fill it to blow the orb up.',
    when: () => { const m = moon(); if (!m || m.dying) return null; const [cx, cy] = moonCentre(m); return atBoard(cx + Math.cos(m.slot) * MOON_R, cy + Math.sin(m.slot) * MOON_R); } },
  { id: 'freezeDanger', help: 'freeze', text: 'Blocks are about to reach the bottom. Now is a good time to tap {snow} Freeze.',
    when: () => S.freezes > 0 && S.blocks.some(b => b.r >= ROWS - 1 && !b.ice) && atEl($('frzBtn')) },
  { id: 'danger', basic: true, help: 'basics', text: 'If a block reaches the bottom, the game ends.',
    when: () => atBlock(b => b.r >= ROWS - 2 && !b.ice) },
  { id: 'ufo', help: 'ufo', text: 'A UFO beams up your balls. Set off a bomb near it to shoot it down and get them back.', when: () => S.ufo && !S.ufo.leaving && atChip('ufo') },
  { id: 'fever', help: 'flamingo', text: 'Flamingos eat balls that hit their heads. Hit their bodies to chase them off.', when: () => S.fever && atChip('fever') },
  { id: 'printer', help: 'printer', text: '3D printer! Each pass of the head makes its block bigger. Hit it down to 0 before the print is done.',
    when: () => printing() && !printerEntry && atBoard((PR_C0 + PR_C1) / 2, printTop(printing())) },
  { id: 'ice', help: 'ice', text: 'Ice cubes slide about as they melt and pile up at the bottom. Clear them all before the time runs out for a bonus.',
    when: () => iceScene() && atBlock(b => b.ice) },
  { id: 'bean', help: 'bean', text: 'A block hides a magic bean. Break it to grow a beanstalk, then clear its leaves for a golden egg.', when: () => S.scene && S.scene.kind === 'beanstalk' && atChip('bean') },
  { id: 'colony', help: 'chain', text: 'Spore colony: hit any linked block and goo hits all of them. Wipe them all out for a chain reaction.',
    when: () => S.chain && (() => { const b = colonyMembers()[0]; return b ? atBoard(b.c + 0.5, b.r + 0.5) : null; })() },
  { id: 'catOut', help: 'cat', text: 'The cat pounces on returning balls. Hit its wool pile on the way down for a Double barrel.', when: () => S.cat && !S.cat.leave && atChip('cat') },
  { id: 'pengOut', help: 'penguin', text: 'Penguins catch returning balls to build an igloo. Hit the finished igloo three times for a Double barrel.', when: () => S.peng && !S.peng.leave && atChip('peng') },
  { id: 'cannon', basic: true, help: 'basics', text: 'Your cannon moves to where the first ball landed.',
    when: () => shots() >= 1 && atBoard(S.launchX, FLOOR - 0.35) },
  { id: 'hole', help: 'hole', text: 'Black hole: swallows any ball that touches it, for the rest of the turn.', when: () => atItem(['hole']) },
  { id: 'double', help: 'double', text: 'Doubler: doubles the blocks around it. Best avoided!', when: () => atItem(['double']) },
  { id: 'portal', help: 'portal', text: 'Portals: balls go in one colour and come out of the other.', when: () => atItem(['portalIn', 'portalOut']) },
  { id: 'zap', help: 'zap', text: 'Lightning: every time a ball passes, it hits each block along its line.', when: () => atItem(['zapH', 'zapV', 'zapX']) },
  { id: 'plus', help: 'plus', text: '+1 ball: hit it for an extra ball from next turn.', when: () => atItem(['plus']) },
  { id: 'fire', help: 'fire', text: 'Fireball: a ball that touches it does double damage.', when: () => atItem(['fire']) },
  { id: 'life', help: 'life', text: 'Extra life: a ball that touches it bounces off the floor 2 more times.', when: () => atItem(['life']) },
  { id: 'split', help: 'split', text: 'Splitter: splits the ball in two for this turn.', when: () => atItem(['split']) },
  { id: 'scatter', help: 'scatter', text: 'Scatter: sends the ball off in a random direction.', when: () => atItem(['scatter']) },
  { id: 'halve', help: 'halve', text: 'Halver: halves the blocks around it.', when: () => atItem(['halve']) },
  { id: 'freezeItem', help: 'freeze', text: 'Freeze: hit it to store a freeze you can use when things get tight.', when: () => atItem(['freeze']) },
  { id: 'pickup', help: 'rocket', text: 'A power-up! Hit it with a ball to collect it.', when: () => atItem(['rocketPU', 'missilePU', 'steerPU']) },
  { id: 'shapes', help: 'basics', text: 'Hexagons and octagons have slanted sides that send balls off at set angles. Use them to bank shots into hard-to-reach places.',
    when: () => atBlock(b => b.shape === 'hex' || b.shape === 'oct') },
  { id: 'bridge', help: 'bridge', text: 'Bridge: balls pass underneath it. Only hits on its two ends count, so come at it from the side.',
    when: () => { const b = S.blocks.find(b => b.bridge); return b ? atBoard(b.c + 1, b.r + 0.5) : null; } },
  { id: 'bomb', help: 'bomb', text: 'Bomb block: blasts the blocks around it when destroyed.', when: () => atBlock(b => b.bomb) },
  { id: 'robot', help: 'robot', text: 'Robot block: break it and a robot stomps on blocks for you.', when: () => atBlock(b => b.robot) },
  { id: 'spore', help: 'chain', text: 'Spore block: hit it and goo links it to four other blocks.', when: () => atBlock(b => b.spore === true) },
  { id: 'catBlock', help: 'cat', text: 'Cat block: break it and a cat comes to play with your returning balls.', when: () => atBlock(b => b.cat) },
  { id: 'pengBlock', help: 'penguin', text: 'Penguin block: break it and penguins come to build an igloo.', when: () => atBlock(b => b.penguin) },
  { id: 'rocket', help: 'rocket', text: 'Rocket balls: for your next 3 shots, 1 ball in 20 hits much harder.', when: () => S.power && S.power.rocket > 0 && atChip('rocket') },
  { id: 'missile', help: 'missile', text: 'Guided missiles: for your next 3 shots, 1 ball in 30 hunts down a block.', when: () => S.power && S.power.missile > 0 && atChip('missile') },
  { id: 'steer', help: 'steer', text: 'Steers stored. Tap {steer} Steer before a shot, then drag while the balls are coming out to steer the rest.', when: () => S.power && S.power.steer > 0 && atEl($('strBtn')) },
  { id: 'dbl', basic: true, help: 'basics', text: 'You have a Double barrel! Tap {dbl} before a shot to fire two streams at once.', when: () => S.barrels > 0 && atEl($('dblBtn')) },
  { id: 'freezeStored', help: 'freeze', text: 'Freeze stored. Tap it before a shot: after that shot nothing moves down.', when: () => S.freezes > 0 && atEl($('frzBtn')) },
  { id: 'chips', basic: true, help: 'basics', text: 'Tap a chip to see what it means.', when: () => atEl($('chips').firstElementChild) },
  { id: 'undo', basic: true, help: 'basics', text: 'Bad shot? Undo takes back your last shot (just the one).', when: () => shots() >= 2 && undoSnap && atEl($('undoBtn')) },
  { id: 'rescue', help: 'basics', text: `With more than ${RESCUE_MIN} Double barrels, you can spend ${RESCUE_COST} to clear the blocks if they reach the bottom.`, when: () => S.barrels > RESCUE_MIN && atEl($('dblBtn')) },
  { id: 'endTurn', basic: true, run: true, text: 'Taking a while? Tap End turn to bring all the balls back.', when: () => realTime > 8 && queue === 0 && atEl($('recallBtn')) },
  { id: 'speedUp', basic: true, run: true, text: 'Long turns speed up on their own. Tap Fast to double the speed.', when: () => speedMult > 1.05 && !fast && atEl($('fastBtn')) },
];
let tipShown = null, tipTimer = 0, tipCheck = 0, tipTurn = null;
function checkTips(dt) {
  if ((tipCheck -= dt) > 0) return;
  tipCheck = 0.4;
  if (tipShown) { placeTip(); return; }
  if (!S || paused || mode === 'over' || banner || moonEntry || document.querySelector('.overlay.show')) return;
  const turn = shots() + (mode === 'run' ? 0.5 : 0);   // one tip while aiming, one while the balls fly
  if (turn === tipTurn) return;
  for (const t of TIPS) {
    if (tipsSeen.has(t.id) || !!t.run !== (mode === 'run')) continue;
    const at = t.when(); if (!at) continue;
    tipsSeen.add(t.id); saveTips(); tipTurn = turn;
    showTip(t, at);
    return;
  }
}
function showTip(t, at) {
  const el = $('tip');
  $('tipText').innerHTML = t.text.replace(/\{(\w+)\}/g, (_, n) => iconSVG(n));
  $('tipMore').style.display = t.help && !t.run ? '' : 'none';
  $('tipMore').dataset.help = t.help || '';
  tipShown = { t, at };
  placeTip();
  el.classList.add('show');
  clearTimeout(tipTimer);
  tipTimer = setTimeout(hideTip, Math.min(9000, 4000 + t.text.length * 40));
}
function hideTip() { clearTimeout(tipTimer); tipShown = null; $('tip').classList.remove('show'); }
// above the thing if it is in the lower half of the screen, otherwise below it, with the arrow on it
function placeTip() {
  if (!tipShown) return;
  const { t, at } = tipShown, el = $('tip'), arrow = $('tipArrow');
  // the thing it points at has gone (a button hidden, the turn over): close it
  if ((at.el && at.el.offsetParent === null) || (t.run && mode !== 'run')) { hideTip(); return; }
  let x, top, bottom;
  if (at.el) { const r = at.el.getBoundingClientRect(); x = r.left + r.width / 2; top = r.top; bottom = r.bottom; }
  else { const r = cv.getBoundingClientRect(); x = r.left + at.x * scale; top = bottom = r.top + at.y * scale; top -= 0.35 * scale; bottom += 0.35 * scale; }
  const vw = window.innerWidth, vh = window.innerHeight, w = el.offsetWidth, h = el.offsetHeight;
  const above = (top + bottom) / 2 > vh * 0.5;
  const left = Math.max(8, Math.min(vw - w - 8, x - w / 2));
  el.style.left = left + 'px';
  el.style.top = (above ? Math.max(8, top - h - 12) : Math.min(vh - h - 8, bottom + 12)) + 'px';
  arrow.style.left = Math.max(12, Math.min(w - 26, x - left - 7)) + 'px';
  arrow.className = above ? 'down' : 'up';
}
// opens How to play on the tab and entry the tip is about
function openHelpAt(icon) {
  show('help');
  const c = icon !== 'basics' && document.querySelector(`#help canvas[data-icon="${icon}"]`);
  const tab = c ? c.closest('.panel').dataset.panel : 'basics';
  document.querySelector(`#help .tabs button[data-tab="${tab}"]`).click();
  const d = c && c.closest('details'); if (d) d.open = true;
  if (c) setTimeout(() => c.scrollIntoView({ block: 'center' }), 50);
}
document.addEventListener('pointerdown', e => { if (tipShown && !e.target.closest('#tipMore')) hideTip(); }, true);
$('tipMore').onclick = () => { const h = $('tipMore').dataset.help; hideTip(); openHelpAt(h); };
window.addEventListener('resize', () => setTimeout(placeTip, 450));
// someone who has already played a few games knows the basics
if (loadAllTime().games >= 3) { for (const t of TIPS) if (t.basic) tipsSeen.add(t.id); saveTips(); }
$('tipsBtn').onclick = () => { tipsSeen.clear(); saveTips(); tipTurn = null; $('tipsBtn').textContent = 'Tips will show again'; };

if (mode === 'over') showOver();
// On load, ask about sound: phones only let audio start from a tap, so the answer doubles as
// that tap. On a first visit, how to play follows.
// Installed to the home screen? Browsers say so through the display mode (and iOS through
// navigator.standalone). If not, the welcome card suggests installing: Android/desktop Chrome
// can show its own install prompt, iOS needs Share → Add to Home Screen.
const installed = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
let installPrompt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; installTip(); });
addEventListener('appinstalled', () => { installPrompt = null; installTip(); });
function installTip() {
  const el = $('installTip');
  if (installed() || localStorage.getItem('bounceblocks.noInstallTip')) { el.innerHTML = ''; return; }
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const msg = installPrompt ? '<button id="installBtn">' + iconSVG('install') + ' Install the app</button>'
    : ios ? 'To install: tap <b>Share</b> <span class="share">' + iconSVG('share') + '</span> then <b>Add to Home Screen</b>.'
    : 'Install it from your browser\'s menu to play full screen and offline.';
  el.innerHTML = `<span>${msg}</span><button class="x" id="installX" aria-label="Don't show again">${iconSVG('close')}</button>`;
  if ($('installBtn')) $('installBtn').onclick = async () => { installPrompt.prompt(); try { await installPrompt.userChoice; } catch (e) {} installPrompt = null; installTip(); };
  $('installX').onclick = () => { localStorage.setItem('bounceblocks.noInstallTip', '1'); installTip(); };
}
function askSound() {
  $('welcomeBest').textContent = Math.max(best, ...loadHistory().map(g => g.level));
  $('welcomeNow').textContent = S && S.level > 1 && mode !== 'over' ? `Game in progress: level ${S.level}` : '';
  const recent = historyList(5);
  $('welcomeRecent').innerHTML = recent && '<small class="recentHead">Recent games</small>' + recent;
  installTip();
  $('soundOnBtn').classList.toggle('primary', Sound.on);
  $('soundOffBtn').classList.toggle('primary', !Sound.on);
  show('soundAsk');
}
function soundChosen(v) {
  Sound.set(v); soundLabel(); hide('soundAsk');
  if (!localStorage.getItem('bounceblocks.seenHelp')) { show('help'); localStorage.setItem('bounceblocks.seenHelp', '1'); }
}
$('soundOnBtn').onclick = () => soundChosen(true);
$('soundOffBtn').onclick = () => soundChosen(false);
askSound();
// back from the background with sound on but the audio didn't come back: ask again
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  setTimeout(() => { if (!document.hidden && Sound.on && !Sound.running && !$('soundAsk').classList.contains('show')) askSound(); }, 600);
});
// the performance panel: #perf on the address, or 5 quick taps on Level (for the home-screen app,
// which has no address bar)
if (location.hash === '#perf') perfShow(true);
{
  let taps = [];
  $('level').parentElement.addEventListener('click', () => {
    const n = performance.now(); taps = taps.filter(x => n - x < 2000); taps.push(n);
    if (taps.length >= 5) { taps = []; perfShow(!perf.on); }
  });
}
requestAnimationFrame(frame);

// offline support (kept here rather than in an inline script, so the page's security policy can refuse inline scripts)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
