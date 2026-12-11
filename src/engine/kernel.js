import { CUSTOM_FORMULA, stepExpr } from "../expr.js";
import { demSupported, fillDistance } from "./distance.js";
import { rectFill, rectSafe } from "./rectfill.js";
import { frameInfo, GASKET, REACH, SPAN } from "./frames.js";
import { deepContext, deepPixel } from "./deep.js";

const C1 = [0, 0, 0];
const C2 = [0, 0, 0];
const C3 = [0, 0, 0];

export function createBuffer(w, h) {
  return {
    w,
    h,
    iter: new Float32Array(w * h),
    extra: new Float32Array(w * h),
    alpha: new Uint8Array(w * h),
    source: 0,
    y0: 0,
    level: null,
  };
}

export function fillAll(buf, state) {
  fillRows(buf, state, 0, buf.h);
}

export function fillRows(buf, state, y0, y1) {
  if (state.family === "ifs") {
    if (y0 === 0) fillIfs(buf, state);
    return;
  }
  if (state.family === "ray") {
    fillRay(buf, state, y0, y1);
    return;
  }
  const formula = state.formula | 0;
  if (state.family === "shape" || (formula >= 12 && formula <= 16)) fillShape(buf, state, y0, y1);
  else if (formula >= 8 && formula <= 11) fillSpecial(buf, state, y0, y1);
  else if (state.deep) {
    const k = deepContext(state);
    fillEscape(buf, state, y0, y1, deepPixel, k);
    if (k.cont) buf.cont = k.cont;
  }
  else if (state.dem && demSupported(state)) fillDistance(buf, state, y0, y1);
  else fillEscape(buf, state, y0, y1);
}

function clampIter(n, cap) {
  return Math.max(1, Math.min(cap, n | 0));
}

export function planeOf(state) {
  const rotation = state.rotation || 0;
  return {
    c: Math.cos(rotation),
    s: Math.sin(rotation),
    aspect: state.w / state.h,
    radius: state.radius,
    cx: state.cx,
    cy: state.cy,
    w: state.w,
    h: state.h,
  };
}

export function rowStart(p, y) {
  const ny = 1 - ((y + 0.5) / p.h) * 2;
  const py = ny * p.radius;
  const px0 = ((0.5 / p.w) * 2 - 1) * p.aspect * p.radius;
  const dpx = (2 / p.w) * p.aspect * p.radius;
  return {
    wx: p.cx + px0 * p.c - py * p.s,
    wy: p.cy + px0 * p.s + py * p.c,
    dwx: dpx * p.c,
    dwy: dpx * p.s,
  };
}

export function insideSet(x, y) {
  const q = (x - 0.25) * (x - 0.25) + y * y;
  if (q * (q + (x - 0.25)) <= 0.25 * y * y) return true;
  const dx = x + 1;
  return dx * dx + y * y <= 0.0625;
}

export function cpow(zx, zy, p) {
  if (Math.abs(p - 2) < 0.0008) return [zx * zx - zy * zy, 2 * zx * zy];
  if (Math.abs(p - 3) < 0.0008) {
    const sx = zx * zx - zy * zy;
    const sy = 2 * zx * zy;
    return [sx * zx - sy * zy, sx * zy + sy * zx];
  }
  const r2 = zx * zx + zy * zy;
  if (r2 < 1e-16) return [0, 0];
  const r = r2 ** (0.5 * p);
  const a = Math.atan2(zy, zx) * p;
  return [Math.cos(a) * r, Math.sin(a) * r];
}

/** Complex power z^c with a complex exponent: exp(c · Log(z)). */
export function cpowc(zx, zy, cx, cy) {
  const r2 = zx * zx + zy * zy;
  if (r2 < 1e-30) return [0, 0];
  const lnR = 0.5 * Math.log(r2);
  const arg = Math.atan2(zy, zx);
  const ex = cx * lnR - cy * arg;
  const ey = cx * arg + cy * lnR;
  if (ex > 700) return [1e150, 0];
  if (ex < -700) return [0, 0];
  const er = Math.exp(ex);
  return [er * Math.cos(ey), er * Math.sin(ey)];
}

export function smoothIter(i, zx, zy, bail, power) {
  const mag = Math.hypot(zx, zy);
  const logBail = Math.log(Math.sqrt(bail));
  const logMag = Math.log(mag);
  let nu = 0;
  if (logMag > logBail) nu = Math.log(logMag / logBail) / Math.log(Math.max(power, 1.05));
  if (!Number.isFinite(nu)) nu = 0;
  return i + 1 - nu;
}

function paintEscape(buf, idx, escaped, smooth, stripe) {
  if (!escaped) {
    buf.iter[idx] = 0;
    buf.extra[idx] = 0;
    buf.alpha[idx] = 0;
    return;
  }
  buf.iter[idx] = smooth;
  buf.extra[idx] = stripe;
  buf.alpha[idx] = 1;
}

export function escapeContext(state) {
  const power = Math.max(state.power || 2, 0.35);
  const formula = state.formula | 0;
  const square = Math.abs(power - 2) < 0.0008;
  const px = (2 * state.radius) / Math.max(1, state.h || 1);
  return {
    n: clampIter(state.iters, 1200),
    bail: Math.max(state.bailout || 4, 4),
    power,
    formula,
    square,
    skip: !!(state.skipInterior && formula === 0 && Math.abs(power - 2) < 0.02),
    periodic: !!state.skipInterior && formula !== 7 && formula !== 17,
    tol2: (px * 0.05) ** 2,
    julia: formula === 1 || formula === 7,
    jx: state.juliaRe || 0,
    jy: state.juliaIm || 0,
    extraK: state.extra || 0,
    prog: state.prog || null,
    seedPixel: !!state.seedPixel,
    overlay: !!state.overlayOn,
  };
}

function sampleMandel(buf, idx, cx, cy, c) {
  const { n, bail, power, square } = c;
  let zx = 0;
  let zy = 0;
  for (let i = 0; i < n; i += 1) {
    let nx;
    let ny;
    if (square) {
      nx = zx * zx - zy * zy + cx;
      ny = 2 * zx * zy + cy;
    } else {
      const r = cpow(zx, zy, power);
      nx = r[0] + cx;
      ny = r[1] + cy;
    }
    zx = nx;
    zy = ny;
    const z2 = zx * zx + zy * zy;
    if (!Number.isFinite(z2) || z2 > bail) {
      buf.over[idx] = smoothIter(i, zx, zy, bail, power);
      buf.overExtra[idx] = 0.5 + 0.5 * Math.sin(Math.atan2(zy, zx) * 2);
      buf.overAlpha[idx] = 1;
      return;
    }
  }
  buf.over[idx] = 0;
  buf.overExtra[idx] = 0;
  buf.overAlpha[idx] = 0;
}

function paintWithOverlay(buf, idx, escaped, smooth, stripe, wx, wy, c) {
  paintEscape(buf, idx, escaped, smooth, stripe);
  if (c.overlay && buf.over && (c.formula | 0) === 1) sampleMandel(buf, idx, wx, wy, c);
}

/**
 * One escape-time pixel. Points inside the main cardioid or period-2 bulb are
 * skipped outright; other interior points stop as soon as the orbit repeats
 * (Brent's cycle check: compare against a point saved at powers of two).
 */
function escapeCustom(buf, idx, wx, wy, c) {
  if (!c.prog) {
    paintEscape(buf, idx, false, 0, 0);
    return;
  }
  let zx;
  let zy;
  let cx;
  let cy;
  if (c.seedPixel) {
    zx = wx;
    zy = wy;
    cx = c.jx;
    cy = c.jy;
  } else {
    zx = 0;
    zy = 0;
    cx = wx;
    cy = wy;
  }
  const { n, bail, periodic, tol2, power, prog } = c;
  let saveX = zx;
  let saveY = zy;
  let checkpoint = 16;
  for (let i = 0; i < n; i += 1) {
    const next = stepExpr(prog, zx, zy, cx, cy, c.jx, c.jy, power);
    zx = next[0];
    zy = next[1];
    const z2 = zx * zx + zy * zy;
    if (!Number.isFinite(z2) || z2 > bail) {
      paintEscape(buf, idx, true, smoothIter(i, zx, zy, bail, power), 0.5 + 0.5 * Math.sin(Math.atan2(zy, zx) * 2));
      return;
    }
    if (periodic && (i & 3) === 0) {
      const dx = zx - saveX;
      const dy = zy - saveY;
      if (dx * dx + dy * dy < tol2) break;
      if (i === checkpoint) {
        saveX = zx;
        saveY = zy;
        checkpoint *= 2;
      }
    }
  }
  paintEscape(buf, idx, false, 0, 0);
}

export function escapePixel(buf, idx, wx, wy, c) {
  let cx;
  let cy;
  let zx;
  let zy;
  const formula = c.formula | 0;
  if (formula === CUSTOM_FORMULA) {
    escapeCustom(buf, idx, wx, wy, c);
    return;
  }
  if (c.julia) {
    cx = c.jx;
    cy = c.jy;
    zx = wx;
    zy = wy;
  } else if (formula === 17) {
    // The Phoenix: z → z^c, orbit starts at the parameter c.
    cx = wx;
    cy = wy;
    zx = wx;
    zy = wy;
  } else {
    cx = wx;
    cy = wy;
    zx = 0;
    zy = 0;
  }
  if (c.skip && insideSet(cx, cy)) {
    paintEscape(buf, idx, false, 0, 0);
    return;
  }
  const { n, bail, square, periodic, tol2, extraK } = c;
  if (formula === 17) {
    for (let i = 0; i < n; i += 1) {
      const next = cpowc(zx, zy, cx, cy);
      zx = next[0];
      zy = next[1];
      const z2 = zx * zx + zy * zy;
      if (!Number.isFinite(z2) || z2 > bail) {
        paintEscape(buf, idx, true, smoothIter(i, zx, zy, bail, 2), 0.5 + 0.5 * Math.sin(Math.atan2(zy, zx) * 2));
        return;
      }
    }
    paintEscape(buf, idx, false, 0, 0);
    return;
  }
  let prevX = 0;
  let prevY = 0;
  let saveX = zx;
  let saveY = zy;
  let checkpoint = 16;
  for (let i = 0; i < n; i += 1) {
    if (formula === 0 && square) {
      const xx = zx * zx - zy * zy + cx;
      zy = 2 * zx * zy + cy;
      zx = xx;
    } else {
      let bx = zx;
      let by = zy;
      if (formula === 2) {
        bx = Math.abs(zx);
        by = Math.abs(zy);
      } else if (formula === 3) by = -zy;
      else if (formula === 6) by = Math.abs(zy);
      let nx;
      let ny;
      if (square) {
        nx = bx * bx - by * by;
        ny = 2 * bx * by;
      } else {
        const r = cpow(bx, by, c.power);
        nx = r[0];
        ny = r[1];
      }
      if (formula === 4) nx = Math.abs(nx);
      else if (formula === 5) {
        nx = Math.abs(nx);
        ny = Math.abs(ny);
      } else if (formula === 7) {
        nx += extraK * prevX;
        ny += extraK * prevY;
      }
      prevX = zx;
      prevY = zy;
      zx = nx + cx;
      zy = ny + cy;
    }
    const z2 = zx * zx + zy * zy;
    if (z2 > bail) {
      paintWithOverlay(buf, idx, true, smoothIter(i, zx, zy, bail, c.power), 0.5 + 0.5 * Math.sin(Math.atan2(zy, zx) * 2), wx, wy, c);
      return;
    }
    if (periodic && (i & 3) === 0) {
      const dx = zx - saveX;
      const dy = zy - saveY;
      if (dx * dx + dy * dy < tol2) break;
      if (i === checkpoint) {
        saveX = zx;
        saveY = zy;
        checkpoint *= 2;
      }
    }
  }
  paintWithOverlay(buf, idx, false, 0, 0, wx, wy, c);
}

/**
 * Solid guessing: compute every other pixel on every other row, then fill a
 * gap pixel from its computed neighbors when they agree. "interior" only
 * fills when all neighbors are inside the set (always safe in practice);
 * "full" also fills matching escape bands, used while the view is moving.
 */
function fillEscape(buf, state, y0, y1, pixel = escapePixel, c = escapeContext(state)) {
  const p = planeOf(state);
  const w = buf.w;
  buf.source = 0;
  // Settled frames use rectangle checking (exact inside the set; exterior bands interpolated to within ~0.02
  // of an iteration). Gradient mode keeps the exterior exact because its stripes are not smooth within a band.
  let guess = state.guess || (state.soft ? "full" : (state.colorMode | 0) === 2 ? "rect" : "rectx");
  if (state.overlayOn) {
    guess = "off";
    const n = buf.iter.length;
    if (!buf.over || buf.over.length !== n) {
      buf.over = new Float32Array(n);
      buf.overExtra = new Float32Array(n);
      buf.overAlpha = new Uint8Array(n);
    }
  }
  const rows = y1 - y0;
  if ((guess === "rect" || guess === "rectx") && rectSafe(state) && rectFill(buf, state, y0, y1, pixel, c, p, rowStart, guess === "rectx")) return;
  if (guess === "off" || guess === "rect" || guess === "rectx" || rows < 3 || w < 3) {
    for (let y = y0; y < y1; y += 1) {
      const row = rowStart(p, y);
      const o = (y - buf.y0) * w;
      for (let x = 0; x < w; x += 1) pixel(buf, o + x, row.wx + x * row.dwx, row.wy + x * row.dwy, c);
    }
    return;
  }
  const full = guess === "full";
  const { iter, extra, alpha } = buf;
  const coarseRow = (ly) => (ly & 1) === 0 || ly === rows - 1;
  const coarseCol = (x) => (x & 1) === 0 || x === w - 1;
  const starts = new Array(rows);
  for (let ly = 0; ly < rows; ly += 1) starts[ly] = rowStart(p, y0 + ly);
  for (let ly = 0; ly < rows; ly += 1) {
    if (!coarseRow(ly)) continue;
    const row = starts[ly];
    const o = (y0 + ly - buf.y0) * w;
    for (let x = 0; x < w; x += 1) {
      if (coarseCol(x)) pixel(buf, o + x, row.wx + x * row.dwx, row.wy + x * row.dwy, c);
    }
  }
  for (let ly = 0; ly < rows; ly += 1) {
    const rowCoarse = coarseRow(ly);
    const row = starts[ly];
    const o = (y0 + ly - buf.y0) * w;
    for (let x = 0; x < w; x += 1) {
      const colCoarse = coarseCol(x);
      if (rowCoarse && colCoarse) continue;
      const idx = o + x;
      let a;
      let b;
      let cc = -1;
      let d = -1;
      if (rowCoarse) {
        a = idx - 1;
        b = idx + 1;
      } else if (colCoarse) {
        a = idx - w;
        b = idx + w;
      } else {
        a = idx - w - 1;
        b = idx - w + 1;
        cc = idx + w - 1;
        d = idx + w + 1;
      }
      const four = cc >= 0;
      const sumA = alpha[a] + alpha[b] + (four ? alpha[cc] + alpha[d] : 0);
      if (sumA === 0) {
        paintEscape(buf, idx, false, 0, 0);
        continue;
      }
      if (full && sumA === (four ? 4 : 2)) {
        const fa = Math.floor(iter[a]);
        if (Math.floor(iter[b]) === fa && (!four || (Math.floor(iter[cc]) === fa && Math.floor(iter[d]) === fa))) {
          const k = four ? 0.25 : 0.5;
          iter[idx] = (iter[a] + iter[b] + (four ? iter[cc] + iter[d] : 0)) * k;
          extra[idx] = (extra[a] + extra[b] + (four ? extra[cc] + extra[d] : 0)) * k;
          alpha[idx] = 1;
          continue;
        }
      }
      pixel(buf, idx, row.wx + x * row.dwx, row.wy + x * row.dwy, c);
    }
  }
}

function cdiv(ax, ay, bx, by) {
  const d = bx * bx + by * by;
  if (d < 1e-12) return [0, 0];
  return [(ax * bx + ay * by) / d, (ay * bx - ax * by) / d];
}

function fillSpecial(buf, state, y0, y1) {
  const p = planeOf(state);
  const formula = state.formula | 0;
  const power = Math.max(state.power || 2, 0.35);
  const bail = Math.max(state.bailout || 4, 4);
  const extraK = state.extra || 0;
  const n = clampIter(state.iters, formula === 8 ? 40 : formula === 11 ? 96 : 400);
  const w = buf.w;
  buf.source = 0;
  for (let y = y0; y < y1; y += 1) {
    const row = rowStart(p, y);
    let wx = row.wx;
    let wy = row.wy;
    const o = (y - buf.y0) * w;
    for (let x = 0; x < w; x += 1) {
      const idx = o + x;
      if (formula === 11) lyapunov(buf, idx, wx, wy, n);
      else if (formula === 8) newton(buf, idx, wx, wy, power, n);
      else if (formula === 9) nova(buf, idx, wx, wy, power, extraK, bail, n);
      else magnet(buf, idx, wx, wy, bail, n);
      wx += row.dwx;
      wy += row.dwy;
    }
  }
}

function lyapunov(buf, idx, px, py, n) {
  let x = 0.5;
  let sum = 0;
  let bad = false;
  for (let i = 0; i < n; i += 1) {
    const r = (i & 1) === 0 ? px : py;
    x = r * x * (1 - x);
    const deriv = Math.abs(r * (1 - 2 * x));
    if (!(deriv > 1e-8) || x < -1 || x > 2) {
      bad = true;
      break;
    }
    sum += Math.log(deriv);
  }
  const lam = sum / n;
  if (bad || lam >= 0) paintEscape(buf, idx, false, 0, 0);
  else paintEscape(buf, idx, true, Math.max(0, Math.min(80, -lam * 12)), 0.35);
}

function newton(buf, idx, zx, zy, power, n) {
  for (let i = 0; i < n; i += 1) {
    const zp = cpow(zx, zy, power);
    const dz = cpow(zx, zy, Math.max(power - 1, 0.2));
    dz[0] *= power;
    dz[1] *= power;
    const q = cdiv(zp[0] - 1, zp[1], dz[0], dz[1]);
    zx -= q[0];
    zy -= q[1];
    const ang = Math.atan2(zy, zx);
    const sector = 6.28318530718 / power;
    const k = Math.floor(ang / sector + 0.5);
    const target = k * sector;
    const dx = zx - Math.cos(target);
    const dy = zy - Math.sin(target);
    if (dx * dx + dy * dy < 0.004 * 0.004 && zx * zx + zy * zy < 1.6 * 1.6) {
      paintEscape(buf, idx, true, Math.abs(k) * 9 + i * 0.7, Math.abs(k * 0.17) % 1);
      return;
    }
  }
  paintEscape(buf, idx, false, 0, 0);
}

function nova(buf, idx, zx, zy, power, extraK, bail, n) {
  const cx = zx;
  const cy = zy;
  for (let i = 0; i < n; i += 1) {
    const zp = cpow(zx, zy, power);
    const dz = cpow(zx, zy, Math.max(power - 1, 0.2));
    dz[0] *= power;
    dz[1] *= power;
    const q = cdiv(zp[0] - 1, zp[1], dz[0], dz[1]);
    zx = zx - extraK * q[0] + cx;
    zy = zy - extraK * q[1] + cy;
    if (zx * zx + zy * zy > bail) {
      paintEscape(buf, idx, true, i, 0.4);
      return;
    }
  }
  paintEscape(buf, idx, false, 0, 0);
}

function magnet(buf, idx, cx, cy, bail, n) {
  let zx = cx;
  let zy = cy;
  for (let i = 0; i < n; i += 1) {
    const num = cpow(zx, zy, 2);
    num[0] += cx - 1;
    num[1] += cy;
    const denX = 2 * zx + cx - 2;
    const denY = 2 * zy + cy;
    const q = cdiv(num[0], num[1], denX, denY);
    const sq = cpow(q[0], q[1], 2);
    zx = sq[0];
    zy = sq[1];
    if (zx * zx + zy * zy > bail) {
      paintEscape(buf, idx, true, i, 0.5);
      return;
    }
  }
  paintEscape(buf, idx, false, 0, 0);
}

function levelsFor(state, base) {
  const px = (2 * state.radius) / Math.max(1, state.h);
  return Math.log(1 / Math.max(px, 1e-300)) / Math.log(base);
}

function fillShape(buf, state, y0, y1) {
  const formula = state.formula | 0;
  buf.source = 0;
  if (formula === 12) {
    fillSierpinski(buf, state, y0, y1);
    return;
  }
  if (formula === 13) {
    fillCarpet(buf, state, y0, y1);
    return;
  }
  const p = planeOf(state);
  let n;
  if (formula === 16) n = Math.max(3, Math.min(40, Math.ceil(levelsFor(state, 2)) + 3));
  else n = Math.max(3, Math.min(30, Math.ceil(levelsFor(state, 3) + Math.log(2) / Math.log(3)) + 2));
  const w = buf.w;
  for (let y = y0; y < y1; y += 1) {
    const row = rowStart(p, y);
    let wx = row.wx;
    let wy = row.wy;
    const o = (y - buf.y0) * w;
    for (let x = 0; x < w; x += 1) {
      const idx = o + x;
      if (formula === 14) koch(buf, idx, wx, wy, n, false);
      else if (formula === 15) koch(buf, idx, wx, wy, n, true);
      else kaleido(buf, idx, wx, wy, n, state.extra || 0);
      wx += row.dwx;
      wy += row.dwy;
    }
  }
}

const SH = 0.8660254037844386;
const LEVEL_TONE = 3;
const ROOT_TRI = frameInfo("tri", []);
const ROOT_SQUARE = frameInfo("square", []);

function frameOf(state, kind, root) {
  const f = state.frame;
  return f && f.kind === kind ? f : root;
}

const TRI_BITS = 28;
const TRI_GUARD = 8;

/**
 * The view is local to the frame cell, which is about the size of the screen.
 * Pixels are snapped to a fixed-point lattice `n` levels (plus guard bits)
 * finer than the frame, so each one costs a table lookup for its cell and a
 * carry test inside it: the highest carry of lu + lv names the first hole
 * level, and no carry above the guard bits means the pixel is still on the
 * gasket after n levels, drawn as dark lace. 5 * 2^TRI_BITS must fit in int32.
 */
function fillSierpinski(buf, state, y0, y1) {
  const p = planeOf(state);
  const frame = frameOf(state, "tri", ROOT_TRI);
  const cells = frame.cells;
  const n = Math.max(4, Math.min(TRI_BITS - TRI_GUARD, Math.ceil(levelsFor(state, 2)) + 3));
  const bits = n + TRI_GUARD;
  const M = 2 ** bits;
  const mask = M - 1;
  const lim = SPAN * M;
  const gasketTone = (frame.depth + n - 32) * LEVEL_TONE;
  const [rx, ry, rs] = frame.root;
  const { w, iter, extra, alpha } = buf;
  for (let y = y0; y < y1; y += 1) {
    const row = rowStart(p, y);
    let U = (row.wx - (0.5 / SH) * row.wy + REACH) * M;
    let V = (row.wy / SH + REACH) * M;
    const dU = (row.dwx - (0.5 / SH) * row.dwy) * M;
    const dV = (row.dwy / SH) * M;
    const o = (y - buf.y0) * w;
    for (let x = 0; x < w; x += 1, U += dU, V += dV) {
      const idx = o + x;
      if (U >= 0 && V >= 0 && U < lim && V < lim) {
        const ui = U | 0;
        const vi = V | 0;
        const lu = ui & mask;
        const lv = vi & mask;
        const s = lu + lv;
        const cell = cells[(((ui >> bits) * SPAN + (vi >> bits)) << 1) | (s >> bits)];
        if (cell === GASKET) {
          const carry = (s ^ lu ^ lv) >> TRI_GUARD;
          if (carry === 0) {
            iter[idx] = 0;
            extra[idx] = 0;
            alpha[idx] = 0;
          } else {
            iter[idx] = gasketTone + Math.clz32(carry) * LEVEL_TONE;
            extra[idx] = 0;
            alpha[idx] = 1;
          }
          continue;
        }
        if (cell >= 0) {
          iter[idx] = cell * LEVEL_TONE;
          extra[idx] = 0;
          alpha[idx] = 1;
          continue;
        }
      }
      const lx = (U / M - REACH) + (V / M - REACH) * 0.5;
      const ly = (V / M - REACH) * SH;
      const gz = (ry + ly * rs) / SH;
      const gy = rx + lx * rs - 0.5 * gz;
      const gx = 1 - gy - gz;
      const g = gx < gy ? (gx < gz ? gx : gz) : gy < gz ? gy : gz;
      iter[idx] = g >= 0 ? 0 : g < -40 / 22 ? 40 : -g * 22;
      extra[idx] = 0.15;
      alpha[idx] = 1;
    }
  }
}

const ONES_DIGITS = 11;
const ONES_SPAN = 3 ** ONES_DIGITS;
let ones = null;

/** For every 11-digit base-3 number, a bit mask of the digits that are 1. */
function onesTable() {
  if (ones) return ones;
  ones = new Uint16Array(ONES_SPAN);
  for (let i = 0; i < ONES_SPAN; i += 1) {
    let m = 0;
    for (let j = 0, d = i; j < ONES_DIGITS; j += 1, d = (d / 3) | 0) {
      if (d % 3 === 1) m |= 1 << j;
    }
    ones[i] = m;
  }
  return ones;
}

/**
 * Same as the triangle, in base 3: a pixel sits in a hole where a digit of
 * both coordinates is 1, so the hole level is the highest bit of
 * ones[lu] & ones[lv]. Up to 22 digits split into two table lookups.
 */
function fillCarpet(buf, state, y0, y1) {
  const p = planeOf(state);
  const frame = frameOf(state, "square", ROOT_SQUARE);
  const cells = frame.cells;
  const t = onesTable();
  const n = Math.max(3, Math.min(18, Math.ceil(levelsFor(state, 3)) + 2));
  const split = n > ONES_DIGITS;
  const M = 3 ** n;
  const lim = SPAN * M;
  const tone0 = (frame.depth + n - 32) * LEVEL_TONE;
  const [rx, ry, rs] = frame.root;
  const { w, iter, extra, alpha } = buf;
  for (let y = y0; y < y1; y += 1) {
    const row = rowStart(p, y);
    let U = (row.wx + REACH) * M;
    let V = (row.wy + REACH) * M;
    const dU = row.dwx * M;
    const dV = row.dwy * M;
    const o = (y - buf.y0) * w;
    for (let x = 0; x < w; x += 1, U += dU, V += dV) {
      const idx = o + x;
      if (U >= 0 && V >= 0 && U < lim && V < lim) {
        const ui = U | 0;
        const vi = V | 0;
        const a = (ui / M) | 0;
        const b = (vi / M) | 0;
        const cell = cells[a * SPAN + b];
        if (cell === GASKET) {
          const lu = ui - a * M;
          const lv = vi - b * M;
          let m;
          if (split) {
            const hu = (lu / ONES_SPAN) | 0;
            const hv = (lv / ONES_SPAN) | 0;
            m = ((t[hu] & t[hv]) << ONES_DIGITS) | (t[lu - hu * ONES_SPAN] & t[lv - hv * ONES_SPAN]);
          } else {
            m = t[lu] & t[lv];
          }
          if (m === 0) {
            iter[idx] = 0;
            extra[idx] = 0;
            alpha[idx] = 0;
          } else {
            iter[idx] = tone0 + Math.clz32(m) * LEVEL_TONE;
            extra[idx] = 0;
            alpha[idx] = 1;
          }
          continue;
        }
        if (cell >= 0) {
          iter[idx] = cell * LEVEL_TONE;
          extra[idx] = 0;
          alpha[idx] = 1;
          continue;
        }
      }
      const px = rx + (U / M - REACH) * rs;
      const py = ry + (V / M - REACH) * rs;
      const ex = px < 0 ? -px : px > 1 ? px - 1 : 0;
      const ey = py < 0 ? -py : py > 1 ? py - 1 : 0;
      iter[idx] = Math.sqrt(ex * ex + ey * ey) * 36;
      extra[idx] = 0.1;
      alpha[idx] = 1;
    }
  }
}

function fold(x, y, ang) {
  const nx = Math.cos(-ang);
  const ny = Math.sin(-ang);
  const d = x * nx + y * ny;
  if (d >= 0) return [x, y];
  return [x - 2 * d * nx, y - 2 * d * ny];
}

function kochFold(x, y) {
  x = Math.abs(x) - 0.5;
  return fold(x, y, Math.PI / 6);
}

function koch(buf, idx, px, py, n, snow) {
  const steps = n;
  let x = px;
  let y = py;
  if (snow) {
    x *= 0.7;
    y *= 0.7;
    x -= 0.5;
    y -= 0.3;
    [x, y] = fold(x, y, (-2 * Math.PI) / 3);
    x += 1;
    [x, y] = fold(x, y, -Math.PI / 3);
  } else {
    x = x * 0.5 + 0.5;
    y = y * 0.5 + 0.5;
  }
  for (let i = 0; i < steps; i += 1) {
    x *= 3;
    y *= 3;
    x -= 1.5;
    [x, y] = kochFold(x, y);
  }
  const hx = x - Math.min(1, Math.max(0, x));
  const dist = Math.hypot(hx, y) / 3 ** steps;
  const core = Math.exp(-dist * 700);
  const tone = Math.max(0, Math.min(96, -Math.log2(Math.max(dist, 1e-8)) * 1.35));
  paintEscape(buf, idx, true, tone, core);
}

function kaleido(buf, idx, px, py, n, extra) {
  let x = px * 0.8;
  let y = py * 0.8;
  for (let i = 0; i < n; i += 1) {
    x *= 2;
    y *= 2;
    x -= 1;
    [x, y] = fold(x, y, -2.9);
    [x, y] = fold(x, y, 0.9 + extra);
    y += 1 + extra * 0.35;
    [x, y] = fold(x, y, -1);
  }
  const hx = x - Math.min(1, Math.max(0, x));
  const dist = Math.hypot(hx, y) / 2 ** n;
  const core = Math.exp(-dist * 700);
  const tone = Math.max(0, Math.min(96, -Math.log2(Math.max(dist, 1e-8)) * 1.35));
  paintEscape(buf, idx, true, tone, core);
}

function splat(buf, x, y, shade) {
  const px = x | 0;
  const py = y | 0;
  if (px < 0 || py < 0 || px >= buf.w || py >= buf.h) return;
  const idx = py * buf.w + px;
  buf.iter[idx] = Math.min(1, buf.iter[idx] + 0.2 + shade * 0.05);
  buf.alpha[idx] = 1;
}

function fillIfs(buf, state) {
  buf.source = 1;
  buf.iter.fill(0);
  buf.alpha.fill(0);
  const kind = state.formula | 0;
  const n = Math.max(2000, Math.min(3000000, state.ifsPoints | 0 || 20000));
  const burn = 16;
  let x = 0;
  let y = 0;
  let seed = 17;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed & 2147483647) / 2147483647;
  };
  const p = planeOf(state);
  const aspect = buf.w / buf.h;
  for (let i = 0; i < n + burn; i += 1) {
    const h = rand();
    let shade = 0.5;
    if (kind === 0) {
      if (h < 0.01) {
        x = 0;
        y = 0.16 * y;
        shade = 0.2;
      } else if (h < 0.86) {
        const nx = 0.85 * x + 0.04 * y;
        y = -0.04 * x + 0.85 * y + 1.6;
        x = nx;
        shade = 0.55;
      } else if (h < 0.93) {
        const nx = 0.2 * x - 0.26 * y;
        y = 0.23 * x + 0.22 * y + 1.6;
        x = nx;
        shade = 0.75;
      } else {
        const nx = -0.15 * x + 0.28 * y;
        y = 0.26 * x + 0.24 * y + 0.44;
        x = nx;
        shade = 0.92;
      }
    } else if (kind === 1) {
      if (h < 0.5) {
        const nx = 0.5 * x - 0.5 * y;
        y = 0.5 * x + 0.5 * y;
        x = nx;
      } else {
        const nx = -0.5 * x - 0.5 * y + 1;
        y = 0.5 * x - 0.5 * y;
        x = nx;
      }
      shade = 0.35 + 0.5 * h;
    } else if (h < 0.25) {
      const nx = 0.14 * x + 0.01 * y - 0.08;
      y = 0.51 * y - 1.31;
      x = nx;
      shade = 0.25;
    } else if (h < 0.5) {
      const nx = 0.43 * x + 0.52 * y + 1.49;
      y = -0.45 * x + 0.5 * y - 0.75;
      x = nx;
      shade = 0.5;
    } else if (h < 0.75) {
      const nx = 0.45 * x - 0.49 * y - 1.62;
      y = 0.47 * x + 0.47 * y - 0.74;
      x = nx;
      shade = 0.72;
    } else {
      x = 0.49 * x + 0.02;
      y = 0.51 * y + 1.62;
      shade = 0.9;
    }
    if (i < burn) continue;
    const dx = x - p.cx;
    const dy = y - p.cy;
    const rx = dx * p.c + dy * p.s;
    const ry = -dx * p.s + dy * p.c;
    const ndcX = rx / (p.radius * aspect);
    const ndcY = ry / p.radius;
    splat(buf, (ndcX * 0.5 + 0.5) * buf.w, (0.5 - ndcY * 0.5) * buf.h, shade);
  }
}

export const RAY_FOCAL = 1.35;
export const RAY_ITER_CAP = [12, 18, 12, 24, 12, 24, 12, 16];

/**
 * Shape parameters for the ray-marched formulas, by formula index. The
 * defaults reproduce the classic shapes exactly. Marble Marcher (7) has its
 * own fold controls and takes none here.
 */
const BULB_PARAMS = [
  { id: "theta", label: "Theta phase", min: -3.14159, max: 3.14159, step: 0.01, value: 0 },
  { id: "phi", label: "Phi phase", min: -3.14159, max: 3.14159, step: 0.01, value: 0 },
];
export const RAY_PARAM_SPECS = [
  BULB_PARAMS,
  [
    { id: "minRadius", label: "Min radius", min: 0.05, max: 1, step: 0.01, value: 0.5 },
    { id: "foldLimit", label: "Fold limit", min: 0.25, max: 2, step: 0.01, value: 1 },
  ],
  [
    { id: "hole", label: "Hole size", min: 0.4, max: 1.7, step: 0.01, value: 1 },
    { id: "crop", label: "Crop", min: 0.2, max: 1.05, step: 0.01, value: 1.05 },
  ],
  [
    { id: "scale", label: "Scale", min: 1.5, max: 3, step: 0.01, value: 2 },
    { id: "offset", label: "Offset", min: 0.5, max: 1.5, step: 0.01, value: 1 },
  ],
  BULB_PARAMS,
  [{ id: "w", label: "W slice", min: -1, max: 1, step: 0.01, value: 0 }],
  BULB_PARAMS,
  [],
];

export function rayParamDefaults(shape) {
  return (RAY_PARAM_SPECS[shape | 0] || []).map((spec) => spec.value);
}

const rayParams = RAY_PARAM_SPECS.map((_, shape) => rayParamDefaults(shape));

/** Sets one formula's shape parameters; missing or non-finite entries fall back to the defaults. */
export function setRayParams(shape, values) {
  const specs = RAY_PARAM_SPECS[shape | 0];
  if (!specs) return;
  const out = rayParams[shape | 0];
  for (let i = 0; i < specs.length; i += 1) {
    const v = values?.[i];
    out[i] = Number.isFinite(v) ? Math.max(specs[i].min, Math.min(specs[i].max, v)) : specs[i].value;
  }
}

export function getRayParams(shape) {
  return (rayParams[shape | 0] || []).slice();
}

/**
 * Screen-space split for the Sierpinski tetrahedron. A sphere is replaced by
 * its four children only while its diameter covers at least `minPx` pixels
 * from `eye`. `minPx` is never below 1, so the drawing never gets finer than
 * one sphere per pixel. `focalH` is render height times RAY_FOCAL.
 */
const tetraLod = { on: false, ex: 0, ey: 0, ez: 0, focalH: 1, minPx: 1 };

export function setTetraLod(eye, focalH, minPx) {
  if (!eye || !(focalH > 0)) {
    tetraLod.on = false;
    return;
  }
  tetraLod.on = true;
  tetraLod.ex = eye[0];
  tetraLod.ey = eye[1];
  tetraLod.ez = eye[2];
  tetraLod.focalH = focalH;
  tetraLod.minPx = minPx < 1 ? 1 : minPx;
}

/** Radius of a sphere that holds every visible part of each 3D formula. */
export function sceneRadius(shape, power, shift = null) {
  if (shape === 0 || shape === 4 || shape === 6) return 2;
  if (shape === 1) {
    const s = Math.abs(power);
    const limit = Math.max(1, rayParams[1][1]);
    return (s > 1.15 ? Math.min(12, (2 * (s + 1)) / (s - 1)) : 12) * limit;
  }
  if (shape === 3) return 2.6 * Math.max(1, rayParams[3][1]);
  if (shape === 2) return 1.9;
  if (shape === 5) return 2.8;
  if (shape === 7) {
    const s = Math.max(1.05, Math.abs(power) || 1.8);
    const ox = shift?.[0] || 0;
    const oy = shift?.[1] || 0;
    const oz = shift?.[2] || 0;
    // Homogeneous IFS extent roughly |offset| / (scale - 1) plus the final box.
    return Math.min(24, Math.max(6, Math.hypot(ox, oy, oz) / Math.max(s - 1, 0.05) + 6 / s));
  }
  return 2.6;
}

function fillRay(buf, state, y0, y1) {
  const cam = state.camera || { eye: [0, 0, 3], forward: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0] };
  const w = buf.w;
  const h = state.h || buf.h;
  const aspect = w / h;
  const steps = Math.max(6, Math.min(72, state.steps | 0 || 12));
  const shape = state.formula | 0;
  const iters = Math.max(3, Math.min(RAY_ITER_CAP[shape] || 5, state.rayIters | 0 || 4));
  setRayParams(shape, state.rayParams);
  if (shape === 3) setTetraLod(cam.eye, Math.max(1, h) * RAY_FOCAL, state.spherePx || 1);
  else setTetraLod(null);
  const power = state.power || 8;
  const jx = state.juliaRe || 0;
  const jy = state.juliaIm || 0;
  const jz = state.extra || 0;
  const shift = state.shift || null;
  const orbitCol = state.orbitColor || null;
  const mode = SHADE_MODES.indexOf(state.shade3d || "glow");
  const lit = mode > 0;
  // Lit and clay on the Marble Marcher fractal write orbit-trap RGB directly.
  const marbleOrbit = shape === 7 && (mode === 1 || mode === 2);
  buf.source = !marbleOrbit && (mode === 1 || mode === 4) ? 2 : 0;
  const n = buf.iter.length;
  if (buf.source === 2 && (!buf.level || buf.level.length !== n)) buf.level = new Uint8Array(n);
  if (mode === 2 || mode === 3 || marbleOrbit) {
    if (!buf.rgb || buf.rgb.length !== n) buf.rgb = new Uint32Array(n);
  } else buf.rgb = null;
  const gain = (state.exposure || 1) * 255;
  // Key light from the upper left of the camera, so form reads the same from every angle.
  const L = normalize3([
    -0.45 * cam.right[0] + 0.6 * cam.up[0] - 0.65 * cam.forward[0],
    -0.45 * cam.right[1] + 0.6 * cam.up[1] - 0.65 * cam.forward[1],
    -0.45 * cam.right[2] + 0.6 * cam.up[2] - 0.65 * cam.forward[2],
  ]);
  const de = (px, py, pz) => mapScene(px, py, pz, shape, power, iters, jx, jy, jz, shift);
  const ex = cam.eye[0];
  const ey = cam.eye[1];
  const ez = cam.eye[2];
  const bound = sceneRadius(shape, power, shift);
  const c0 = ex * ex + ey * ey + ez * ez - bound * bound;
  // A hit is anything closer than a fraction of the pixel footprint, so detail follows the camera in.
  const pixel = (2 / (h * RAY_FOCAL)) * 0.6;
  const floor = 1e-13 * (1 + Math.sqrt(ex * ex + ey * ey + ez * ez));
  const glowGain = 0.07 * Math.min(1, 18 / steps);
  for (let y = y0; y < y1; y += 1) {
    const gy = h - 1 - y;
    const uvY = ((gy + 0.5) / h) * 2 - 1;
    const o = (y - buf.y0) * w;
    for (let x = 0; x < w; x += 1) {
      const uvX = ((x + 0.5) / w) * 2 - 1;
      let dx = cam.forward[0] * RAY_FOCAL + cam.right[0] * uvX * aspect + cam.up[0] * uvY;
      let dy = cam.forward[1] * RAY_FOCAL + cam.right[1] * uvX * aspect + cam.up[1] * uvY;
      let dz = cam.forward[2] * RAY_FOCAL + cam.right[2] * uvX * aspect + cam.up[2] * uvY;
      const len = Math.hypot(dx, dy, dz) || 1;
      dx /= len;
      dy /= len;
      dz /= len;
      const idx = o + x;
      const b = ex * dx + ey * dy + ez * dz;
      const disc = b * b - c0;
      const far = disc > 0 ? -b + Math.sqrt(disc) : -1;
      if (far <= 0) {
        paintEscape(buf, idx, false, 0, 0);
        continue;
      }
      let t = Math.max(0, -b - Math.sqrt(disc));
      let glow = 0;
      let hit = false;
      let used = 0;
      let near = Infinity;
      let nearT = t;
      for (let i = 0; i < steps && t <= far && !hit; i += 1) {
        const dist = mapScene(ex + dx * t, ey + dy * t, ez + dz * t, shape, power, iters, jx, jy, jz, shift);
        const eps = Math.max(floor, t * pixel);
        glow += Math.exp((-Math.max(dist, 0) / Math.max(t, eps)) * 17) * glowGain;
        used = i;
        if (dist / eps < near) {
          near = dist / eps;
          nearT = t;
        }
        if (dist < eps) hit = true;
        else t += Math.min(0.4, Math.max(eps * 0.5, dist * 0.92));
      }
      // Out of steps a few pixels from the surface (dense formulas): light it as a hit rather than leave a speck of background.
      if (lit && !hit && near < 6) {
        hit = true;
        t = nearT;
      }
      if (lit) {
        if (!hit) {
          paintEscape(buf, idx, false, 0, 0);
          continue;
        }
        const px = ex + dx * t;
        const py = ey + dy * t;
        const pz = ez + dz * t;
        const march = 1 - used / Math.max(steps, 1);
        const eps = Math.max(floor, t * pixel);
        if (marbleOrbit) {
          shadeMarble(buf, idx, mode, de, px, py, pz, dx, dy, dz, eps, march, L, cam.up, gain, power, iters, jx, jy, shift, orbitCol);
          continue;
        }
        shadeHit(buf, idx, mode, de, px, py, pz, dx, dy, dz, t, eps, march, L, cam.up, gain);
        continue;
      }
      if (!hit && glow < 0.03) paintEscape(buf, idx, false, 0, 0);
      else {
        const shade = hit ? 1 - used / Math.max(steps, 1) : glow;
        paintEscape(buf, idx, true, shade * 36 + glow * 28, Math.min(1, glow));
      }
    }
  }
}

/** 3D surface looks; "glow" is the original palette-cycling march glow. */
export const SHADE_MODES = ["glow", "lit", "clay", "normals", "depth"];

function normalize3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function packRgb(r, g, b) {
  const R = r <= 0 ? 0 : r >= 255 ? 255 : r | 0;
  const G = g <= 0 ? 0 : g >= 255 ? 255 : g | 0;
  const B = b <= 0 ? 0 : b >= 255 ? 255 : b | 0;
  return (0xff000000 | (B << 16) | (G << 8) | R) >>> 0;
}

/**
 * Lighting at a ray hit: tetrahedral-difference normal (four distance
 * estimates), a camera-relative key light with specular, rim light, sky fill,
 * and ambient occlusion from the march step count plus one probe along the
 * normal. Lit and depth modes keep the palette (hue from the march, brightness
 * from the light through the table's brightness rows); clay and normals write
 * colors directly.
 */
function shadeHit(buf, idx, mode, de, px, py, pz, dx, dy, dz, t, eps, march, L, up, gain) {
  const h = eps * 0.7;
  const a = de(px + h, py - h, pz - h);
  const b = de(px - h, py - h, pz + h);
  const c = de(px - h, py + h, pz - h);
  const d = de(px + h, py + h, pz + h);
  let nx = a - b - c + d;
  let ny = -a - b + c + d;
  let nz = -a + b - c + d;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl;
  ny /= nl;
  nz /= nl;
  const nv = -(nx * dx + ny * dy + nz * dz);
  if (nv < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const probe = eps * 14;
  const occ = Math.max(0, Math.min(1, de(px + nx * probe, py + ny * probe, pz + nz * probe) / probe));
  const ao = Math.max(0.15, Math.min(1, (0.35 + 0.65 * occ) * (0.4 + 0.6 * march)));
  const nL = nx * L[0] + ny * L[1] + nz * L[2];
  const diff = Math.max(0, nL);
  const rx = 2 * nL * nx - L[0];
  const ry = 2 * nL * ny - L[1];
  const rz = 2 * nL * nz - L[2];
  const spec = diff > 0 ? Math.max(0, -(rx * dx + ry * dy + rz * dz)) ** 28 : 0;
  const rim = (1 - Math.max(0, Math.abs(nv))) ** 3;
  const sky = Math.max(0, nx * up[0] + ny * up[1] + nz * up[2]);
  const light = Math.min(1, 0.1 + 0.72 * diff * ao + 0.18 * sky * ao + 0.38 * spec + 0.14 * rim);
  buf.alpha[idx] = 1;
  buf.extra[idx] = 0;
  if (mode === 1) {
    buf.iter[idx] = Math.hypot(px, py, pz) * 9 + march * 14;
    buf.level[idx] = 64 + Math.round(Math.sqrt(light) * 31);
    return;
  }
  if (mode === 4) {
    buf.iter[idx] = -Math.log2(Math.max(t, 1e-12)) * 6;
    buf.level[idx] = 64 + Math.round(Math.sqrt(Math.min(1, 0.2 + 0.8 * ao * (0.4 + 0.6 * diff))) * 31);
    return;
  }
  buf.iter[idx] = 1;
  if (mode === 2) {
    const k = Math.sqrt(light) * gain;
    const warm = 0.04 * sky;
    buf.rgb[idx] = packRgb(k * (0.9 - warm), k * 0.86, k * (0.8 + warm * 2));
    return;
  }
  const k = Math.sqrt(0.3 + 0.7 * light * 1.1) * gain;
  buf.rgb[idx] = packRgb((nx * 0.5 + 0.5) * k, (ny * 0.5 + 0.5) * k, (nz * 0.5 + 0.5) * k);
}

/**
 * Marble Marcher-style shading: orbit-trap RGB under key light, with a soft
 * specular and ambient occlusion, matching the original game's look more
 * closely than the generic palette glow.
 */
function shadeMarble(buf, idx, mode, de, px, py, pz, dx, dy, dz, eps, march, L, up, gain, power, iters, ang1, ang2, shift, orbitCol) {
  const h = eps * 0.7;
  const a = de(px + h, py - h, pz - h);
  const b = de(px - h, py - h, pz + h);
  const c = de(px - h, py + h, pz - h);
  const d = de(px + h, py + h, pz + h);
  let nx = a - b - c + d;
  let ny = -a - b + c + d;
  let nz = -a + b - c + d;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl;
  ny /= nl;
  nz /= nl;
  const nv = -(nx * dx + ny * dy + nz * dz);
  if (nv < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const probe = eps * 14;
  const occ = Math.max(0, Math.min(1, de(px + nx * probe, py + ny * probe, pz + nz * probe) / probe));
  const ao = Math.max(0.15, Math.min(1, (0.35 + 0.65 * occ) * (0.4 + 0.6 * march)));
  const nL = nx * L[0] + ny * L[1] + nz * L[2];
  const diff = Math.max(0, nL);
  const rx = 2 * nL * nx - L[0];
  const ry = 2 * nL * ny - L[1];
  const rz = 2 * nL * nz - L[2];
  const spec = diff > 0 ? Math.max(0, -(rx * dx + ry * dy + rz * dz)) ** 40 : 0;
  let k = Math.min(1, 0.5 * (nL - 1) * 0.7 + 1);
  k = Math.max(k, 1 - 0.7);
  k *= ao;
  const { orbit } = mapMarble(px, py, pz, power, iters, ang1, ang2, shift, orbitCol);
  const ox = Math.max(0, Math.min(1, orbit[0]));
  const oy = Math.max(0, Math.min(1, orbit[1]));
  const oz = Math.max(0, Math.min(1, orbit[2]));
  const lightR = 1.0;
  const lightG = 0.95;
  const lightB = 0.8;
  const sr = (ox * lightR * k + spec * lightR * 0.25) * gain;
  const sg = (oy * lightG * k + spec * lightG * 0.25) * gain;
  const sb = (oz * lightB * k + spec * lightB * 0.25) * gain;
  buf.alpha[idx] = 1;
  buf.extra[idx] = 0;
  buf.iter[idx] = 1;
  buf.rgb[idx] = packRgb(sr, sg, sb);
}

export function mapScene(x, y, z, shape, power, iters, jx = 0, jy = 0, jz = 0, shift = null) {
  const rp = rayParams[shape] || rayParams[3];
  if (shape === 0) return mapBulb(x, y, z, power, iters, x, y, z, 1, rp[0], rp[1]);
  if (shape === 1) return mapBox(x, y, z, power, iters, rp[0], rp[1]);
  if (shape === 2) return mapMenger(x, y, z, iters, rp[0], rp[1]);
  if (shape === 3) return mapTetra(x, y, z, iters, rp[0], rp[1]);
  if (shape === 4) return mapBulb(x, y, z, power, iters, jx, jy, jz, 0, rp[0], rp[1]);
  if (shape === 5) return mapQuat(x, y, z, iters, jx, jy, jz, rp[0]);
  if (shape === 6) {
    const t = Math.max(0, Math.min(1, jz));
    return mapBulb(x, y, z, power, iters, x + (jx - x) * t, y + (jy - y) * t, z * (1 - t), 1 - t, rp[0], rp[1]);
  }
  if (shape === 7) return mapMarble(x, y, z, power, iters, jx, jy, shift).d;
  return mapTetra(x, y, z, iters, rayParams[3][0], rayParams[3][1]);
}

/**
 * Marble Marcher kaleidoscopic IFS: absolute fold, rotZ, menger fold, rotX,
 * then scale + shift, finished with a box distance. Tracks the homogeneous
 * scale in `w` the same way the original DE does.
 * Returns { d, orbit } so lit modes can use the orbit trap for colour.
 */
export function mapMarble(px, py, pz, scale, iters, ang1, ang2, shift = null, orbitTint = null) {
  const s = Math.max(1.05, Math.min(3, scale || 1.8));
  const n = Math.max(1, Math.min(RAY_ITER_CAP[7] || 16, iters | 0 || 10));
  const ox = shift?.[0] ?? -2.12;
  const oy = shift?.[1] ?? -2.75;
  const oz = shift?.[2] ?? 0.49;
  const s1 = Math.sin(ang1 || 0);
  const c1 = Math.cos(ang1 || 0);
  const s2 = Math.sin(ang2 || 0);
  const c2 = Math.cos(ang2 || 0);
  const cx = orbitTint?.[0] ?? 0.42;
  const cy = orbitTint?.[1] ?? 0.38;
  const cz = orbitTint?.[2] ?? 0.19;
  let x = px;
  let y = py;
  let z = pz;
  let w = 1;
  let orbitX = 0;
  let orbitY = 0;
  let orbitZ = 0;
  for (let i = 0; i < n; i += 1) {
    x = Math.abs(x);
    y = Math.abs(y);
    z = Math.abs(z);
    // rotZ
    const x1 = c1 * x + s1 * y;
    const y1 = c1 * y - s1 * x;
    x = x1;
    y = y1;
    // menger fold
    let a = Math.min(x - y, 0);
    x -= a;
    y += a;
    a = Math.min(x - z, 0);
    x -= a;
    z += a;
    a = Math.min(y - z, 0);
    y -= a;
    z += a;
    // rotX
    const y2 = c2 * y + s2 * z;
    const z2 = c2 * z - s2 * y;
    y = y2;
    z = z2;
    x = x * s + ox;
    y = y * s + oy;
    z = z * s + oz;
    w *= s;
    orbitX = Math.max(orbitX, x * cx);
    orbitY = Math.max(orbitY, y * cy);
    orbitZ = Math.max(orbitZ, z * cz);
  }
  const bx = Math.abs(x) - 6;
  const by = Math.abs(y) - 6;
  const bz = Math.abs(z) - 6;
  const mx = Math.max(bx, 0);
  const my = Math.max(by, 0);
  const mz = Math.max(bz, 0);
  const d = (Math.min(Math.max(bx, by, bz), 0) + Math.hypot(mx, my, mz)) / Math.max(w, 1e-6);
  return { d, orbit: [orbitX, orbitY, orbitZ] };
}

/**
 * Mandelbulb / Juliabulb: z → z^p + c. Mandelbulb uses c = position; Juliabulb a fixed c.
 * `grow` is dc/dp: 1 when c follows the position (Mandelbulb), 0 for a fixed c (Julia).
 */
function mapBulb(px, py, pz, power, iters, cx, cy, cz, grow, thetaPhase = 0, phiPhase = 0) {
  let zx = px;
  let zy = py;
  let zz = pz;
  let dr = 1;
  let r = 0;
  const p = Math.max(2, Math.min(10, power));
  const fast = p === 8 && !thetaPhase && !phiPhase;
  for (let i = 0; i < iters && r < 2; i += 1) {
    r = Math.sqrt(zx * zx + zy * zy + zz * zz);
    if (r > 0.0001 && r < 2 && fast) {
      // Power 8 by three angle doublings, with no inverse trig.
      let ct = Math.max(-1, Math.min(1, zz / r));
      let st = Math.sqrt(1 - ct * ct);
      const rho = Math.sqrt(zx * zx + zy * zy);
      let cf = rho > 0 ? zx / rho : 1;
      let sf = rho > 0 ? zy / rho : 0;
      for (let k = 0; k < 3; k += 1) {
        const c2 = ct * ct - st * st;
        st = 2 * st * ct;
        ct = c2;
        const f2 = cf * cf - sf * sf;
        sf = 2 * sf * cf;
        cf = f2;
      }
      const r2 = r * r;
      const r4 = r2 * r2;
      dr = r4 * r2 * r * 8 * dr + grow;
      const zr = r4 * r4;
      zx = zr * st * cf + cx;
      zy = zr * st * sf + cy;
      zz = zr * ct + cz;
    } else if (r > 0.0001 && r < 2) {
      const theta = Math.acos(Math.max(-1, Math.min(1, zz / r))) * p + thetaPhase;
      const phi = Math.atan2(zy, zx) * p + phiPhase;
      const rp = r ** (p - 1);
      dr = rp * p * dr + grow;
      const zr = rp * r;
      const st = Math.sin(theta);
      zx = zr * st * Math.cos(phi) + cx;
      zy = zr * st * Math.sin(phi) + cy;
      zz = zr * Math.cos(theta) + cz;
    }
  }
  return (0.5 * Math.log(Math.max(r, 1e-3)) * r) / Math.max(dr, 1e-3);
}

/** Classic quaternion Julia set q² + c, sliced at w = 0. */
function mapQuat(px, py, pz, iters, jx, jy, jz, w0 = 0) {
  let x = px;
  let y = py;
  let z = pz;
  let w = w0;
  let dr = 1;
  let r2 = 0;
  for (let i = 0; i < iters; i += 1) {
    r2 = x * x + y * y + z * z + w * w;
    // log|q| |q| / |dq| is only a good bound once |q| is large; a small escape radius terraces the surface.
    if (r2 > 1e4) break;
    // A Julia set: c is fixed, so the derivative carries no + 1.
    dr = 2 * Math.sqrt(r2) * dr;
    const x2 = x * x - y * y - z * z - w * w + jx;
    const y2 = 2 * x * y + jy;
    const z2 = 2 * x * z + jz;
    const w2 = 2 * x * w;
    x = x2;
    y = y2;
    z = z2;
    w = w2;
  }
  const r = Math.sqrt(Math.max(r2, 1e-8));
  return (0.5 * Math.log(r) * r) / Math.max(dr, 1e-3);
}

function mapBox(px, py, pz, scale, iters, minRadius = 0.5, limit = 1) {
  let zx = px;
  let zy = py;
  let zz = pz;
  let dr = 1;
  const min2 = minRadius * minRadius;
  const boost = 1 / min2;
  for (let i = 0; i < iters; i += 1) {
    zx = Math.min(limit, Math.max(-limit, zx)) * 2 - zx;
    zy = Math.min(limit, Math.max(-limit, zy)) * 2 - zy;
    zz = Math.min(limit, Math.max(-limit, zz)) * 2 - zz;
    const r2 = zx * zx + zy * zy + zz * zz;
    if (r2 < min2) {
      zx *= boost;
      zy *= boost;
      zz *= boost;
      dr *= boost;
    } else if (r2 < 1) {
      const inv = 1 / r2;
      zx *= inv;
      zy *= inv;
      zz *= inv;
      dr *= inv;
    }
    zx = zx * scale + px;
    zy = zy * scale + py;
    zz = zz * scale + pz;
    dr = dr * Math.abs(scale) + 1;
  }
  return Math.hypot(zx, zy, zz) / Math.max(Math.abs(dr), 1e-4);
}

function mapMenger(px, py, pz, iters, hole = 1, crop = 1.05) {
  const dBox = sdBox(px, py, pz, crop);
  let d = dBox;
  let s = 1;
  const n = iters;
  for (let i = 0; i < n; i += 1) {
    let ax = ((px * s) % 2) - 1;
    let ay = ((py * s) % 2) - 1;
    let az = ((pz * s) % 2) - 1;
    if (ax < -1) ax += 2;
    if (ay < -1) ay += 2;
    if (az < -1) az += 2;
    s *= 3;
    const rx = Math.abs(1 - 3 * Math.abs(ax));
    const ry = Math.abs(1 - 3 * Math.abs(ay));
    const rz = Math.abs(1 - 3 * Math.abs(az));
    const c = (Math.min(Math.max(rx, ry), Math.min(Math.max(ry, rz), Math.max(rz, rx))) - (2 - hole)) / s;
    d = Math.max(d, c);
  }
  return d;
}

function sdBox(x, y, z, b) {
  const qx = Math.abs(x) - b;
  const qy = Math.abs(y) - b;
  const qz = Math.abs(z) - b;
  const mx = Math.max(qx, 0);
  const my = Math.max(qy, 0);
  const mz = Math.max(qz, 0);
  return Math.hypot(mx, my, mz) + Math.min(Math.max(qx, qy, qz), 0);
}

function mapTetra(px, py, pz, iters, k = 2, offset = 1) {
  const shift = offset * (k - 1);
  let x = px;
  let y = py;
  let z = pz;
  let scale = 1;
  const lod = tetraLod.on;
  let ex = tetraLod.ex;
  let ey = tetraLod.ey;
  let ez = tetraLod.ez;
  const n = iters;
  for (let i = 0; i < n; i += 1) {
    if (lod) {
      // The eye is carried through the same folds as the sample, so it stays
      // in this sphere's local space. length(eye) / scale is the world distance
      // from the camera to the sphere that would be drawn at this level.
      const rad = 1.45 / scale;
      const dist = Math.hypot(ex, ey, ez) / scale;
      if (dist > rad) {
        const pixels = Math.asin(Math.min(1, rad / dist)) * tetraLod.focalH;
        if (pixels < tetraLod.minPx) break;
      }
    }
    if (x + y < 0) {
      const tx = -y;
      y = -x;
      x = tx;
      if (lod) {
        const et = -ey;
        ey = -ex;
        ex = et;
      }
    }
    if (x + z < 0) {
      const tx = -z;
      z = -x;
      x = tx;
      if (lod) {
        const et = -ez;
        ez = -ex;
        ex = et;
      }
    }
    if (y + z < 0) {
      const ty = -z;
      z = -y;
      y = ty;
      if (lod) {
        const et = -ez;
        ez = -ey;
        ey = et;
      }
    }
    x = x * k - shift;
    y = y * k - shift;
    z = z * k - shift;
    if (lod) {
      ex = ex * k - shift;
      ey = ey * k - shift;
      ez = ez * k - shift;
    }
    scale *= k;
  }
  return (Math.hypot(x, y, z) - 1.45) / scale;
}

function smoothstep(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Precomputes one byte per pixel so recoloring is a table lookup.
 * Escape levels 0-63 are stripe (16) x edge (4). IFS levels 64-79 are
 * density brightness, and IFS iter values become log density.
 */
export function shadeLevels(buf) {
  const { w, iter, extra, alpha } = buf;
  const n = iter.length;
  if (!buf.level || buf.level.length !== n) buf.level = new Uint8Array(n);
  const level = buf.level;
  if (buf.source === 2 || buf.rgb) {
    if (buf.over) shadeOverlayLevels(buf);
    return;
  }
  if (buf.source === 1) {
    for (let i = 0; i < n; i += 1) {
      const v = iter[i];
      level[i] = 64 + Math.round(smoothstep(0.015, 0.22, v) * 31);
      iter[i] = Math.log(1 + v * 16);
      alpha[i] = 1;
    }
    if (buf.over) shadeOverlayLevels(buf);
    return;
  }
  for (let i = 0; i < n; i += 1) {
    if (!alpha[i]) {
      level[i] = 0;
      continue;
    }
    let m = Math.round((extra[i] || 0) * 15);
    if (m > 15) m = 15;
    if (m < 0) m = 0;
    let el = 0;
    if (i % w < w - 1 && alpha[i + 1]) {
      const e = Math.abs(iter[i + 1] - iter[i]) * 0.25;
      el = e >= 1 ? 3 : Math.round(e * 3);
    }
    level[i] = el * 16 + m;
  }
  if (buf.over) shadeOverlayLevels(buf);
}

function shadeOverlayLevels(buf) {
  const { w, over, overExtra, overAlpha } = buf;
  const n = over.length;
  if (!buf.overLevel || buf.overLevel.length !== n) buf.overLevel = new Uint8Array(n);
  const level = buf.overLevel;
  for (let i = 0; i < n; i += 1) {
    if (!overAlpha[i]) {
      level[i] = 0;
      continue;
    }
    let m = Math.round((overExtra[i] || 0) * 15);
    if (m > 15) m = 15;
    if (m < 0) m = 0;
    let el = 0;
    if (i % w < w - 1 && overAlpha[i + 1]) {
      const e = Math.abs(over[i + 1] - over[i]) * 0.25;
      el = e >= 1 ? 3 : Math.round(e * 3);
    }
    level[i] = el * 16 + m;
  }
  buf.overPidxKey = "";
}
