/**
 * L-system rewriting productions: the concise `rule(...)` helper, the fluent `on(...)` /
 * `RuleBuilder` API for context-sensitive, guarded, prioritized and stochastic rules, and
 * the left-context matcher that compiled productions use (with `visitAxisRight` from
 * `./primitives.js`) to test a predecessor at a position in the axis.
 */
import {
  DEFAULT_MAX_BACKTRACK_STEPS,
  isBranch,
  isCut,
  isPolygon,
  matchPatternAll,
  toPattern,
  visitAxisRight,
  type AlphabetOfPattern,
  type AlphabetOfTuple,
  type BacktrackBudget,
  type MatchedOf,
  type MatchedTuple,
  type ParentAxisLink,
  type Pattern,
  type PatternMatchHelpers,
  type PolygonNode,
} from './primitives.js';
import type { RandomSource } from './rng.js';

export type { ParentAxisLink } from './primitives.js';

/** Contextual information passed to rule guards (`when`) and `successor` functions. */
export interface RuleContext<
  Left extends readonly unknown[] = readonly [],
  Right extends readonly unknown[] = readonly [],
  Params = unknown,
> {
  /** Matched left-context values in left-to-right order. */
  readonly left: Left;
  /** Matched right-context values in left-to-right order. */
  readonly right: Right;
  /** 0-based derivation step index (`0` on the first rewrite from the axiom). */
  readonly step: number;
  /** 0-based index of the predecessor within its enclosing axis. */
  readonly index: number;
  /** Enclosing branch nesting depth (`0` on the root axis). */
  readonly depth: number;
  /** Seeded PRNG for continuous stochastic expressions. */
  readonly random: RandomSource;
  /** Optional global/table environment parameters for the current step. */
  readonly params: Params;
}

/** Internal environment supplied by the rewriting engine during rule matching. */
export interface MatchExecutionEnv<Params = unknown> {
  readonly axis: readonly unknown[];
  readonly index: number;
  readonly depth: number;
  readonly parent: ParentAxisLink | null;
  readonly step: number;
  readonly random: RandomSource;
  readonly params: Params;
  readonly helpers: PatternMatchHelpers;
}

/** Bound rule match ready to execute its successor if selected. */
export interface BoundProductionMatch {
  readonly production: Production<unknown, never>;
  readonly left: readonly unknown[];
  readonly right: readonly unknown[];
  execute(): readonly unknown[];
}

/**
 * A compiled L-system rewriting production.
 * Covariant in `NodeUnion` / `OutUnion` and contravariant in `Params`
 * so heterogeneous rules compose in arrays without variance conflicts.
 */
export interface Production<
  out NodeUnion = unknown,
  in Params = unknown,
  out OutUnion = NodeUnion,
> {
  readonly label?: string | undefined;
  readonly priority: number;
  readonly weight: number;
  readonly hasCondition: boolean;
  readonly leftCount: number;
  readonly rightCount: number;
  /** Total elementary context symbols (`left` + `right`, including `inBranch` sub-patterns). */
  readonly contextSpecificity: number;
  /** Shared identity when created via `.stochastic(...)` so `'first'` resolution preserves the group. */
  readonly stochasticGroup?: symbol | undefined;
  /** Predecessor `kind` keys for O(1) rule table indexing, or `undefined` if open/wildcard. */
  readonly targetKinds?: readonly string[] | undefined;
  /** Test predecessor, left/right contexts, and `when` guard at `env.axis[env.index]`. */
  matchAt(env: MatchExecutionEnv<Params>): BoundProductionMatch | null;
  /** Phantom covariant carrier for full alphabet inference. */
  readonly __nodes?: NodeUnion | undefined;
  /** Phantom covariant carrier for emitted successor output inference. */
  readonly __out?: OutUnion | undefined;
}

/** Options accepted by the concise `rule(target, successor, options?)` helper. */
export interface SimpleRuleOptions<Pred, Params = unknown> {
  readonly when?:
    | ((pred: Pred, ctx: RuleContext<readonly [], readonly [], Params>) => boolean)
    | undefined;
  readonly weight?: number | undefined;
  readonly priority?: number | undefined;
  readonly label?: string | undefined;
}

/** Weighted branch entry for `on(target).stochastic([...])`. */
export type StochasticChoice<
  Pred,
  Left extends readonly unknown[],
  Right extends readonly unknown[],
  Params,
  Out,
> =
  | readonly [
      weight: number,
      successor: (pred: Pred, ctx: RuleContext<Left, Right, Params>) => readonly Out[],
    ]
  | {
      readonly weight: number;
      readonly label?: string | undefined;
      readonly to: (pred: Pred, ctx: RuleContext<Left, Right, Params>) => readonly Out[];
    };

type OutOfStochasticChoice<C> = C extends readonly [
  number,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (...args: any[]) => readonly (infer Out)[],
]
  ? Out
  : C extends {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        readonly to: (...args: any[]) => readonly (infer Out)[];
      }
    ? Out
    : never;

function assertValidWeight(weight: number): void {
  if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0) {
    throw new RangeError(`Rule weight must be a finite non-negative number, got ${String(weight)}`);
  }
}

function assertValidPriority(priority: number): void {
  if (typeof priority !== 'number' || !Number.isFinite(priority)) {
    throw new RangeError(`Rule priority must be a finite number, got ${String(priority)}`);
  }
}

/** @internal Marks engine-allocated single-pass `MatchExecutionEnv` instances. */
export const SINGLE_PASS_ENVS = new WeakSet<MatchExecutionEnv<unknown>>();

interface CachedPolygonCutIndex {
  readonly length: number;
  readonly index: number;
}

const polygonCutIndexCache = new WeakMap<PolygonNode<unknown>, CachedPolygonCutIndex>();

function effectivePolygonLastIndex(poly: PolygonNode<unknown>): number {
  const children = poly.children;
  const cached = polygonCutIndexCache.get(poly);
  if (cached !== undefined && cached.length === children.length) {
    return cached.index;
  }
  let idx = children.length - 1;
  for (let i = 0; i < children.length; i++) {
    if (isCut(children[i])) {
      idx = i;
      break;
    }
  }
  polygonCutIndexCache.set(poly, { length: children.length, index: idx });
  return idx;
}

/**
 * Explore left-context matches of `patterns` ending immediately to the left of `(axis, index)`,
 * skipping invisible symbols and closed sibling branches, traversing transparent `PolygonNode`
 * containers, climbing ancestor `Branch` axes (ABOP §1.8 acropetal context), and backtracking
 * across sibling lateral branches when needed.
 */
export function visitAxisLeft(
  axis: readonly unknown[],
  index: number,
  parent: ParentAxisLink | null,
  patterns: readonly Pattern<unknown, unknown>[],
  helpers: PatternMatchHelpers,
  onComplete: (values: readonly unknown[]) => boolean,
  budget: BacktrackBudget = { steps: 0, maxSteps: DEFAULT_MAX_BACKTRACK_STEPS },
): boolean {
  const len = patterns.length;
  if (len === 0) return onComplete(EMPTY_TUPLE);
  const values = new Array<unknown>(len);

  function stepAt(
    curAxis: readonly unknown[],
    startJ: number,
    curParent: ParentAxisLink | null,
    k: number,
    climbedBranch: boolean,
  ): boolean {
    if (k < 0) {
      return onComplete(values.slice());
    }
    if (++budget.steps > budget.maxSteps) {
      return false;
    }

    const want = patterns[k];
    if (want === undefined) {
      return false;
    }
    const wantBranches = Boolean(want.matchesBranch);
    const wantLeaves = want.matchesLeaf ?? !wantBranches;

    let axisRef = curAxis;
    let parentRef = curParent;
    let j = startJ;
    let climbed = climbedBranch;

    while (true) {
      while (j < 0) {
        if (parentRef === null) return false;
        if (parentRef.isBranchContainer) {
          climbed = true;
          if (!wantLeaves) {
            // Branch-only patterns do not match sibling branches across parent branch boundaries.
            return false;
          }
        }
        j = parentRef.containerIndex - 1;
        axisRef = parentRef.axis;
        parentRef = parentRef.parent;
      }

      const node = axisRef[j];

      if (isCut(node)) {
        return false;
      }

      if (isPolygon(node)) {
        parentRef = {
          axis: axisRef,
          containerIndex: j,
          isBranchContainer: false,
          parent: parentRef,
        };
        axisRef = node.children;
        j = effectivePolygonLastIndex(node);
        continue;
      }

      if (isBranch(node)) {
        if (wantBranches && !climbed) {
          const matched = matchPatternAll(want, node, helpers, budget, (val) => {
            values[k] = val;
            return stepAt(axisRef, j - 1, parentRef, k - 1, false);
          });
          if (matched) return true;
        }
        // Closed sibling branches are skipped along the axis.
        j--;
        continue;
      }

      if (!helpers.isVisible(node)) {
        j--;
        continue;
      }

      if (!wantLeaves) {
        return false;
      }

      return matchPatternAll(want, node, helpers, budget, (val) => {
        values[k] = val;
        return stepAt(axisRef, j - 1, parentRef, k - 1, false);
      });
    }
  }

  return stepAt(axis, index - 1, parent, len - 1, false);
}

/**
 * Match `patterns` ending immediately to the left of `(axis, index)`,
 * skipping invisible symbols and closed sibling branches, and climbing into ancestor axes
 * across branch boundaries (ABOP §1.8 acropetal context semantics).
 */
export function matchAxisLeft(
  axis: readonly unknown[],
  index: number,
  parent: ParentAxisLink | null,
  patterns: readonly Pattern<unknown, unknown>[],
  helpers: PatternMatchHelpers,
): { readonly ok: true; readonly values: unknown[] } | { readonly ok: false } {
  let matchedValues: unknown[] | null = null;
  const ok = visitAxisLeft(axis, index, parent, patterns, helpers, (vals) => {
    matchedValues = [...vals];
    return true;
  });
  return ok && matchedValues !== null ? { ok: true, values: matchedValues } : { ok: false };
}

interface InternalRuleConfig<
  Pred,
  Left extends readonly unknown[],
  Right extends readonly unknown[],
  Params,
  Out,
> {
  readonly target: Pattern<Pred, unknown>;
  readonly leftPatterns: readonly Pattern<unknown, unknown>[];
  readonly rightPatterns: readonly Pattern<unknown, unknown>[];
  readonly condition?:
    | ((pred: Pred, ctx: RuleContext<Left, Right, Params>) => boolean)
    | undefined;
  readonly successor: (pred: Pred, ctx: RuleContext<Left, Right, Params>) => readonly Out[];
  readonly weight: number;
  readonly priority: number;
  readonly label?: string | undefined;
  readonly stochasticGroup?: symbol | undefined;
}

interface MatchedRuleState<
  Pred,
  Left extends readonly unknown[],
  Right extends readonly unknown[],
  Params,
> {
  readonly pred: Pred;
  readonly left: readonly unknown[];
  readonly right: readonly unknown[];
  readonly ctx: RuleContext<Left, Right, Params>;
}

function assertNonBranchPredecessor(target: Pattern<unknown, unknown>): void {
  if (target.matchesBranch) {
    throw new TypeError(
      'Rule predecessor cannot be an inBranch(...) pattern; branches are rewritten via their inner modules',
    );
  }
}

function evaluateRuleMatch<
  Pred,
  Left extends readonly unknown[],
  Right extends readonly unknown[],
  Params,
>(
  target: Pattern<Pred, unknown>,
  leftPatterns: readonly Pattern<unknown, unknown>[],
  rightPatterns: readonly Pattern<unknown, unknown>[],
  condition: ((pred: Pred, ctx: RuleContext<Left, Right, Params>) => boolean) | undefined,
  env: MatchExecutionEnv<Params>,
): MatchedRuleState<Pred, Left, Right, Params> | null {
  const node = env.axis[env.index];
  const budget: BacktrackBudget = { steps: 0, maxSteps: DEFAULT_MAX_BACKTRACK_STEPS };

  let chosen: MatchedRuleState<Pred, Left, Right, Params> | null = null;

  const found = matchPatternAll(target, node, env.helpers, budget, (predVal) =>
    visitAxisLeft(
      env.axis,
      env.index,
      env.parent,
      leftPatterns,
      env.helpers,
      (leftValues) =>
        visitAxisRight(
          env.axis,
          env.index + 1,
          env.parent,
          rightPatterns,
          env.helpers,
          (rightValues) => {
            const normLeft = leftValues.length === 0 ? EMPTY_TUPLE : leftValues;
            const normRight = rightValues.length === 0 ? EMPTY_TUPLE : rightValues;
            const ctx: RuleContext<Left, Right, Params> = {
              left: normLeft as unknown as Left,
              right: normRight as unknown as Right,
              step: env.step,
              index: env.index,
              depth: env.depth,
              random: env.random,
              params: env.params,
            };
            if (condition !== undefined && !condition(predVal, ctx)) {
              return false;
            }
            chosen = {
              pred: predVal,
              left: normLeft,
              right: normRight,
              ctx,
            };
            return true;
          },
          budget,
        ),
      budget,
    ),
  );

  return found ? chosen : null;
}

function bindProductionMatch<
  Pred,
  Left extends readonly unknown[],
  Right extends readonly unknown[],
  Params,
  Out,
>(
  prod: Production<unknown, never>,
  matched: MatchedRuleState<Pred, Left, Right, Params>,
  successor: (pred: Pred, ctx: RuleContext<Left, Right, Params>) => readonly Out[],
): BoundProductionMatch {
  return {
    production: prod,
    left: matched.left,
    right: matched.right,
    execute() {
      const result = successor(matched.pred, matched.ctx);
      if (!Array.isArray(result)) {
        throw new TypeError('Rule successor must return an array of modules/nodes');
      }
      return result;
    },
  };
}

function createProduction<
  Pred,
  Left extends readonly unknown[],
  Right extends readonly unknown[],
  Params,
  Out,
  NodeUnion,
  OutUnion = Out,
>(
  config: InternalRuleConfig<Pred, Left, Right, Params, Out>,
): Production<NodeUnion, Params, OutUnion> {
  assertValidWeight(config.weight);
  assertValidPriority(config.priority);
  assertNonBranchPredecessor(config.target);

  const leftSpec = config.leftPatterns.reduce((s, p) => s + p.specificityWeight, 0);
  const rightSpec = config.rightPatterns.reduce((s, p) => s + p.specificityWeight, 0);

  const prod: Production<NodeUnion, Params, OutUnion> = {
    label: config.label,
    priority: config.priority,
    weight: config.weight,
    hasCondition: config.condition !== undefined,
    leftCount: config.leftPatterns.length,
    rightCount: config.rightPatterns.length,
    contextSpecificity: leftSpec + rightSpec,
    stochasticGroup: config.stochasticGroup,
    targetKinds: config.target.targetKinds,
    matchAt(env: MatchExecutionEnv<Params>): BoundProductionMatch | null {
      const matched = evaluateRuleMatch(
        config.target,
        config.leftPatterns,
        config.rightPatterns,
        config.condition,
        env,
      );
      if (matched === null) return null;
      return bindProductionMatch(prod as Production<unknown, never>, matched, config.successor);
    },
  };

  return prod;
}

const EMPTY_TUPLE: readonly never[] = Object.freeze([]);

/**
 * Define a context-free (optionally guarded/weighted) rewriting production.
 *
 * @example
 * const grow = rule(F, () => [F, F]);
 * const split = rule(Apex, ({ s, w }) => [Forward(s), Apex(s * 0.7, w * 0.7)], {
 *   when: ({ s }) => s > 1.5,
 * });
 */
export function rule<Target, Out, Params = unknown>(
  target: Target,
  successor: (
    pred: MatchedOf<Target>,
    ctx: RuleContext<readonly [], readonly [], Params>,
  ) => readonly Out[],
  options: SimpleRuleOptions<MatchedOf<Target>, Params> = {},
): Production<AlphabetOfPattern<Target> | Out, Params, Out> {
  return createProduction({
    target: toPattern(target),
    leftPatterns: EMPTY_TUPLE,
    rightPatterns: EMPTY_TUPLE,
    condition: options.when,
    successor,
    weight: options.weight ?? 1,
    priority: options.priority ?? 0,
    label: options.label,
  });
}

/**
 * Immutable fluent builder for context-sensitive, guarded, prioritized, and stochastic rules
 * with exact TypeScript tuple inference for `.left(...)` and `.right(...)`.
 */
export class RuleBuilder<
  Pred,
  TargetAlphabet,
  Left extends readonly unknown[] = readonly [],
  Right extends readonly unknown[] = readonly [],
  CtxAlphabet = never,
  Params = unknown,
> {
  private readonly targetPattern: Pattern<Pred, unknown>;
  private readonly leftPatterns: readonly Pattern<unknown, unknown>[];
  private readonly rightPatterns: readonly Pattern<unknown, unknown>[];
  private readonly guardFn:
    | ((pred: Pred, ctx: RuleContext<Left, Right, Params>) => boolean)
    | undefined;
  private readonly ruleWeight: number;
  private readonly rulePriority: number;
  private readonly ruleLabel: string | undefined;

  constructor(
    targetPattern: Pattern<Pred, unknown>,
    leftPatterns: readonly Pattern<unknown, unknown>[] = EMPTY_TUPLE,
    rightPatterns: readonly Pattern<unknown, unknown>[] = EMPTY_TUPLE,
    guardFn?: (pred: Pred, ctx: RuleContext<Left, Right, Params>) => boolean,
    ruleWeight = 1,
    rulePriority = 0,
    ruleLabel?: string,
  ) {
    assertValidWeight(ruleWeight);
    assertValidPriority(rulePriority);
    assertNonBranchPredecessor(targetPattern);
    this.targetPattern = targetPattern;
    this.leftPatterns = leftPatterns;
    this.rightPatterns = rightPatterns;
    this.guardFn = guardFn;
    this.ruleWeight = ruleWeight;
    this.rulePriority = rulePriority;
    this.ruleLabel = ruleLabel;
  }

  /** Declare the expected global `params` type (`DeriveOptions.params`) for this rule. */
  withParams<NextParams>(): RuleBuilder<
    Pred,
    TargetAlphabet,
    Left,
    Right,
    CtxAlphabet,
    NextParams
  > {
    return new RuleBuilder(
      this.targetPattern,
      this.leftPatterns,
      this.rightPatterns,
      this.guardFn as unknown as
        | ((pred: Pred, ctx: RuleContext<Left, Right, NextParams>) => boolean)
        | undefined,
      this.ruleWeight,
      this.rulePriority,
      this.ruleLabel,
    );
  }

  /** Require `patterns` to match immediately to the left (basipetally) of the predecessor. */
  left<const Ls extends readonly [unknown, ...unknown[]]>(
    ...patterns: Ls
  ): RuleBuilder<
    Pred,
    TargetAlphabet,
    readonly [...Left, ...MatchedTuple<Ls>],
    Right,
    CtxAlphabet | AlphabetOfTuple<Ls>,
    Params
  > {
    if (patterns.length === 0) {
      throw new RangeError('.left(...) requires at least one pattern');
    }
    if (this.guardFn !== undefined) {
      throw new Error('Specify .left(...) before .when(...) so guards receive the full context tuple');
    }
    return new RuleBuilder(
      this.targetPattern,
      [...this.leftPatterns, ...patterns.map((p) => toPattern(p))],
      this.rightPatterns,
      undefined,
      this.ruleWeight,
      this.rulePriority,
      this.ruleLabel,
    );
  }

  /** Require `patterns` to match immediately to the right (acropetally) of the predecessor. */
  right<const Rs extends readonly [unknown, ...unknown[]]>(
    ...patterns: Rs
  ): RuleBuilder<
    Pred,
    TargetAlphabet,
    Left,
    readonly [...Right, ...MatchedTuple<Rs>],
    CtxAlphabet | AlphabetOfTuple<Rs>,
    Params
  > {
    if (patterns.length === 0) {
      throw new RangeError('.right(...) requires at least one pattern');
    }
    if (this.guardFn !== undefined) {
      throw new Error('Specify .right(...) before .when(...) so guards receive the full context tuple');
    }
    return new RuleBuilder(
      this.targetPattern,
      this.leftPatterns,
      [...this.rightPatterns, ...patterns.map((p) => toPattern(p))],
      undefined,
      this.ruleWeight,
      this.rulePriority,
      this.ruleLabel,
    );
  }

  /** Add a boolean guard condition (multiple `.when(...)` calls combine via logical AND). */
  when(
    predicate: (pred: Pred, ctx: RuleContext<Left, Right, Params>) => boolean,
  ): RuleBuilder<Pred, TargetAlphabet, Left, Right, CtxAlphabet, Params> {
    const prev = this.guardFn;
    const combined = prev
      ? (pred: Pred, ctx: RuleContext<Left, Right, Params>) =>
          prev(pred, ctx) && predicate(pred, ctx)
      : predicate;
    return new RuleBuilder(
      this.targetPattern,
      this.leftPatterns,
      this.rightPatterns,
      combined,
      this.ruleWeight,
      this.rulePriority,
      this.ruleLabel,
    );
  }

  /** Set relative stochastic selection weight (default `1`). */
  weight(w: number): RuleBuilder<Pred, TargetAlphabet, Left, Right, CtxAlphabet, Params> {
    return new RuleBuilder(
      this.targetPattern,
      this.leftPatterns,
      this.rightPatterns,
      this.guardFn,
      w,
      this.rulePriority,
      this.ruleLabel,
    );
  }

  /** Set explicit resolution priority (higher wins before context length; default `0`). */
  priority(p: number): RuleBuilder<Pred, TargetAlphabet, Left, Right, CtxAlphabet, Params> {
    return new RuleBuilder(
      this.targetPattern,
      this.leftPatterns,
      this.rightPatterns,
      this.guardFn,
      this.ruleWeight,
      p,
      this.ruleLabel,
    );
  }

  /** Attach an optional diagnostic label to the compiled production. */
  label(name: string): RuleBuilder<Pred, TargetAlphabet, Left, Right, CtxAlphabet, Params> {
    return new RuleBuilder(
      this.targetPattern,
      this.leftPatterns,
      this.rightPatterns,
      this.guardFn,
      this.ruleWeight,
      this.rulePriority,
      name,
    );
  }

  /** Finalize the rule with a `successor` replacement builder. */
  to<Out>(
    successor: (pred: Pred, ctx: RuleContext<Left, Right, Params>) => readonly Out[],
  ): Production<TargetAlphabet | CtxAlphabet | Out, Params, Out> {
    return createProduction({
      target: this.targetPattern,
      leftPatterns: this.leftPatterns,
      rightPatterns: this.rightPatterns,
      condition: this.guardFn,
      successor,
      weight: this.ruleWeight,
      priority: this.rulePriority,
      label: this.ruleLabel,
    });
  }

  /** Finalize as an erasing production (`pred -> []`). */
  erase(): Production<TargetAlphabet | CtxAlphabet, Params, never> {
    return this.to(() => EMPTY_TUPLE);
  }

  /**
    * Finalize as a family of competing weighted stochastic productions sharing the same
    * predecessor, context, guard, and priority.
    */
  stochastic<
    const Choices extends readonly [
      StochasticChoice<Pred, Left, Right, Params, unknown>,
      ...StochasticChoice<Pred, Left, Right, Params, unknown>[],
    ],
  >(
    choices: Choices,
  ): readonly Production<
    TargetAlphabet | CtxAlphabet | OutOfStochasticChoice<Choices[number]>,
    Params,
    OutOfStochasticChoice<Choices[number]>
  >[] {
    if (choices.length === 0) {
      throw new RangeError('.stochastic(...) requires at least one weighted branch');
    }
    assertValidPriority(this.rulePriority);
    assertNonBranchPredecessor(this.targetPattern);

    const normalizedChoices = choices.map((choice, idx) => {
      const isTuple = Array.isArray(choice);
      const rawWeight = isTuple ? choice[0] : (choice as { readonly weight: number }).weight;
      assertValidWeight(rawWeight);
      const weight = this.ruleWeight === 1 ? rawWeight : rawWeight * this.ruleWeight;
      assertValidWeight(weight);
      const successor = isTuple
        ? choice[1]
        : (
            choice as {
              readonly to: (pred: Pred, ctx: RuleContext<Left, Right, Params>) => readonly unknown[];
            }
          ).to;
      const subLabel = isTuple
        ? this.ruleLabel !== undefined
          ? `${this.ruleLabel}#${idx}`
          : undefined
        : ((choice as { readonly label?: string | undefined }).label ??
            (this.ruleLabel !== undefined ? `${this.ruleLabel}#${idx}` : undefined));
      return { weight, successor, subLabel };
    });

    const group = Symbol('stochasticGroup');
    const leftSpec = this.leftPatterns.reduce((s, p) => s + p.specificityWeight, 0);
    const rightSpec = this.rightPatterns.reduce((s, p) => s + p.specificityWeight, 0);
    const contextSpecificity = leftSpec + rightSpec;
    const choiceCount = normalizedChoices.length;

    interface SinglePassEntry {
      readonly match: MatchedRuleState<Pred, Left, Right, Params> | null;
    }

    interface ExternalGroupEvalEntry {
      match: MatchedRuleState<Pred, Left, Right, Params> | null;
      axis: readonly unknown[];
      index: number;
      step: number;
      readonly seen: Uint8Array;
    }

    const singlePassCache = new WeakMap<MatchExecutionEnv<Params>, SinglePassEntry>();
    const externalEnvCache = new WeakMap<MatchExecutionEnv<Params>, ExternalGroupEvalEntry>();
    const evaluateForChoice = (
      choiceIdx: number,
      env: MatchExecutionEnv<Params>,
    ): MatchedRuleState<Pred, Left, Right, Params> | null => {
      if (SINGLE_PASS_ENVS.has(env as MatchExecutionEnv<unknown>)) {
        const cached = singlePassCache.get(env);
        if (cached !== undefined) {
          return cached.match;
        }
        const match = evaluateRuleMatch(
          this.targetPattern,
          this.leftPatterns,
          this.rightPatterns,
          this.guardFn,
          env,
        );
        singlePassCache.set(env, { match });
        return match;
      }

      const existing = externalEnvCache.get(env);
      if (
        existing !== undefined &&
        existing.axis === env.axis &&
        existing.index === env.index &&
        existing.step === env.step &&
        existing.seen[choiceIdx] === 0
      ) {
        existing.seen[choiceIdx] = 1;
        return existing.match;
      }
      const match = evaluateRuleMatch(
        this.targetPattern,
        this.leftPatterns,
        this.rightPatterns,
        this.guardFn,
        env,
      );
      const seen = existing !== undefined ? existing.seen : new Uint8Array(choiceCount);
      seen.fill(0);
      seen[choiceIdx] = 1;
      externalEnvCache.set(env, {
        match,
        axis: env.axis,
        index: env.index,
        step: env.step,
        seen,
      });
      return match;
    };

    type OutItem = OutOfStochasticChoice<Choices[number]>;
    type ProdType = Production<TargetAlphabet | CtxAlphabet | OutItem, Params, OutItem>;

    return normalizedChoices.map(({ weight, successor, subLabel }, idx): ProdType => {
      const prod: ProdType = {
        label: subLabel,
        priority: this.rulePriority,
        weight,
        hasCondition: this.guardFn !== undefined,
        leftCount: this.leftPatterns.length,
        rightCount: this.rightPatterns.length,
        contextSpecificity,
        stochasticGroup: group,
        targetKinds: this.targetPattern.targetKinds,
        matchAt(env: MatchExecutionEnv<Params>): BoundProductionMatch | null {
          const matched = evaluateForChoice(idx, env);
          if (matched === null) return null;
          return bindProductionMatch(prod as Production<unknown, never>, matched, successor);
        },
      };
      return prod;
    });
  }
}

/**
 * Start building a rewriting rule for `target` using the fluent `RuleBuilder`.
 *
 * @example
 * on(B)
 *   .left(A)
 *   .right(C)
 *   .when((b, { left: [a] }) => b.x > a.a)
 *   .to((b, { left: [a] }) => [B(b.x - 1), D(a.a)])
 */
export function on<Target>(
  target: Target,
): RuleBuilder<MatchedOf<Target>, AlphabetOfPattern<Target>> {
  return new RuleBuilder(toPattern(target));
}
