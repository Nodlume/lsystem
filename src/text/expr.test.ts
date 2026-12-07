import { describe, expect, it } from 'vitest';
import { compileExpr, evalExpr } from './expr.js';

describe('evalExpr arithmetic', () => {
  it('respects operator precedence and parentheses', () => {
    expect(evalExpr('1 + 2 * 3')).toBe(7);
    expect(evalExpr('(1 + 2) * 3')).toBe(9);
    expect(evalExpr('10 - 4 - 3')).toBe(3);
    expect(evalExpr('7 % 4 + 8 / 2')).toBe(7);
  });

  it('treats ^ as right-associative and binding tighter than unary minus on the left', () => {
    expect(evalExpr('2 ^ 3 ^ 2')).toBe(512);
    expect(evalExpr('-2 ^ 2')).toBe(-4);
    expect(evalExpr('2 ^ -1')).toBe(0.5);
  });

  it('parses decimals, leading-dot numbers and exponents', () => {
    expect(evalExpr('.5 + 0.25')).toBe(0.75);
    expect(evalExpr('1e2 + 2.5E-1')).toBeCloseTo(100.25);
  });

  it('supports unary minus and chained negation', () => {
    expect(evalExpr('--3')).toBe(3);
    expect(evalExpr('4 * -2')).toBe(-8);
  });

  it('divides by zero to Infinity rather than throwing', () => {
    expect(evalExpr('1 / 0')).toBe(Infinity);
  });
});

describe('evalExpr booleans and comparisons', () => {
  it('returns 1 / 0 for comparisons, accepting = as equality', () => {
    expect(evalExpr('2 < 3')).toBe(1);
    expect(evalExpr('3 <= 2')).toBe(0);
    expect(evalExpr('3 >= 3')).toBe(1);
    expect(evalExpr('3 == 3')).toBe(1);
    expect(evalExpr('3 = 4')).toBe(0);
    expect(evalExpr('3 != 4')).toBe(1);
  });

  it('combines conditions with && || and !', () => {
    expect(evalExpr('1 && 0')).toBe(0);
    expect(evalExpr('1 || 0')).toBe(1);
    expect(evalExpr('!0')).toBe(1);
    expect(evalExpr('!5')).toBe(0);
    expect(evalExpr('1 || 0 && 0')).toBe(1);
  });

  it('evaluates a typical rule condition against an env', () => {
    const cond = compileExpr('n > 0 && len >= 2');
    expect(cond({ n: 1, len: 2 })).toBe(1);
    expect(cond({ n: 0, len: 5 })).toBe(0);
    expect(cond({ n: 3, len: 1 })).toBe(0);
  });
});

describe('variables, constants and functions', () => {
  it('compiles once and re-evaluates against different envs', () => {
    const f = compileExpr('x * 0.7');
    expect(f({ x: 10 })).toBeCloseTo(7);
    expect(f({ x: 100 })).toBeCloseTo(70);
  });

  it('knows PI and E', () => {
    expect(evalExpr('PI')).toBe(Math.PI);
    expect(evalExpr('E')).toBe(Math.E);
  });

  it('calls built-in functions, including multi-arg and zero-arg-free forms', () => {
    expect(evalExpr('max(1, 5, 3)')).toBe(5);
    expect(evalExpr('min(4, 2)')).toBe(2);
    expect(evalExpr('sqrt(16) + abs(-2)')).toBe(6);
    expect(evalExpr('hypot(3, 4)')).toBe(5);
    expect(evalExpr('rad(180)')).toBeCloseTo(Math.PI);
    expect(evalExpr('deg(PI)')).toBeCloseTo(180);
    expect(evalExpr('sin(rad(a)) * 10', { a: 90 })).toBeCloseTo(10);
  });

  it('allows full expressions as function arguments', () => {
    expect(evalExpr('pow(1 + 1, n > 0)', { n: 1 })).toBe(2);
  });

  it('defaults the env to empty', () => {
    expect(evalExpr('2 + 2')).toBe(4);
  });
});

describe('errors', () => {
  it('throws ReferenceError for unknown variables at evaluation time, not compile time', () => {
    const f = compileExpr('x + 1');
    expect(() => f({})).toThrow(ReferenceError);
    expect(() => f({})).toThrow(/unknown variable "x"/);
  });

  it('does not resolve inherited object properties as variables', () => {
    expect(() => evalExpr('toString')).toThrow(ReferenceError);
    expect(() => evalExpr('constructor + 1')).toThrow(ReferenceError);
  });

  it('rejects unknown functions, including inherited names', () => {
    expect(() => compileExpr('foo(1)')).toThrow(/unknown function "foo"/);
    expect(() => compileExpr('toString(1)')).toThrow(SyntaxError);
  });

  it('throws SyntaxError on malformed input', () => {
    expect(() => compileExpr('')).toThrow(SyntaxError);
    expect(() => compileExpr('1 +')).toThrow(SyntaxError);
    expect(() => compileExpr('(1 + 2')).toThrow(/expected "\)"/);
    expect(() => compileExpr('1 2')).toThrow(/trailing input/);
    expect(() => compileExpr('1 $ 2')).toThrow(/unexpected character "\$"/);
    expect(() => compileExpr('max(1,')).toThrow(SyntaxError);
  });
});
