import assert from "node:assert/strict";
import test from "node:test";
import { mapMarble, mapScene, sceneRadius } from "../src/engine/kernel.js";

const SCALE = 1.8;
const ANG1 = -0.12;
const ANG2 = 0.5;
const SHIFT = [-2.12, -2.75, 0.49];

function reference(px, py, pz, scale, ang1, ang2, shift, iters) {
  const s1 = Math.sin(ang1);
  const c1 = Math.cos(ang1);
  const s2 = Math.sin(ang2);
  const c2 = Math.cos(ang2);
  let x = px;
  let y = py;
  let z = pz;
  let w = 1;
  for (let i = 0; i < iters; i += 1) {
    x = Math.abs(x);
    y = Math.abs(y);
    z = Math.abs(z);
    const x1 = c1 * x + s1 * y;
    const y1 = c1 * y - s1 * x;
    x = x1;
    y = y1;
    let a = Math.min(x - y, 0);
    x -= a;
    y += a;
    a = Math.min(x - z, 0);
    x -= a;
    z += a;
    a = Math.min(y - z, 0);
    y -= a;
    z += a;
    const y2 = c2 * y + s2 * z;
    const z2 = c2 * z - s2 * y;
    y = y2;
    z = z2;
    x = x * scale + shift[0];
    y = y * scale + shift[1];
    z = z * scale + shift[2];
    w *= scale;
  }
  const bx = Math.abs(x) - 6;
  const by = Math.abs(y) - 6;
  const bz = Math.abs(z) - 6;
  const mx = Math.max(bx, 0);
  const my = Math.max(by, 0);
  const mz = Math.max(bz, 0);
  return (Math.min(Math.max(bx, by, bz), 0) + Math.hypot(mx, my, mz)) / Math.max(w, 1e-6);
}

test("marble distance matches the Marble Marcher KIFS folds", () => {
  const points = [
    [0, 0, 0],
    [1, 0.5, -0.2],
    [-2, 2.5, 1],
    [3, -1, 0.4],
    [-0.5, -0.5, -0.5],
  ];
  for (const [x, y, z] of points) {
    for (const n of [4, 8, 12, 16]) {
      const got = mapMarble(x, y, z, SCALE, n, ANG1, ANG2, SHIFT).d;
      const want = reference(x, y, z, SCALE, ANG1, ANG2, SHIFT, n);
      assert.ok(Math.abs(got - want) < 1e-10, `iters=${n} at (${x},${y},${z}): ${got} vs ${want}`);
    }
  }
});

test("mapScene routes formula 7 to the marble estimator", () => {
  const d = mapScene(1, 0.2, -0.4, 7, SCALE, 10, ANG1, ANG2, 0, SHIFT);
  const ref = mapMarble(1, 0.2, -0.4, SCALE, 10, ANG1, ANG2, SHIFT).d;
  assert.equal(d, ref);
});

test("sceneRadius for marble grows with offset and shrinks with scale", () => {
  const tight = sceneRadius(7, 2.1, [-1, -1, 0]);
  const wide = sceneRadius(7, 1.5, [-6, -3, 0]);
  assert.ok(wide > tight);
  assert.ok(tight >= 6);
  assert.ok(wide <= 24);
});

test("marble orbit trap accumulates with the fold colour", () => {
  const { orbit } = mapMarble(0.2, 0.1, 0, SCALE, 8, ANG1, ANG2, SHIFT, [0.42, 0.38, 0.19]);
  assert.ok(orbit.every((v) => Number.isFinite(v)));
  assert.ok(orbit.some((v) => v !== 0));
});
