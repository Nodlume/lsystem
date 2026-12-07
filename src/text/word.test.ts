import { describe, expect, it } from 'vitest';
import { Cut, branch, polygon } from '../primitives.js';
import {
  compileTextWord,
  formatTextWord,
  isTextModule,
  nestTokens,
  parseTextWord,
  textModule,
  tokenizeWord,
} from './word.js';

describe('tokenizeWord', () => {
  it('splits symbols, skips whitespace and reads comma-separated parameters', () => {
    expect(tokenizeWord('F(2*x, 1) + [A]')).toEqual([
      { symbol: 'F', args: ['2*x', '1'] },
      { symbol: '+', args: [] },
      { symbol: '[', args: [] },
      { symbol: 'A', args: [] },
      { symbol: ']', args: [] },
    ]);
  });

  it('keeps nested parentheses and commas inside one argument', () => {
    expect(tokenizeWord('F((1+2)*3,max(a,b))')).toEqual([{ symbol: 'F', args: ['(1+2)*3', 'max(a,b)'] }]);
  });

  it('treats empty parentheses as no arguments', () => {
    expect(tokenizeWord('F()')).toEqual([{ symbol: 'F', args: [] }]);
  });

  it('rejects stray punctuation, unbalanced parens and parameterised structural symbols', () => {
    expect(() => tokenizeWord('F)')).toThrow(SyntaxError);
    expect(() => tokenizeWord(',F')).toThrow(SyntaxError);
    expect(() => tokenizeWord('F(1')).toThrow(/unbalanced/);
    expect(() => tokenizeWord('[(1)]')).toThrow(/cannot take parameters/);
  });
});

describe('nestTokens', () => {
  it('nests branches and polygons and maps arguments', () => {
    const tree = nestTokens(tokenizeWord('A(1)[B{C}%]'), (a) => Number(a), 'src');
    expect(tree).toEqual([
      { type: 'module', kind: 'A', args: [1] },
      {
        type: 'branch',
        children: [
          { type: 'module', kind: 'B', args: [] },
          { type: 'polygon', children: [{ type: 'module', kind: 'C', args: [] }] },
          { type: 'cut' },
        ],
      },
    ]);
  });

  it('rejects crossed, unmatched and unclosed brackets', () => {
    const nest = (s: string) => nestTokens(tokenizeWord(s), (a) => a, s);
    expect(() => nest('[A}')).toThrow(/unmatched "}"/);
    expect(() => nest('A]')).toThrow(/unmatched "]"/);
    expect(() => nest('[A')).toThrow(/missing "\]"/);
    expect(() => nest('{[A}]')).toThrow(SyntaxError);
  });
});

describe('parseTextWord / compileTextWord', () => {
  it('evaluates constant expressions and builds structural nodes', () => {
    expect(parseTextWord('F(10)+[F(2*5)]{A}%')).toEqual([
      textModule('F', 10),
      textModule('+'),
      branch(textModule('F', 10)),
      polygon(textModule('A')),
      Cut,
    ]);
  });

  it('returns an empty word for blank text', () => {
    expect(parseTextWord('  ')).toEqual([]);
  });

  it('compiles once and instantiates per environment', () => {
    const successor = compileTextWord('F(x*2)[+(x)]');
    expect(successor({ x: 3 })).toEqual([textModule('F', 6), branch(textModule('+', 3))]);
    expect(successor({ x: 5 })).toEqual([textModule('F', 10), branch(textModule('+', 5))]);
  });

  it('uses the supplied env in parseTextWord', () => {
    expect(parseTextWord('A(n+1)', { n: 4 })).toEqual([textModule('A', 5)]);
  });

  it('propagates bracket errors', () => {
    expect(() => parseTextWord('[F')).toThrow(SyntaxError);
  });
});

describe('textModule / isTextModule', () => {
  it('builds modules with positional params', () => {
    expect(textModule('F', 1, 2)).toEqual({ kind: 'F', params: [1, 2] });
    expect(textModule('F').params).toEqual([]);
  });

  it('accepts modules and rejects structural nodes and non-objects', () => {
    expect(isTextModule(textModule('F', 1))).toBe(true);
    expect(isTextModule({ kind: 'X', params: [] })).toBe(true);
    expect(isTextModule(branch(textModule('F')))).toBe(false);
    expect(isTextModule(polygon())).toBe(false);
    expect(isTextModule(Cut)).toBe(false);
    expect(isTextModule({ kind: 'F' })).toBe(false);
    expect(isTextModule({ kind: 1, params: [] })).toBe(false);
    expect(isTextModule(null)).toBe(false);
    expect(isTextModule('F')).toBe(false);
  });
});

describe('formatTextWord', () => {
  it('writes modules, branches, polygons and cuts', () => {
    const word = [textModule('F', 10), textModule('+'), branch(textModule('A', 1, 2.5)), polygon(textModule('B')), Cut];
    expect(formatTextWord(word)).toBe('F(10)+[A(1,2.5)]{B}%');
  });

  it('rounds non-integer parameters to 6 significant digits', () => {
    expect(formatTextWord([textModule('F', 1 / 3)])).toBe('F(0.333333)');
  });

  it('writes bare kinds for other kinded objects and skips everything else', () => {
    expect(formatTextWord([{ kind: 'Q' }, 42, null, 'x', textModule('F')])).toBe('QF');
  });

  it('round-trips through parseTextWord', () => {
    const text = 'F(10)+[A(1,2.5)[B]]{C(3)}%D';
    expect(formatTextWord(parseTextWord(text))).toBe(text);
  });
});
