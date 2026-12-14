// Performance check: plays set situations in headless Chromium and prints where each frame's time goes.
//   node tools/perf-check.js                 all cases
//   node tools/perf-check.js lightning moon  only cases whose names contain these words
//   node tools/perf-check.js --profile big   also record a JavaScript CPU profile per case: prints the
//                                            slowest functions and saves tools/profiles/<case>.cpuprofile,
//                                            which Chrome DevTools (Performance tab, Load profile) opens
//   node tools/perf-check.js --layers big    also replays each case with one drawing layer hidden at a time,
//                                            to show how much raster time each layer costs (slow: 10 runs a case)
// Needs Playwright. Uses the game's own #perf timers (see "performance panel" in site/game.js).
//
// Headless Chromium draws without a graphics chip, so "raster" (turning the frame's drawing into
// pixels) is far slower here than on a phone, glow and see-through layers most of all. Compare runs
// before and after a change; don't read the figures as phone timings.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const URL = 'file://' + path.resolve(__dirname, '../site/index.html');

const args = process.argv.slice(2), PROFILE = args.includes('--profile'), LAYERS = args.includes('--layers'), only = args.filter(a => !a.startsWith('--'));

// each case sets up the board in the page (S is the game state) and says how to fire
const CASES = {
  'aiming, nothing moving': { setup: () => {}, fire: null },
  'stream of 100 balls': { setup: () => { S.balls = 100; } },
  'stream of 750 balls': { setup: () => { S.balls = 750; S.level = 612; } },
  'lightning, 750 balls': { setup: () => {
    S.balls = 750; S.level = 612; S.items = [];
    for (const [c, r, kind] of [[1, 4, 'zapH'], [3, 6, 'zapX'], [5, 3, 'zapV'], [2, 8, 'zapV']]) S.items.push({ id: S.nextId++, c, r, kind });
  } },
  'bombs and sparks': { setup: () => {
    S.balls = 200; S.level = 40; S.blocks = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 7; c++) S.blocks.push({ id: S.nextId++, c, r, hp: 3, shape: 'sq', bomb: 40, bv: 2 });
  } },
  'ufo': { setup: () => { S.balls = 200; S.level = 30; const keep = Math.random; Math.random = () => 0.01; try { maybeSpawnUfo(); } finally { Math.random = keep; } } },
  'scene: fever': { setup: () => { S.balls = 200; startScene('fever'); } },
  'scene: beanstalk': { setup: () => { S.balls = 200; startScene('beanstalk'); } },
  'scene: moon': { setup: () => { S.balls = 200; startScene('moon'); } },
  'scene: printer': { setup: () => { S.balls = 200; startScene('printer'); } },
  'scene: ice': { setup: () => { S.balls = 200; startScene('ice'); } },
};

async function runCase(browser, name, c, hide = null) {
  const doProfile = PROFILE && !hide;
  const page = await browser.newPage({ viewport: { width: 400, height: 760 }, deviceScaleFactor: 2 });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.clear(); localStorage.setItem('bounceblocks.seenHelp', '1');
    let t = 4242;   // a fixed Math.random, so each run plays the same game
    Math.random = () => { t = (t + 0x6D2B79F5) >>> 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
    window.requestAnimationFrame = () => 0;   // the script drives frames itself
  });
  await page.goto(URL);
  let cdp;
  if (doProfile) { cdp = await page.context().newCDPSession(page); await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); }
  await page.evaluate(`(${c.setup})(); rebuildMap();`);
  if (doProfile) await cdp.send('Profiler.start');
  const out = await page.evaluate(({ fire, hide }) => {
    for (const el of document.querySelectorAll('.overlay.show')) el.classList.remove('show');
    const canvas = document.getElementById('c'), cx = canvas.getContext('2d');
    let t = 1000; last = t;
    // 2s for scenes to arrive (the moon and printer hold the shot until then), each frame turned into pixels
    for (let k = 0; k < 120; k++) { t += 1000 / 60; frame(t); cx.getImageData(0, 0, 1, 1); }
    let sim = 0, js = 0, raster = 0, worst = 0, n = 0;
    window.perfFrame = (tt, simMs, jsMs) => { sim += simMs; js += jsMs; };
    perf.on = true; perf.acc = {}; if (hide) perf.off.add(hide);
    if (fire) { const a = -Math.PI / 2 + fire; window.fire(Math.cos(a), Math.sin(a)); }
    for (let k = 0; k < 300; k++) {
      t += 1000 / 60;
      const s = performance.now();
      frame(t);
      const r0 = performance.now(); cx.getImageData(0, 0, 1, 1); const r1 = performance.now();   // forces the frame into pixels
      raster += r1 - r0; worst = Math.max(worst, r1 - s); n++;
    }
    perf.on = false;
    const layers = Object.entries(perf.acc).map(([l, ms]) => [l, ms / n]).sort((a, b) => b[1] - a[1]);
    return { sim: sim / n, draw: layers.reduce((a, [, ms]) => a + ms, 0), js: js / n, raster: raster / n, worst, layers, balls: balls.length, mode };
  }, { fire: c.fire === null ? null : (c.fire ?? 0.3), hide });
  out.errors = errors;
  if (doProfile) {
    const { profile } = await cdp.send('Profiler.stop');
    const dir = path.join(__dirname, 'profiles'); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') + '.cpuprofile');
    fs.writeFileSync(file, JSON.stringify(profile));
    // self time per function: samples landing in it, times the gap between samples
    const self = new Map(), byId = new Map(profile.nodes.map(nd => [nd.id, nd]));
    const dts = profile.timeDeltas || [];
    profile.samples.forEach((id, i) => {
      const f = byId.get(id).callFrame, key = (f.functionName || '(anonymous)') + (f.url.endsWith('game.js') ? ` game.js:${f.lineNumber + 1}` : f.url ? '' : ' (browser)');
      self.set(key, (self.get(key) || 0) + (dts[i + 1] || 0) / 1000);
    });
    out.top = [...self].filter(([k]) => !/^\((idle|program|garbage collector)\)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 8);
    out.profileFile = path.relative(process.cwd(), file);
  }
  await page.close();
  return out;
}

(async () => {
  const browser = await chromium.launch();
  const names = Object.keys(CASES).filter(n => !only.length || only.some(w => n.includes(w)));
  const f = x => x.toFixed(2).padStart(7);
  console.log('ms a frame, average over 300 frames (5s of play)\n');
  console.log('case'.padEnd(26) + 'physics'.padStart(8) + 'drawing'.padStart(8) + ' other'.padStart(8) + 'raster'.padStart(8) + ' total'.padStart(8) + '  worst  busiest layers');
  for (const name of names) {
    const r = await runCase(browser, name, CASES[name]);
    const other = Math.max(0, r.js - r.sim - r.draw);
    console.log(name.padEnd(26) + f(r.sim) + ' ' + f(r.draw) + ' ' + f(other) + ' ' + f(r.raster) + ' ' + f(r.js + r.raster) + ' ' + f(r.worst) + '  ' +
      r.layers.slice(0, 3).map(([l, ms]) => `${l} ${ms.toFixed(2)}`).join(', ') + (r.errors.length ? '  ERRORS: ' + r.errors.join(' | ') : ''));
    if (r.top) {
      for (const [k, ms] of r.top) console.log('      ' + (ms / 300).toFixed(3).padStart(7) + ' ms/frame  ' + k);
      console.log('      profile saved to ' + r.profileFile);
    }
    if (LAYERS) {
      const saved = [];
      for (const l of ['scenes', 'lightning', 'blocks', 'items', 'effects', 'particles', 'balls', 'launcher', 'overlay']) {
        const h = await runCase(browser, name, CASES[name], l);
        saved.push([l, r.raster - h.raster]);
      }
      console.log('      raster each layer costs: ' + saved.sort((a, b) => b[1] - a[1]).map(([l, ms]) => `${l} ${ms.toFixed(2)}`).join(', '));
    }
  }
  await browser.close();
})();
