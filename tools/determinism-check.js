// Determinism check for issue 1: runs the real game in headless Chromium with a seeded Math.random
// and a hand-driven frame loop, then compares runs that should match. Needs Playwright: node tools/determinism-check.js
const { chromium } = require('playwright');
const path = require('path');
const URL = 'file://' + path.resolve(__dirname, '../site/index.html');

async function run({ fps = 60, fast = false, stubDraw = true, scene = '', shots = 25, seed = 12345, wait = 0.5 }) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.addInitScript(({ seed }) => {
    localStorage.clear(); localStorage.setItem('bounceblocks.seenHelp', '1');
    let t = seed >>> 0;
    Math.random = () => { t = (t + 0x6D2B79F5) >>> 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
    window.requestAnimationFrame = () => 0;
  }, { seed });
  await page.goto(URL);
  const out = await page.evaluate(({ fps, fast: f, stubDraw, shots, wait, scene }) => {
    if (stubDraw) window.draw = () => {};
    if (scene && mode === 'aim') { rebuildMap(); startScene(scene); save(); }
    fast = f;
    let t = 1000; last = t;
    const step = () => { t += 1000 / fps; frame(t); };
    const angles = [-0.3, 0.4, -0.7, 0.9, 0.1, -1.1, 0.6, -0.2];
    const log = [];
    for (let s = 0; s < shots && mode !== 'over'; s++) {
      for (let k = 0; k < wait * fps; k++) step();
      const a = angles[s % angles.length] - Math.PI / 2;
      fire(Math.cos(a), Math.sin(a));
      let n = 0; while (mode === 'run' && n < fps * 120) { step(); n++; }
      log.push(`${S.level}:${S.balls}:${S.blocks.map(b => b.c + ',' + b.r + ',' + b.hp).join(';')}`);
    }
    return { level: S.level, balls: S.balls, mode, blocks: S.stats.blocks, log };
  }, { fps, fast, stubDraw, shots, wait, scene });
  await browser.close();
  return out;
}
function cmp(name, a, b) {
  let i = a.log.findIndex((x, k) => x !== b.log[k]);
  console.log(name.padEnd(46), i < 0 && a.log.length === b.log.length ? 'SAME' : `DIFFER from shot ${i + 1}`,
    `| L${a.level}/${a.balls}b/${a.blocks}blk vs L${b.level}/${b.balls}b/${b.blocks}blk`);
}
(async () => {
  const base = await run({});
  cmp('plain: 60fps run twice', base, await run({}));
  cmp('plain: 60fps vs 120fps (draw stubbed)', base, await run({ fps: 120 }));
  cmp('plain: normal vs fast (draw stubbed)', base, await run({ fast: true }));
  cmp('plain: 60 vs 120fps (draw running)', await run({ stubDraw: false }), await run({ fps: 120, stubDraw: false }));
  cmp('plain: wait 0.5s vs 2s between shots', base, await run({ wait: 2 }));
  for (const q of ['fever', 'beanstalk', 'moon', 'ice']) {
    const a = await run({ scene: q, shots: 12 });
    cmp(q + ': 60fps run twice', a, await run({ scene: q, shots: 12 }));
    cmp(q + ': 60fps vs 120fps', a, await run({ scene: q, shots: 12, fps: 120 }));
    cmp(q + ': normal vs fast', a, await run({ scene: q, shots: 12, fast: true }));
    cmp(q + ': wait 0.5s vs 2s', a, await run({ scene: q, shots: 12, wait: 2 }));
  }
})();
