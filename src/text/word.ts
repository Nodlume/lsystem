/**
 * Text notation for L-system words: tokenizing `F(2*x,1)+[A]{B}%`-style strings,
 * nesting them into branch/polygon/cut structure, compiling successor words with
 * expression parameters, and formatting words back to text.
 */
import { Cut, branch, isBranch, isCut, isPolygon, polygon, type Branch, type CutNode, type PolygonNode } from '../primitives.js';
import { compileExpr, type CompiledExpr, type Env } from './expr.js';

/** One module read from text: a single-character `kind` plus positional numeric parameters. */
export interface TextModule {
  readonly kind: string;
  readonly params: readonly number[];
}

/** A node of a text word: a module, a `[...]` branch, a `{...}` polygon, or a `%` cut. */
export type TextNode = TextModule | Branch<TextNode> | PolygonNode<TextNode> | CutNode;

/** A raw token: one symbol plus the unparsed text of each parameter. */
export interface SymbolToken {
  readonly symbol: string;
  readonly args: readonly string[];
}

/** Symbols with structural meaning in text words. */
const STRUCTURAL = new Set(['[', ']', '{', '}', '%']);

/**
 * Split word text into symbol tokens. Every non-space character is a symbol;
 * a symbol immediately followed by `(` takes comma-separated parameters.
 * Example: `F(2*x,1)+[A]` → `F` (2 args), `+`, `[`, `A`, `]`.
 */
export function tokenizeWord(text: string): SymbolToken[] {
  const out: SymbolToken[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      i++;
      continue;
    }
    if (c === '(' || c === ')' || c === ',') throw new SyntaxError(`unexpected "${c}" at ${i} in "${text}"`);
    const args: string[] = [];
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
          args.push(text.slice(start, j).trim());
          start = j + 1;
        }
      }
      if (depth !== 0) throw new SyntaxError(`unbalanced parentheses in "${text}"`);
      const last = text.slice(start, j).trim();
      if (last.length > 0 || args.length > 0) args.push(last);
      i = j + 1;
    }
    if (STRUCTURAL.has(c) && args.length > 0) {
      throw new SyntaxError(`"${c}" cannot take parameters in "${text}"`);
    }
    out.push({ symbol: c, args });
  }
  return out;
}

/** A word template: tokens nested into branches and polygons, with arguments still unevaluated. */
export type TemplateNode<A> =
  | { readonly type: 'module'; readonly kind: string; readonly args: readonly A[] }
  | { readonly type: 'branch'; readonly children: readonly TemplateNode<A>[] }
  | { readonly type: 'polygon'; readonly children: readonly TemplateNode<A>[] }
  | { readonly type: 'cut' };

/** Nest a token stream on its `[ ]` and `{ }` pairs, rejecting unbalanced or crossed brackets. */
export function nestTokens<A>(tokens: readonly SymbolToken[], mapArg: (arg: string) => A, source: string): TemplateNode<A>[] {
  const root: TemplateNode<A>[] = [];
  const stack: { readonly close: string; readonly children: TemplateNode<A>[] }[] = [];
  let current = root;
  for (const t of tokens) {
    switch (t.symbol) {
      case '[':
      case '{': {
        const children: TemplateNode<A>[] = [];
        current.push({ type: t.symbol === '[' ? 'branch' : 'polygon', children });
        stack.push({ close: t.symbol === '[' ? ']' : '}', children: current });
        current = children;
        break;
      }
      case ']':
      case '}': {
        const frame = stack.pop();
        if (frame === undefined || frame.close !== t.symbol) {
          throw new SyntaxError(`unmatched "${t.symbol}" in "${source}"`);
        }
        current = frame.children;
        break;
      }
      case '%':
        current.push({ type: 'cut' });
        break;
      default:
        current.push({ type: 'module', kind: t.symbol, args: t.args.map(mapArg) });
    }
  }
  const open = stack.pop();
  if (open !== undefined) throw new SyntaxError(`missing "${open.close}" in "${source}"`);
  return root;
}

function instantiate(template: readonly TemplateNode<CompiledExpr>[], env: Env): TextNode[] {
  const out: TextNode[] = [];
  for (const node of template) {
    switch (node.type) {
      case 'module':
        out.push({ kind: node.kind, params: node.args.map((a) => a(env)) });
        break;
      case 'branch':
        out.push(branch(...instantiate(node.children, env)));
        break;
      case 'polygon':
        out.push(polygon(...instantiate(node.children, env)));
        break;
      case 'cut':
        out.push(Cut);
        break;
    }
  }
  return out;
}

/** Compile a successor word whose parameters are expressions over bound variables. */
export function compileTextWord(text: string): (env: Env) => TextNode[] {
  const template = nestTokens(tokenizeWord(text), compileExpr, text);
  return (env) => instantiate(template, env);
}

/**
 * Parse a word with constant-expression parameters, e.g. `F(10)+[F(2*5)]A`.
 * `[ ]` become `branch(...)`, `{ }` become `polygon(...)`, and `%` becomes `Cut`.
 */
export function parseTextWord(text: string, env: Env = {}): TextNode[] {
  return compileTextWord(text)(env);
}

/** Build a text module. */
export function textModule(kind: string, ...params: number[]): TextModule {
  return { kind, params };
}

/**
 * True for a non-structural node with a string `kind` and an array `params`
 * (any `{ kind, params }` shape counts; array elements are not checked to be numbers).
 */
export function isTextModule(node: unknown): node is TextModule {
  if (typeof node !== 'object' || node === null) return false;
  const n = node as { kind?: unknown; params?: unknown };
  return (
    typeof n.kind === 'string' &&
    Array.isArray(n.params) &&
    !isBranch(node) &&
    !isPolygon(node) &&
    !isCut(node)
  );
}

function fmt(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toPrecision(6)));
}

/**
 * Render a text word back to text, e.g. `F(10)+[A(1,2.5)]`.
 * Non-integer parameters are rounded to 6 significant digits. Other objects with a
 * string `kind` are written as that `kind` with no parameters; anything else is skipped.
 */
export function formatTextWord(word: readonly unknown[]): string {
  let s = '';
  for (const node of word) {
    if (isBranch<unknown>(node)) s += `[${formatTextWord(node.children)}]`;
    else if (isPolygon<unknown>(node)) s += `{${formatTextWord(node.children)}}`;
    else if (isCut(node)) s += '%';
    else if (isTextModule(node)) {
      s += node.kind;
      if (node.params.length > 0) s += `(${node.params.map(fmt).join(',')})`;
    } else if (typeof node === 'object' && node !== null && typeof (node as { kind?: unknown }).kind === 'string') {
      s += (node as { kind: string }).kind;
    }
  }
  return s;
}
