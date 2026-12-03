import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  Cut,
   Forward,
  TURTLE_IGNORE,
  TurnLeft,
  TurnRight,
  Yaw,
  SetWidth,
  any,
  anyOf,
  branch,
  countByKind,
  decompose,
  defineSystem,
  derivations,
  derive,
  formatWord,
  homomorphism,
  inBranch,
  matchProductions,
  measureWord,
  on,
  polygon,
  primitive,
  prune,
  rule,
  step,
  where,
  type ModuleOf,
  type RecursiveBranch,
  type RecursivePolygon,
  type UnitPrimitive,
} from './index.js';

describe('type-level inference (compile-time verification)', () => {
  it('infers exact leaf-only union when no branches or polygons are used', () => {
    const A = primitive('A');
    const B = primitive('B');
    const algae = defineSystem({
      axiom: [A],
      rules: [rule(A, () => [A, B]), rule(B, () => [A])],
    });
    const word = derive(algae, 3);
    expectTypeOf(word).toEqualTypeOf<readonly (UnitPrimitive<'A'> | UnitPrimitive<'B'>)[]>();
  });

  it('includes RecursiveBranch (and not PolygonNode/CutNode) when branch(...) is used', () => {
    const X = primitive('X');
    const F = primitive('F');
    const plant = defineSystem({
      axiom: [X],
      rules: [rule(X, () => [F, branch(X)]), rule(F, () => [F, F])],
    });
    type Leaf = UnitPrimitive<'X'> | UnitPrimitive<'F'>;
    const word = derive(plant, 2);
    expectTypeOf(word).toEqualTypeOf<readonly (Leaf | RecursiveBranch<Leaf, false, false>)[]>();
  });

  it('detects polygon(...) even when nested inside branch(...)', () => {
    const L = primitive('L');
    const Edge = primitive('Edge');
    const leafSys = defineSystem({
      axiom: [L],
      rules: [rule(L, () => [branch(polygon(Edge))])],
    });
    type Leaf = UnitPrimitive<'L'> | UnitPrimitive<'Edge'>;
    type ExpectedNode =
      | Leaf
      | RecursiveBranch<Leaf, true, false>
      | RecursivePolygon<Leaf, true, false>;
    const word = derive(leafSys, 1);
    expectTypeOf(word).toEqualTypeOf<readonly ExpectedNode[]>();
  });

  it('infers exact context tuples and global params across heterogeneous rules', () => {
    const A = primitive('A', (a: number) => ({ a }));
    const B = primitive('B', (b: number) => ({ b }));
    const Sig = primitive('Sig', (s: number) => ({ s }));

    interface Env {
      readonly threshold: number;
    }

    const sys = defineSystem({
      axiom: [A(1), B(2)],
      rules: [
        on(B)
          .withParams<Env>()
          .left(A)
          .right(inBranch(Sig))
          .when((b, { left: [a], right: [[sig]], params }) => {
            expectTypeOf(a).toEqualTypeOf<ModuleOf<typeof A>>();
            expectTypeOf(sig).toEqualTypeOf<ModuleOf<typeof Sig>>();
            expectTypeOf(params).toEqualTypeOf<Env>();
            return b.b + a.a + sig.s > params.threshold;
          })
          .to((b, { left: [a], right: [[sig]] }) => [B(b.b + a.a + sig.s)]),
        rule(A, ({ a }) => [A(a + 1)]),
      ],
    });

    const out = derive(sys, 1, { params: { threshold: 0 } });
    expect(out).toHaveLength(2);
  });
});

describe('D0L & parametric rewriting', () => {
  it('derives Lindenmayer algae with Fibonacci lengths without mutating the axiom', () => {
    const A = primitive('A');
    const B = primitive('B');
    const algae = defineSystem({
      axiom: [A],
      rules: [rule(A, () => [A, B]), rule(B, () => [A])],
    });

    const steps = [...derivations(algae, 7)];
    expect(steps.map((w) => w.length)).toEqual([1, 2, 3, 5, 8, 13, 21, 34]);
    expect(formatWord(steps[4]!, { separator: '' })).toBe('ABAABABA');
    expect(algae.axiom).toEqual([A]);
  });

  it('grows Koch curve 4x per iteration', () => {
    const koch = defineSystem({
      axiom: [Forward()],
      rules: [
        rule(Forward, () => [
          Forward(),
          TurnLeft(),
          Forward(),
          TurnRight(),
          TurnRight(),
          Forward(),
          TurnLeft(),
          Forward(),
        ]),
      ],
    });

    for (let n = 0; n <= 4; n++) {
      expect(countByKind(derive(koch, n)).Forward).toBe(4 ** n);
    }
  });

  it('evaluates parametric rules, chained guards, step/depth metadata, and erasing rules', () => {
    const Counter = primitive('Counter', (n: number) => ({ n }));
    const Seg = primitive('Seg', (len: number, gen: number, depth: number) => ({
      len,
      gen,
      depth,
    }));
    const Temp = primitive('Temp');

    const sys = defineSystem({
      axiom: [Temp, branch(Counter(3))],
      rules: [
        on(Counter)
          .when(({ n }) => n > 0)
          .when(({ n }) => n <= 10)
          .to(({ n }, { step: gen, depth }) => [Seg(n * 10, gen, depth), Counter(n - 1)]),
        on(Counter)
          .when(({ n }) => n === 0)
          .erase(),
        on(Temp).erase(),
      ],
    });

    const finalWord = derive(sys, 5);
    expect(formatWord(finalWord)).toBe(
      '[Seg(len=30, gen=0, depth=1) Seg(len=20, gen=1, depth=1) Seg(len=10, gen=2, depth=1)]',
    );
  });

  it('supports parametric tree with real TypeScript expressions', () => {
    const Apex = primitive('Apex', (s: number, w: number) => ({ s, w }));
    const tree = defineSystem({
      axiom: [Apex(60, 4)],
      rules: [
        rule(
          Apex,
          ({ s, w }) => [
            SetWidth(w),
            Forward(s),
            branch(Yaw(22), Apex(s * 0.74, w * 0.72)),
            branch(Yaw(-30), Apex(s * 0.68, w * 0.68)),
          ],
          { when: ({ s }) => s > 15 },
        ),
      ],
    });

    const word = derive(tree, 5);
    const metrics = measureWord(word);
    expect(metrics.branches).toBeGreaterThan(10);
    expect(metrics.maxDepth).toBe(5);
  });

  it('handles boundary inputs and rejects invalid iteration counts', () => {
    const X = primitive('X');
    const empty = defineSystem({ axiom: [] as typeof X[], rules: [rule(X, () => [X, X])] });
    expect(derive(empty, 0)).toEqual([]);
    expect(derive(empty, 5)).toEqual([]);

    const identity = defineSystem({ axiom: [X], rules: [] });
    expect(derive(identity, 4)).toEqual([X]);

    expect(() => derive(identity, -1)).toThrow(RangeError);
    expect(() => derive(identity, 1.5)).toThrow(RangeError);
    expect(() => derive(identity, Number.NaN)).toThrow(RangeError);
  });
});

describe('context-sensitive & bracketed IL-systems (ABOP §1.8)', () => {
  it('rewrites strictly in parallel (both neighbors observe pre-step state)', () => {
    const A = primitive('A');
    const B = primitive('B');
    const X = primitive('X');
    const Y = primitive('Y');

    const sys = defineSystem({
      axiom: [A, B],
      rules: [
        on(A).right(B).to(() => [X]),
        on(B).left(A).to(() => [Y]),
      ],
    });

    expect(derive(sys, 1)).toEqual([X, Y]);
  });

  it('climbs out of nested branches and skips closed sibling branches for left context', () => {
    const B = primitive('b');
    const A = primitive('a');
    const C = primitive('c');
    const Sib = primitive('sib');

    // Equivalent to `b + [sib] + [[a]] - a` with `ignore: [TurnLeft, TurnRight]`
    const sys = defineSystem({
      axiom: [
        B,
        TurnLeft(),
        branch(Sib),
        TurnLeft(),
        branch(branch(A)),
        TurnRight(),
        A,
      ],
      ignore: [TurnLeft, TurnRight],
      rules: [on(A).left(B).to(() => [C])],
    });

    expect(formatWord(derive(sys, 1))).toBe('b TurnLeft [sib] TurnLeft [[c]] TurnRight c');

    // Multi-symbol left context `[B, Y]` spanning across two branch boundaries while skipping `[sib]`:
    const Y = primitive('y');
    const spanSys = defineSystem({
      axiom: [B, branch(Sib), branch(Y, branch(A))],
      rules: [on(A).left(B, Y).to(() => [C])],
    });
    expect(formatWord(derive(spanSys, 1))).toBe('b [sib] [y [c]]');
  });

  it('stops right context at end of branch while skipping lateral branches on same axis', () => {
    const A = primitive('a');
    const B = primitive('b');
    const C = primitive('c');
    const Lateral = primitive('lat');

    // `[a] b  a [lat] b` -> first `a` is inside branch so cannot see `b`; second `a` skips `[lat]` and sees `b`!
    const sys = defineSystem({
      axiom: [branch(A), B, A, branch(Lateral), B],
      rules: [on(A).right(B).to(() => [C])],
    });

    expect(formatWord(derive(sys, 1))).toBe('[a] b c [lat] b');
  });

  it('propagates basipetal signals from lateral branches via inBranch(...)', () => {
    const Internode = primitive('I', (id: number) => ({ id }));
    const Signal = primitive('S', (strength: number) => ({ strength }));
    const Activated = primitive('Act', (id: number, strength: number) => ({ id, strength }));
    const Leaf = primitive('Leaf');

    const sys = defineSystem({
      // Internode(1) has two lateral branches `[Leaf]` and `[TurnLeft, S(9)]` -> matches!
      // Internode(2) is separated from `[S(5)]` by visible Internode(3) -> does NOT match Internode(2)!
      axiom: [
        Internode(1),
        branch(Leaf),
        TurnLeft(),
        branch(TurnLeft(), Signal(9)),
        Internode(2),
        Internode(3),
        branch(Signal(5)),
      ],
      ignore: TURTLE_IGNORE,
      rules: [
        on(Internode)
          .right(inBranch(Signal))
          .to((i, { right: [[sig]] }) => [Activated(i.id, sig.strength)]),
      ],
    });

    const out = derive(sys, 1);
    expect(formatWord(out)).toBe(
      'Act(id=1, strength=9) [Leaf] TurnLeft [TurnLeft S(9)] I(2) Act(id=3, strength=5) [S(5)]',
    );
  });

  it('runs ABOP Fig 1.31a signal propagation using consider whitelist and exemplar patterns', () => {
    const Bit = primitive('Bit', <const V extends 0 | 1>(v: V) => ({ v }));
    const B0 = Bit(0);
    const B1 = Bit(1);

    const signalPlant = defineSystem({
      axiom: [Forward(), B1, Forward(), B1, Forward(), B1],
      consider: [Bit],
      rules: [
        on(B0).left(B0).right(B0).to(() => [B0]),
        on(B0)
          .left(B0)
          .right(B1)
          .to(() => [B1, branch(TurnRight(), Forward(), B1, Forward(), B1)]),
        on(B1).left(B0).right(B0).to(() => [B1]),
        on(B1).left(B0).right(B1).to(() => [B1]),
        on(B0).left(B1).right(B0).to(() => [B0]),
        on(B0).left(B1).right(B1).to(() => [B1, Forward(), B1]),
        on(B1).left(B1).right(B0).to(() => [B1]),
        on(B1).left(B1).right(B1).to(() => [B0]),
        rule(TurnLeft, () => [TurnRight()]),
        rule(TurnRight, () => [TurnLeft()]),
      ],
    });

    const w10 = derive(signalPlant, 10);
    const counts = countByKind(w10);
    expect(counts.Forward).toBeGreaterThan(6);
    expect(measureWord(w10).branches).toBeGreaterThan(1);
  });
});

describe('specificity, priority, stochastic weights & conflict resolution', () => {
  it('ranks priority > longer context > shorter context > guarded > unguarded', () => {
    const A = primitive('A');
    const B = primitive('B');
    const X = primitive('X');
    const Out = primitive('Out', (tag: string) => ({ tag }));

    const sys = defineSystem({
      axiom: [B, A, X, A, X, X],
      rules: [
        rule(X, () => [Out('plain')]),
        rule(X, () => [Out('guarded')], { when: () => true }),
        on(X).left(A).to(() => [Out('ctx1')]),
        on(X).left(B, A).to(() => [Out('ctx2')]),
      ],
    });

    // Index 2 (`B A X`): matches ctx2! Index 4 (`X A X`): matches ctx1! Index 5 (`X X`): matches guarded!
    expect(formatWord(derive(sys, 1))).toBe('B A Out("ctx2") A Out("ctx1") Out("guarded")');

    // Explicit priority overrides context length:
    const prioSys = defineSystem({
      axiom: [A, X],
      rules: [
        on(X).left(A).to(() => [Out('ctx1')]),
        on(X).priority(5).to(() => [Out('highPrio')]),
      ],
    });
    expect(formatWord(derive(prioSys, 1))).toBe('A Out("highPrio")');
    expect(matchProductions(prioSys.axiom, 1, prioSys)).toHaveLength(1);
  });

  it('stochastic rules are deterministic per seed, respect weights, and never pick weight 0', () => {
    const A = primitive('A');
    const B = primitive('B');
    const C = primitive('C');

    const sys = defineSystem({
      axiom: Array.from({ length: 2000 }, () => A),
      rules: [
        on(A).stochastic([
          [3, () => [B]],
          [1, () => [C]],
        ]),
      ],
    });

    const run1 = derive(sys, 1, { seed: 'maple' });
    const run2 = derive(sys, 1, { seed: 'maple' });
    expect(run1).toEqual(run2);

    const runFloatA = derive(sys, 1, { seed: 0.125 });
    const runFloatB = derive(sys, 1, { seed: 0.875 });
    expect(runFloatA).not.toEqual(runFloatB);

    const counts = countByKind(run1);
    const ratio = (counts.B ?? 0) / (counts.C ?? 0);
    expect(ratio).toBeGreaterThan(2.3);
    expect(ratio).toBeLessThan(3.8);

    // Zero-weight regression test even when RNG returns exact 0:
    const zeroWeightSys = defineSystem({
      axiom: [A, A, A],
      rules: [
        on(A).stochastic([
          [0, () => [B]],
          [1, () => [C]],
        ]),
      ],
    });
    expect(derive(zeroWeightSys, 1, { random: () => 0 })).toEqual([C, C, C]);

    // All-zero weights leave module unchanged:
    const allZeroSys = defineSystem({
      axiom: [A],
      rules: [rule(A, () => [B], { weight: 0 })],
    });
    expect(derive(allZeroSys, 1, { random: () => 0 })).toEqual([A]);
  });

  it('supports resolution: "first" while preserving unlabeled .stochastic(...) families and wildcards', () => {
    const A = primitive('A');
    const B = primitive('B');
    const C = primitive('C');

    const firstSys = defineSystem({
      axiom: Array.from({ length: 200 }, () => A),
      resolution: 'first',
      rules: [
        on(A).stochastic([
          [1, () => [B]],
          [1, () => [C]],
        ]),
        on(A).left(A).to(() => [A]), // would win under 'specificity', ignored under 'first'
      ],
    });

    const counts = countByKind(derive(firstSys, 1, { seed: 11 }));
    expect(counts.B).toBeGreaterThan(60);
    expect(counts.C).toBeGreaterThan(60);
    expect(counts.A ?? 0).toBe(0);

    // Wildcard rule before specific rule under 'first':
    const wildcardFirst = defineSystem({
      axiom: [A, B],
      resolution: 'first',
      rules: [
        on(any()).when((m) => m === A).to(() => [C]),
        rule(A, () => [B]),
      ],
    });
    expect(derive(wildcardFirst, 1)).toEqual([C, B]);
  });
});

describe('Cut pruning, maxNodes across nested branches, generic types, decomposition & homomorphism', () => {
  it('truncates axes on Cut and deletes branches starting with Cut ([% ...], ABOP §3.3.3)', () => {
    const I = primitive('I');
    const Bud = primitive('Bud', (dieImmediately: boolean) => ({ dieImmediately }));

    const sys = defineSystem({
      axiom: [
        I,
        branch(Bud(true), I, I), // becomes `[Cut, I, I]` on step 1 -> entire branch removed on step 2!
        branch(I, Bud(false), I), // becomes `[I, Cut, I]` on step 1 -> `[I]` on step 2!
      ],
      rules: [rule(Bud, () => [Cut])],
    });

    const step1 = derive(sys, 1);
    expect(formatWord(step1)).toBe('I [% I I] [I % I]');
    // Standalone `prune` immediately resolves `%`:
    expect(formatWord(prune(step1))).toBe('I [I]');
    // Next derivation step also resolves `%` automatically:
    const step2 = derive(sys, 2);
    expect(formatWord(step2)).toBe('I [I]');
  });

  it('enforces maxNodes across exponential nested branch trees', () => {
    const X = primitive('X');
    // Every single axis has length 2 (`[X] [X]`), yet total tree size doubles each step!
    const binary = defineSystem({
      axiom: [X],
      rules: [rule(X, () => [branch(X), branch(X)])],
    });

    expect(() => derive(binary, 20, { maxNodes: 500 })).toThrow(/exceeded maxNodes/);
  });

  it('rewrites arbitrary non-primitive TypeScript values (numbers / custom discriminated unions)', () => {
    const numSys = defineSystem({
      axiom: [1, 2, 3],
      rules: [
        on((n: number) => n % 2 === 1).to((n) => [n * 10, n + 1]),
      ],
    });
    expect(step(numSys.axiom, numSys)).toEqual([10, 2, 2, 30, 4]);
  });

  it('supports within-step decomposition and detects non-terminating cyclic decomposition', () => {
    const Compound = primitive('Compound', (n: number) => ({ n }));
    const Unit = primitive('Unit');

    const sys = defineSystem({
      axiom: [Compound(3)],
      rules: [rule(Unit, () => [Compound(2)])],
      decomposition: [
        on(Compound)
          .when(({ n }) => n > 0)
          .to(({ n }) => [Unit, Compound(n - 1)]),
        on(Compound)
          .when(({ n }) => n === 0)
          .erase(),
      ],
    });

    const gen0 = derive(sys, 0);
    expect(gen0).toEqual([Unit, Unit, Unit]);
    const gen1 = derive(sys, 1);
    expect(gen1).toHaveLength(6);

    // Cyclic decomposition throws RangeError:
    const cyclic = [rule(Unit, () => [Unit])];
    expect(() => decompose([Unit], cyclic, { maxDepth: 4 })).toThrow(/did not converge/);
  });

  it('lowers domain models to visual primitives via homomorphism (keep & drop modes)', () => {
    const Internode = primitive('Internode', (len: number, width: number) => ({ len, width }));
    const Apex = primitive('Apex', (len: number) => ({ len }));
    const MacroSeg = primitive('MacroSeg', (len: number) => ({ len }));

    const bioTree = defineSystem({
      axiom: [Apex(20)],
      rules: [
        rule(Apex, ({ len }) => [
          Internode(len, 2),
          branch(Yaw(30), Apex(len * 0.5)),
        ]),
      ],
    });

    const bioWord = derive(bioTree, 2);

    // Keep mode preserves `Yaw(30)` while expanding `Internode` -> `MacroSeg` -> `[SetWidth, Forward]` and dropping `Apex` via erase:
    const visualKeep = homomorphism(bioWord, [
      rule(Internode, ({ len, width }) => [SetWidth(width), MacroSeg(len)]),
      rule(MacroSeg, ({ len }) => [Forward(len)]),
      on(Apex).erase(),
    ]);
    expect(formatWord(visualKeep)).toBe(
      'SetWidth(2) Forward(20) [Yaw(30) SetWidth(2) Forward(10) [Yaw(30)]]',
    );

    // Drop mode discards any unmatched leaf modules automatically AND narrows the output leaf union:
    const visualDrop = homomorphism(
      bioWord,
      [rule(Internode, ({ len }) => [Forward(len)])],
      { unmatched: 'drop' },
    );
    expectTypeOf(visualDrop).toEqualTypeOf<
      readonly (
        | ModuleOf<typeof Forward>
        | RecursiveBranch<ModuleOf<typeof Forward>, false, false>
      )[]
    >();
    expect(formatWord(visualDrop)).toBe('Forward(20) [Forward(10) []]');

    // `anyOf` pattern also works smoothly inside rules:
    const summary = homomorphism(
      bioWord,
      [rule(anyOf(Internode, Apex), () => [Forward(1)])],
      { unmatched: 'drop' },
    );
    expect(countByKind(summary).Forward).toBe(3);

    // `where` refinement works inside rules:
    const longOnly = homomorphism(
      bioWord,
      [rule(where(Internode, (i) => i.len >= 15), ({ len }) => [Forward(len)])],
      { unmatched: 'drop' },
    );
    expect(countByKind(longOnly).Forward).toBe(1);

    // Explicit `maxDepth` supports 1-pass endomorphisms and N-pass subdivision without throwing:
    const singlePass = homomorphism(
      [Forward(10)],
      [rule(Forward, ({ distance = 10 }) => [SetWidth(1), Forward(distance * 2)])],
      { maxDepth: 1 },
    );
    expect(formatWord(singlePass)).toBe('SetWidth(1) Forward(20)');

    const subdivided = homomorphism(
      [Forward(8)],
      [rule(Forward, ({ distance = 8 }) => [Forward(distance / 2), Forward(distance / 2)])],
      { maxDepth: 3 },
    );
    expect(subdivided).toHaveLength(8);

    // Unbounded cyclic homomorphism throws a clear Homomorphism error with exact maxDepth:
    expect(() =>
      homomorphism([Forward(10)], [rule(Forward, ({ distance = 10 }) => [Forward(distance)])], {}),
    ).toThrow(/Homomorphism did not converge within maxDepth \(16\)/);

    // Context-sensitive homomorphism with `ignore`:
    const TipCap = primitive('TipCap');
    const ctxHomo = homomorphism(
      [Internode(10, 2), Yaw(15), Apex(5)],
      [
        on(Internode)
          .right(Apex)
          .to(({ len }) => [Forward(len), TipCap]),
        on(Apex).erase(),
      ],
      { ignore: [Yaw] },
    );
    expect(formatWord(ctxHomo)).toBe('Forward(10) TipCap Yaw(15)');
  });

  it('supports anyOf(..., inBranch(...)), sibling branch backtracking, nested inBranch, PolygonNode transparency, chained .left/.right, consider: [], and nested matchProductions', () => {
    const I = primitive('I', (id: number) => ({ id }));
    const S = primitive('S', (v: number) => ({ v }));
    const Apex = primitive('Apex');
    const Marker = primitive('Marker');
    const Hit = primitive('Hit', (v: number) => ({ v }));

    // 1. `anyOf(S, inBranch(S))` matches BOTH axial `S` and lateral `branch(S)`:
    const unifiedBasipetal = defineSystem({
      axiom: [I(1), branch(S(7)), I(2), S(9)],
      rules: [
        on(I)
          .right(anyOf(S, inBranch(S)))
          .to((_i, { right: [m] }) => [Hit(S.is(m) ? m.v : m[0].v)]),
      ],
    });
    expect(formatWord(derive(unifiedBasipetal, 1))).toBe('Hit(7) [S(7)] Hit(9) S(9)');

    // 2. Disjunction monotonicity: `anyOf(Apex, inBranch(S)), Marker` skips `[S]` when `Apex, Marker` follows:
    const monoSys = defineSystem({
      axiom: [I(1), branch(S(3)), Apex, Marker],
      rules: [on(I).right(anyOf(Apex, inBranch(S)), Marker).to(() => [Hit(1)])],
    });
    expect(formatWord(derive(monoSys, 1))).toBe('Hit(1) [S(3)] Apex Marker');

    // 3. Backtracking across multiple sibling branches AND nested `inBranch` when `.when(...)` rejects earlier branch:
    const Sub = primitive('Sub');
    const nestedBacktrackSys = defineSystem({
      axiom: [
        I(1),
        branch(TurnLeft(), S(1)),
        branch(TurnRight(), S(12)),
        I(2),
        branch(Sub, branch(S(2)), branch(S(25))),
      ],
      ignore: TURTLE_IGNORE,
      rules: [
        on(I)
          .right(inBranch(Sub, inBranch(S)))
          .when((_i, { right: [[_sub, [s]]] }) => s.v > 20)
          .to((_i, { right: [[_sub, [s]]] }) => [Hit(s.v)]),
        on(I)
          .right(inBranch(S))
          .when((_i, { right: [[s]] }) => s.v > 5)
          .to((_i, { right: [[s]] }) => [Hit(s.v)]),
      ],
    });
    expect(formatWord(derive(nestedBacktrackSys, 1))).toBe(
      'Hit(12) [TurnLeft S(1)] [TurnRight S(12)] Hit(25) [Sub [S(2)] [S(25)]]',
    );

    // 4. `PolygonNode` is transparent to BOTH `.left(inBranch(...))` and `.right(...)`:
    const Edge = primitive('Edge');
    const polyCtxSys = defineSystem({
      axiom: [branch(S(4)), polygon(Edge), Marker],
      rules: [
        on(Edge)
          .left(inBranch(S))
          .right(Marker)
          .to((_e, { left: [[s]] }) => [Hit(s.v)]),
      ],
    });
    expect(formatWord(derive(polyCtxSys, 1))).toBe('[S(4)] {Hit(4)} Marker');

    // 5. Chained `.left(A).left(B)` and `.right(C).right(D)` concatenate patterns & tuple types:
    const A = primitive('A', (a: number) => ({ a }));
    const B = primitive('B', (b: number) => ({ b }));
    const C = primitive('C', (c: number) => ({ c }));
    const D = primitive('D', (d: number) => ({ d }));
    const chainSys = defineSystem({
      axiom: [A(1), B(2), Edge, C(3), D(4)],
      rules: [
        on(Edge)
          .left(A)
          .left(B)
          .right(C)
          .right(D)
          .to((_e, { left: [a, b], right: [c, d] }) => [Hit(a.a + b.b + c.c + d.d)]),
      ],
    });
    expect(formatWord(derive(chainSys, 1))).toBe('A(1) B(2) Hit(10) C(3) D(4)');

    // 6. Empty `consider: []` hides all modules from context (unlike omitted `consider`):
    const blindSys = defineSystem({
      axiom: [A(1), Edge],
      consider: [],
      rules: [on(Edge).left(A).to(() => [Hit(99)])],
    });
    expect(derive(blindSys, 1)).toEqual([A(1), Edge]);

    // 7. `matchProductions` supports nested container paths `[branchIdx, ...]`:
    const nestedQuerySys = defineSystem({
      axiom: [A(7), branch(branch(Edge)), branch(Cut, Edge)],
      rules: [on(Edge).left(A).to((_e, { left: [a] }) => [Hit(a.a)])],
    });
    const nestedMatches = matchProductions(nestedQuerySys.axiom, [1, 0, 0], nestedQuerySys);
    expect(nestedMatches).toHaveLength(1);
    expect(nestedMatches[0]!.execute()).toEqual([Hit(7)]);
    // Node after `Cut` inside `[Cut, Edge]` cannot match:
    expect(matchProductions(nestedQuerySys.axiom, [2, 1], nestedQuerySys)).toEqual([]);
  });

  it('traverses PolygonNode symmetrically in both inner and outer context directions (respecting ignore, consider, inBranch, and Cut)', () => {
    const A = primitive('A');
    const B = primitive('B');
    const Edge = primitive('Edge');
    const E1 = primitive('E1');
    const E2 = primitive('E2');
    const Dead = primitive('Dead');
    const S = primitive('S', (v: number) => ({ v }));
    const Hit = primitive('Hit', (tag: string) => ({ tag }));

    // 1. Symmetric `[A, polygon(Edge), B]` matching:
    const symSys = defineSystem({
      axiom: [A, polygon(Edge), B],
      rules: [
        on(A).right(Edge).to(() => [Hit('A>Edge')]),
        on(Edge).left(A).right(B).to(() => [Hit('A<Edge>B')]),
        on(B).left(Edge).to(() => [Hit('Edge<B')]),
      ],
    });
    expect(formatWord(derive(symSys, 1))).toBe('Hit("A>Edge") {Hit("A<Edge>B")} Hit("Edge<B")');

    // 2. Multi-symbol context spanning into, through, and out of nested polygons:
    const multiSys = defineSystem({
      axiom: [A, polygon(E1, polygon(E2)), B],
      rules: [
        on(A).right(E1, E2, B).to(() => [Hit('A-span')]),
        on(B).left(A, E1, E2).to(() => [Hit('B-span')]),
      ],
    });
    expect(formatWord(derive(multiSys, 1))).toBe('Hit("A-span") {E1 {E2}} Hit("B-span")');

    // 3. Respects `ignore` and `consider` inside `polygon(...)` as well as empty `polygon()`:
    const ignoreSys = defineSystem({
      axiom: [A, polygon(TurnLeft(), Edge, TurnRight()), B, A, polygon(), B],
      ignore: [TurnLeft, TurnRight],
      rules: [
        on(A).right(Edge).to(() => [Hit('A-ig')]),
        on(B).left(Edge).to(() => [Hit('B-ig')]),
        on(A).right(B).to(() => [Hit('A-empty')]),
        on(B).left(A).to(() => [Hit('B-empty')]),
      ],
    });
    expect(formatWord(derive(ignoreSys, 1))).toBe(
      'Hit("A-ig") {TurnLeft Edge TurnRight} Hit("B-ig") Hit("A-empty") {} Hit("B-empty")',
    );

    const considerSys = defineSystem({
      axiom: [A, polygon(Edge), B],
      consider: [A, B],
      rules: [
        on(A).right(B).to(() => [Hit('A-cons')]),
        on(B).left(A).to(() => [Hit('B-cons')]),
      ],
    });
    expect(formatWord(derive(considerSys, 1))).toBe('Hit("A-cons") {Edge} Hit("B-cons")');

    // 4. Lateral `branch(...)` inside `polygon(...)` and `polygon(...)` inside `branch(...)`:
    const branchPolySys = defineSystem({
      axiom: [A, polygon(branch(S(5))), B, A, branch(polygon(S(8)))],
      rules: [
        on(A)
          .right(inBranch(S))
          .to((_a, { right: [[s]] }) => [Hit(`R${s.v}`)]),
        on(B)
          .left(inBranch(S))
          .to((_b, { left: [[s]] }) => [Hit(`L${s.v}`)]),
      ],
    });
    expect(formatWord(derive(branchPolySys, 1))).toBe('Hit("R5") {[S(5)]} Hit("L5") Hit("R8") [{S(8)}]');

    // 5. `Cut` inside `polygon(...)` blocks outer context symmetrically and never exposes nodes after `Cut`:
    const cutPolySys = defineSystem({
      axiom: [A, polygon(E1, Cut, Dead), B],
      ignore: [E1],
      rules: [
        on(A).right(Dead).to(() => [Hit('bad-A-dead')]),
        on(A).right(B).to(() => [Hit('bad-A-B')]),
        on(B).left(Dead).to(() => [Hit('bad-B-dead')]),
        on(B).left(E1).to(() => [Hit('bad-B-E1')]),
        on(B).left(A).to(() => [Hit('bad-B-A')]),
      ],
    });
    // `Cut` is consumed in step 1 (truncating `Dead` inside `{}`), while blocking all cross-`Cut` matches:
    expect(formatWord(derive(cutPolySys, 1))).toBe('A {E1} B');

    // Nodes before `Cut` inside `polygon(E1, Cut, Dead)` ARE still visible from the left:
    const beforeCutSys = defineSystem({
      axiom: [A, polygon(E1, Cut, Dead), B],
      rules: [
        on(A).right(E1).to(() => [Hit('ok-A-E1')]),
        on(A).right(E1, B).to(() => [Hit('bad-A-E1-B')]),
        on(B).left(E1).to(() => [Hit('bad-B-E1')]),
      ],
    });
    expect(formatWord(derive(beforeCutSys, 1))).toBe('Hit("ok-A-E1") {E1} B');

    // Nested `polygon(polygon(E1, Cut, Dead), E2)` keeps `E2<->B` connected while blocking `A<->E2` across inner `Cut`:
    const nestedCutPolySys = defineSystem({
      axiom: [A, polygon(polygon(E1, Cut, Dead), E2), B],
      ignore: [E1],
      rules: [
        on(A).right(E2).to(() => [Hit('bad-A-E2')]),
        on(E2).left(A).to(() => [Hit('bad-E2-A')]),
        on(E2).right(B).to(() => [Hit('ok-E2-B')]),
        on(B).left(E2).to(() => [Hit('ok-B-E2')]),
      ],
    });
    expect(formatWord(derive(nestedCutPolySys, 1))).toBe('A {{E1} Hit("ok-E2-B")} Hit("ok-B-E2")');

    // Large `PolygonNode` filled with 1,500 ignored symbols scanned from the right by 1,500 modules runs in O(M + P):
    const largeIgnored = Array.from({ length: 1500 }, () => TurnLeft());
    const manyB = Array.from({ length: 1500 }, () => B);
    const largePolySys = defineSystem({
      axiom: [A, polygon(...largeIgnored), ...manyB],
      ignore: [TurnLeft, B],
      rules: [on(B).left(A).to(() => [Hit('fast')])],
    });
    const largeOut = derive(largePolySys, 1);
    expect(countByKind(largeOut).Hit).toBe(1500);
  });

  it('evaluates context and when(...) guard once per .stochastic(...) group rather than per choice', () => {
    const A = primitive('A');
    const B = primitive('B');
    const C = primitive('C');
    const D = primitive('D');
    const L = primitive('L');
    const S = primitive('S', (v: number) => ({ v }));

    let leftChecks = 0;
    let guardCalls = 0;
    const CheckL = where(L, () => {
      leftChecks++;
      return true;
    });

    for (const resolution of ['specificity', 'first'] as const) {
      leftChecks = 0;
      guardCalls = 0;

      const countedSys = defineSystem({
        axiom: [L, A, branch(S(1)), branch(S(9)), L, A],
        resolution,
        rules: [
          on(A)
            .left(CheckL)
            .right(inBranch(S))
            .when((_a, { right: [[s]] }) => {
              guardCalls++;
              return s.v > 5;
            })
            .stochastic([
              [1, (_a, { right: [[s]] }) => (s.v === 9 ? [B] : [D])],
              [1, (_a, { right: [[s]] }) => (s.v === 9 ? [C] : [D])],
              [1, (_a, { right: [[s]] }) => (s.v === 9 ? [B] : [D])],
            ]),
        ],
      });

      const res = derive(countedSys, 1, { seed: 42 });
      // First `A` tests `[S(1)]` (guard false) then backtracks to `[S(9)]` (guard true) => 2 guard calls total, NOT 3 * 2 = 6!
      // Second `A` has no `inBranch(S)` on its right => 0 guard calls, 1 left check, NOT 3 left checks!
      expect(guardCalls).toBe(2);
      expect(leftChecks).toBe(2);
      expect(res[1] === B || res[1] === C).toBe(true);
      expect(res[5]).toBe(A);
    }

    // Probabilistic fidelity when `.when(...)` consumes `ctx.random()`:
    // With p(guard) = 0.5 and 50/50 choice between B and C, expected distribution is 50% A, 25% B, 25% C
    // (NOT 25% A, 37.5% B, 37.5% C from independent per-choice guard evaluation!).
    const probSys = defineSystem({
      axiom: Array.from({ length: 4000 }, () => A),
      rules: [
        on(A)
          .when((_a, ctx) => ctx.random() < 0.5)
          .stochastic([
            [1, () => [B]],
            [1, () => [C]],
          ]),
      ],
    });
    const probCounts = countByKind(derive(probSys, 1, { seed: 'fair-group', maxNodes: undefined }));
    expect(probCounts.A ?? 0).toBeGreaterThan(1850);
    expect(probCounts.A ?? 0).toBeLessThan(2150);
    expect(probCounts.B ?? 0).toBeGreaterThan(900);
    expect(probCounts.B ?? 0).toBeLessThan(1100);
    expect(probCounts.C ?? 0).toBeGreaterThan(900);
    expect(probCounts.C ?? 0).toBeLessThan(1100);

    // Direct `matchAt(env)` reuse across loops with the same `env` object:
    let directGuardCalls = 0;
    const [p0, p1] = on(A)
      .when(() => {
        directGuardCalls++;
        return directGuardCalls % 2 === 1;
      })
      .stochastic([
        [1, () => [B]],
        [1, () => [C]],
      ]);
    const sharedEnv = {
      axis: [A],
      index: 0,
      depth: 0,
      parent: null,
      step: 0,
      random: () => 0.5,
      params: undefined,
      helpers: { isVisible: () => true },
    };
    // Pass 1: p0 and p1 share evaluation #1 (`true`):
    expect(p0!.matchAt(sharedEnv)).not.toBeNull();
    expect(p1!.matchAt(sharedEnv)).not.toBeNull();
    expect(directGuardCalls).toBe(1);
    // Pass 2 on the same `sharedEnv`: p0 starts evaluation #2 (`false`), p1 shares evaluation #2 (`false`):
    expect(p0!.matchAt(sharedEnv)).toBeNull();
    expect(p1!.matchAt(sharedEnv)).toBeNull();
    expect(directGuardCalls).toBe(2);

    // Mutating `index` on a reused `MatchExecutionEnv` after short-circuiting choice 0 invalidates stale cache:
    let mutableEnvCalls = 0;
    const [m0, m1] = on(A)
      .when((_a, ctx) => {
        mutableEnvCalls++;
        return ctx.index === 1;
      })
      .stochastic([
        [1, () => [B]],
        [1, () => [C]],
      ]);
    const mutEnv = {
      axis: [A, A],
      index: 0,
      depth: 0,
      parent: null,
      step: 0,
      random: () => 0.5,
      params: undefined,
      helpers: { isVisible: () => true },
    };
    expect(m0!.matchAt(mutEnv)).toBeNull(); // index 0 fails; caller skips m1
    mutEnv.index = 1;
    expect(m1!.matchAt(mutEnv)).not.toBeNull(); // index 1 evaluates fresh!
    expect(mutableEnvCalls).toBe(2);

    // Non-contiguous stochastic choices under `resolution: 'first'` (e.g. separated by a non-matching wildcard rule) keep all branches:
    const [nc0, nc1] = on(A).stochastic([
      [1, () => [B]],
      [1, () => [C]],
    ]);
    const nonContigFirstSys = defineSystem({
      axiom: Array.from({ length: 200 }, () => A),
      resolution: 'first',
      rules: [
        nc0!,
        on(any())
          .when(() => false)
          .to(() => [D]),
        nc1!,
      ],
    });
    const ncCounts = countByKind(derive(nonContigFirstSys, 1, { seed: 7 }));
    expect(ncCounts.B ?? 0).toBeGreaterThan(70);
    expect(ncCounts.C ?? 0).toBeGreaterThan(70);

    // Duplicate stochastic group entries and interleaved failing stochastic groups evaluate each group's guard once:
    let dupCalls = 0;
    let failCalls1 = 0;
    let failCalls2 = 0;
    const dupGroup = on(A)
      .when(() => {
        dupCalls++;
        return true;
      })
      .stochastic([
        [1, () => [B]],
        [1, () => [C]],
      ]);
    const [f1a, f1b] = on(A)
      .priority(10)
      .when(() => {
        failCalls1++;
        return false;
      })
      .stochastic([
        [1, () => [B]],
        [1, () => [C]],
      ]);
    const [f2a, f2b] = on(A)
      .priority(10)
      .when(() => {
        failCalls2++;
        return false;
      })
      .stochastic([
        [1, () => [B]],
        [1, () => [C]],
      ]);
    const interleavedSys = defineSystem({
      axiom: [A],
      rules: [f1a!, f2a!, f1b!, f2b!, dupGroup, dupGroup],
    });
    derive(interleavedSys, 1);
    expect(failCalls1).toBe(1);
    expect(failCalls2).toBe(1);
    expect(dupCalls).toBe(1);

    // `.weight(0)` on `RuleBuilder` scales `.stochastic(...)` branch weights cleanly:
    const disabledGroupSys = defineSystem({
      axiom: [A],
      rules: [
        on(A)
          .weight(0)
          .stochastic([
            [1, () => [B]],
            [1, () => [C]],
          ]),
      ],
    });
    expect(derive(disabledGroupSys, 1, { random: () => 0 })).toEqual([A]);
  });

  it('preserves 1-step Cut (%) semantics when within-step decomposition is configured', () => {
    const I = primitive('I');
    const Bud = primitive('Bud');
    const Compound = primitive('Compound');
    const Unrelated = primitive('Unrelated');

    const baseSys = defineSystem({
      axiom: [I, branch(Bud, I, I), branch(I, Bud, I)],
      rules: [rule(Bud, () => [Cut])],
    });
    const withUnrelatedDecomp = defineSystem({
      axiom: [I, branch(Bud, I, I), branch(I, Bud, I)],
      rules: [rule(Bud, () => [Cut])],
      decomposition: [rule(Unrelated, () => [I])],
    });

    expect(formatWord(derive(withUnrelatedDecomp, 1))).toBe(formatWord(derive(baseSys, 1)));
    expect(formatWord(derive(withUnrelatedDecomp, 1))).toBe('I [% I I] [I % I]');
    expect(formatWord(derive(withUnrelatedDecomp, 2))).toBe('I [I]');

    // Active decomposition alongside `Cut`-emitting production:
    const activeDecompSys = defineSystem({
      axiom: [I, branch(Bud, I), branch(I, Bud, I)],
      rules: [
        rule(Bud, () => [Cut]),
        rule(I, () => [Compound]),
      ],
      decomposition: [rule(Compound, () => [I, I])],
    });
    expect(formatWord(derive(activeDecompSys, 1))).toBe('I I [% I I] [I I % I I]');
    expect(formatWord(derive(activeDecompSys, 2))).toBe('I I I I [I I I I]');

    // Decomposition rule itself emitting `Cut` converges cleanly and truncates on the next step:
    const decompEmitsCut = defineSystem({
      axiom: [branch(Compound, I), I],
      rules: [rule(I, () => [I, I])],
      decomposition: [rule(Compound, () => [Cut])],
      maxDecompositionDepth: 2,
    });
    expect(formatWord(derive(decompEmitsCut, 0))).toBe('[% I] I');
    expect(formatWord(derive(decompEmitsCut, 1))).toBe('I I');

    // Standalone `decompose` preserves `Cut`:
    expect(formatWord(decompose([I, Cut, Compound], [rule(Compound, () => [I, I])]))).toBe(
      'I % I I',
    );

    // Multi-pass `homomorphism` preserves `Cut` emitted by homomorphism rules across macro passes:
    const DeadBud = primitive('DeadBud');
    const Macro = primitive('Macro');
    const homoWithCut = homomorphism(
      [Macro, branch(DeadBud, Macro)],
      [
        rule(DeadBud, () => [Cut]),
        rule(Macro, () => [Compound]),
        rule(Compound, () => [Forward(5)]),
      ],
    );
    expect(formatWord(homoWithCut)).toBe('Forward(5) [% Forward(5)]');
  });

  it('handles 15,000-deep unary branch chains and 500k+ module derivations without call-stack overflow', () => {
    const X = primitive('X');
    type DeepNode = typeof X | RecursiveBranch<typeof X, false, false>;
    let deepWord: readonly DeepNode[] = [X];
    for (let i = 0; i < 15_000; i++) {
      deepWord = [branch(...deepWord)];
    }
    const sys = defineSystem({
      axiom: [X],
      rules: [rule(X, () => [X, X])],
    });
    const stepped = step(deepWord, sys);
    expect(measureWord(stepped)).toEqual({
      modules: 2,
      branches: 15_000,
      polygons: 0,
      cuts: 0,
      maxDepth: 15_000,
    });
    expect(prune(stepped)).toHaveLength(1);

    // Large 524,288-node D0L derivation throughput smoke test:
    const fast = defineSystem({
      axiom: [X],
      rules: [rule(X, () => [X, X])],
    });
    const big = derive(fast, 19);
    expect(big).toHaveLength(524_288);
  });
});
