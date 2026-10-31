import { createRandom } from './rng.js';
import type { DeriveOptions, Env, LSystem, Module, ModulePattern, Production, Word } from './types.js';

function bind(m: Module, pattern: ModulePattern, env: Env, strict: boolean): boolean {
  if (m.symbol !== pattern.symbol) return false;
  if (pattern.params.length !== m.params.length && (strict || pattern.params.length > 0)) return false;
  for (let i = 0; i < pattern.params.length; i++) env[pattern.params[i]] = m.params[i];
  return true;
}

/** Match `left` context ending just before index `i`, skipping ignored symbols and closed branches. */
function matchLeft(word: Word, i: number, left: ModulePattern[], ignore: Set<string>, env: Env): boolean {
  let k = left.length - 1;
  let j = i - 1;
  while (k >= 0) {
    if (j < 0) return false;
    const m = word[j];
    if (m.symbol === ']') {
      // Skip an entire sibling branch.
      let depth = 1;
      j--;
      while (j >= 0 && depth > 0) {
        if (word[j].symbol === ']') depth++;
        else if (word[j].symbol === '[') depth--;
        j--;
      }
      continue;
    }
    if (m.symbol === '[' || ignore.has(m.symbol)) {
      j--;
      continue;
    }
    if (!bind(m, left[k], env, false)) return false;
    k--;
    j--;
  }
  return true;
}

/** Match `right` context starting just after index `i`. Branches are skipped unless the pattern itself opens one. */
function matchRight(word: Word, i: number, right: ModulePattern[], ignore: Set<string>, env: Env): boolean {
  let k = 0;
  let j = i + 1;
  while (k < right.length) {
    if (j >= word.length) return false;
    const m = word[j];
    const want = right[k];
    if (m.symbol === '[' && want.symbol !== '[') {
      let depth = 1;
      j++;
      while (j < word.length && depth > 0) {
        if (word[j].symbol === '[') depth++;
        else if (word[j].symbol === ']') depth--;
        j++;
      }
      continue;
    }
    if (m.symbol === ']' && want.symbol !== ']') return false;
    if (ignore.has(m.symbol) && want.symbol !== m.symbol) {
      j++;
      continue;
    }
    if (!bind(m, want, env, false)) return false;
    k++;
    j++;
  }
  return true;
}

function specificity(p: Production): number {
  return (p.left ? 2 : 0) + (p.right ? 2 : 0) + (p.condition ? 1 : 0);
}

/**
 * Find the productions applicable to `word[i]`, with their bound environments.
 * Only the most specific tier (context > condition > plain) is returned.
 */
export function matchProductions(
  word: Word,
  i: number,
  system: LSystem,
  ignore: Set<string> = new Set(system.ignore ?? []),
): { production: Production; env: Env }[] {
  const m = word[i];
  let best: { production: Production; env: Env }[] = [];
  let bestSpec = -1;
  for (const p of system.productions) {
    if (p.symbol !== m.symbol || p.params.length !== m.params.length) continue;
    const spec = specificity(p);
    if (spec < bestSpec) continue;
    const env: Env = {};
    for (let k = 0; k < p.params.length; k++) env[p.params[k]] = m.params[k];
    if (p.left && !matchLeft(word, i, p.left, ignore, env)) continue;
    if (p.right && !matchRight(word, i, p.right, ignore, env)) continue;
    if (p.condition && !p.condition(env)) continue;
    if (spec > bestSpec) {
      best = [];
      bestSpec = spec;
    }
    best.push({ production: p, env });
  }
  return best;
}

/** Apply one derivation step. */
export function step(word: Word, system: LSystem, random: () => number = Math.random, maxLength = 5_000_000): Word {
  const ignore = new Set(system.ignore ?? []);
  const out: Word = [];
  for (let i = 0; i < word.length; i++) {
    const matches = matchProductions(word, i, system, ignore);
    if (matches.length === 0) {
      out.push(word[i]);
    } else {
      let chosen = matches[0];
      if (matches.length > 1) {
        let total = 0;
        for (const c of matches) total += c.production.weight ?? 1;
        let r = random() * total;
        for (const c of matches) {
          r -= c.production.weight ?? 1;
          chosen = c;
          if (r <= 0) break;
        }
      }
      const replacement = chosen.production.successor(chosen.env);
      for (const mod of replacement) out.push(mod);
    }
    if (out.length > maxLength) throw new RangeError(`L-system word exceeded ${maxLength} modules`);
  }
  return out;
}

/** Yield the axiom and then the word after each of `iterations` steps. */
export function* derivations(system: LSystem, iterations: number, options: DeriveOptions = {}): Generator<Word, void, void> {
  const random = options.random ?? createRandom(options.seed ?? 0);
  let word = system.axiom;
  yield word;
  for (let n = 0; n < iterations; n++) {
    word = step(word, system, random, options.maxLength);
    yield word;
  }
}

/** Rewrite the axiom `iterations` times and return the final word. */
export function derive(system: LSystem, iterations: number, options: DeriveOptions = {}): Word {
  let last: Word = system.axiom;
  for (const w of derivations(system, iterations, options)) last = w;
  return last;
}
