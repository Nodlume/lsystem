import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  Cut,
  any,
  anyOf,
  branch,
  byKind,
  cut,
  deepEqual,
  hashSeed,
  inBranch,
  isBranch,
  isCut,
  isParametricPrimitive,
  isPattern,
  isPolygon,
  isStructuralNode,
  not,
  on,
  polygon,
  primitive,
  primitiveProps,
  rule,
  toPattern,
  where,
  type ModuleOf,
  type PatternMatchHelpers,
} from './index.js';

const ALL_VISIBLE: PatternMatchHelpers = { isVisible: () => true };

describe('primitives', () => {
  it('creates frozen, pure-JSON unit primitives', () => {
    const A = primitive('A');
    expect(A).toEqual({ kind: 'A' });
    expect(Object.isFrozen(A)).toBe(true);
    expect(Object.keys(A)).toEqual(['kind']);
    expect(JSON.stringify([A])).toBe('[{"kind":"A"}]');
    expect(() => {
      (A as unknown as { kind: string }).kind = 'B';
    }).toThrow();
  });

  it('creates typed parametric primitives with runtime type guards and kind protection', () => {
    const Apex = primitive('Apex', (s: number, w: number) => ({ s, w }));
    expect(isParametricPrimitive(Apex)).toBe(true);
    expect(Apex.kind).toBe('Apex');

    const m = Apex(60, 4);
    expect(m).toEqual({ kind: 'Apex', s: 60, w: 4 });
    expect(JSON.stringify(m)).toBe('{"s":60,"w":4,"kind":"Apex"}');
    expect(Apex.is(m)).toBe(true);
    expect(Apex.is({ kind: 'Other', s: 60, w: 4 })).toBe(false);
    expect(Apex.is(null)).toBe(false);
    expect(Apex.is('Apex')).toBe(false);
    expect(Apex.is(branch(m))).toBe(false);

    expectTypeOf(m).toEqualTypeOf<Readonly<{ s: number; w: number; kind: 'Apex' }>>();
    expectTypeOf<ModuleOf<typeof Apex>>().toEqualTypeOf<
      Readonly<{ s: number; w: number; kind: 'Apex' }>
    >();

    // Factory attempting to clobber `kind` cannot overwrite the primitive's discriminant.
    const Safe = primitive('Safe', () => ({ kind: 'Spoofed', value: 1 }));
    expect(Safe()).toEqual({ kind: 'Safe', value: 1 });
  });

  it('supports curried props primitives via primitiveProps', () => {
    interface InternodeProps {
      readonly length: number;
      readonly auxin: number;
    }
    const Internode = primitiveProps<InternodeProps>()('Internode');
    const node = Internode({ length: 12, auxin: 0.75 });
    expect(node).toEqual({ kind: 'Internode', length: 12, auxin: 0.75 });
    expect(Internode.is(node)).toBe(true);
  });

  it('rejects empty, reserved, or malformed primitive definitions', () => {
    expect(() => primitive('')).toThrow(TypeError);
    expect(() => primitive('$branch')).toThrow(RangeError);
    expect(() => primitive('$polygon')).toThrow(RangeError);
    expect(() => primitive('$cut')).toThrow(RangeError);
    expect(() => byKind('')).toThrow(TypeError);
    expect(() => byKind('$branch')).toThrow(RangeError);

    const Bad = primitive('Bad', (() => null) as unknown as () => Record<string, unknown>);
    expect(() => Bad()).toThrow(TypeError);

    const BadArr = primitive('BadArr', (() => [1, 2]) as unknown as () => Record<string, unknown>);
    expect(() => BadArr()).toThrow(TypeError);
  });

  it('distinguishes structural containers (branch, polygon, cut)', () => {
    const X = primitive('X');
    const b = branch(X);
    const p = polygon(X);
    const c = cut();

    expect(c).toBe(Cut);
    expect(isBranch(b)).toBe(true);
    expect(isPolygon(p)).toBe(true);
    expect(isCut(c)).toBe(true);
    expect(isStructuralNode(b)).toBe(true);
    expect(isStructuralNode(p)).toBe(true);
    expect(isStructuralNode(c)).toBe(true);
    expect(isStructuralNode(X)).toBe(false);

    // Structural containers cannot be used directly as module patterns.
    expect(() => toPattern(b)).toThrow(TypeError);
    expect(() => toPattern(p)).toThrow(TypeError);
    expect(() => toPattern(c)).toThrow(TypeError);
  });
});

describe('patterns & rule builders', () => {
  const Bit = primitive('Bit', <const V extends 0 | 1>(v: V) => ({ v }));
  const Num = primitive('Num', (x: number) => ({ x }));
  const Tag = primitive('Tag');

  it('matches value exemplars including -0/+0, NaN, arrays, and nested records', () => {
    expect(deepEqual(-0, 0)).toBe(true);
    expect(deepEqual(Number.NaN, Number.NaN)).toBe(true);
    expect(deepEqual({ a: [1, { b: -0 }] }, { a: [1, { b: 0 }] })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);

    const pZero = toPattern(Bit(0));
    expect(pZero.targetKinds).toEqual(['Bit']);
    expect(pZero.match(Bit(0), ALL_VISIBLE)).toEqual({ ok: true, value: { kind: 'Bit', v: 0 } });
    expect(pZero.match(Bit(1), ALL_VISIBLE)).toEqual({ ok: false });

    const pNegZero = toPattern(Num(-0));
    expect(pNegZero.match(Num(0), ALL_VISIBLE).ok).toBe(true);
  });

  it('composes where, anyOf, not, any, byKind, raw predicates, and inBranch', () => {
    const BigNum = where(Num, (n) => n.x > 10);
    expect(isPattern(BigNum)).toBe(true);
    expect(BigNum.targetKinds).toEqual(['Num']);
    expect(BigNum.match(Num(15), ALL_VISIBLE).ok).toBe(true);
    expect(BigNum.match(Num(5), ALL_VISIBLE).ok).toBe(false);

    const Either = anyOf(BigNum, Tag);
    expect(Either.targetKinds).toEqual(['Num', 'Tag']);
    expect(Either.match(Tag, ALL_VISIBLE).ok).toBe(true);
    expect(Either.match(Num(20), ALL_VISIBLE).ok).toBe(true);
    expect(Either.match(Num(2), ALL_VISIBLE).ok).toBe(false);

    const NotTag = not(Tag);
    expect(NotTag.match(Num(1), ALL_VISIBLE).ok).toBe(true);
    expect(NotTag.match(Tag, ALL_VISIBLE).ok).toBe(false);
    expect(NotTag.match(branch(Tag), ALL_VISIBLE).ok).toBe(false);

    const Wild = any();
    expect(Wild.match(42, ALL_VISIBLE)).toEqual({ ok: true, value: 42 });
    expect(Wild.match(branch(Tag), ALL_VISIBLE).ok).toBe(false);
    expect(Wild.match(Cut, ALL_VISIBLE).ok).toBe(false);

    const EvenPred = toPattern((x: unknown) => typeof x === 'number' && x % 2 === 0);
    expect(EvenPred.match(8, ALL_VISIBLE).ok).toBe(true);
    expect(EvenPred.match(7, ALL_VISIBLE).ok).toBe(false);

    const BranchBit1 = inBranch(Bit(1));
    expect(BranchBit1.matchesBranch).toBe(true);
    expect(
      BranchBit1.match(branch(Tag, Bit(1)), {
        isVisible: (n) => !(typeof n === 'object' && n !== null && (n as { kind?: string }).kind === 'Tag'),
      }),
    ).toEqual({
      ok: true,
      value: [{ kind: 'Bit', v: 1 }],
    });

    expect(() => (anyOf as () => unknown)()).toThrow(RangeError);
    expect(() => (inBranch as () => unknown)()).toThrow(RangeError);
  });

  it('validates rule weights, priorities, ordering, and return values', () => {
    expect(() => rule(Tag, () => [Tag], { weight: -1 })).toThrow(RangeError);
    expect(() => rule(Tag, () => [Tag], { weight: Number.NaN })).toThrow(RangeError);
    expect(() => rule(Tag, () => [Tag], { weight: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    expect(() => rule(Tag, () => [Tag], { priority: Number.NaN })).toThrow(RangeError);

    expect(() =>
      on(Tag)
        .when(() => true)
        .left(Tag),
    ).toThrow(/before \.when/);

    expect(() =>
      on(Tag)
        .when(() => true)
        .right(Tag),
    ).toThrow(/before \.when/);

    expect(() => on(inBranch(Tag)).to(() => [Tag])).toThrow(TypeError);
    expect(() => on(anyOf(Tag, inBranch(Tag))).to(() => [Tag])).toThrow(TypeError);
    expect(() => on(anyOf(Tag, inBranch(Tag))).stochastic([[1, () => [Tag]]])).toThrow(TypeError);
    expect(() => not(inBranch(Tag))).toThrow(TypeError);
    expect(() => not(anyOf(Tag, inBranch(Tag)))).toThrow(TypeError);
    expect(() => not(anyOf(inBranch(Tag), Tag))).toThrow(TypeError);
    expect(() => not(where(anyOf(Tag, inBranch(Tag)), () => true))).toThrow(TypeError);

    // Distinct float seeds do not alias to 0.
    expect(hashSeed(0.25)).not.toBe(hashSeed(0.75));
    expect(hashSeed(0)).not.toBe(hashSeed(1));
  });

  it('compares Set, Map, Date, RegExp, TypedArray, prototypes, and cyclic structures in deepEqual', () => {
    expect(deepEqual(new Date(1000), new Date(1000))).toBe(true);
    expect(deepEqual(new Date(1000), new Date(2000))).toBe(false);
    expect(deepEqual(new Date(Number.NaN), new Date(Number.NaN))).toBe(true);

    expect(deepEqual(/ab+/gi, /ab+/gi)).toBe(true);
    expect(deepEqual(/ab+/g, /ab+/i)).toBe(false);
    expect(deepEqual(/ab+/, /cd+/)).toBe(false);

    expect(deepEqual(new Set(['a', 'b']), new Set(['b', 'a']))).toBe(true);
    expect(deepEqual(new Set(['boss']), new Set(['empty']))).toBe(false);
    expect(deepEqual(new Set([{ k: 1 }]), new Set([{ k: 1 }]))).toBe(true);

    expect(
      deepEqual(
        new Map([
          ['x', 1],
          ['y', 2],
        ]),
        new Map([
          ['y', 2],
          ['x', 1],
        ]),
      ),
    ).toBe(true);
    expect(deepEqual(new Map([['x', 1]]), new Map([['x', 2]]))).toBe(false);

    expect(deepEqual(new Float32Array([1, -0, Number.NaN]), new Float32Array([1, 0, Number.NaN]))).toBe(true);
    expect(deepEqual(new Float32Array([1, 2]), new Float32Array([1, 3]))).toBe(false);
    expect(deepEqual(new Float32Array([1, 2]), new Float64Array([1, 2]))).toBe(false);

    class BoxA {
      constructor(readonly v: number) {}
    }
    class BoxB {
      constructor(readonly v: number) {}
    }
    expect(deepEqual(new BoxA(1), new BoxA(1))).toBe(true);
    expect(deepEqual(new BoxA(1), new BoxB(1))).toBe(false);

    const cyc1: Record<string, unknown> = { id: 1 };
    cyc1.self = cyc1;
    const cyc2: Record<string, unknown> = { id: 1 };
    cyc2.self = cyc2;
    expect(deepEqual(cyc1, cyc2)).toBe(true);

    const sabA = new SharedArrayBuffer(4);
    const sabB = new SharedArrayBuffer(4);
    const sabC = new SharedArrayBuffer(4);
    new Uint8Array(sabA).set([1, 2, 3, 4]);
    new Uint8Array(sabB).set([1, 2, 3, 4]);
    new Uint8Array(sabC).set([9, 2, 3, 4]);
    expect(deepEqual(sabA, sabB)).toBe(true);
    expect(deepEqual(sabA, sabC)).toBe(false);
    expect(deepEqual(sabA, new Uint8Array([1, 2, 3, 4]).buffer)).toBe(false);
  });
});
