import { compileExpr, type CompiledExpr } from './expr.js';
import type { Env, Module, ModulePattern, Word } from './types.js';

/** A raw token: one symbol plus the unparsed text of each parameter. */
export interface SymbolToken {
  symbol: string;
  args: string[];
}

/**
 * Split word text into symbol tokens. Every non-space character is a symbol;
 * a symbol immediately followed by `(` takes comma-separated parameters.
 * Example: `F(2*x,1)+[A]` → F(2 args) + [ A ]
 */
export function tokenizeWord(text: string): SymbolToken[] {
  const out: SymbolToken[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      i++;
      continue;
    }
    if (c === '(' || c === ')' || c === ',') throw new SyntaxError(`unexpected "${c}" at ${i} in "${text}"`);
    const tok: SymbolToken = { symbol: c, args: [] };
    i++;
    if (text[i] === '(') {
      let depth = 0;
      let start = i + 1;
      let j = i;
      for (; j < text.length; j++) {
        const ch = text[j];
        if (ch === '(') depth++;
        else if (ch === ')') {
          depth--;
          if (depth === 0) break;
        } else if (ch === ',' && depth === 1) {
          tok.args.push(text.slice(start, j).trim());
          start = j + 1;
        }
      }
      if (depth !== 0) throw new SyntaxError(`unbalanced parentheses in "${text}"`);
      const last = text.slice(start, j).trim();
      if (last.length > 0 || tok.args.length > 0) tok.args.push(last);
      i = j + 1;
    }
    out.push(tok);
  }
  return out;
}

/** Parse a word with numeric (or constant-expression) parameters, e.g. `F(10)+F(2*5)`. */
export function parseWord(text: string, env: Env = {}): Word {
  return tokenizeWord(text).map((t) => ({ symbol: t.symbol, params: t.args.map((a) => compileExpr(a)(env)) }));
}

/** Parse a predecessor/context pattern whose parameters are variable names, e.g. `A(x,y)`. */
export function parsePattern(text: string): ModulePattern[] {
  return tokenizeWord(text).map((t) => {
    for (const a of t.args) if (!/^[A-Za-z_]\w*$/.test(a)) throw new SyntaxError(`parameter "${a}" in pattern "${text}" must be a variable name`);
    return { symbol: t.symbol, params: t.args };
  });
}

/** Compile a successor word whose parameters are expressions over the bound variables. */
export function compileSuccessor(text: string): (env: Env) => Word {
  const compiled: { symbol: string; args: CompiledExpr[] }[] = tokenizeWord(text).map((t) => ({
    symbol: t.symbol,
    args: t.args.map((a) => compileExpr(a)),
  }));
  return (env) => compiled.map((c) => ({ symbol: c.symbol, params: c.args.map((a) => a(env)) }));
}

/** Convenience: build a module. */
export function mod(symbol: string, ...params: number[]): Module {
  return { symbol, params };
}

function fmt(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toPrecision(6)));
}

/** Render a word back to text, e.g. `F(10)+[A(1,2.5)]`. */
export function wordToString(word: Word): string {
  let s = '';
  for (const m of word) {
    s += m.symbol;
    if (m.params.length > 0) s += `(${m.params.map(fmt).join(',')})`;
  }
  return s;
}

/** Count modules per symbol. */
export function countSymbols(word: Word): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of word) out[m.symbol] = (out[m.symbol] ?? 0) + 1;
  return out;
}
