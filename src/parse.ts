import { compileExpr } from './expr.js';
import type { LSystem, Production } from './types.js';
import { compileSuccessor, parsePattern, parseWord } from './word.js';

/** Index of the first/last top-level (not inside parentheses) occurrence of `needle`, or -1. */
function topLevelIndex(text: string, needle: string, fromEnd = false): number {
  let depth = 0;
  let found = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth === 0 && text.startsWith(needle, i)) {
      if (!fromEnd) return i;
      found = i;
    }
  }
  return found;
}

/**
 * Parse one rule line:
 *
 *   [left <] pred [> right] [: condition] -> successor [: weight]
 *
 * Examples: `F -> F+F--F+F`, `A(x) : x > 0 -> A(x-1)F(x)`, `0 < 1 > 1 -> 1[-F1F1]`,
 * `F -> F[+F]F : 0.33`.
 */
export function parseProduction(line: string): Production {
  const arrow = line.indexOf('->');
  if (arrow < 0) throw new SyntaxError(`rule "${line}" has no "->"`);
  let lhs = line.slice(0, arrow).trim();
  let rhs = line.slice(arrow + 2).trim();

  let condition: Production['condition'];
  const condAt = topLevelIndex(lhs, ':');
  if (condAt >= 0) {
    const expr = compileExpr(lhs.slice(condAt + 1).trim());
    condition = (env) => expr(env) !== 0;
    lhs = lhs.slice(0, condAt).trim();
  }

  let left: Production['left'];
  let right: Production['right'];
  const lt = topLevelIndex(lhs, '<');
  if (lt >= 0) {
    const ctx = lhs.slice(0, lt).trim();
    if (ctx.length > 0) left = parsePattern(ctx);
    lhs = lhs.slice(lt + 1).trim();
  }
  const gt = topLevelIndex(lhs, '>');
  if (gt >= 0) {
    const ctx = lhs.slice(gt + 1).trim();
    if (ctx.length > 0) right = parsePattern(ctx);
    lhs = lhs.slice(0, gt).trim();
  }

  const pred = parsePattern(lhs);
  if (pred.length !== 1) throw new SyntaxError(`rule "${line}": predecessor must be exactly one module, got "${lhs}"`);

  let weight: number | undefined;
  const wAt = topLevelIndex(rhs, ':', true);
  if (wAt >= 0) {
    const w = Number(rhs.slice(wAt + 1).trim());
    if (!Number.isFinite(w) || w < 0) throw new SyntaxError(`rule "${line}": weight must be a non-negative number`);
    weight = w;
    rhs = rhs.slice(0, wAt).trim();
  }

  return {
    symbol: pred[0].symbol,
    params: pred[0].params,
    left,
    right,
    condition,
    successor: compileSuccessor(rhs),
    weight,
    source: line,
  };
}

/**
 * Parse a whole L-system from text. One statement per line:
 *
 * ```
 * // whole-line comment (trailing comments are not supported: "/" is a turtle symbol)
 * axiom: F--F--F
 * angle: 60            ← any other `key: value` is stored in `settings`
 * ignore: +-           ← symbols skipped during context matching
 * F -> F+F--F+F        ← productions (see parseProduction)
 * ```
 */
export function parseLSystem(text: string): LSystem {
  const system: LSystem = { axiom: [], productions: [], ignore: [], settings: {} };
  const lines = text.split(/\r?\n/);
  let hasAxiom = false;
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    // Only whole-line comments: "/" is the turtle roll symbol, so "F -> S/////F" must survive.
    if (line.length === 0 || line.startsWith('//')) return;
    try {
      if (line.includes('->')) {
        system.productions.push(parseProduction(line));
        return;
      }
      const m = /^([A-Za-z_]\w*)\s*:\s*(.*)$/.exec(line);
      if (!m) throw new SyntaxError(`expected "key: value" or a rule with "->"`);
      const key = m[1].toLowerCase();
      const value = m[2].trim();
      if (key === 'axiom') {
        system.axiom = parseWord(value);
        hasAxiom = true;
      } else if (key === 'ignore') {
        system.ignore = value.replace(/\s+/g, '').split('');
      } else {
        system.settings![key] = value;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new SyntaxError(`line ${idx + 1}: ${msg}`);
    }
  });
  if (!hasAxiom) throw new SyntaxError('missing "axiom:" line');
  return system;
}

/** Read a numeric setting with a default. */
export function numberSetting(system: LSystem, key: string, fallback: number): number {
  const v = system.settings?.[key.toLowerCase()];
  if (v === undefined) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
