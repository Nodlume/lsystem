/**
 * Text front end for L-systems: turns classic rule syntax (`A(x) : x > 0 -> A(x-1)F`, with
 * optional `<`/`>` context and `: weight`) and whole multi-line definitions into
 * `Production`s and an `LSystem` built with `defineSystem`.
 */
import { byKind, inBranch, where } from '../primitives.js';
import { on, type Production } from '../rules.js';
import { defineSystem, type ConflictResolution, type LSystem } from '../system.js';
import { compileExpr, type Env } from './expr.js';
import {
  compileTextWord,
  isTextModule,
  nestTokens,
  parseTextWord,
  tokenizeWord,
  type TemplateNode,
  type TextModule,
  type TextNode,
} from './word.js';

type PatternTemplate = TemplateNode<string>;

const VARIABLE = /^[A-Za-z_]\w*$/;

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

/** Parse a predecessor/context pattern whose parameters are variable names, e.g. `A(x,y)` or `[B(y)]C`. */
function parsePatternText(text: string): PatternTemplate[] {
  return nestTokens(
    tokenizeWord(text),
    (arg) => {
      if (!VARIABLE.test(arg)) throw new SyntaxError(`parameter "${arg}" in pattern "${text}" must be a variable name`);
      return arg;
    },
    text,
  );
}

/**
 * Pattern for one text module. The predecessor is strict about arity; a context module
 * written without parameters matches any arity, one written with parameters needs the same count.
 */
function modulePattern(kind: string, names: readonly string[], strict: boolean) {
  return where(byKind(kind), (m) => {
    if (!isTextModule(m)) return names.length === 0 && !strict;
    return strict || names.length > 0 ? m.params.length === names.length : true;
  });
}

function contextPatterns(templates: readonly PatternTemplate[], side: 'left' | 'right', source: string): unknown[] {
  return templates.map((t) => {
    if (t.type === 'module') return modulePattern(t.kind, t.args, false);
    if (t.type === 'branch' && side === 'right') {
      const inner = contextPatterns(t.children, side, source);
      if (inner.length === 0) throw new SyntaxError(`rule "${source}": empty "[]" in right context`);
      return inBranch(...(inner as [unknown, ...unknown[]]));
    }
    throw new SyntaxError(`rule "${source}": ${side} context may only contain modules${side === 'right' ? ' and [branches]' : ''}`);
  });
}

/** Copy parameters of matched context values into `env`, walking the pattern templates in parallel. */
function bindContext(templates: readonly PatternTemplate[], values: readonly unknown[], env: Record<string, number>): void {
  for (let i = 0; i < templates.length; i++) {
    const t = templates[i]!;
    const v = values[i];
    if (t.type === 'module') {
      if (!isTextModule(v)) continue;
      for (let k = 0; k < t.args.length; k++) env[t.args[k]!] = v.params[k]!;
    } else if (t.type === 'branch' && Array.isArray(v)) {
      bindContext(t.children, v, env);
    }
  }
}

/**
 * Parse one rule line into a `Production` usable with `defineSystem`:
 *
 *     [left <] pred [> right] [: condition] -> successor [: weight]
 *
 * Examples: `F -> F+F--F+F`, `A(x) : x > 0 -> A(x-1)F(x)`, `b < a -> b`,
 * `I > [S] -> S I`, `F -> F[+F]F : 0.33`.
 *
 * Rules are ranked like classic text L-systems: a rule with context beats one with only a
 * condition, which beats a plain rule (encoded as `priority` 0–5). Rules of the same rank
 * that all match compete by `weight`.
 */
export function parseTextRule(line: string): Production<TextNode, unknown> {
  const arrow = line.indexOf('->');
  if (arrow < 0) throw new SyntaxError(`rule "${line}" has no "->"`);
  let lhs = line.slice(0, arrow).trim();
  let rhs = line.slice(arrow + 2).trim();

  let condition: ((env: Env) => number) | undefined;
  const condAt = topLevelIndex(lhs, ':');
  if (condAt >= 0) {
    condition = compileExpr(lhs.slice(condAt + 1).trim());
    lhs = lhs.slice(0, condAt).trim();
  }

  let left: PatternTemplate[] | undefined;
  let right: PatternTemplate[] | undefined;
  const lt = topLevelIndex(lhs, '<');
  if (lt >= 0) {
    const ctx = lhs.slice(0, lt).trim();
    if (ctx.length > 0) left = parsePatternText(ctx);
    lhs = lhs.slice(lt + 1).trim();
  }
  const gt = topLevelIndex(lhs, '>');
  if (gt >= 0) {
    const ctx = lhs.slice(gt + 1).trim();
    if (ctx.length > 0) right = parsePatternText(ctx);
    lhs = lhs.slice(0, gt).trim();
  }

  const pred = parsePatternText(lhs);
  const head = pred[0];
  if (pred.length !== 1 || head === undefined || head.type !== 'module') {
    throw new SyntaxError(`rule "${line}": predecessor must be exactly one module, got "${lhs}"`);
  }

  let weight: number | undefined;
  const wAt = topLevelIndex(rhs, ':', true);
  if (wAt >= 0) {
    const w = Number(rhs.slice(wAt + 1).trim());
    if (!Number.isFinite(w) || w < 0) throw new SyntaxError(`rule "${line}": weight must be a non-negative number`);
    weight = w;
    rhs = rhs.slice(0, wAt).trim();
  }

  const successor = compileTextWord(rhs);
  const predNames = head.args;
  const bindEnv = (m: unknown, ctx: { readonly left: readonly unknown[]; readonly right: readonly unknown[] }): Env => {
    const env: Record<string, number> = {};
    if (left) bindContext(left, ctx.left, env);
    if (right) bindContext(right, ctx.right, env);
    const params = (m as TextModule).params;
    for (let k = 0; k < predNames.length; k++) env[predNames[k]!] = params[k]!;
    return env;
  };

  // The builder's tuple types cannot follow patterns chosen at runtime, so it is driven untyped here.
  let b: any = on(modulePattern(head.kind, predNames, true));
  if (left) b = b.left(...contextPatterns(left, 'left', line));
  if (right) b = b.right(...contextPatterns(right, 'right', line));
  if (condition) {
    const cond = condition;
    b = b.when((m: unknown, ctx: { left: unknown[]; right: unknown[] }) => cond(bindEnv(m, ctx)) !== 0);
  }
  if (weight !== undefined) b = b.weight(weight);
  b = b.priority((left ? 2 : 0) + (right ? 2 : 0) + (condition ? 1 : 0)).label(line);
  return b.to((m: unknown, ctx: { left: unknown[]; right: unknown[] }) => successor(bindEnv(m, ctx))) as Production<
    TextNode,
    unknown
  >;
}

/** Result of `parseLSystem`. */
export interface TextLSystem {
  /** Ready for `step`, `derive`, `derivations` and `matchProductions`. */
  readonly system: LSystem<TextNode>;
  readonly axiom: readonly TextNode[];
  /** Parsed rules, in source order. */
  readonly rules: readonly Production<TextNode, unknown>[];
  /** Symbols from `ignore:` lines, skipped during context matching. */
  readonly ignore: readonly string[];
  /** Symbols from `consider:` lines; when present, only these are seen during context matching. */
  readonly consider: readonly string[];
  /** Every other `key: value` directive, keys lower-cased (e.g. `angle`, `iterations`). */
  readonly settings: Readonly<Record<string, string>>;
}

/** Options for `parseLSystem`. */
export interface ParseLSystemOptions {
  /** Passed to `defineSystem`. Default `'specificity'`. */
  readonly resolution?: ConflictResolution | undefined;
}

function symbolList(value: string): string[] {
  return value.replace(/\s+/g, '').split('');
}

/**
 * Parse a whole L-system from text. One statement per line:
 *
 * ```
 * // whole-line comment (trailing comments are not supported: "/" is a turtle symbol)
 * axiom: F--F--F
 * angle: 60            any other `key: value` is kept in `settings`
 * ignore: +-           symbols skipped during context matching
 * consider: AB         or: the only symbols seen during context matching
 * F -> F+F--F+F        rules (see `parseTextRule`)
 * ```
 *
 * `[ ]` in words become `branch(...)`, `{ }` become `polygon(...)`, and `%` becomes `Cut`.
 * Errors are `SyntaxError`s prefixed with `line N:`.
 */
export function parseLSystem(text: string, options: ParseLSystemOptions = {}): TextLSystem {
  let axiom: TextNode[] | undefined;
  const rules: Production<TextNode, unknown>[] = [];
  const ignore: string[] = [];
  const consider: string[] = [];
  const settings: Record<string, string> = {};

  text.split(/\r?\n/).forEach((raw, idx) => {
    const line = raw.trim();
    // Only whole-line comments: "/" is the turtle roll symbol, so "F -> S/////F" must survive.
    if (line.length === 0 || line.startsWith('//')) return;
    try {
      if (line.includes('->')) {
        rules.push(parseTextRule(line));
        return;
      }
      const m = /^([A-Za-z_]\w*)\s*:\s*(.*)$/.exec(line);
      if (!m) throw new SyntaxError('expected "key: value" or a rule with "->"');
      const key = m[1]!.toLowerCase();
      const value = m[2]!.trim();
      if (key === 'axiom') axiom = parseTextWord(value);
      else if (key === 'ignore') ignore.push(...symbolList(value));
      else if (key === 'consider') consider.push(...symbolList(value));
      else settings[key] = value;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new SyntaxError(`line ${idx + 1}: ${msg}`);
    }
  });
  if (axiom === undefined) throw new SyntaxError('missing "axiom:" line');

  const system = defineSystem({
    axiom,
    rules,
    resolution: options.resolution ?? 'specificity',
    ...(ignore.length > 0 ? { ignore: ignore.map((s) => byKind(s)) } : {}),
    ...(consider.length > 0 ? { consider: consider.map((s) => byKind(s)) } : {}),
  }) as unknown as LSystem<TextNode>;

  return { system, axiom, rules, ignore, consider, settings };
}

/** Read a numeric setting with a fallback. */
export function numberSetting(parsed: Pick<TextLSystem, 'settings'>, key: string, fallback: number): number {
  const v = parsed.settings[key.toLowerCase()];
  if (v === undefined) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
