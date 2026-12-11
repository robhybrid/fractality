import { BUDGET } from "../budget.js";
import { RAY_FOCAL, RAY_ITER_CAP, mapScene, sceneRadius } from "./kernel.js";

/**
 * Free-flight camera for the ray-marched fractals. The camera is a position
 * plus a view direction given as yaw and pitch, so the old orbit view
 * (looking at the origin from `dist` away) is just one particular pose.
 * Every move is scaled by the distance estimate at the camera, which is a
 * lower bound on the distance to the surface, so flying in never passes
 * through it and the same input keeps working at any depth.
 */

const BASE_ITERS = [BUDGET.bulbIter, BUDGET.boxIter, BUDGET.mengerIter, BUDGET.tetraIter, BUDGET.juliabulbIter, BUDGET.quatIter, BUDGET.hybridIter, BUDGET.marbleIter];
// Extra fractal iterations per halving of the gap to the surface, roughly log(2) / log(per-iteration scale).
const ITER_RATE = [0.3, 0.3, 0.63, 1, 0.3, 0.35, 0.3, 0.55];
const MAX_PITCH = 1.45;

/** Camera axes. Roll turns right and up about forward, so forward depends on yaw and pitch only. */
export function basis(yaw, pitch, roll = 0) {
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const forward = [-cp * Math.sin(yaw), -sp, -cp * Math.cos(yaw)];
  const level = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const levelUp = [
    level[1] * forward[2] - level[2] * forward[1],
    level[2] * forward[0] - level[0] * forward[2],
    level[0] * forward[1] - level[1] * forward[0],
  ];
  if (!roll) return { forward, right: level, up: levelUp };
  const c = Math.cos(roll);
  const s = Math.sin(roll);
  return {
    forward,
    right: level.map((v, i) => c * v + s * levelUp[i]),
    up: levelUp.map((v, i) => c * v - s * level[i]),
  };
}

export function lookCamera(eye, yaw, pitch, roll = 0) {
  return { eye: eye.slice(), ...basis(yaw, pitch, roll) };
}

/**
 * A screen-space drag (x right, y down) as yaw and pitch changes for a camera
 * rolled by `roll`, so dragging right always turns the view toward screen right.
 */
export function lookDelta(dx, dy, roll = 0) {
  const c = Math.cos(roll);
  const s = Math.sin(roll);
  return { right: dx * c + dy * s, up: dx * s - dy * c };
}

/** World direction of a camera-space move [right, up, forward]. */
export function moveDir(cam, move) {
  const d = [0, 1, 2].map((i) => cam.right[i] * move[0] + cam.up[i] * move[1] + cam.forward[i] * move[2]);
  const len = Math.hypot(d[0], d[1], d[2]) || 1;
  return d.map((v) => v / len);
}

/**
 * One frame of free flight. `move` is camera-space [right, up, forward]; its
 * length scales the speed. `reach` is how far the travel line runs before it
 * meets the surface: Infinity when the line leaves the shape clear, and the
 * gap (a lower bound on the distance to the surface in every direction) when
 * nothing better is known. Speed is `speed` times half the reach per second,
 * never less than the gap, and one step never covers more than half the
 * reach, so the camera slows as it nears what it flies at and never crosses
 * it. A clear line moves at the `open` scale. Inside the surface (gap 0) the
 * camera moves at `escape` per second to get out.
 */
export function flyStep(eye, cam, move, gap, dt, speed = 1.2, escape = 0.05, reach = gap, open = gap * 3) {
  const len = Math.hypot(move[0], move[1], move[2]);
  if (!(len > 1e-6) || !(dt > 0)) return eye;
  const dir = moveDir(cam, move);
  let dist;
  if (!(gap > 0)) dist = escape * dt * len;
  else {
    const g = Math.max(gap, BUDGET.minGap);
    const clear = !Number.isFinite(reach);
    const room = clear ? Math.max(g, open) : Math.max(g, reach);
    dist = Math.min(Math.max(g, room * 0.5) * speed * dt * len, clear ? room : room * 0.5);
  }
  return eye.map((v, i) => v + dir[i] * dist);
}

/** Where the old orbit camera sat: `dist` from the origin, looking at it. */
export function orbitEye(yaw, pitch, dist) {
  const cp = Math.cos(pitch);
  return [dist * cp * Math.sin(yaw), dist * Math.sin(pitch), dist * cp * Math.cos(yaw)];
}

export function angles(dir) {
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  return {
    yaw: Math.atan2(-dir[0], -dir[2]),
    pitch: clampPitch(Math.asin(Math.max(-1, Math.min(1, -dir[1] / len)))),
  };
}

export function clampPitch(p) {
  return Math.max(-MAX_PITCH, Math.min(MAX_PITCH, p));
}

export function wrapAngle(a) {
  return a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;
}

/** Unit ray through screen point (nx, ny) in [-1, 1], with +ny up, matching the kernel. */
export function pixelRay(cam, nx, ny, aspect) {
  const d = [0, 1, 2].map((k) => cam.forward[k] * RAY_FOCAL + cam.right[k] * nx * aspect + cam.up[k] * ny);
  const len = Math.hypot(d[0], d[1], d[2]) || 1;
  return [d[0] / len, d[1] / len, d[2] / len];
}

export function itersAt(shape, depth) {
  const base = BASE_ITERS[shape] ?? 5;
  return Math.min(RAY_ITER_CAP[shape] ?? base, base + Math.max(0, depth) * (ITER_RATE[shape] ?? 0.5));
}

function rawGap(eye, shape, power, iters, jx = 0, jy = 0, jz = 0, shift = null) {
  const r = Math.hypot(eye[0], eye[1], eye[2]);
  const bound = sceneRadius(shape, power, shift);
  // Far outside the bounding sphere the estimators get loose; the sphere is a safe lower bound there.
  if (r > bound * 1.5) return r - bound;
  return mapScene(eye[0], eye[1], eye[2], shape | 0, power, Math.round(iters), jx, jy, jz, shift);
}

/**
 * Distance estimate at the camera and the iteration count to render with.
 * More iterations carve the shape finer, so the gap is only a safe bound
 * for the surface drawn with the same count. The count moves one step at a
 * time and refuses a step that would suddenly put the camera next to new
 * surface, which keeps the detail from running away on dense formulas.
 */
export function probe(eye, shape, power, homeGap, prev = null, jx = 0, jy = 0, jz = 0, shift = null) {
  const base = BASE_ITERS[shape] ?? 5;
  // The tetrahedron splits per sphere from how large it is on screen, so a
  // closer camera must not raise the iteration cap for the whole shape.
  if ((shape | 0) === 3) {
    const iters = RAY_ITER_CAP[3];
    const gap = rawGap(eye, shape, power, iters, jx, jy, jz, shift);
    return { gap: gap > 0 ? gap : 0, iters };
  }
  let iters = prev ?? base;
  let gap = rawGap(eye, shape, power, iters, jx, jy, jz, shift);
  const want = itersAt(shape, depthOf(gap, homeGap));
  if (want >= iters + 0.6 && iters < (RAY_ITER_CAP[shape] ?? base)) {
    const finer = rawGap(eye, shape, power, iters + 1, jx, jy, jz, shift);
    if (finer > gap * 0.75) {
      iters += 1;
      gap = finer;
    }
  } else if (want <= iters - 0.6 && iters > base) {
    iters -= 1;
    gap = rawGap(eye, shape, power, iters, jx, jy, jz, shift);
  }
  return { gap: gap > 0 ? gap : 0, iters };
}

export function gapAt(eye, shape, power, homeGap, iters, jx = 0, jy = 0, jz = 0, shift = null) {
  return probe(eye, shape, power, homeGap, iters, jx, jy, jz, shift).gap;
}

export function baseGap(eye, shape, power, jx = 0, jy = 0, jz = 0, shift = null) {
  const iters = (shape | 0) === 3 ? RAY_ITER_CAP[3] : (BASE_ITERS[shape] ?? 5);
  return Math.max(1e-3, rawGap(eye, shape, power, iters, jx, jy, jz, shift));
}

export function depthOf(gap, homeGap) {
  return Math.max(0, Math.log2(homeGap / Math.max(gap, BUDGET.minGap)));
}

/** March one ray on the main thread; returns the hit distance, -1 when the ray leaves the shape clear, or -2 when it runs out of steps. */
export function march(eye, dir, shape, power, iters, maxSteps = 300, jx = 0, jy = 0, jz = 0, shift = null) {
  const bound = sceneRadius(shape, power, shift);
  const b = eye[0] * dir[0] + eye[1] * dir[1] + eye[2] * dir[2];
  const c = eye[0] ** 2 + eye[1] ** 2 + eye[2] ** 2 - bound * bound;
  const disc = b * b - c;
  if (disc <= 0) return -1;
  const far = -b + Math.sqrt(disc);
  if (far <= 0) return -1;
  let t = Math.max(0, -b - Math.sqrt(disc));
  for (let i = 0; i < maxSteps && t <= far; i += 1) {
    const d = mapScene(eye[0] + dir[0] * t, eye[1] + dir[1] * t, eye[2] + dir[2] * t, shape, power, Math.round(iters), jx, jy, jz, shift);
    const eps = Math.max(1e-13, t * 1e-3);
    if (d < eps) return t;
    t += Math.min(0.4, Math.max(eps * 0.5, d * 0.92));
  }
  return t > far ? -1 : -2;
}

/**
 * Distance from the eye to the point the view orbits around. Far from the
 * object that is the point on the view line nearest the origin, so the
 * home view still spins around the middle; close in it is the surface
 * under the screen center.
 */
export function pivotDistance(eye, yaw, pitch, shape, power, gap, iters, jx = 0, jy = 0, jz = 0, shift = null) {
  const { forward } = basis(yaw, pitch);
  const toCenter = -(eye[0] * forward[0] + eye[1] * forward[1] + eye[2] * forward[2]);
  const hit = march(eye, forward, shape, power, iters, 300, jx, jy, jz, shift);
  const near = hit > 0 ? hit : Math.max(gap * 2, toCenter);
  const r = Math.hypot(eye[0], eye[1], eye[2]) || 1;
  const s = Math.max(0, Math.min(1, (gap / r - 0.1) / 0.2));
  const far = toCenter > gap ? toCenter : near;
  return Math.max(gap * 0.5, near + (far - near) * s, BUDGET.minGap);
}

/** Ray-march work for a camera this close to the surface. */
export function rayDetail(shape, gap, homeGap, iterScale, iters = null) {
  const depth = depthOf(gap, homeGap);
  const steps = Math.round(Math.min(BUDGET.maxRaySteps, (BUDGET.defaultSteps + depth * 2.5) * iterScale));
  return { iters: iters ?? Math.max(3, Math.round(itersAt(shape, depth))), steps: Math.max(BUDGET.minSteps, steps), depth };
}
