/** Variable bindings available to conditions and successor expressions. */
export type Env = Readonly<Record<string, number>>;

/** A compiled arithmetic/boolean expression. Booleans are 1 / 0. */
export type CompiledExpr = (env: Env) => number;

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  atan2: Math.atan2,
  sqrt: Math.sqrt,
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
  pow: Math.pow,
  exp: Math.exp,
  log: Math.log,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  sign: Math.sign,
  hypot: Math.hypot,
  /** degrees → radians */
  rad: (d) => (d * Math.PI) / 180,
  /** radians → degrees */
  deg: (r) => (r * 180) / Math.PI,
};

const CONSTANTS: Record<string, number> = { PI: Math.PI, E: Math.E };

type Token =
  | { type: 'num'; value: number }
  | { type: 'id'; value: string }
  | { type: 'op'; value: string }
  | { type: 'end' };

const OPS = ['<=', '>=', '==', '!=', '&&', '||', '+', '-', '*', '/', '%', '^', '(', ')', ',', '<', '>', '!', '='];

const END: Token = { type: 'end' };

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    const next = src[i + 1] ?? '';
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i++;
      continue;
    }
    if ((c >= '0' && c <= '9') || (c === '.' && next >= '0' && next <= '9')) {
      const m = /^\d*\.?\d+(?:[eE][+-]?\d+)?|^\d+\.?(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new SyntaxError(`bad number at ${i} in "${src}"`);
      out.push({ type: 'num', value: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_]\w*/.exec(src.slice(i))!;
      out.push({ type: 'id', value: m[0] });
      i += m[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new SyntaxError(`unexpected character "${c}" at ${i} in "${src}"`);
    out.push({ type: 'op', value: op });
    i += op.length;
  }
  out.push({ type: 'end' });
  return out;
}

/**
 * Compile an expression such as `x * 0.7`, `n > 0 && len >= 2`, `sin(rad(a)) * 10`.
 * Supports + - * / % ^ (right-assoc), comparisons, && || !, unary minus, parentheses,
 * the constants PI and E, and the Math-style functions listed in `FUNCTIONS`.
 * Variables are looked up in the env at evaluation time; unknown ones throw.
 */
export function compileExpr(src: string): CompiledExpr {
  const tokens = tokenize(src);
  let pos = 0;
  const peek = (): Token => tokens[pos] ?? END;
  const isOp = (v: string) => {
    const t = peek();
    return t.type === 'op' && t.value === v;
  };
  const take = (v: string) => {
    if (!isOp(v)) throw new SyntaxError(`expected "${v}" in "${src}"`);
    pos++;
  };

  function parseOr(): CompiledExpr {
    let left = parseAnd();
    while (isOp('||')) {
      pos++;
      const right = parseAnd();
      const l = left;
      left = (e) => (l(e) !== 0 || right(e) !== 0 ? 1 : 0);
    }
    return left;
  }
  function parseAnd(): CompiledExpr {
    let left = parseCmp();
    while (isOp('&&')) {
      pos++;
      const right = parseCmp();
      const l = left;
      left = (e) => (l(e) !== 0 && right(e) !== 0 ? 1 : 0);
    }
    return left;
  }
  function parseCmp(): CompiledExpr {
    const left = parseAdd();
    for (const op of ['<=', '>=', '==', '!=', '<', '>', '=']) {
      if (isOp(op)) {
        pos++;
        const right = parseAdd();
        switch (op) {
          case '<':
            return (e) => (left(e) < right(e) ? 1 : 0);
          case '<=':
            return (e) => (left(e) <= right(e) ? 1 : 0);
          case '>':
            return (e) => (left(e) > right(e) ? 1 : 0);
          case '>=':
            return (e) => (left(e) >= right(e) ? 1 : 0);
          case '!=':
            return (e) => (left(e) !== right(e) ? 1 : 0);
          default:
            return (e) => (left(e) === right(e) ? 1 : 0);
        }
      }
    }
    return left;
  }
  function parseAdd(): CompiledExpr {
    let left = parseMul();
    for (;;) {
      if (isOp('+')) {
        pos++;
        const r = parseMul();
        const l = left;
        left = (e) => l(e) + r(e);
      } else if (isOp('-')) {
        pos++;
        const r = parseMul();
        const l = left;
        left = (e) => l(e) - r(e);
      } else return left;
    }
  }
  function parseMul(): CompiledExpr {
    let left = parseUnary();
    for (;;) {
      if (isOp('*')) {
        pos++;
        const r = parseUnary();
        const l = left;
        left = (e) => l(e) * r(e);
      } else if (isOp('/')) {
        pos++;
        const r = parseUnary();
        const l = left;
        left = (e) => l(e) / r(e);
      } else if (isOp('%')) {
        pos++;
        const r = parseUnary();
        const l = left;
        left = (e) => l(e) % r(e);
      } else return left;
    }
  }
  function parseUnary(): CompiledExpr {
    if (isOp('-')) {
      pos++;
      const r = parseUnary();
      return (e) => -r(e);
    }
    if (isOp('!')) {
      pos++;
      const r = parseUnary();
      return (e) => (r(e) === 0 ? 1 : 0);
    }
    return parsePow();
  }
  function parsePow(): CompiledExpr {
    const base = parseAtom();
    if (isOp('^')) {
      pos++;
      const exp = parseUnary();
      return (e) => Math.pow(base(e), exp(e));
    }
    return base;
  }
  function parseAtom(): CompiledExpr {
    const t = peek();
    if (t.type === 'num') {
      pos++;
      const v = t.value;
      return () => v;
    }
    if (t.type === 'id') {
      pos++;
      const name = t.value;
      if (isOp('(')) {
        pos++;
        const args: CompiledExpr[] = [];
        if (!isOp(')')) {
          args.push(parseOr());
          while (isOp(',')) {
            pos++;
            args.push(parseOr());
          }
        }
        take(')');
        const fn = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
        if (!fn) throw new SyntaxError(`unknown function "${name}" in "${src}"`);
        return (e) => fn(...args.map((a) => a(e)));
      }
      const constant = Object.hasOwn(CONSTANTS, name) ? CONSTANTS[name] : undefined;
      if (constant !== undefined) return () => constant;
      return (e) => {
        const v = Object.hasOwn(e, name) ? e[name] : undefined;
        if (typeof v !== 'number') throw new ReferenceError(`unknown variable "${name}" in "${src}"`);
        return v;
      };
    }
    if (isOp('(')) {
      pos++;
      const inner = parseOr();
      take(')');
      return inner;
    }
    throw new SyntaxError(`unexpected token in "${src}"`);
  }

  const expr = parseOr();
  if (peek().type !== 'end') throw new SyntaxError(`unexpected trailing input in "${src}"`);
  return expr;
}

/** Evaluate an expression once. */
export function evalExpr(src: string, env: Env = {}): number {
  return compileExpr(src)(env);
}
