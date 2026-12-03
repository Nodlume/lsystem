import { describe, expect, it } from 'vitest';
import { branch, isBranch, isPolygon, primitive } from '../primitives.js';
import { on } from '../rules.js';
import { countByKind, measureWord } from '../interpret.js';
import { defineSystem, derivations, derive, step } from '../system.js';
import {
  TEXT_COMMANDS,
  compileExpr,
  evalExpr,
  formatTextWord,
  interpretText,
  numberSetting,
  parseLSystem,
  parseTextRule,
  parseTextWord,
  textModule,
  tokenizeWord,
  turtleSettings,
  type TextNode,
} from './index.js';

const run = (src: string, n: number, seed: number | string = 0) => {
  const parsed = parseLSystem(src);
  return formatTextWord(derive(parsed.system, n, { seed }));
};

describe('expr', () => {
  it('evaluates arithmetic with precedence', () => {
    expect(evalExpr('1 + 2 * 3')).toBe(7);
    expect(evalExpr('(1 + 2) * 3')).toBe(9);
    expect(evalExpr('2 ^ 3 ^ 2')).toBe(512);
    expect(evalExpr('-2 ^ 2')).toBe(-4);
    expect(evalExpr('(-2) ^ 2')).toBe(4);
    expect(evalExpr('10 % 4')).toBe(2);
    expect(evalExpr('.5 + 1')).toBe(1.5);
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

  it('does not resolve names through the object prototype', () => {
    expect(() => compileExpr('toString(1)')).toThrow(/unknown function/);
    expect(() => compileExpr('constructor')({})).toThrow(/unknown variable/);
    expect(() => compileExpr('hasOwnProperty')({ x: 1 })).toThrow(/unknown variable/);
  });
});

describe('words', () => {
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
    expect(() => tokenizeWord('[(1)')).toThrow(/cannot take parameters/);
  });

  it('nests brackets and braces into structural nodes', () => {
    const w = parseTextWord('F[+F{.G.}]%A');
    expect(w).toHaveLength(4);
    expect(isBranch(w[1])).toBe(true);
    const inner = (w[1] as { children: readonly TextNode[] }).children;
    expect(isPolygon(inner[2])).toBe(true);
    expect(measureWord(w)).toMatchObject({ branches: 1, polygons: 1, cuts: 1 });
  });

  it('rejects unbalanced or crossed brackets', () => {
    expect(() => parseTextWord('F[F')).toThrow(/missing "]"/);
    expect(() => parseTextWord('F]F')).toThrow(/unmatched "]"/);
    expect(() => parseTextWord('[{]}')).toThrow(/unmatched/);
  });

  it('round-trips through formatTextWord', () => {
    const w = parseTextWord('F(10)+F(2*5)A(1.5,2)[B{.C.}]%');
    expect(formatTextWord(w)).toBe('F(10)+F(10)A(1.5,2)[B{.C.}]%');
    expect(countByKind(w)).toMatchObject({ F: 2, '+': 1, A: 1, B: 1, C: 1, '.': 2 });
    expect(textModule('A', 1, 2)).toEqual({ kind: 'A', params: [1, 2] });
  });
});

describe('parseLSystem', () => {
  it('parses directives, ignore, consider and rules', () => {
    const sys = parseLSystem(`
      // Koch curve
      axiom: F--F--F
      angle: 60
      Iterations: 4
      ignore: + -
      F -> F+F--F+F
    `);
    expect(formatTextWord(sys.axiom)).toBe('F--F--F');
    expect(sys.settings).toEqual({ angle: '60', iterations: '4' });
    expect(numberSetting(sys, 'angle', 90)).toBe(60);
    expect(numberSetting(sys, 'missing', 7)).toBe(7);
    expect(sys.ignore).toEqual(['+', '-']);
    expect(sys.consider).toEqual([]);
    expect(sys.rules).toHaveLength(1);
    expect(sys.rules[0]!.label).toBe('F -> F+F--F+F');
  });

  it('parses context, condition and weight', () => {
    const p = parseTextRule('A(a) < B(x) > C : x > a -> B(x-1) D(a) : 0.25');
    expect(p.weight).toBe(0.25);
    expect(p.priority).toBe(5);
    expect(p.hasCondition).toBe(true);
    const sys = parseLSystem('axiom: A(1) B(2) C\nA(a) < B(x) > C : x > a -> B(x-1) D(a)');
    expect(formatTextWord(derive(sys.system, 1))).toBe('A(1)B(1)D(1)C');
    expect(formatTextWord(derive(sys.system, 2))).toBe('A(1)B(1)D(1)C');
  });

  it('keeps roll symbols: only whole-line comments are stripped', () => {
    expect(run('// top comment\naxiom: A\nA -> S/////F\n  // indented comment', 1)).toBe('S/////F');
  });

  it('reports line numbers on errors', () => {
    expect(() => parseLSystem('axiom: F\nF -> F(1')).toThrow(/line 2/);
    expect(() => parseLSystem('axiom: F\nthis is not a rule')).toThrow(/line 2/);
    expect(() => parseLSystem('F -> F')).toThrow(/axiom/);
    expect(() => parseLSystem('axiom: F\nAB -> F')).toThrow(/exactly one module/);
    expect(() => parseLSystem('axiom: F\nF -> F[F')).toThrow(/line 2.*missing "]"/);
    expect(() => parseLSystem('axiom: F\n[A] < F -> F')).toThrow(/left context/);
    expect(() => parseLSystem('axiom: F\nF -> F : -1')).toThrow(/weight/);
  });
});

describe('rewriting', () => {
  it('grows the Koch curve 4x per step', () => {
    const sys = parseLSystem('axiom: F\nF -> F+F--F+F');
    for (let n = 0; n <= 4; n++) expect(countByKind(derive(sys.system, n)).F).toBe(4 ** n);
  });

  it('algae (Lindenmayer) produces Fibonacci lengths', () => {
    const sys = parseLSystem('axiom: A\nA -> AB\nB -> A');
    const lengths = [...derivations(sys.system, 7)].map((w) => w.length);
    expect(lengths).toEqual([1, 2, 3, 5, 8, 13, 21, 34]);
    expect(formatTextWord(derive(sys.system, 4))).toBe('ABAABABA');
  });

  it('parametric rules bind, test conditions and evaluate successors', () => {
    expect(run('axiom: A(3)\nA(n) : n > 0 -> F(n) A(n-1)\nA(n) : n == 0 -> X', 5)).toBe('F(3)F(2)F(1)X');
  });

  it('predecessor arity is strict', () => {
    expect(run('axiom: F F(1)\nF -> G', 1)).toBe('GF(1)');
  });

  it('stochastic rules are deterministic per seed and respect weights', () => {
    const src = 'axiom: ' + 'A'.repeat(2000) + '\nA -> B : 3\nA -> C : 1';
    expect(run(src, 1, 'x')).toBe(run(src, 1, 'x'));
    const counts = countByKind(derive(parseLSystem(src).system, 1, { seed: 7 }));
    expect(counts.B! / counts.C!).toBeGreaterThan(2);
    expect(counts.B! / counts.C!).toBeLessThan(4.5);
  });

  it('propagates a signal with left context', () => {
    const src = 'axiom: baaaaaa\nb < a -> b\nb -> a';
    expect(run(src, 1)).toBe('abaaaaa');
    expect(run(src, 3)).toBe('aaabaaa');
  });

  it('left context reaches through branch starts and skips sibling branches and ignored symbols', () => {
    expect(run('axiom: b+[a]-a\nignore: +-\nb < a -> c', 1)).toBe('b+[c]-c');
  });

  it('right context stops at the end of a branch', () => {
    expect(run('axiom: [a]b a b\na > b -> c', 1)).toBe('[a]bcb');
  });

  it('right context can look into a lateral branch with [ ]', () => {
    expect(run('axiom: I(1)[S(4)]I(1)\nI(x) > [S(s)] -> I(x+s)', 1)).toBe('I(5)[S(4)]I(1)');
  });

  it('consider limits what context matching sees', () => {
    expect(run('axiom: bXa\nconsider: ab\nb < a -> c', 1)).toBe('bXc');
    expect(run('axiom: bXa\nb < a -> c', 1)).toBe('bXa');
  });

  it('prefers context over condition over plain rules', () => {
    const sys = parseLSystem('axiom: ab\na -> x\na > b -> y');
    expect(formatTextWord(step(sys.axiom, sys.system))).toBe('yb');
    expect(run('axiom: A(1)\nA(n) -> P\nA(n) : n > 0 -> C', 1)).toBe('C');
  });

  it('context patterns can bind parameters', () => {
    expect(run('axiom: A(5) B(1)\nA(x) < B(y) -> B(x+y)', 1)).toBe('A(5)B(6)');
  });

  it('% cuts the rest of a branch', () => {
    const sys = parseLSystem('axiom: F[A F F]F\nA -> %');
    const word = derive(sys.system, 1);
    expect(formatTextWord(word)).toBe('F[%FF]F');
    expect(interpretText(word).segments).toHaveLength(2);
  });

  it('enforces maxNodes', () => {
    const sys = parseLSystem('axiom: F\nF -> FF');
    expect(() => derive(sys.system, 30, { maxNodes: 10_000 })).toThrow(RangeError);
  });

  it('matches a grammar written in code with the core API', () => {
    const A = primitive('A', (n: number) => ({ params: [n] as readonly number[] }));
    const F = primitive('F', (n: number) => ({ params: [n] as readonly number[] }));
    const coded = defineSystem({
      axiom: [A(3)],
      rules: [on(A).when((a) => a.params[0]! > 0).to((a) => [F(a.params[0]!), branch(A(a.params[0]! - 1)), A(a.params[0]! - 1)])],
    });
    const text = parseLSystem('axiom: A(3)\nA(n) : n > 0 -> F(n)[A(n-1)]A(n-1)');
    for (let n = 0; n <= 4; n++) {
      expect(formatTextWord(derive(text.system, n))).toBe(formatTextWord(derive(coded, n)));
    }
  });

  it('text words can be rewritten by code-defined rules too', () => {
    const parsed = parseLSystem('axiom: F[X]F');
    const mixed = defineSystem({
      axiom: parsed.axiom,
      rules: [...parsed.rules, on((m: TextNode) => 'kind' in m && m.kind === 'X').to(() => [textModule('F', 2)])],
    });
    expect(formatTextWord(derive(mixed, 1))).toBe('F[F(2)]F');
  });
});

describe('interpretText', () => {
  it('draws a square with default commands', () => {
    const r = interpretText(parseTextWord('F+F+F+F'), { angle: 90, step: 1 });
    expect(r.segments).toHaveLength(4);
    expect(r.state.position.x).toBeCloseTo(0);
    expect(r.state.position.y).toBeCloseTo(0);
    expect(r.bounds!.max.y).toBeCloseTo(1);
  });

  it('uses parameters as distance, angle, width and color', () => {
    const r = interpretText(parseTextWord("!(3)'(2)F(5)-(90)F(2)"));
    expect(r.segments[0]).toMatchObject({ width: 3, color: 2 });
    expect(r.segments[0]!.to.y).toBeCloseTo(5);
    expect(r.segments[1]!.to.x).toBeCloseTo(2);
  });

  it('branches restore state and polygons collect vertices', () => {
    const r = interpretText(parseTextWord('F[+F]F{.f.+f.+f.}'), { angle: 90, step: 1 });
    expect(r.segments).toHaveLength(3);
    expect(r.segments[2]!.from.y).toBeCloseTo(1);
    expect(r.polygons).toHaveLength(1);
    expect(r.polygons[0]!.points).toHaveLength(4);
  });

  it('accepts custom commands and skips unbound symbols', () => {
    let hits = 0;
    const r = interpretText(parseTextWord('XAF'), {
      commands: { A: 'forward', X: () => hits++ },
    });
    expect(hits).toBe(1);
    expect(r.segments).toHaveLength(2);
    expect(interpretText(parseTextWord('F'), { commands: { F: 'ignore' } }).segments).toHaveLength(0);
    expect(TEXT_COMMANDS.F).toBe('forward');
  });

  it('reads turtle defaults from settings', () => {
    const sys = parseLSystem('axiom: F+F\nangle: 60\nstep: 2\nwidth: x');
    expect(turtleSettings(sys.settings)).toEqual({ angle: 60, step: 2 });
    const r = interpretText(sys.axiom, turtleSettings(sys.settings));
    expect(r.segments[1]!.to.x).toBeCloseTo(-Math.sqrt(3));
  });
});
