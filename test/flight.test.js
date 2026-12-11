import assert from "node:assert/strict";
import test from "node:test";
import { basis, flyStep, lookCamera, lookDelta, march, moveDir, orbitEye, probe } from "../src/engine/flight.js";
import { RAY_PARAM_SPECS, getRayParams, mapScene, rayParamDefaults, sceneRadius, setRayParams } from "../src/engine/kernel.js";

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const close = (a, b, eps = 1e-12) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test("roll turns right and up about a fixed forward", () => {
  const flat = basis(0.7, 0.3);
  const rolled = basis(0.7, 0.3, 0.9);
  assert.deepEqual(rolled.forward, flat.forward);
  for (const [a, b] of [["right", "up"], ["right", "forward"], ["up", "forward"]]) close(dot(rolled[a], rolled[b]), 0);
  close(dot(rolled.right, rolled.right), 1);
  close(dot(rolled.up, rolled.up), 1);
  close(dot(rolled.right, flat.right), Math.cos(0.9));
  close(dot(rolled.right, flat.up), Math.sin(0.9));
  assert.deepEqual(basis(0.7, 0.3, 0), flat);
});

test("lookDelta keeps screen directions under roll", () => {
  const level = lookDelta(10, 0, 0);
  close(level.right, 10);
  close(level.up, 0);
  const quarter = lookDelta(10, 0, Math.PI / 2);
  close(quarter.right, 10 * Math.cos(Math.PI / 2));
  close(quarter.up, 10);
  close(lookDelta(0, -10, 0).up, 10);
});

test("flyStep moves in camera space and never more than half the gap", () => {
  const eye = [0, 0, 3];
  const cam = lookCamera(eye, 0, 0, 0);
  const forward = flyStep(eye, cam, [0, 0, 1], 1, 0.1, 1.2);
  close(forward[2], 3 - 0.12);
  const right = flyStep(eye, cam, [1, 0, 0], 1, 0.1, 1.2);
  close(right[0], 0.12);
  const up = flyStep(eye, cam, [0, 1, 0], 1, 0.1, 1.2);
  close(up[1], 0.12);
  const capped = flyStep(eye, cam, [0, 0, 3], 0.01, 1, 50);
  close(Math.hypot(capped[0] - eye[0], capped[1] - eye[1], capped[2] - eye[2]), 0.005);
  assert.deepEqual(flyStep(eye, cam, [0, 0, 0], 1, 0.1), eye);
});

test("flyStep speeds up with clear room ahead but stops short of it", () => {
  const eye = [0, 0, 3];
  const cam = lookCamera(eye, 0, 0, 0);
  const step = (reach, dt = 0.1, speed = 1.2) => 3 - flyStep(eye, cam, [0, 0, 1], 0.01, dt, speed, 0.05, reach)[2];
  close(step(1), 0.5 * 1.2 * 0.1);
  close(step(0.04), 0.02 * 1.2 * 0.1);
  close(step(0.04, 1, 50), 0.02);
  close(step(0.002), 0.01 * 1.2 * 0.1);
  close(3 - flyStep(eye, cam, [0, 0, 1], 0.01, 1, 50, 0.05, Infinity, 0.2)[2], 0.2);
});

test("flyStep keeps moving when the camera ends up inside the surface", () => {
  const eye = [0, 0, 0];
  const cam = lookCamera(eye, 0, 0, 0);
  const out = flyStep(eye, cam, [0, 0, -1], 0, 0.1, 1.2, 0.5);
  close(out[2], 0.05);
});

test("flying straight at the Mandelbulb never crosses its surface", () => {
  setRayParams(0, null);
  let eye = orbitEye(0.55, 0.35, 2.55);
  let iters = null;
  const home = probe(eye, 0, 8, 1).gap;
  for (let i = 0; i < 400; i += 1) {
    const found = probe(eye, 0, 8, home, iters);
    iters = found.iters;
    const cam = lookCamera(eye, 0.55, 0.35, 0);
    const hit = march(eye, moveDir(cam, [0, 0, 1]), 0, 8, iters, 160);
    eye = flyStep(eye, cam, [0, 0, 1], found.gap, 1 / 30, 3.6, 0.05, hit > 0 ? hit : hit === -1 ? Infinity : found.gap, home);
  }
  assert.ok(mapScene(eye[0], eye[1], eye[2], 0, 8, iters) > 0);
});

test("ray param defaults match the classic shapes", () => {
  for (let shape = 0; shape < RAY_PARAM_SPECS.length; shape += 1) setRayParams(shape, null);
  const p = [0.31, -0.42, 0.57];
  const before = [0, 1, 2, 3, 4, 5, 6].map((shape) => mapScene(...p, shape, shape === 1 ? -1.5 : 8, 6, -0.2, 0.65, 0.1));
  for (let shape = 0; shape < RAY_PARAM_SPECS.length; shape += 1) setRayParams(shape, rayParamDefaults(shape));
  const after = [0, 1, 2, 3, 4, 5, 6].map((shape) => mapScene(...p, shape, shape === 1 ? -1.5 : 8, 6, -0.2, 0.65, 0.1));
  assert.deepEqual(after, before);
  assert.equal(sceneRadius(1, -1.5), 10);
});

test("ray params reshape each formula and clamp to their ranges", () => {
  const p = [0.31, -0.42, 0.57];
  for (const shape of [0, 1, 2, 3, 5]) {
    setRayParams(shape, null);
    const base = mapScene(...p, shape, shape === 1 ? -1.5 : 8, 6, -0.2, 0.65, 0.1);
    const specs = RAY_PARAM_SPECS[shape];
    setRayParams(shape, specs.map((s) => s.min + (s.max - s.min) * 0.8));
    const changed = mapScene(...p, shape, shape === 1 ? -1.5 : 8, 6, -0.2, 0.65, 0.1);
    assert.notEqual(changed, base, `shape ${shape}`);
    setRayParams(shape, null);
  }
  setRayParams(3, [99, -99]);
  assert.deepEqual(getRayParams(3), [3, 0.5]);
  setRayParams(3, null);
  assert.deepEqual(getRayParams(3), [2, 1]);
});
