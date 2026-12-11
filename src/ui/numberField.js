const NUMBER = /^\s*([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?\s*$/i;

function parts(text) {
  const m = NUMBER.exec(String(text));
  if (!m || (!m[2] && !m[3])) return null;
  return { negative: m[1] === "-", whole: m[2] || "0", frac: m[3] ?? "", dot: m[3] !== undefined, exp: m[4] };
}

/** One unit in the last written decimal place: "1.25" → 0.01, "3" → 1, "2.5e-3" → 0.0001. */
export function stepOf(text) {
  const p = parts(text);
  if (!p) return 1;
  return Number(`1e${Number(p.exp || 0) - p.frac.length}`);
}

/**
 * Moves `text` by one unit in its last written decimal place, keeping its
 * width ("1.29" → "1.30"). Exact on the digits, so long decimals never drift.
 */
export function nudge(text, dir) {
  const p = parts(text);
  if (!p) return null;
  const places = p.frac.length;
  let n = BigInt(`${p.negative ? "-" : ""}${p.whole}${p.frac}`) + BigInt(Math.sign(dir) || 1);
  const negative = n < 0n;
  if (negative) n = -n;
  const digits = n.toString().padStart(places + 1, "0");
  const whole = digits.slice(0, digits.length - places);
  const frac = digits.slice(digits.length - places);
  return `${negative ? "-" : ""}${whole}${p.dot && places ? `.${frac}` : ""}${p.exp !== undefined ? `e${p.exp}` : ""}`;
}

/** Decimal places implied by a slider step, so the resting readout matches the slider grain. */
export function placesOf(step) {
  const p = parts(step);
  return p ? Math.max(0, p.frac.length - Number(p.exp || 0)) : 2;
}
