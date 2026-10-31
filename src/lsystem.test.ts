import { describe, expect, it } from 'vitest';
import { compileExpr, evalExpr } from './expr.js';
import { numberSetting, parseLSystem, parseProduction } from './parse.js';
import { derivations, derive, step } from './rewrite.js';
import { countSymbols, parseWord, tokenizeWord, wordToString } from './word.js';

describe('expr', () => {
  it('evaluates arithmetic with precedence', () => {
    expect(evalExpr('1 + 2 * 3')).toBe(7);
    expect(evalExpr('(1 + 2) * 3')).toBe(9);
    expect(evalExpr('2 ^ 3 ^ 2')).toBe(512);
    expect(evalExpr('-2 ^ 2')).toBe(-4); // conventional: -(2^2)
    expect(evalExpr('(-2) ^ 2')).toBe(4);
    expect(evalExpr('10 % 4')).toBe(2);
    expect(evalExpr('7 / 2')).toBe(3.5);
  });
  it('supports variables, comparisons, logic and functions', () => {
    expect(evalExpr('x * 0.7', { x: 10 })).toBeCloseTo(7);
    expect(evalExpr('x > 0 && y <= 2', { x: 1, y: 2 })).toBe(1);
    expect(evalExpr('x > 0 || !1', { x: 0 })).toBe(0);
    expect(evalExpr('x == 3', { x: 3 })).toBe(1);
    expect(evalExpr('sin(rad(90))')).toBeCloseTo(1);
    expect(evalExpr('max(1, 5, 3)')).toBe(5);
    expect(evalExpr('PI')).toBeCloseTo(Math.PI);
  });
  it('rejects bad input', () => {
    expect(() => compileExpr('1 +')).toThrow();
    expect(() => compileExpr('foo(1)')).toThrow(/unknown function/);
    expect(() => compileExpr('x')({})).toThrow(/unknown variable/);
    expect(() => compileExpr('1 2')).toThrow(/trailing/);
  });
});

describe('word', () => {
  it('tokenizes symbols and parameters', () => {
    expect(tokenizeWord('F(2*x, 1)+[A]')).toEqual([
      { symbol: 'F', args: ['2*x', '1'] },
      { symbol: '+', args: [] },
      { symbol: '[', args: [] },
      { symbol: 'A', args: [] },
      { symbol: ']', args: [] },
    ]);
    expect(tokenizeWord('A(max(1,2))')).toEqual([{ symbol: 'A', args: ['max(1,2)'] }]);
    expect(() => tokenizeWord('F(1')).toThrow(/unbalanced/);
  });
  it('round-trips through wordToString', () => {
    const w = parseWord('F(10)+F(2*5)A(1.5,2)');
    expect(wordToString(w)).toBe('F(10)+F(10)A(1.5,2)');
    expect(countSymbols(w)).toEqual({ F: 2, '+': 1, A: 1 });
  });
});

describe('parse', () => {
  it('parses directives, ignore and rules', () => {
    const sys = parseLSystem(`
      // Koch curve
      axiom: F--F--F
      angle: 60
      Iterations: 4
      ignore: + -
      F -> F+F--F+F
    `);
    expect(wordToString(sys.axiom)).toBe('F--F--F');
    expect(sys.settings).toEqual({ angle: '60', iterations: '4' });
    expect(numberSetting(sys, 'angle', 90)).toBe(60);
    expect(numberSetting(sys, 'missing', 7)).toBe(7);
    expect(sys.ignore).toEqual(['+', '-']);
    expect(sys.productions).toHaveLength(1);
  });
  it('parses context, condition and weight', () => {
    const p = parseProduction('A(a) < B(x) > C : x > a -> B(x-1) D(a) : 0.25');
    expect(p.symbol).toBe('B');
    expect(p.params).toEqual(['x']);
    expect(p.left).toEqual([{ symbol: 'A', params: ['a'] }]);
    expect(p.right).toEqual([{ symbol: 'C', params: [] }]);
    expect(p.condition!({ x: 2, a: 1 })).toBe(true);
    expect(p.condition!({ x: 1, a: 1 })).toBe(false);
    expect(p.weight).toBe(0.25);
    expect(wordToString(p.successor({ x: 2, a: 1 }))).toBe('B(1)D(1)');
  });
  it('keeps roll symbols: only whole-line comments are stripped', () => {
    const sys = parseLSystem('// top comment\naxiom: A\nF -> S/////F\n  // indented comment');
    expect(wordToString(sys.productions[0].successor({}))).toBe('S/////F');
  });
  it('reports line numbers on errors', () => {
    expect(() => parseLSystem('axiom: F\nF -> F(1')).toThrow(/line 2/);
    expect(() => parseLSystem('axiom: F\nthis is not a rule')).toThrow(/line 2/);
    expect(() => parseLSystem('F -> F')).toThrow(/axiom/);
    expect(() => parseLSystem('axiom: F\nAB -> F')).toThrow(/exactly one module/);
  });
});

describe('rewrite', () => {
  it('grows the Koch curve 4x per step', () => {
    const sys = parseLSystem('axiom: F\nF -> F+F--F+F');
    for (let n = 0; n <= 4; n++) expect(countSymbols(derive(sys, n)).F).toBe(4 ** n);
  });
  it('algae (Lindenmayer) produces Fibonacci lengths', () => {
    const sys = parseLSystem('axiom: A\nA -> AB\nB -> A');
    const lengths = [...derivations(sys, 7)].map((w) => w.length);
    expect(lengths).toEqual([1, 2, 3, 5, 8, 13, 21, 34]);
    expect(wordToString(derive(sys, 4))).toBe('ABAABABA');
  });
  it('parametric rules bind, test conditions and evaluate successors', () => {
    const sys = parseLSystem(`
      axiom: A(3)
      A(n) : n > 0 -> F(n) A(n-1)
      A(n) : n == 0 -> X
    `);
    expect(wordToString(derive(sys, 5))).toBe('F(3)F(2)F(1)X');
  });
  it('predecessor arity is strict', () => {
    const sys = parseLSystem('axiom: F F(1)\nF -> G');
    expect(wordToString(derive(sys, 1))).toBe('GF(1)');
  });
  it('stochastic rules are deterministic per seed and respect weights', () => {
    const sys = parseLSystem('axiom: ' + 'A'.repeat(2000) + '\nA -> B : 3\nA -> C : 1');
    const a = wordToString(derive(sys, 1, { seed: 'x' }));
    const b = wordToString(derive(sys, 1, { seed: 'x' }));
    expect(a).toBe(b);
    const counts = countSymbols(derive(sys, 1, { seed: 7 }));
    expect(counts.B / counts.C).toBeGreaterThan(2);
    expect(counts.B / counts.C).toBeLessThan(4.5);
  });
  it('propagates a signal with left context', () => {
    const sys = parseLSystem('axiom: baaaaaa\nb < a -> b\nb -> a');
    expect(wordToString(derive(sys, 1))).toBe('abaaaaa');
    expect(wordToString(derive(sys, 3))).toBe('aaabaaa');
  });
  it('context skips ignored symbols and sibling branches', () => {
    const sys = parseLSystem(`
      axiom: b+[a]-a
      ignore: +-
      b < a -> c
    `);
    // The 'a' inside the branch sees 'b' on its left (the '[' is transparent);
    // the trailing 'a' also sees 'b' because the closed branch [a] is skipped.
    expect(wordToString(derive(sys, 1))).toBe('b+[c]-c');
  });
  it('right context stops at a closing bracket', () => {
    const sys = parseLSystem('axiom: [a]b a b\na > b -> c');
    expect(wordToString(derive(sys, 1))).toBe('[a]bcb');
  });
  it('prefers context-sensitive over context-free rules', () => {
    const sys = parseLSystem('axiom: ab\na -> x\na > b -> y');
    expect(wordToString(step(sys.axiom, sys))).toBe('yb');
  });
  it('context patterns can bind parameters', () => {
    const sys = parseLSystem('axiom: A(5) B(1)\nA(x) < B(y) -> B(x+y)');
    expect(wordToString(derive(sys, 1))).toBe('A(5)B(6)');
  });
  it('enforces maxLength', () => {
    const sys = parseLSystem('axiom: F\nF -> FF');
    expect(() => derive(sys, 30, { maxLength: 10_000 })).toThrow(/exceeded/);
  });
});
