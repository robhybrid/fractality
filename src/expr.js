/**
 * Complex expressions for the Custom fractal.
 *
 * z is the iterate, c is the plane point, x and y are the pointer
 * (the same constant the Julia pad edits), p is the power slider, i is √−1.
 * |z| is the modulus. Functions: sin cos tan exp log ln sqrt conj re im abs arg sinh cosh.
 */

export const CUSTOM_FORMULA = 18;

export function normalizeAlgo(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/×/g, "*")
    .replace(/·/g, "*")
    .replace(/\*\*/g, "^");
}

const OP = {
  Z: 1,
  C: 2,
  X: 3,
  Y: 4,
  I: 5,
  P: 6,
  CONST: 7,
  ADD: 8,
  SUB: 9,
  MUL: 10,
  DIV: 11,
  POW: 12,
  NEG: 13,
  CONJ: 14,
  ABS: 15,
  RE: 16,
  IM: 17,
  SIN: 18,
  COS: 19,
  EXP: 20,
  LOG: 21,
  SQRT: 22,
  TAN: 23,
  SINH: 24,
  COSH: 25,
  ARG: 26,
};

const FNS = {
  sin: OP.SIN,
  cos: OP.COS,
  tan: OP.TAN,
  exp: OP.EXP,
  log: OP.LOG,
  ln: OP.LOG,
  sqrt: OP.SQRT,
  conj: OP.CONJ,
  re: OP.RE,
  im: OP.IM,
  abs: OP.ABS,
  arg: OP.ARG,
  sinh: OP.SINH,
  cosh: OP.COSH,
};

const VARS = { z: OP.Z, c: OP.C, x: OP.X, y: OP.Y, i: OP.I, p: OP.P };
const WORDS = Object.keys(FNS).concat(Object.keys(VARS)).sort((a, b) => b.length - a.length);

/** `iy` is i·y. Longest known name wins, so `cosh` stays one function. */
function splitIdent(word) {
  if (FNS[word] || VARS[word]) return [word];
  const parts = [];
  let i = 0;
  while (i < word.length) {
    const found = WORDS.find((w) => word.startsWith(w, i));
    if (!found) return null;
    parts.push(found);
    i += found.length;
  }
  return parts;
}

const SX = new Float64Array(64);
const SY = new Float64Array(64);
const OUT = [0, 0];

function tokenize(s) {
  const tokens = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if ((c >= "0" && c <= "9") || (c === "." && s[i + 1] >= "0" && s[i + 1] <= "9")) {
      let j = i + 1;
      while (j < s.length && ((s[j] >= "0" && s[j] <= "9") || s[j] === ".")) j += 1;
      const v = Number(s.slice(i, j));
      if (!Number.isFinite(v)) return null;
      tokens.push({ t: "num", v });
      i = j;
      continue;
    }
    if (c >= "a" && c <= "z") {
      let j = i + 1;
      while (j < s.length && s[j] >= "a" && s[j] <= "z") j += 1;
      const parts = splitIdent(s.slice(i, j));
      if (!parts) return null;
      for (const part of parts) tokens.push({ t: "id", v: part });
      i = j;
      continue;
    }
    if ("+-*/^()|".includes(c)) {
      tokens.push({ t: "op", v: c });
      i += 1;
      continue;
    }
    return null;
  }
  return tokens;
}

function compileTokens(tokens) {
  let i = 0;
  const peek = () => tokens[i];
  const eatOp = (v) => {
    const tok = tokens[i];
    if (tok && tok.t === "op" && tok.v === v) {
      i += 1;
      return true;
    }
    return false;
  };
  const startsAtom = () => {
    const tok = tokens[i];
    if (!tok) return false;
    if (tok.t === "num" || tok.t === "id") return true;
    return tok.t === "op" && (tok.v === "(" || tok.v === "|");
  };

  function parseExpr() {
    let left = parseProd();
    if (!left) return null;
    while (true) {
      if (eatOp("+")) {
        const right = parseProd();
        if (!right) return null;
        left = { k: "op", op: OP.ADD, kids: [left, right] };
      } else if (eatOp("-")) {
        const right = parseProd();
        if (!right) return null;
        left = { k: "op", op: OP.SUB, kids: [left, right] };
      } else break;
    }
    return left;
  }

  function parseProd() {
    let left = parseUnary();
    if (!left) return null;
    while (true) {
      if (eatOp("*")) {
        const right = parseUnary();
        if (!right) return null;
        left = { k: "op", op: OP.MUL, kids: [left, right] };
      } else if (eatOp("/")) {
        const right = parseUnary();
        if (!right) return null;
        left = { k: "op", op: OP.DIV, kids: [left, right] };
      } else if (startsAtom()) {
        const right = parseUnary();
        if (!right) return null;
        left = { k: "op", op: OP.MUL, kids: [left, right] };
      } else break;
    }
    return left;
  }

  function parseUnary() {
    if (eatOp("+")) return parseUnary();
    if (eatOp("-")) {
      const inner = parseUnary();
      if (!inner) return null;
      return { k: "op", op: OP.NEG, kids: [inner] };
    }
    return parsePower();
  }

  function parsePower() {
    const left = parseAtom();
    if (!left) return null;
    if (!eatOp("^")) return left;
    const right = parseUnary();
    if (!right) return null;
    return { k: "op", op: OP.POW, kids: [left, right] };
  }

  function parseAtom() {
    if (eatOp("|")) {
      const inner = parseExpr();
      if (!inner || !eatOp("|")) return null;
      return { k: "op", op: OP.ABS, kids: [inner] };
    }
    if (eatOp("(")) {
      const inner = parseExpr();
      if (!inner || !eatOp(")")) return null;
      return inner;
    }
    const tok = peek();
    if (!tok) return null;
    if (tok.t === "num") {
      i += 1;
      return { k: "num", v: tok.v };
    }
    if (tok.t === "id") {
      i += 1;
      const fn = FNS[tok.v];
      if (fn) {
        if (!eatOp("(")) return null;
        const arg = parseExpr();
        if (!arg || !eatOp(")")) return null;
        return { k: "op", op: fn, kids: [arg] };
      }
      const variable = VARS[tok.v];
      if (!variable) return null;
      return { k: "var", op: variable };
    }
    return null;
  }

  const ast = parseExpr();
  if (!ast || i !== tokens.length) return null;
  return ast;
}

function flatten(node, out, reads) {
  if (node.k === "num") {
    out.push(OP.CONST, node.v, 0);
    return true;
  }
  if (node.k === "var") {
    if (node.op === OP.C) reads.c = true;
    if (node.op === OP.X) reads.x = true;
    if (node.op === OP.Y) reads.y = true;
    out.push(node.op);
    return true;
  }
  for (const kid of node.kids) {
    if (!flatten(kid, out, reads)) return false;
  }
  out.push(node.op);
  return out.length < 400;
}

/**
 * Compile an expression to a program the workers can run.
 * Returns null when the text is empty or not a valid expression.
 * seedPixel is set when c is absent, so the orbit starts at the plane point
 * (a Julia-style picture driven by x and y).
 */
export function compileExpr(raw) {
  const s = normalizeAlgo(raw);
  if (!s) return null;
  const tokens = tokenize(s);
  if (!tokens || !tokens.length) return null;
  const ast = compileTokens(tokens);
  if (!ast) return null;
  const reads = { c: false, x: false, y: false };
  const prog = [];
  if (!flatten(ast, prog, reads)) return null;
  return {
    prog,
    readsC: reads.c,
    readsXY: reads.x || reads.y,
    seedPixel: !reads.c,
  };
}

function cexp(x, y) {
  if (x > 40) return [1e150, 0];
  if (x < -40) return [0, 0];
  const e = Math.exp(x);
  return [e * Math.cos(y), e * Math.sin(y)];
}

function clog(x, y) {
  const r2 = x * x + y * y;
  if (r2 < 1e-30) return [-40, 0];
  return [0.5 * Math.log(r2), Math.atan2(y, x)];
}

function cpow(ax, ay, bx, by) {
  if (ax === 0 && ay === 0) {
    if (bx === 0 && by === 0) return [1, 0];
    if (bx > 0 && by === 0) return [0, 0];
    return [1e150, 0];
  }
  const [lx, ly] = clog(ax, ay);
  return cexp(bx * lx - by * ly, bx * ly + by * lx);
}

function fail() {
  OUT[0] = NaN;
  OUT[1] = NaN;
  return OUT;
}

/** One iteration. The returned array is reused; copy the components immediately. */
export function stepExpr(prog, zx, zy, cx, cy, mx, my, power) {
  if (!prog || !prog.length) return fail();
  let sp = 0;
  for (let ip = 0; ip < prog.length; ip += 1) {
    const op = prog[ip];
    if (op === OP.Z) {
      SX[sp] = zx;
      SY[sp] = zy;
      sp += 1;
    } else if (op === OP.C) {
      SX[sp] = cx;
      SY[sp] = cy;
      sp += 1;
    } else if (op === OP.X) {
      SX[sp] = mx;
      SY[sp] = 0;
      sp += 1;
    } else if (op === OP.Y) {
      SX[sp] = my;
      SY[sp] = 0;
      sp += 1;
    } else if (op === OP.I) {
      SX[sp] = 0;
      SY[sp] = 1;
      sp += 1;
    } else if (op === OP.P) {
      SX[sp] = power;
      SY[sp] = 0;
      sp += 1;
    } else if (op === OP.CONST) {
      SX[sp] = prog[ip + 1];
      SY[sp] = prog[ip + 2];
      sp += 1;
      ip += 2;
    } else if (op === OP.ADD || op === OP.SUB || op === OP.MUL || op === OP.DIV || op === OP.POW) {
      if (sp < 2) return fail();
      sp -= 1;
      const bx = SX[sp];
      const by = SY[sp];
      const ax = SX[sp - 1];
      const ay = SY[sp - 1];
      if (op === OP.ADD) {
        SX[sp - 1] = ax + bx;
        SY[sp - 1] = ay + by;
      } else if (op === OP.SUB) {
        SX[sp - 1] = ax - bx;
        SY[sp - 1] = ay - by;
      } else if (op === OP.MUL) {
        SX[sp - 1] = ax * bx - ay * by;
        SY[sp - 1] = ax * by + ay * bx;
      } else if (op === OP.DIV) {
        const d = bx * bx + by * by;
        if (d < 1e-24) {
          SX[sp - 1] = 1e150;
          SY[sp - 1] = 0;
        } else {
          SX[sp - 1] = (ax * bx + ay * by) / d;
          SY[sp - 1] = (ay * bx - ax * by) / d;
        }
      } else {
        const r = cpow(ax, ay, bx, by);
        SX[sp - 1] = r[0];
        SY[sp - 1] = r[1];
      }
    } else if (sp < 1) {
      return fail();
    } else if (op === OP.NEG) {
      SX[sp - 1] = -SX[sp - 1];
      SY[sp - 1] = -SY[sp - 1];
    } else if (op === OP.CONJ) {
      SY[sp - 1] = -SY[sp - 1];
    } else if (op === OP.ABS) {
      SX[sp - 1] = Math.hypot(SX[sp - 1], SY[sp - 1]);
      SY[sp - 1] = 0;
    } else if (op === OP.RE) {
      SY[sp - 1] = 0;
    } else if (op === OP.IM) {
      SX[sp - 1] = SY[sp - 1];
      SY[sp - 1] = 0;
    } else if (op === OP.ARG) {
      SX[sp - 1] = Math.atan2(SY[sp - 1], SX[sp - 1]);
      SY[sp - 1] = 0;
    } else if (op === OP.SIN || op === OP.COS || op === OP.TAN || op === OP.SINH || op === OP.COSH) {
      const x = SX[sp - 1];
      const y = SY[sp - 1];
      if (Math.abs(y) > 40 || Math.abs(x) > 40) {
        SX[sp - 1] = 1e150;
        SY[sp - 1] = 0;
      } else if (op === OP.SIN) {
        SX[sp - 1] = Math.sin(x) * Math.cosh(y);
        SY[sp - 1] = Math.cos(x) * Math.sinh(y);
      } else if (op === OP.COS) {
        SX[sp - 1] = Math.cos(x) * Math.cosh(y);
        SY[sp - 1] = -Math.sin(x) * Math.sinh(y);
      } else if (op === OP.SINH) {
        SX[sp - 1] = Math.sinh(x) * Math.cos(y);
        SY[sp - 1] = Math.cosh(x) * Math.sin(y);
      } else if (op === OP.COSH) {
        SX[sp - 1] = Math.cosh(x) * Math.cos(y);
        SY[sp - 1] = Math.sinh(x) * Math.sin(y);
      } else {
        const snx = Math.sin(x) * Math.cosh(y);
        const sny = Math.cos(x) * Math.sinh(y);
        const csx = Math.cos(x) * Math.cosh(y);
        const csy = -Math.sin(x) * Math.sinh(y);
        const d = csx * csx + csy * csy;
        if (d < 1e-24) {
          SX[sp - 1] = 1e150;
          SY[sp - 1] = 0;
        } else {
          SX[sp - 1] = (snx * csx + sny * csy) / d;
          SY[sp - 1] = (sny * csx - snx * csy) / d;
        }
      }
    } else if (op === OP.EXP) {
      const r = cexp(SX[sp - 1], SY[sp - 1]);
      SX[sp - 1] = r[0];
      SY[sp - 1] = r[1];
    } else if (op === OP.LOG) {
      const r = clog(SX[sp - 1], SY[sp - 1]);
      SX[sp - 1] = r[0];
      SY[sp - 1] = r[1];
    } else if (op === OP.SQRT) {
      const r = cpow(SX[sp - 1], SY[sp - 1], 0.5, 0);
      SX[sp - 1] = r[0];
      SY[sp - 1] = r[1];
    } else return fail();
    if (sp > 60) return fail();
  }
  if (sp !== 1 || !Number.isFinite(SX[0]) || !Number.isFinite(SY[0])) return fail();
  OUT[0] = SX[0];
  OUT[1] = SY[0];
  return OUT;
}
