// Bounce Blocks icon set: drawn for this game, so it looks the same on every device and every
// picture of the game only contains our own artwork (no system emoji).
// Each icon is a list of layers on a 24 x 24 grid: { d: SVG path, f: fill, s: stroke, w: stroke width,
// rule: 'evenodd' }. 'currentColor' takes the colour of the text around it (or the colour passed in on
// the canvas). The same data is drawn on the canvas (drawIcon) and in the page as inline SVG (iconSVG).
'use strict';
const ICONS = (() => {
  const n = v => +v.toFixed(2);
  const circ = (cx, cy, r) => `M${n(cx - r)} ${n(cy)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;
  const ell = (cx, cy, rx, ry) => `M${n(cx - rx)} ${n(cy)}a${n(rx)} ${n(ry)} 0 1 0 ${n(2 * rx)} 0a${n(rx)} ${n(ry)} 0 1 0 ${n(-2 * rx)} 0Z`;
  const rrect = (x, y, w, h, r) => `M${n(x + r)} ${n(y)}h${n(w - 2 * r)}a${n(r)} ${n(r)} 0 0 1 ${n(r)} ${n(r)}v${n(h - 2 * r)}a${n(r)} ${n(r)} 0 0 1 ${n(-r)} ${n(r)}h${n(-(w - 2 * r))}a${n(r)} ${n(r)} 0 0 1 ${n(-r)} ${n(-r)}v${n(-(h - 2 * r))}a${n(r)} ${n(r)} 0 0 1 ${n(r)} ${n(-r)}Z`;
  const star = (cx, cy, R, r) => {
    let d = '';
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r : R;
      d += (k ? 'L' : 'M') + n(cx + Math.cos(a) * rr) + ' ' + n(cy + Math.sin(a) * rr);
    }
    return d + 'Z';
  };
  // a slice of a ring, from angle a0 to a1 (degrees, clockwise from 3 o'clock)
  const sector = (cx, cy, r0, r1, a0, a1) => {
    const p = (r, a) => n(cx + Math.cos(a * Math.PI / 180) * r) + ' ' + n(cy + Math.sin(a * Math.PI / 180) * r);
    return `M${p(r1, a0)}A${r1} ${r1} 0 0 1 ${p(r1, a1)}L${p(r0, a1)}A${r0} ${r0} 0 0 0 ${p(r0, a0)}Z`;
  };
  const snow = (() => {
    let d = '';
    for (let k = 0; k < 6; k++) {
      const a = k * Math.PI / 3 - Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
      const at = (r, da) => n(12 + Math.cos(a + da) * r) + ' ' + n(12 + Math.sin(a + da) * r);
      d += `M12 12L${n(12 + c * 9.5)} ${n(12 + s * 9.5)}`;
      const bx = 12 + c * 5.6, by = 12 + s * 5.6;
      d += `M${at(5.6, 0)}L${n(bx + Math.cos(a + 0.8) * 3.2)} ${n(by + Math.sin(a + 0.8) * 3.2)}M${at(5.6, 0)}L${n(bx + Math.cos(a - 0.8) * 3.2)} ${n(by + Math.sin(a - 0.8) * 3.2)}`;
    }
    return d;
  })();
  const C = 'currentColor';
  return {
    // ---- symbols, in the colour of the text around them ----
    dbl:   [{ d: 'M2.5 11L7 3L11.5 11H8.7V21H5.3V11ZM12.5 11L17 3L21.5 11H18.7V21H15.3V11Z', f: C }],
    undo:  [{ d: 'M8 9H14.5a5.5 5.5 0 0 1 0 11H9', s: C, w: 2.8 }, { d: 'M2.5 9L9 3.5V14.5Z', f: C }],
    end:   [{ d: 'M12 3V15.5M6.5 10.5L12 16.5L17.5 10.5M4.5 21H19.5', s: C, w: 2.8 }],
    pause: [{ d: rrect(5.5, 4, 4.5, 16, 1) + rrect(14, 4, 4.5, 16, 1), f: C }],
    close: [{ d: 'M6 6L18 18M18 6L6 18', s: C, w: 3 }],
    star:  [{ d: star(12, 12.6, 10.5, 4.4), f: C }],
    arrow: [{ d: 'M3.5 12H19M13 5.5L19.5 12L13 18.5', s: C, w: 2.8 }],
    share: [{ d: 'M8.5 9.5H6v11h12v-11h-2.5M12 2.5v12M8 6.5L12 2.5l4 4', s: C, w: 2 }],
    snow:  [{ d: snow, s: C, w: 1.9 }],
    soundOn:  [{ d: 'M2.5 9h4l5.5-5v16l-5.5-5h-4z', f: C }, { d: 'M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9.2 9.2 0 0 1 0 13', s: C, w: 2.2 }],
    soundOff: [{ d: 'M2.5 9h4l5.5-5v16l-5.5-5h-4z', f: C }, { d: 'M15.5 9l6 6M21.5 9l-6 6', s: C, w: 2.4 }],
    install:  [{ d: rrect(10, 2, 10, 20, 2.2), s: C, w: 2 }, { d: circ(15, 18.6, 1.1), f: C }, { d: 'M1.5 11h9M7 7l4 4-4 4', s: C, w: 2.2 }],
    // ---- round specials on the board ----
    scatter: [{ d: rrect(3.5, 3.5, 17, 17, 4), f: '#fff1f9' },
              { d: circ(8, 8, 1.8) + circ(16, 8, 1.8) + circ(12, 12, 1.8) + circ(8, 16, 1.8) + circ(16, 16, 1.8), f: '#d4207f' }],
    fire:    [{ d: 'M12 2c1 3.6 6.5 5.8 6.5 11.2a6.5 6.5 0 0 1-13 0c0-3.2 1.8-4.9 3.1-6.3.3 2.1 1.2 3.1 2.3 3.6C10 7.6 10.4 4.8 12 2Z', f: '#ff6a1a' },
              { d: 'M12 10.5c.9 2.1 3.6 3.2 3.6 6.1a3.6 3.6 0 0 1-7.2 0c0-2.4 2.5-3.5 3.6-6.1Z', f: '#ffd23f' }],
    life:    [{ d: circ(12, 12, 10) + circ(12, 12, 5), f: '#ff4848', rule: 'evenodd' },
              { d: sector(12, 12, 5, 10, 20, 70) + sector(12, 12, 5, 10, 110, 160) + sector(12, 12, 5, 10, 200, 250) + sector(12, 12, 5, 10, 290, 340), f: '#ffffff' }],
    split:   [{ d: 'M2.5 12H8c3.5 0 5-6 9-6h3.5M8 12c3.5 0 5 6 9 6h3.5', s: '#d6ccff', w: 2.4 },
              { d: 'M17 2.5L21.5 6L17 9.5ZM17 14.5L21.5 18L17 21.5Z', f: '#d6ccff' }],
    freeze:  [{ d: snow, s: '#d8f0ff', w: 1.9 }],
    // ---- power-ups hidden in blocks ----
    rocket:  { rot: 45, scale: 0.84, layers: [
              { d: 'M9.5 17.5h5L12 23Z', f: '#ffb020' },
              { d: 'M7.6 12.5L4.5 17.5V20.5L7.6 18.5ZM16.4 12.5l3.1 5v3l-3.1-2Z', f: '#ff4a4a' },
              { d: 'M12 1.5c3.3 2.5 4.6 6.6 4.6 10.8V18H7.4v-5.7C7.4 8.1 8.7 4 12 1.5Z', f: '#e9eef5' },
              { d: 'M12 1.5c1.5 1.1 2.6 2.7 3.4 4.5H8.6C9.4 4.2 10.5 2.6 12 1.5Z', f: '#ff4a4a' },
              { d: circ(12, 10, 2.1), f: '#3a9cff' }] },
    missile: [{ d: circ(12, 12, 10.5), f: '#ff4a5a' }, { d: circ(12, 12, 7.6), f: '#ffffff' },
              { d: circ(12, 12, 4.7), f: '#ff4a5a' }, { d: circ(12, 12, 1.9), f: '#ffffff' }],
    steer:   [{ d: 'M3.5 17.5h17v3a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5Z', f: '#3a4656' },
              { d: ell(12, 17.5, 8.5, 2.6), f: '#5d6d82' },
              { d: 'M10.9 8h2.2v9.5h-2.2Z', f: '#2a2f38' },
              { d: circ(12, 6.5, 4), f: '#ff3b5c' }, { d: circ(10.7, 5.2, 1.2), f: 'rgba(255,255,255,0.6)' }],
    // ---- special blocks ----
    bomb:    [{ d: circ(10.5, 14, 8), f: '#3a3a4a', s: '#7a7a92', w: 0.9 }, { d: circ(7.8, 11.2, 2.1), f: '#5a5a70' },
              { d: 'M13.8 6.8L17.4 10.4L15.6 12.2L12 8.6Z', f: '#4d4d5e' },
              { d: 'M16.6 7.6c1-2.2 2.6-3.2 4.2-2.7', s: '#d2a868', w: 1.5 }, { d: circ(21, 4.6, 1.8), f: '#ffd23f' }],
    robot:   [{ d: 'M12 7.5V4', s: '#8494a8', w: 1.6 }, { d: circ(12, 3.2, 1.8), f: '#ff4a4a' },
              { d: rrect(1.8, 11, 2.8, 5.5, 1) + rrect(19.4, 11, 2.8, 5.5, 1), f: '#8494a8' },
              { d: rrect(4, 7, 16, 14, 3.5), f: '#bcc8d8' },
              { d: circ(9, 12.8, 2.2) + circ(15, 12.8, 2.2), f: '#25344f' }, { d: circ(9.6, 12.2, 0.7) + circ(15.6, 12.2, 0.7), f: '#9fe8ff' },
              { d: rrect(8.5, 16.6, 7, 2, 1), f: '#25344f' }],
    cat:     [{ d: 'M3.6 10L4.4 2.5L10 7h4l5.6-4.5L20.4 10c1.4 2 1.5 4.6 1 6.5-1 3.8-4.6 6-9.4 6s-8.4-2.2-9.4-6c-.5-1.9-.4-4.5 1-6.5Z', f: '#ffb04f' },
              { d: 'M6 5.3L9 7.6 6.5 9.4ZM18 5.3L15 7.6l2.5 1.8Z', f: '#ff8fa0' },
              { d: ell(8.8, 13.2, 1.4, 1.7) + ell(15.2, 13.2, 1.4, 1.7), f: '#2a1a10' },
              { d: 'M10.8 16.2h2.4L12 17.6Z', f: '#ff6a80' },
              { d: 'M2.5 15.6l4.6.4M2.8 18.6l4.4-1.2M21.5 15.6l-4.6.4M21.2 18.6l-4.4-1.2', s: '#8a5424', w: 0.8 }],
    penguin: [{ d: ell(12, 13, 7.6, 9.4), f: '#36425f', s: '#6a7ca3', w: 0.9 }, { d: ell(12, 15.4, 5, 6.6), f: '#ffffff' },
              { d: ell(12, 9.4, 4.6, 3.6), f: '#ffffff' },
              { d: circ(9.9, 8.9, 1.1) + circ(14.1, 8.9, 1.1), f: '#1c2233' }, { d: 'M10.4 10.8h3.2L12 13Z', f: '#ffa020' },
              { d: ell(8.6, 22.3, 2.4, 1.1) + ell(15.4, 22.3, 2.4, 1.1), f: '#ffa020' }],
    // ---- scenes and hazards ----
    orb:     [{ d: circ(12, 12, 10.5), f: '#8a8392' }, { d: circ(8.5, 7.5, 3), f: 'rgba(255,255,255,0.18)' },
              { d: 'M1.7 10h20.6a10.5 10.5 0 0 1 0 4H1.7a10.5 10.5 0 0 1 0-4Z', f: '#d9a548' },
              { d: circ(7.5, 18, 1.5) + circ(17.5, 6.5, 1.1), f: '#6a6372' },
              { d: circ(15.5, 15.8, 2.8), f: '#ffc040' }, { d: circ(15.5, 15.8, 1.8), f: '#e0202a' },
              { d: 'M4.2 5.6a10 10 0 0 1 4.5-3.2', s: '#ffa030', w: 2.4 }],
    printer: [{ d: rrect(2, 2, 20, 4.5, 1.2), f: '#3a4152' }, { d: rrect(6, 3.2, 12, 2, 0.6), f: '#3dff9a' },
              { d: 'M3 6.5h2.4V20H3ZM18.6 6.5H21V20h-2.4Z', f: '#aab4c4' },
              { d: rrect(6.5, 13, 11, 5.5, 1), f: '#ff7eb6' }, { d: 'M6.5 15.2h11M6.5 16.8h11', s: 'rgba(0,0,0,0.2)', w: 0.6 },
              { d: rrect(2.2, 19, 19.6, 2.6, 0.8), f: '#59606e' },
              { d: rrect(9.5, 8.2, 5, 3.4, 0.8), f: '#4b5366' }, { d: 'M11 11.6h2l-.6 1.4h-.8Z', f: '#e0b04a' }],
    ufo:     [{ d: 'M8 15.5h8l3.5 7H4.5Z', f: 'rgba(127,220,92,0.45)' },
              { d: 'M7 11.5a5 5 0 0 1 10 0Z', f: '#a8ecff' },
              { d: ell(12, 12.8, 10.5, 3.8), f: '#9aa6b8' }, { d: ell(12, 12, 10.5, 1.5), f: '#c4cedc' },
              { d: circ(6, 13.6, 1.1) + circ(12, 14.6, 1.1) + circ(18, 13.6, 1.1), f: '#7fdc5c' }],
    flamingo:[{ d: 'M9.5 18.5V23M11.8 18.5v4.5', s: '#e05a90', w: 1.1 },
              { d: 'M14.6 13.5c2-2.2.8-5-.7-6.6S13 3.3 15.6 2.8', s: '#ff7eb6', w: 2.4 },
              { d: ell(9.8, 15, 6.3, 4), f: '#ff7eb6' }, { d: 'M4.2 14.6L1.2 12.6L3.6 17Z', f: '#ff7eb6' },
              { d: ell(9, 14.5, 3.6, 2.1), f: '#ff5a9a' },
              { d: circ(16, 3.4, 2), f: '#ff7eb6' }, { d: 'M17.6 2.8l3.6 1.6-1.4 2Z', f: '#2a1a20' }, { d: circ(16.4, 2.9, 0.55), f: '#2a1a20' }],
    spore:   [{ d: circ(12, 12, 7.2) + [0, 1, 2, 3, 4, 5, 6, 7].map(k => circ(12 + Math.cos(k * Math.PI / 4) * 7.4, 12 + Math.sin(k * Math.PI / 4) * 7.4, 2)).join(''), f: '#6fcf3a' },
              { d: circ(12.6, 11.4, 3), f: '#2e7a1a' }, { d: circ(8.6, 14.8, 1.2) + circ(15.4, 16, 0.9) + circ(9.6, 8.4, 0.8), f: '#b0f27a' }],
    ice:     { rot: -14, layers: [{ d: rrect(3.5, 3.5, 17, 17, 3.5), f: '#8fd0f2' }, { d: rrect(3.5, 3.5, 17, 17, 3.5), s: '#e8f8ff', w: 1.4 },
              { d: rrect(7.5, 7.5, 9, 9, 2), f: 'rgba(255,255,255,0.35)' }, { d: 'M6.8 10.5l3.7-3.7', s: '#ffffff', w: 1.6 },
              { d: 'M5 18.6h14', s: '#4aa6e0', w: 1.6 }] },
    bean:    [{ d: ell(12, 21.8, 6.5, 1.7), f: '#7a4a2a' }, { d: 'M12 21.5V10.5', s: '#3a9a2a', w: 2.2 },
              { d: 'M12 13.5C11 8.5 7 6.8 2.5 7.2c.5 4.8 4.2 7.4 9.5 6.3Z', f: '#5fcf4f' },
              { d: 'M12 11c.6-4.8 4.2-7.4 9.5-7.3-.4 5.3-4.2 7.9-9.5 7.3Z', f: '#82e46c' }],
  };
})();

// one Path2D per layer, made the first time an icon is drawn
const iconPaths = new Map();
function iconLayers(name) {
  const def = ICONS[name]; if (!def) return null;
  return Array.isArray(def) ? { layers: def } : def;
}
// draw an icon on a canvas, centred on (x, y) in canvas pixels, size px across
function drawIconPx(ctx, name, x, y, size, color) {
  const def = iconLayers(name); if (!def) return;
  let paths = iconPaths.get(name);
  if (!paths) { paths = def.layers.map(l => new Path2D(l.d)); iconPaths.set(name, paths); }
  ctx.save();
  ctx.translate(x, y); ctx.scale(size / 24, size / 24);
  if (def.scale) ctx.scale(def.scale, def.scale);
  if (def.rot) ctx.rotate(def.rot * Math.PI / 180);
  ctx.translate(-12, -12);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  def.layers.forEach((l, i) => {
    const col = v => v === 'currentColor' ? (color || '#fff') : v;
    if (l.f) { ctx.fillStyle = col(l.f); ctx.fill(paths[i], l.rule || 'nonzero'); }
    if (l.s) { ctx.strokeStyle = col(l.s); ctx.lineWidth = l.w || 2; ctx.stroke(paths[i]); }
  });
  ctx.restore();
}
// the same icon as inline SVG markup, for the page (sized by CSS: .gi is 1.15em square)
function iconSVG(name, cls = '') {
  const def = iconLayers(name); if (!def) return '';
  const body = def.layers.map(l => `<path d="${l.d}" fill="${l.f || 'none'}"${l.s ? ` stroke="${l.s}" stroke-width="${l.w || 2}" stroke-linecap="round" stroke-linejoin="round"` : ''}${l.rule ? ` fill-rule="${l.rule}"` : ''}/>`).join('');
  return `<svg class="gi${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${def.rot || def.scale ? `<g transform="translate(12 12) scale(${def.scale || 1}) rotate(${def.rot || 0}) translate(-12 -12)">${body}</g>` : body}</svg>`;
}
// fill in every <span data-gi="name"></span> placeholder in the page
function fillIcons(root = document) {
  for (const el of root.querySelectorAll('[data-gi]')) if (!el.firstChild) el.innerHTML = iconSVG(el.dataset.gi);
}
