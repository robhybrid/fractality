import assert from "node:assert/strict";
import test from "node:test";
import { normalizeAlgo, parseAlgorithm } from "../src/algorithm.js";
import { FRACTALS } from "../src/data.js";
import { cpowc, createBuffer, escapeContext, escapePixel, fillAll } from "../src/engine/kernel.js";

test("normalizeAlgo strips spaces and case", () => {
  assert.equal(normalizeAlgo(" Z^2 + C "), "z^2+c");
});

test("parseAlgorithm maps preset strings", () => {
  const phoenix = parseAlgorithm("z^c", FRACTALS);
  assert.equal(phoenix.formula, 17);
  assert.equal(phoenix.family, "escape");

  const burning = parseAlgorithm("(|x|+i|y|)^2+c", FRACTALS);
  assert.equal(burning.id, "burning");

  const multi = parseAlgorithm("z^3+c", FRACTALS);
  assert.equal(multi.formula, 0);
  assert.equal(multi.power, 3);
});

test("parseAlgorithm keeps Julia when z^2+c is ambiguous", () => {
  const julia = FRACTALS.find((f) => f.id === "julia");
  const parsed = parseAlgorithm("z^2+c", FRACTALS, julia);
  assert.equal(parsed.id, "julia");
  assert.equal(parsed.formula, 1);
});

test("The Phoenix fractal is registered", () => {
  const f = FRACTALS.find((item) => item.id === "thephoenix");
  assert.ok(f);
  assert.equal(f.name, "The Phoenix");
  assert.equal(f.algorithm, "z^c");
  assert.equal(f.formula, 17);
});

test("cpowc matches real powers on the real line", () => {
  const [re, im] = cpowc(2, 0, 3, 0);
  assert.ok(Math.abs(re - 8) < 1e-9);
  assert.ok(Math.abs(im) < 1e-9);
});

test("custom expressions compile z, c, x, and y", () => {
  const mandel = parseAlgorithm("z*z+c", FRACTALS);
  assert.equal(mandel.formula, 18);
  assert.equal(mandel.seedPixel, false);
  assert.equal(mandel.readsXY, false);

  const julia = parseAlgorithm("z^2 + x + i*y", FRACTALS);
  assert.equal(julia.formula, 18);
  assert.equal(julia.seedPixel, true);
  assert.equal(julia.readsXY, true);

  const trig = parseAlgorithm("sin(z) + c", FRACTALS);
  assert.equal(trig.formula, 18);
  assert.equal(trig.readsXY, false);

  assert.equal(parseAlgorithm("z+", FRACTALS), null);
  assert.equal(parseAlgorithm("foo(z)", FRACTALS), null);

  const star = parseAlgorithm("z**2+c", FRACTALS);
  assert.equal(star.formula, 0);
  assert.equal(star.id, "mandelbrot");
});

test("z*z+c matches the Mandelbrot set", () => {
  const spec = parseAlgorithm("z*z+c", FRACTALS);
  const outside = createBuffer(1, 1);
  const inside = createBuffer(1, 1);
  const base = {
    family: "escape",
    formula: 18,
    prog: spec.prog,
    seedPixel: false,
    radius: 1,
    rotation: 0,
    power: 2,
    bailout: 64,
    iters: 40,
    w: 1,
    h: 1,
    juliaRe: 0,
    juliaIm: 0,
  };
  fillAll(outside, { ...base, cx: 1, cy: 1 });
  fillAll(inside, { ...base, cx: -0.5, cy: 0 });
  assert.equal(outside.alpha[0], 1);
  assert.equal(inside.alpha[0], 0);

  const classic = createBuffer(1, 1);
  fillAll(classic, { ...base, formula: 0, prog: null, cx: 0.3, cy: 0.5 });
  const custom = createBuffer(1, 1);
  fillAll(custom, { ...base, cx: 0.3, cy: 0.5 });
  assert.equal(custom.alpha[0], classic.alpha[0]);
  assert.ok(Math.abs(custom.iter[0] - classic.iter[0]) < 1e-6);
});

test("pointer expression escapes like a Julia set", () => {
  const spec = parseAlgorithm("z^2+x+iy", FRACTALS);
  const buf = createBuffer(1, 1);
  fillAll(buf, {
    family: "escape",
    formula: 18,
    prog: spec.prog,
    seedPixel: true,
    cx: 0,
    cy: 0,
    radius: 1,
    rotation: 0,
    power: 2,
    bailout: 64,
    iters: 32,
    w: 1,
    h: 1,
    juliaRe: -0.8,
    juliaIm: 0.156,
  });
  const julia = createBuffer(1, 1);
  fillAll(julia, {
    family: "escape",
    formula: 1,
    cx: 0,
    cy: 0,
    radius: 1,
    rotation: 0,
    power: 2,
    bailout: 64,
    iters: 32,
    w: 1,
    h: 1,
    juliaRe: -0.8,
    juliaIm: 0.156,
  });
  assert.equal(buf.alpha[0], julia.alpha[0]);
  assert.ok(Math.abs(buf.iter[0] - julia.iter[0]) < 1e-6);
});

test("julia overlay keeps a mandelbrot channel", () => {
  const buf = createBuffer(36, 24);
  fillAll(buf, {
    family: "escape",
    formula: 1,
    cx: -0.5,
    cy: 0,
    radius: 1.6,
    rotation: 0,
    power: 2,
    bailout: 64,
    iters: 48,
    w: 36,
    h: 24,
    juliaRe: -0.8,
    juliaIm: 0.156,
    overlayOn: true,
    skipInterior: true,
  });
  assert.ok(buf.over);
  let lake = 0;
  let escaped = 0;
  for (let i = 0; i < buf.overAlpha.length; i += 1) {
    if (buf.overAlpha[i]) escaped += 1;
    else lake += 1;
  }
  assert.ok(lake > 8, `expected mandelbrot interior, got ${lake}`);
  assert.ok(escaped > 8, `expected mandelbrot exterior, got ${escaped}`);
  assert.ok(buf.alpha.some((a) => a === 1));
});

test("formula 17 paints escape bands", () => {
  const buf = createBuffer(48, 32);
  const state = {
    family: "escape",
    formula: 17,
    cx: 0,
    cy: 0,
    radius: 1.8,
    rotation: 0,
    power: 2,
    bailout: 64,
    iters: 64,
    w: 48,
    h: 32,
    skipInterior: false,
  };
  fillAll(buf, state);
  let escaped = 0;
  let inside = 0;
  for (let i = 0; i < buf.iter.length; i += 1) {
    if (buf.alpha[i]) escaped += 1;
    else inside += 1;
  }
  assert.ok(escaped > 10, `expected escaped pixels, got ${escaped}`);
  assert.ok(inside > 10, `expected interior pixels, got ${inside}`);

  const one = createBuffer(1, 1);
  const c = escapeContext(state);
  escapePixel(one, 0, 0.2, 0.1, c);
  assert.equal(one.alpha[0], 0);
  escapePixel(one, 0, 1.6, 1.2, c);
  assert.equal(one.alpha[0], 1);
});
