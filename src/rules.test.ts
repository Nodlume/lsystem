import { describe, expect, it, vi } from 'vitest';
import {
  Cut,
  branch,
  inBranch,
  primitive,
  toPattern,
  type ParentAxisLink,
  type Pattern,
} from './primitives.js';
import {
  SINGLE_PASS_ENVS,
  matchAxisLeft,
  on,
  rule,
  visitAxisLeft,
  type MatchExecutionEnv,
} from './rules.js';

const A = primitive('A');
const B = primitive('B');
const X = primitive('X');
const Num = primitive('Num', (v: number) => ({ v }));

const visibleAll = { isVisible: () => true };

function toPatternOf(p: unknown): Pattern<unknown, unknown> {
  return toPattern(p) as Pattern<unknown, unknown>;
}

function makeEnv(
  axis: readonly unknown[],
  index: number,
  overrides: Partial<MatchExecutionEnv<unknown>> = {},
): MatchExecutionEnv<unknown> {
  return {
    axis,
    index,
    depth: 0,
    parent: null,
    step: 0,
    random: () => 0.5,
    params: undefined,
    helpers: visibleAll,
    ...overrides,
  };
}

describe('rule', () => {
  it('matches its predecessor and executes the successor', () => {
    const grow = rule(A, () => [A, B]);
    const match = grow.matchAt(makeEnv([A], 0));

    expect(match).not.toBeNull();
    expect(match!.execute()).toEqual([A, B]);
    expect(match!.production).toBe(grow);
    expect(match!.left).toEqual([]);
    expect(match!.right).toEqual([]);
  });

  it('returns null when the module at the index does not match', () => {
    const grow = rule(A, () => [B]);
    expect(grow.matchAt(makeEnv([B], 0))).toBeNull();
  });

  it('binds parametric predecessors and supplies the derivation context', () => {
    const seen: unknown[] = [];
    const prod = rule(Num, (n, ctx) => {
      seen.push(ctx.step, ctx.index, ctx.depth, ctx.params);
      return [Num(n.v + 1)];
    });
    const env = makeEnv([A, Num(1)], 1, { step: 3, depth: 2, params: { k: 1 } });
    const out = prod.matchAt(env)!.execute();

    expect(out).toEqual([{ kind: 'Num', v: 2 }]);
    expect(seen).toEqual([3, 1, 2, { k: 1 }]);
  });

  it('applies the `when` guard', () => {
    const prod = rule(Num, () => [A], { when: (n) => n.v > 1 });
    expect(prod.hasCondition).toBe(true);
    expect(prod.matchAt(makeEnv([Num(1)], 0))).toBeNull();
    expect(prod.matchAt(makeEnv([Num(2)], 0))).not.toBeNull();
  });

  it('exposes defaults and options as production metadata', () => {
    const plain = rule(A, () => [A]);
    expect(plain).toMatchObject({
      priority: 0,
      weight: 1,
      hasCondition: false,
      leftCount: 0,
      rightCount: 0,
      contextSpecificity: 0,
      targetKinds: ['A'],
    });
    expect(plain.stochasticGroup).toBeUndefined();

    const tuned = rule(A, () => [A], { weight: 2.5, priority: 4, label: 'tuned' });
    expect(tuned).toMatchObject({ weight: 2.5, priority: 4, label: 'tuned' });
  });

  it('rejects invalid weights and priorities', () => {
    expect(() => rule(A, () => [A], { weight: -1 })).toThrow(RangeError);
    expect(() => rule(A, () => [A], { weight: Number.NaN })).toThrow(RangeError);
    expect(() => rule(A, () => [A], { weight: Infinity })).toThrow(/finite non-negative/);
    expect(() => rule(A, () => [A], { priority: Infinity })).toThrow(RangeError);
    expect(() => rule(A, () => [A], { weight: 0 })).not.toThrow();
  });

  it('rejects inBranch(...) as a predecessor', () => {
    expect(() => rule(inBranch(A), () => [A])).toThrow(TypeError);
  });

  it('throws at execute time when the successor does not return an array', () => {
    const bad = rule(A, (() => 'nope') as unknown as () => readonly unknown[]);
    const match = bad.matchAt(makeEnv([A], 0))!;
    expect(() => match.execute()).toThrow(/must return an array/);
  });
});

describe('on(...) builder', () => {
  it('captures left and right context values', () => {
    const prod = on(B)
      .left(Num)
      .right(Num)
      .to((_b, { left: [l], right: [r] }) => [Num(l.v + r.v)]);
    const match = prod.matchAt(makeEnv([Num(1), B, Num(2)], 1))!;

    expect(match.execute()).toEqual([{ kind: 'Num', v: 3 }]);
    expect(match.left).toEqual([{ kind: 'Num', v: 1 }]);
    expect(match.right).toEqual([{ kind: 'Num', v: 2 }]);
    expect(prod).toMatchObject({ leftCount: 1, rightCount: 1, contextSpecificity: 2 });
  });

  it('fails when required context is missing', () => {
    const prod = on(B).left(A).to(() => [B]);
    expect(prod.matchAt(makeEnv([B], 0))).toBeNull();
    expect(prod.matchAt(makeEnv([X, B], 1))).toBeNull();
    expect(on(B).right(A).to(() => [B]).matchAt(makeEnv([B], 0))).toBeNull();
  });

  it('matches multi-symbol left context in left-to-right order', () => {
    const prod = on(B)
      .left(Num, Num)
      .to((_b, { left }) => [Num(left[0].v * 10 + left[1].v)]);
    const out = prod.matchAt(makeEnv([Num(1), Num(2), B], 2))!.execute();
    expect(out).toEqual([{ kind: 'Num', v: 12 }]);
  });

  it('skips closed sibling branches when looking left', () => {
    const prod = on(B)
      .left(Num)
      .to((_b, { left: [l] }) => [Num(l.v)]);
    const axis = [Num(1), branch(Num(2)), B];
    expect(prod.matchAt(makeEnv(axis, 2))!.execute()).toEqual([{ kind: 'Num', v: 1 }]);
  });

  it('skips symbols the helpers mark invisible', () => {
    const prod = on(B).left(A).to(() => [B]);
    const helpers = { isVisible: (node: unknown) => node !== X };
    expect(prod.matchAt(makeEnv([A, X, B], 2, { helpers }))).not.toBeNull();
    expect(prod.matchAt(makeEnv([A, X, B], 2))).toBeNull();
  });

  it('climbs out of a branch to find left context on the parent axis', () => {
    const inner = [B];
    const root = [A, branch(...inner)];
    const parent: ParentAxisLink = {
      axis: root,
      containerIndex: 1,
      isBranchContainer: true,
      parent: null,
    };
    const prod = on(B).left(A).to(() => [B]);
    expect(prod.matchAt(makeEnv(inner, 0, { parent, depth: 1 }))).not.toBeNull();
  });

  it('does not match left context across a Cut', () => {
    const prod = on(B).left(A).to(() => [B]);
    expect(prod.matchAt(makeEnv([A, Cut, B], 2))).toBeNull();
  });

  it('combines multiple guards with logical AND and passes the full context', () => {
    const second = vi.fn(() => true);
    const prod = on(Num)
      .left(A)
      .when((n) => n.v > 0)
      .when((n, ctx) => ctx.left.length === 1 && second() && n.v < 10)
      .to(() => [B]);

    expect(prod.hasCondition).toBe(true);
    expect(prod.matchAt(makeEnv([A, Num(0)], 1))).toBeNull();
    expect(second).not.toHaveBeenCalled();
    expect(prod.matchAt(makeEnv([A, Num(5)], 1))).not.toBeNull();
    expect(prod.matchAt(makeEnv([A, Num(50)], 1))).toBeNull();
  });

  it('requires .left/.right to be declared before .when', () => {
    const guarded = on(B).when(() => true);
    expect(() => guarded.left(A)).toThrow(/before \.when/);
    expect(() => guarded.right(A)).toThrow(/before \.when/);
  });

  it('rejects empty context lists', () => {
    const builder = on(B) as unknown as {
      left(...p: unknown[]): unknown;
      right(...p: unknown[]): unknown;
    };
    expect(() => builder.left()).toThrow(RangeError);
    expect(() => builder.right()).toThrow(RangeError);
  });

  it('is immutable: each modifier returns a new builder', () => {
    const base = on(B);
    const heavy = base.weight(3).priority(2).label('heavy');
    const baseProd = base.to(() => [B]);
    const heavyProd = heavy.to(() => [B]);

    expect(heavy).not.toBe(base);
    expect(baseProd).toMatchObject({ weight: 1, priority: 0, label: undefined });
    expect(heavyProd).toMatchObject({ weight: 3, priority: 2, label: 'heavy' });
  });

  it('validates weight and priority eagerly', () => {
    expect(() => on(B).weight(-2)).toThrow(RangeError);
    expect(() => on(B).priority(Number.NaN)).toThrow(RangeError);
    expect(() => on(inBranch(A))).toThrow(TypeError);
  });

  it('erase() produces an empty replacement', () => {
    const prod = on(X).erase();
    expect(prod.matchAt(makeEnv([A, X], 1))!.execute()).toEqual([]);
  });

  it('withParams keeps context and exposes env params to guards and successors', () => {
    const prod = on(Num)
      .left(A)
      .withParams<{ limit: number }>()
      .when((n, ctx) => n.v < ctx.params.limit)
      .to((n, ctx) => [Num(n.v + ctx.params.limit)]);

    const hit = prod.matchAt(makeEnv([A, Num(1)], 1, { params: { limit: 5 } }));
    expect(hit!.execute()).toEqual([{ kind: 'Num', v: 6 }]);
    expect(prod.matchAt(makeEnv([A, Num(9)], 1, { params: { limit: 5 } }))).toBeNull();
  });
});

describe('on(...).stochastic', () => {
  it('creates one production per choice sharing a group, with weights and labels', () => {
    const prods = on(A)
      .priority(2)
      .label('grow')
      .stochastic([
        [1, () => [A]],
        { weight: 3, label: 'custom', to: () => [B] },
        [2, () => [X]],
      ]);

    expect(prods).toHaveLength(3);
    expect(prods.map((p) => p.weight)).toEqual([1, 3, 2]);
    expect(prods.map((p) => p.label)).toEqual(['grow#0', 'custom', 'grow#2']);
    expect(new Set(prods.map((p) => p.stochasticGroup)).size).toBe(1);
    expect(prods[0]!.stochasticGroup).toBeTypeOf('symbol');
    expect(prods.every((p) => p.priority === 2)).toBe(true);
    expect(prods[1]!.matchAt(makeEnv([A], 0))!.execute()).toEqual([B]);
  });

  it('leaves labels undefined when none is given and scales weights by .weight()', () => {
    const prods = on(A)
      .weight(2)
      .stochastic([
        [1, () => [A]],
        [0.5, () => [B]],
      ]);
    expect(prods.map((p) => p.label)).toEqual([undefined, undefined]);
    expect(prods.map((p) => p.weight)).toEqual([2, 1]);
  });

  it('gives separate stochastic families distinct groups', () => {
    const [p1] = on(A).stochastic([[1, () => [A]]]);
    const [p2] = on(A).stochastic([[1, () => [A]]]);
    expect(p1!.stochasticGroup).not.toBe(p2!.stochasticGroup);
  });

  it('rejects empty choice lists and invalid weights', () => {
    const empty = [] as unknown as readonly [[number, () => readonly unknown[]]];
    expect(() => on(A).stochastic(empty)).toThrow(/at least one weighted branch/);
    expect(() => on(A).stochastic([[-1, () => [A]]])).toThrow(RangeError);
    expect(() =>
      on(A).stochastic([{ weight: Number.NaN, to: () => [A] }]),
    ).toThrow(RangeError);
  });

  it('only matches when predecessor, context and guard match', () => {
    const prods = on(A)
      .left(B)
      .stochastic([
        [1, () => [X]],
        [1, () => [B]],
      ]);
    for (const p of prods) {
      expect(p.leftCount).toBe(1);
      expect(p.matchAt(makeEnv([A], 0))).toBeNull();
      expect(p.matchAt(makeEnv([B, A], 1))).not.toBeNull();
    }
  });

  it('evaluates the guard once when sibling choices are matched against the same env', () => {
    const guard = vi.fn(() => true);
    const prods = on(A)
      .when(guard)
      .stochastic([
        [1, () => [X]],
        [1, () => [B]],
      ]);
    const env = makeEnv([A], 0);

    expect(prods[0]!.matchAt(env)).not.toBeNull();
    expect(prods[1]!.matchAt(env)).not.toBeNull();
    expect(guard).toHaveBeenCalledTimes(1);

    // A different env is evaluated afresh.
    prods[0]!.matchAt(makeEnv([A], 0));
    expect(guard).toHaveBeenCalledTimes(2);
  });

  it('caches the match for engine-allocated single-pass envs', () => {
    const guard = vi.fn(() => true);
    const [first] = on(A)
      .when(guard)
      .stochastic([[1, () => [X]]]);
    const env = makeEnv([A], 0);
    SINGLE_PASS_ENVS.add(env);

    first!.matchAt(env);
    first!.matchAt(env);
    first!.matchAt(env);
    expect(guard).toHaveBeenCalledTimes(1);
  });
});

describe('visitAxisLeft / matchAxisLeft', () => {
  it('invokes onComplete with an empty tuple for no patterns', () => {
    const onComplete = vi.fn(() => true);
    expect(visitAxisLeft([A], 1, null, [], visibleAll, onComplete)).toBe(true);
    expect(onComplete).toHaveBeenCalledWith([]);
    expect(matchAxisLeft([A], 1, null, [], visibleAll)).toEqual({ ok: true, values: [] });
  });

  it('returns matched values in left-to-right order', () => {
    const axis = [Num(1), Num(2), B];
    const res = matchAxisLeft(axis, 2, null, [toPatternOf(Num), toPatternOf(Num)], visibleAll);
    expect(res).toEqual({
      ok: true,
      values: [
        { kind: 'Num', v: 1 },
        { kind: 'Num', v: 2 },
      ],
    });
  });

  it('fails when the axis runs out before all patterns are matched', () => {
    const res = matchAxisLeft([Num(1), B], 1, null, [toPatternOf(Num), toPatternOf(Num)], visibleAll);
    expect(res).toEqual({ ok: false });
  });

  it('backtracks when onComplete rejects a candidate and respects the step budget', () => {
    const onComplete = vi.fn(() => false);
    expect(visitAxisLeft([A, B], 1, null, [toPatternOf(A)], visibleAll, onComplete)).toBe(false);
    expect(onComplete).toHaveBeenCalledTimes(1);

    const exhausted = { steps: 0, maxSteps: 0 };
    expect(
      visitAxisLeft([A, B], 1, null, [toPatternOf(A)], visibleAll, () => true, exhausted),
    ).toBe(false);
  });

  it('descends into polygons, honouring a Cut inside them', () => {
    // Polygons are transparent to left context: the last child is the nearest symbol.
    const poly = { kind: '$polygon', children: [A, Num(7)] };
    const res = matchAxisLeft([poly, B], 1, null, [toPatternOf(Num)], visibleAll);
    expect(res).toEqual({ ok: true, values: [{ kind: 'Num', v: 7 }] });

    const cutPoly = { kind: '$polygon', children: [Num(1), Cut, Num(2)] };
    const cutRes = matchAxisLeft([cutPoly, B], 1, null, [toPatternOf(Num)], visibleAll);
    expect(cutRes).toEqual({ ok: false });
  });
});
