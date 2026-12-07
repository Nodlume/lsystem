import { describe, expect, it } from 'vitest';
import { derive, step } from '../system.js';
import { numberSetting, parseLSystem, parseTextRule } from './parse.js';
import { formatTextWord } from './word.js';

function run(text: string, iterations: number): string {
  const { system } = parseLSystem(text);
  return formatTextWord(derive(system, iterations));
}

describe('parseTextRule', () => {
  it('rejects a rule without an arrow', () => {
    expect(() => parseTextRule('F F+F')).toThrow(SyntaxError);
    expect(() => parseTextRule('F F+F')).toThrow(/no "->"/);
  });

  it('requires the predecessor to be exactly one module', () => {
    expect(() => parseTextRule('FF -> F')).toThrow(/predecessor must be exactly one module/);
    expect(() => parseTextRule('[F] -> F')).toThrow(/predecessor must be exactly one module/);
  });

  it('rejects non-variable pattern parameters and bad weights', () => {
    expect(() => parseTextRule('A(1) -> A')).toThrow(/must be a variable name/);
    expect(() => parseTextRule('F -> F : -1')).toThrow(/weight must be a non-negative number/);
    expect(() => parseTextRule('F -> F : abc')).toThrow(/weight must be a non-negative number/);
  });

  it('rejects structure in left context and empty branches in right context', () => {
    expect(() => parseTextRule('[a] < b -> b')).toThrow(/left context may only contain modules/);
    expect(() => parseTextRule('I > [] -> I')).toThrow(/empty "\[\]"/);
  });

  it('ranks rules by context and condition and records weight and label', () => {
    const plain = parseTextRule('F -> FF');
    const conditional = parseTextRule('A(x) : x > 0 -> A(x-1)');
    const left = parseTextRule('b < a -> b');
    const both = parseTextRule('b < a > c : 1 -> a : 0.25');

    expect(plain.priority).toBe(0);
    expect(plain.hasCondition).toBe(false);
    expect(plain.label).toBe('F -> FF');
    expect(conditional.priority).toBe(1);
    expect(conditional.hasCondition).toBe(true);
    expect(left.priority).toBe(2);
    expect(left.leftCount).toBe(1);
    expect(both.priority).toBe(5);
    expect(both.rightCount).toBe(1);
    expect(both.weight).toBe(0.25);
  });
});

describe('parseLSystem', () => {
  it('derives a Koch curve from axiom and rule lines', () => {
    const text = 'axiom: F\nF -> F+F';
    expect(run(text, 0)).toBe('F');
    expect(run(text, 2)).toBe('F+F+F+F');
  });

  it('evaluates parametric rules with conditions until the guard fails', () => {
    const text = 'axiom: A(2)\nA(x) : x > 0 -> A(x-1)F(x)';
    expect(run(text, 1)).toBe('A(1)F(2)');
    expect(run(text, 3)).toBe('A(0)F(1)F(2)');
    expect(run(text, 5)).toBe('A(0)F(1)F(2)');
  });

  it('applies left context rules only after the context symbol', () => {
    expect(run('axiom: baa\nb < a -> b', 1)).toBe('bba');
  });

  it('applies right context rules including branch contexts', () => {
    expect(run('axiom: IS\nI > S -> X', 1)).toBe('XS');
    expect(run('axiom: I[S]\nI > [S] -> X', 1)).toBe('X[S]');
    expect(run('axiom: I[T]\nI > [S] -> X', 1)).toBe('I[T]');
  });

  it('binds context parameters for use in conditions and successors', () => {
    const text = 'axiom: A(1)B(5)\nA(x) > B(y) : y > x -> A(y)';
    expect(run(text, 1)).toBe('A(5)B(5)');
  });

  it('prefers a contextual rule over a plain rule by specificity', () => {
    const text = 'axiom: bab\nb < a -> X\na -> Y';
    expect(run(text, 1)).toBe('bXb');
  });

  it('first resolution makes the earliest matching rule win', () => {
    const text = 'axiom: a\na -> X\na -> Y';
    const { system } = parseLSystem(text, { resolution: 'first' });
    expect(formatTextWord(step(system.axiom, system))).toBe('X');
  });

  it('skips blank lines and whole-line comments but keeps "/" as a symbol', () => {
    const text = '// comment\n\n  axiom: F  \r\n  // another\nF -> S/F\n';
    const parsed = parseLSystem(text);
    expect(parsed.rules).toHaveLength(1);
    expect(formatTextWord(derive(parsed.system, 1))).toBe('S/F');
  });

  it('builds branch, polygon and cut nodes from bracket syntax', () => {
    const parsed = parseLSystem('axiom: A\nA -> F[+A]{B}%');
    expect(formatTextWord(derive(parsed.system, 1))).toBe('F[+A]{B}%');
  });

  it('collects ignore, consider and other settings with lower-cased keys', () => {
    const parsed = parseLSystem('axiom: F\nAngle: 60\nignore: + -\nignore: [\nconsider: A B\nname: My: system');
    expect(parsed.ignore).toEqual(['+', '-', '[']);
    expect(parsed.consider).toEqual(['A', 'B']);
    expect(parsed.settings).toEqual({ angle: '60', name: 'My: system' });
    expect(parsed.axiom).toEqual([{ kind: 'F', params: [] }]);
  });

  it('skips ignored symbols when matching context', () => {
    const text = 'axiom: b+a\nignore: +\nb < a -> X';
    expect(run(text, 1)).toBe('b+X');
    expect(run('axiom: b+a\nb < a -> X', 1)).toBe('b+a');
  });

  it('reports a missing axiom', () => {
    expect(() => parseLSystem('F -> FF')).toThrow(/missing "axiom:" line/);
  });

  it('prefixes errors with the 1-based line number', () => {
    expect(() => parseLSystem('axiom: F\n\nnonsense line')).toThrow(/^line 3: expected "key: value"/);
    expect(() => parseLSystem('axiom: F\nF -> [F')).toThrow(/^line 2: /);
    expect(() => parseLSystem('axiom: F(\n')).toThrow(SyntaxError);
  });

  it('uses the last axiom line when several are given', () => {
    expect(parseLSystem('axiom: A\naxiom: B').axiom).toEqual([{ kind: 'B', params: [] }]);
  });
});

describe('numberSetting', () => {
  const parsed = parseLSystem('axiom: F\nangle: 22.5\niterations: many\nempty:');

  it('reads a numeric setting case-insensitively', () => {
    expect(numberSetting(parsed, 'angle', 90)).toBe(22.5);
    expect(numberSetting(parsed, 'ANGLE', 90)).toBe(22.5);
  });

  it('falls back for missing or non-numeric values', () => {
    expect(numberSetting(parsed, 'depth', 4)).toBe(4);
    expect(numberSetting(parsed, 'iterations', 4)).toBe(4);
  });

  it('treats an empty value as zero rather than the fallback', () => {
    expect(numberSetting(parsed, 'empty', 7)).toBe(0);
  });
});
