/**
 * L-system definition and rewriting engine: compiles productions into kind-indexed tables,
 * performs parallel derivation steps over nested `branch`/`polygon` words, runs
 * within-generation decomposition and homomorphism passes, and applies `Cut` pruning.
 * Every word-producing pass is bounded by a `maxNodes` budget that throws `RangeError` when exceeded.
 */
import {
  BRANCH_KIND,
  POLYGON_KIND,
  isBranch,
  isCut,
  isPolygon,
  isRecord,
  toPattern,
  type Branch,
  type CutNode,
  type Pattern,
  type PatternMatchHelpers,
  type PolygonNode,
  type SystemNode,
} from './primitives.js';
import { createRandom, type RandomSource } from './rng.js';
import {
  SINGLE_PASS_ENVS,
  type BoundProductionMatch,
  type MatchExecutionEnv,
  type ParentAxisLink,
  type Production,
} from './rules.js';

// ---------------------------------------------------------------------------
// Type-level node & alphabet extraction (cycle-safe via `Seen`)
// ---------------------------------------------------------------------------

/** Flatten container types cycle-safely so recursive `SystemNode` inputs never trigger TS2589. */
export type AllNodes<T, Seen = never> = [T] extends [never]
  ? never
  : T extends Seen
    ? never
    : T extends Branch<infer C>
      ? T | AllNodes<Exclude<C, T | Seen>, Seen | T>
      : T extends PolygonNode<infer C>
        ? T | AllNodes<Exclude<C, T | Seen>, Seen | T>
        : T;

/** Leaf module types reachable from `T`, with `Branch`, `PolygonNode`, and `CutNode` structure removed. */
export type ExtractLeaf<T> = Exclude<
  AllNodes<T>,
  Branch<unknown> | PolygonNode<unknown> | CutNode
>;

/** `true` when a `Branch` appears anywhere in `T`, including nested inside containers; otherwise `false`. */
export type HasBranchIn<T> = [Extract<AllNodes<T>, Branch<unknown>>] extends [never]
  ? false
  : true;

/** `true` when a `PolygonNode` appears anywhere in `T`, including nested inside containers; otherwise `false`. */
export type HasPolygonIn<T> = [Extract<AllNodes<T>, PolygonNode<unknown>>] extends [never]
  ? false
  : true;

/** `true` when a `CutNode` appears anywhere in `T`, including nested inside containers; otherwise `false`. */
export type HasCutIn<T> = [Extract<AllNodes<T>, CutNode>] extends [never] ? false : true;

/** Normalize any raw node union into its closed recursive `SystemNode` union. */
export type NormalizeNode<Raw> = SystemNode<
  ExtractLeaf<Raw>,
  HasBranchIn<Raw>,
  HasPolygonIn<Raw>,
  HasCutIn<Raw>
>;

/** A single production or a nested array of productions (e.g. from `.stochastic(...)`). */
export type RuleEntry<NodeUnion = unknown, Params = never> =
  | Production<NodeUnion, Params>
  | readonly Production<NodeUnion, Params>[];

type NodesOfEntry<E> = E extends readonly (infer P)[]
  ? P extends Production<infer N, never>
    ? N
    : never
  : E extends Production<infer N, never>
    ? N
    : never;

type OutNodesOfEntry<E> = E extends readonly (infer P)[]
  ? P extends Production<unknown, never, infer O>
    ? O
    : never
  : E extends Production<unknown, never, infer O>
    ? O
    : never;

type ExplicitParamsOfProd<P> = P extends Production<unknown, infer Prm>
  ? [Prm] extends [never]
    ? never
    : unknown extends Prm
      ? never
      : (x: Prm) => void
  : never;

type ParamsOfEntry<E> = E extends readonly (infer P)[]
  ? ExplicitParamsOfProd<P>
  : ExplicitParamsOfProd<E>;

type InferParamsFromEntries<Entries extends readonly unknown[]> = [
  ParamsOfEntry<Entries[number]>,
] extends [never]
  ? unknown
  : [ParamsOfEntry<Entries[number]>] extends [(x: infer P) => void]
    ? P
    : unknown;

/** How competing matching productions on the same module are resolved. */
export type ConflictResolution = 'specificity' | 'first';

/** Configuration passed to `defineSystem(...)`. */
export interface SystemConfig<
  Ax,
  Entries extends readonly RuleEntry<unknown, never>[] = readonly [],
  DecompEntries extends readonly RuleEntry<unknown, never>[] = readonly [],
> {
  /** Starting word of modules and/or structural containers (`branch`, `polygon`). */
  readonly axiom: readonly Ax[];
  /** Parallel rewriting productions (individual rules or `.stochastic(...)` rule arrays). */
  readonly rules: Entries;
  /**
   * Optional within-generation decomposition rules (applied iteratively up to `maxDecompositionDepth`
   * to the axiom and after each `step`, following `lpfg` decomposition semantics).
   */
  readonly decomposition?: DecompEntries | undefined;
  /** Maximum iterative passes per decomposition phase. Default `16`. */
  readonly maxDecompositionDepth?: number | undefined;
  /** Modules skipped when scanning left/right contexts (e.g. `[Forward, TurnLeft, TurnRight]`). */
  readonly ignore?: readonly unknown[] | undefined;
  /** Whitelist of modules visible to left/right contexts (inverse of `ignore`, `#consider` in `lpfg`). */
  readonly consider?: readonly unknown[] | undefined;
  /** Rule conflict resolution strategy. Default `'specificity'`. */
  readonly resolution?: ConflictResolution | undefined;
}

/**
 * Productions pre-indexed by target module `kind` so matching only scans plausible candidates.
 * Rule order is significant for `'first'` resolution, so each `byKind` bucket keeps the original
 * declaration order with wildcard rules merged in.
 */
export interface CompiledRuleTable<Params> {
  /** Flattened productions in declaration order. */
  readonly productions: readonly Production<unknown, Params>[];
  /** Candidates per `kind`: rules targeting that kind plus all wildcard rules, in declaration order. */
  readonly byKind: ReadonlyMap<string, readonly Production<unknown, Params>[]>;
  /** Rules without `targetKinds`; used alone for nodes whose kind has no bucket or that have no string `kind`. */
  readonly wildcardRules: readonly Production<unknown, Params>[];
}

/** A compiled, immutable, reusable L-system definition. */
export interface LSystem<Node = unknown, Params = unknown> {
  readonly axiom: readonly Node[];
  readonly productions: readonly Production<unknown, Params>[];
  readonly decomposition: readonly Production<unknown, Params>[];
  readonly maxDecompositionDepth: number;
  readonly resolution: ConflictResolution;
  readonly helpers: PatternMatchHelpers;
  /** @internal */
  readonly _mainTable: CompiledRuleTable<Params>;
  /** @internal */
  readonly _decompTable: CompiledRuleTable<Params> | null;
}

/** Options for `step(...)` and `matchProductions(...)`; `matchProductions` ignores `maxNodes`. */
export interface StepOptions<Params = unknown> {
  /** Seed for stochastic choices when `random` is not supplied. Default `0`. */
  readonly seed?: number | string | undefined;
  /** Custom uniform random source in `[0, 1)`. Overrides `seed`. */
  readonly random?: RandomSource | undefined;
  /** Maximum total nodes (including nested branches) before throwing `RangeError`. Default `5_000_000`. */
  readonly maxNodes?: number | undefined;
  /** 0-based generation index passed to `RuleContext.step`. Default `0`. */
  readonly step?: number | undefined;
  /** Global/table environment parameters passed to `RuleContext.params`. */
  readonly params?: Params | ((step: number) => Params) | undefined;
}

/**
 * Options for `derive(...)` and `derivations(...)`. There is no `step` field: the generation index
 * is supplied per step, starting at `0`. One random source is shared across all steps.
 */
export interface DeriveOptions<Params = unknown> {
  /** Seed for stochastic choices when `random` is not supplied. Default `0`. */
  readonly seed?: number | string | undefined;
  /** Custom uniform random source in `[0, 1)`. Overrides `seed`. */
  readonly random?: RandomSource | undefined;
  /** Maximum total nodes (including nested branches) before throwing `RangeError`. Default `5_000_000`. */
  readonly maxNodes?: number | undefined;
  /** Global/table environment parameters (static value or per-step function `(step) => Params`). */
  readonly params?: Params | ((step: number) => Params) | undefined;
}

/**
 * Options for `homomorphism(...)` and, minus `unmatched`, `decompose(...)`. Unlike `StepOptions`,
 * `params` is a static value only; it is not called per step.
 */
export interface HomomorphismOptions<Params = unknown> {
  /** What to do with leaf modules that match no homomorphism rule. Default `'keep'`. */
  readonly unmatched?: 'keep' | 'drop' | undefined;
  /**
   * Maximum expansion passes. When omitted, iterates macro rules up to `16` passes and throws
   * `RangeError` on non-convergence; when explicitly specified (e.g. `1` for single-pass
   * endomorphisms or `3` for bounded subdivision), stops cleanly after `maxDepth` passes.
   */
  readonly maxDepth?: number | undefined;
  /** Modules skipped when scanning left/right contexts in context-sensitive homomorphism rules. */
  readonly ignore?: readonly unknown[] | undefined;
  /** Whitelist of modules visible to left/right contexts in context-sensitive homomorphism rules. */
  readonly consider?: readonly unknown[] | undefined;
  /** Seed for stochastic choices when `random` is not supplied. Default `0`. */
  readonly seed?: number | string | undefined;
  /** Custom uniform random source in `[0, 1)`. Overrides `seed`. */
  readonly random?: RandomSource | undefined;
  /** Maximum total nodes per pass before throwing `RangeError`. Default `5_000_000`. */
  readonly maxNodes?: number | undefined;
  /** Generation index passed to `RuleContext.step`. Default `0`. */
  readonly step?: number | undefined;
  /** Environment parameters passed to `RuleContext.params`. */
  readonly params?: Params | undefined;
  /** Rule conflict resolution strategy. Default `'specificity'`. */
  readonly resolution?: ConflictResolution | undefined;
}

const DEFAULT_MAX_NODES = 5_000_000;
const DEFAULT_MAX_DECOMP_DEPTH = 16;

const TRIVIAL_HELPERS: PatternMatchHelpers = {
  isVisible: () => true,
};

function flattenRuleEntries<Params>(
  entries: readonly RuleEntry<unknown, never>[] | undefined,
): Production<unknown, Params>[] {
  if (!entries || entries.length === 0) return [];
  const flat: Production<unknown, Params>[] = [];
  for (const entry of entries) {
    if (Array.isArray(entry)) {
      for (const sub of entry) {
        flat.push(sub as Production<unknown, Params>);
      }
    } else {
      flat.push(entry as Production<unknown, Params>);
    }
  }
  return flat;
}

function compileRuleTable<Params>(
  productions: readonly Production<unknown, Params>[],
): CompiledRuleTable<Params> {
  const indexedKinds = new Map<
    string,
    Array<{ index: number; prod: Production<unknown, Params> }>
  >();
  const wildcards: Array<{ index: number; prod: Production<unknown, Params> }> = [];

  for (let i = 0; i < productions.length; i++) {
    const prod = productions[i];
    if (prod === undefined) continue;
    if (prod.targetKinds === undefined) {
      wildcards.push({ index: i, prod });
    } else {
      for (const kind of prod.targetKinds) {
        let bucket = indexedKinds.get(kind);
        if (!bucket) {
          bucket = [];
          indexedKinds.set(kind, bucket);
        }
        bucket.push({ index: i, prod });
      }
    }
  }

  const byKind = new Map<string, readonly Production<unknown, Params>[]>();
  for (const [kind, bucket] of indexedKinds) {
    if (wildcards.length > 0) {
      const merged = [...bucket, ...wildcards].sort((a, b) => a.index - b.index);
      byKind.set(
        kind,
        merged.map((x) => x.prod),
      );
    } else {
      byKind.set(
        kind,
        bucket.map((x) => x.prod),
      );
    }
  }

  return {
    productions,
    byKind,
    wildcardRules: wildcards.map((x) => x.prod),
  };
}

function buildVisibilityHelpers(
  ignore?: readonly unknown[],
  consider?: readonly unknown[],
): PatternMatchHelpers {
  const hasConsider = consider !== undefined;
  const ignoreCompiled: readonly Pattern<unknown, unknown>[] = ignore
    ? ignore.map((p) => toPattern(p))
    : [];
  const considerCompiled: readonly Pattern<unknown, unknown>[] = consider
    ? consider.map((p) => toPattern(p))
    : [];

  if (!hasConsider && ignoreCompiled.length === 0) {
    return TRIVIAL_HELPERS;
  }

  return {
    isVisible(node: unknown): boolean {
      if (hasConsider) {
        let matchedConsider = false;
        for (const pat of considerCompiled) {
          if (pat.match(node, TRIVIAL_HELPERS).ok) {
            matchedConsider = true;
            break;
          }
        }
        if (!matchedConsider) return false;
      }
      for (const pat of ignoreCompiled) {
        if (pat.match(node, TRIVIAL_HELPERS).ok) {
          return false;
        }
      }
      return true;
    },
  };
}

function compareRank(
  a: Production<unknown, never>,
  b: Production<unknown, never>,
): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  if (a.contextSpecificity !== b.contextSpecificity) {
    return a.contextSpecificity - b.contextSpecificity;
  }
  return (a.hasCondition ? 1 : 0) - (b.hasCondition ? 1 : 0);
}

function lookupCandidates<Params>(
  table: CompiledRuleTable<Params>,
  node: unknown,
): readonly Production<unknown, Params>[] {
  if (isRecord(node) && typeof node.kind === 'string') {
    return table.byKind.get(node.kind) ?? table.wildcardRules;
  }
  return table.wildcardRules;
}

function matchCandidatesAt<Params>(
  table: CompiledRuleTable<Params>,
  resolution: ConflictResolution,
  env: MatchExecutionEnv<Params>,
): BoundProductionMatch[] {
  const node = env.axis[env.index];
  const candidates = lookupCandidates(table, node);
  if (candidates.length === 0) return [];

  SINGLE_PASS_ENVS.add(env as MatchExecutionEnv<unknown>);

  if (resolution === 'first') {
    const matches: BoundProductionMatch[] = [];
    let firstProd: Production<unknown, Params> | null = null;
    let failedGroups: Set<symbol> | undefined;
    for (const p of candidates) {
      if (firstProd !== null) {
        if (firstProd.stochasticGroup === undefined) {
          break;
        }
        if (p.stochasticGroup !== firstProd.stochasticGroup) {
          continue;
        }
      } else if (p.stochasticGroup !== undefined && failedGroups?.has(p.stochasticGroup)) {
        continue;
      }
      const m = p.matchAt(env);
      if (m !== null) {
        matches.push(m);
        if (firstProd === null) {
          firstProd = p;
          if (p.stochasticGroup === undefined) break;
        }
      } else if (p.stochasticGroup !== undefined) {
        (failedGroups ??= new Set()).add(p.stochasticGroup);
      }
    }
    return matches;
  }

  let bestMatches: BoundProductionMatch[] = [];
  let bestProd: Production<unknown, never> | null = null;
  let failedGroups: Set<symbol> | undefined;

  for (const candidate of candidates) {
    const p = candidate as Production<unknown, never>;
    if (bestProd !== null && compareRank(p, bestProd) < 0) {
      continue;
    }
    if (p.stochasticGroup !== undefined && failedGroups?.has(p.stochasticGroup)) {
      continue;
    }
    const m = candidate.matchAt(env);
    if (m === null) {
      if (p.stochasticGroup !== undefined) {
        (failedGroups ??= new Set()).add(p.stochasticGroup);
      }
      continue;
    }
    if (bestProd === null || compareRank(p, bestProd) > 0) {
      bestMatches = [m];
      bestProd = p;
    } else {
      bestMatches.push(m);
    }
  }

  return bestMatches;
}

function chooseWeightedMatch(
  matches: readonly BoundProductionMatch[],
  random: RandomSource,
): BoundProductionMatch | null {
  if (matches.length === 0) return null;
  if (matches.length === 1) {
    const only = matches[0];
    return only !== undefined && only.production.weight > 0 ? only : null;
  }

  let totalWeight = 0;
  let positiveCount = 0;
  let lastPositive: BoundProductionMatch | null = null;

  for (const match of matches) {
    const w = match.production.weight;
    if (w > 0) {
      totalWeight += w;
      positiveCount++;
      lastPositive = match;
    }
  }

  if (positiveCount === 0 || totalWeight <= 0) return null;
  if (positiveCount === 1) return lastPositive;

  let r = random() * totalWeight;
  for (const m of matches) {
    const w = m.production.weight;
    if (w <= 0) continue;
    if (r < w) return m;
    r -= w;
  }
  return lastPositive;
}

interface NodeCounter {
  count: number;
  readonly maxNodes: number;
}

function resolveMaxNodes(raw: number | undefined): number {
  const maxNodes = raw ?? DEFAULT_MAX_NODES;
  if (typeof maxNodes !== 'number' || maxNodes < 0 || Number.isNaN(maxNodes)) {
    throw new RangeError(`maxNodes must be a non-negative number, got ${String(maxNodes)}`);
  }
  return maxNodes;
}

function countTreeNodes(nodes: readonly unknown[]): number {
  let total = 0;
  const stack: Array<{ readonly axis: readonly unknown[]; index: number }> = [
    { axis: nodes, index: 0 },
  ];
  while (stack.length > 0) {
    const top = stack[stack.length - 1]!;
    if (top.index >= top.axis.length) {
      stack.pop();
      continue;
    }
    const n = top.axis[top.index++];
    total++;
    if ((isBranch(n) || isPolygon(n)) && n.children.length > 0) {
      stack.push({ axis: n.children, index: 0 });
    }
  }
  return total;
}

function bumpCounter(counter: NodeCounter, delta: number): void {
  counter.count += delta;
  if (counter.count > counter.maxNodes) {
    throw new RangeError(`L-system word exceeded maxNodes limit (${counter.maxNodes})`);
  }
}

interface RewritePassResult {
  readonly nodes: unknown[];
  readonly changed: boolean;
  readonly cutAtStart: boolean;
}

interface RewriteFrame {
  readonly axis: readonly unknown[];
  readonly parent: ParentAxisLink | null;
  readonly depth: number;
  readonly containerNode: Branch | PolygonNode | null;
  readonly isBranchContainer: boolean;
  index: number;
  readonly out: unknown[];
  changed: boolean;
}

function rewriteAxis<Params>(
  rootAxis: readonly unknown[],
  rootParent: ParentAxisLink | null,
  rootDepth: number,
  table: CompiledRuleTable<Params>,
  resolution: ConflictResolution,
  helpers: PatternMatchHelpers,
  stepIndex: number,
  random: RandomSource,
  params: Params,
  counter: NodeCounter,
  unmatchedMode: 'keep' | 'drop',
  cutMode: 'prune' | 'preserve' = 'prune',
): RewritePassResult {
  const stack: RewriteFrame[] = [
    {
      axis: rootAxis,
      parent: rootParent,
      depth: rootDepth,
      containerNode: null,
      isBranchContainer: false,
      index: 0,
      out: [],
      changed: false,
    },
  ];

  while (true) {
    const frame = stack[stack.length - 1]!;

    let finished = false;
    let cutAtStart = false;

    while (frame.index < frame.axis.length) {
      const i = frame.index;
      const node = frame.axis[i];

      if (isCut(node)) {
        if (cutMode === 'preserve') {
          frame.index = i + 1;
          bumpCounter(counter, 1);
          frame.out.push(node);
          continue;
        }
        frame.changed = true;
        finished = true;
        cutAtStart = i === 0;
        break;
      }

      if (isBranch(node)) {
        frame.index = i + 1;
        const childLink: ParentAxisLink = {
          axis: frame.axis,
          containerIndex: i,
          isBranchContainer: true,
          parent: frame.parent,
        };
        stack.push({
          axis: node.children,
          parent: childLink,
          depth: frame.depth + 1,
          containerNode: node,
          isBranchContainer: true,
          index: 0,
          out: [],
          changed: false,
        });
        break;
      }

      if (isPolygon(node)) {
        frame.index = i + 1;
        const childLink: ParentAxisLink = {
          axis: frame.axis,
          containerIndex: i,
          isBranchContainer: false,
          parent: frame.parent,
        };
        stack.push({
          axis: node.children,
          parent: childLink,
          depth: frame.depth,
          containerNode: node,
          isBranchContainer: false,
          index: 0,
          out: [],
          changed: false,
        });
        break;
      }

      frame.index = i + 1;
      const matches = matchCandidatesAt(table, resolution, {
        axis: frame.axis,
        index: i,
        depth: frame.depth,
        parent: frame.parent,
        step: stepIndex,
        random,
        params,
        helpers,
      });

      const chosen = chooseWeightedMatch(matches, random);
      if (chosen === null) {
        if (unmatchedMode === 'keep') {
          bumpCounter(counter, 1);
          frame.out.push(node);
        } else {
          frame.changed = true;
        }
      } else {
        frame.changed = true;
        const replacement = chosen.execute();
        for (let r = 0; r < replacement.length; r++) {
          const emitted = replacement[r];
          if (isBranch(emitted) || isPolygon(emitted)) {
            bumpCounter(counter, 1 + countTreeNodes(emitted.children));
          } else {
            bumpCounter(counter, 1);
          }
          frame.out.push(emitted);
        }
      }
    }

    if (!finished && stack[stack.length - 1] !== frame) {
      // Pushed a child container frame; process it next.
      continue;
    }

    stack.pop();
    if (stack.length === 0) {
      return { nodes: frame.out, changed: frame.changed, cutAtStart };
    }

    const parentFrame = stack[stack.length - 1]!;
    if (frame.isBranchContainer) {
      if (cutAtStart) {
        // ABOP §3.3.3: `[% ...]` erases the entire severed lateral branch.
        parentFrame.changed = true;
      } else {
        bumpCounter(counter, 1);
        if (frame.changed) {
          parentFrame.changed = true;
          parentFrame.out.push({ kind: BRANCH_KIND, children: frame.out });
        } else {
          parentFrame.out.push(frame.containerNode);
        }
      }
    } else {
      bumpCounter(counter, 1);
      if (frame.changed) {
        parentFrame.changed = true;
        parentFrame.out.push({ kind: POLYGON_KIND, children: frame.out });
      } else {
        parentFrame.out.push(frame.containerNode);
      }
    }
  }
}

function resolveStepParams<Params>(
  raw: Params | ((step: number) => Params) | undefined,
  stepIndex: number,
): Params {
  if (typeof raw === 'function') {
    return (raw as (step: number) => Params)(stepIndex);
  }
  return raw as Params;
}

function runDecompositionLoop<Params>(
  word: readonly unknown[],
  table: CompiledRuleTable<Params>,
  resolution: ConflictResolution,
  helpers: PatternMatchHelpers,
  maxDepth: number,
  stepIndex: number,
  random: RandomSource,
  params: Params,
  maxNodes: number,
): readonly unknown[] {
  let current = word;
  for (let pass = 0; pass < maxDepth; pass++) {
    const counter: NodeCounter = { count: 0, maxNodes };
    const res = rewriteAxis(
      current,
      null,
      0,
      table,
      resolution,
      helpers,
      stepIndex,
      random,
      params,
      counter,
      'keep',
      'preserve',
    );
    if (!res.changed) return current;
    current = res.nodes;
  }
  // Check whether one more pass would still match; if so, decomposition did not terminate.
  const probeCounter: NodeCounter = { count: 0, maxNodes };
  const probe = rewriteAxis(
    current,
    null,
    0,
    table,
    resolution,
    helpers,
    stepIndex,
    random,
    params,
    probeCounter,
    'keep',
    'preserve',
  );
  if (probe.changed) {
    throw new RangeError(
      `Decomposition did not converge within maxDecompositionDepth (${maxDepth}) passes`,
    );
  }
  return current;
}

/**
 * Define an immutable, strongly typed L-system from custom primitives and rules.
 * Automatically infers the closed recursive node union from `axiom`, `rules`, and `decomposition`.
 */
export function defineSystem<
  Ax,
  const Entries extends readonly RuleEntry<unknown, never>[] = readonly [],
  const DecompEntries extends readonly RuleEntry<unknown, never>[] = readonly [],
>(
  config: SystemConfig<Ax, Entries, DecompEntries>,
): LSystem<
  NormalizeNode<Ax | NodesOfEntry<Entries[number]> | NodesOfEntry<DecompEntries[number]>>,
  InferParamsFromEntries<Entries> & InferParamsFromEntries<DecompEntries>
> {
  if (!Array.isArray(config.axiom)) {
    throw new TypeError('LSystem axiom must be an array of modules/nodes');
  }
  const maxDecomp = config.maxDecompositionDepth ?? DEFAULT_MAX_DECOMP_DEPTH;
  if (!Number.isInteger(maxDecomp) || maxDecomp < 1) {
    throw new RangeError('maxDecompositionDepth must be a positive integer');
  }

  type Params = InferParamsFromEntries<Entries> & InferParamsFromEntries<DecompEntries>;
  type OutNode = NormalizeNode<
    Ax | NodesOfEntry<Entries[number]> | NodesOfEntry<DecompEntries[number]>
  >;

  const productions = flattenRuleEntries<Params>(config.rules);
  const decomposition = flattenRuleEntries<Params>(config.decomposition);
  const helpers = buildVisibilityHelpers(config.ignore, config.consider);
  const resolution: ConflictResolution = config.resolution ?? 'specificity';
  const mainTable = compileRuleTable(productions);
  const decompTable = decomposition.length > 0 ? compileRuleTable(decomposition) : null;

  return {
    axiom: config.axiom.slice() as unknown as readonly OutNode[],
    productions,
    decomposition,
    maxDecompositionDepth: maxDecomp,
    resolution,
    helpers,
    _mainTable: mainTable,
    _decompTable: decompTable,
  };
}

/**
 * Inspect all productions matching `word` at `indexOrPath` (either a top-level index `number`
 * or a nested container path `readonly number[]`, e.g. `[1, 0, 2]`), returning the winning tier.
 */
export function matchProductions<Node, Params>(
  word: readonly Node[],
  indexOrPath: number | readonly number[],
  system: LSystem<Node, Params>,
  options: StepOptions<Params> = {},
): readonly BoundProductionMatch[] {
  const path = typeof indexOrPath === 'number' ? [indexOrPath] : indexOrPath;
  if (path.length === 0) return [];

  let curAxis: readonly unknown[] = word;
  let parent: ParentAxisLink | null = null;
  let depth = 0;

  for (let p = 0; p < path.length - 1; p++) {
    const idx = path[p];
    if (idx === undefined || !Number.isInteger(idx) || idx < 0 || idx >= curAxis.length) {
      return [];
    }
    for (let k = 0; k < idx; k++) {
      if (isCut(curAxis[k])) return [];
    }
    const container = curAxis[idx];
    if (isBranch(container)) {
      parent = {
        axis: curAxis,
        containerIndex: idx,
        isBranchContainer: true,
        parent,
      };
      depth++;
      curAxis = container.children;
    } else if (isPolygon(container)) {
      parent = {
        axis: curAxis,
        containerIndex: idx,
        isBranchContainer: false,
        parent,
      };
      curAxis = container.children;
    } else {
      return [];
    }
  }

  const index = path[path.length - 1];
  if (index === undefined || !Number.isInteger(index) || index < 0 || index >= curAxis.length) {
    return [];
  }
  const node = curAxis[index];
  if (isBranch(node) || isPolygon(node) || isCut(node)) return [];
  for (let i = 0; i < index; i++) {
    if (isCut(curAxis[i])) return [];
  }

  const stepIndex = options.step ?? 0;
  const random = options.random ?? createRandom(options.seed ?? 0);
  const params = resolveStepParams(options.params, stepIndex);
  return matchCandidatesAt(system._mainTable, system.resolution, {
    axis: curAxis,
    index,
    depth,
    parent,
    step: stepIndex,
    random,
    params,
    helpers: system.helpers,
  });
}

/** Execute a single parallel L-system derivation step on `word`. */
export function step<Node, Params>(
  word: readonly Node[],
  system: LSystem<Node, Params>,
  options: StepOptions<Params> = {},
): readonly Node[] {
  const maxNodes = resolveMaxNodes(options.maxNodes);
  const stepIndex = options.step ?? 0;
  const random = options.random ?? createRandom(options.seed ?? 0);
  const params = resolveStepParams(options.params, stepIndex);

  const counter: NodeCounter = { count: 0, maxNodes };
  let next = rewriteAxis(
    word,
    null,
    0,
    system._mainTable,
    system.resolution,
    system.helpers,
    stepIndex,
    random,
    params,
    counter,
    'keep',
  ).nodes;

  if (system._decompTable !== null) {
    next = runDecompositionLoop(
      next,
      system._decompTable,
      system.resolution,
      system.helpers,
      system.maxDecompositionDepth,
      stepIndex,
      random,
      params,
      maxNodes,
    ) as unknown[];
  }

  return next as readonly Node[];
}

/**
 * Generator yielding the initial word (after any initial decomposition) followed by each of
 * `iterations` parallel derivation steps.
 */
export function* derivations<Node, Params>(
  system: LSystem<Node, Params>,
  iterations: number,
  options: DeriveOptions<Params> = {},
): Generator<readonly Node[], void, void> {
  if (!Number.isInteger(iterations) || iterations < 0) {
    throw new RangeError(`iterations must be a non-negative integer, got ${String(iterations)}`);
  }
  const maxNodes = resolveMaxNodes(options.maxNodes);

  const random = options.random ?? createRandom(options.seed ?? 0);
  let word: readonly unknown[] = system.axiom;

  if (countTreeNodes(word) > maxNodes) {
    throw new RangeError(`L-system word exceeded maxNodes limit (${maxNodes})`);
  }

  if (system._decompTable !== null) {
    const initParams = resolveStepParams(options.params, 0);
    word = runDecompositionLoop(
      word,
      system._decompTable,
      system.resolution,
      system.helpers,
      system.maxDecompositionDepth,
      0,
      random,
      initParams,
      maxNodes,
    );
  }

  yield word as readonly Node[];

  for (let s = 0; s < iterations; s++) {
    const stepParams = resolveStepParams(options.params, s);
    const counter: NodeCounter = { count: 0, maxNodes };
    word = rewriteAxis(
      word,
      null,
      0,
      system._mainTable,
      system.resolution,
      system.helpers,
      s,
      random,
      stepParams,
      counter,
      'keep',
    ).nodes;

    if (system._decompTable !== null) {
      word = runDecompositionLoop(
        word,
        system._decompTable,
        system.resolution,
        system.helpers,
        system.maxDecompositionDepth,
        s,
        random,
        stepParams,
        maxNodes,
      );
    }

    yield word as readonly Node[];
  }
}

/** Derive `system` for `iterations` steps and return the resulting word. */
export function derive<Node, Params>(
  system: LSystem<Node, Params>,
  iterations: number,
  options: DeriveOptions<Params> = {},
): readonly Node[] {
  let current: readonly Node[] = system.axiom;
  for (const w of derivations(system, iterations, options)) {
    current = w;
  }
  return current;
}

/**
 * Immediately apply ABOP `%` (`Cut`) truncation across `word`, removing `Cut` markers,
 * any trailing sibling nodes after `Cut`, and any branches starting immediately with `Cut`.
 */
export function prune<Node>(
  word: readonly Node[],
): readonly Exclude<Node, CutNode>[] {
  interface PruneFrame {
    readonly axis: readonly unknown[];
    readonly isBranchContainer: boolean;
    index: number;
    readonly out: unknown[];
  }

  const stack: PruneFrame[] = [
    { axis: word, isBranchContainer: false, index: 0, out: [] },
  ];

  while (true) {
    const frame = stack[stack.length - 1]!;
    let finished = false;
    let cutAtStart = false;

    while (frame.index < frame.axis.length) {
      const i = frame.index;
      const n = frame.axis[i];
      if (isCut(n)) {
        finished = true;
        cutAtStart = i === 0;
        break;
      }
      if (isBranch(n)) {
        frame.index = i + 1;
        stack.push({ axis: n.children, isBranchContainer: true, index: 0, out: [] });
        break;
      }
      if (isPolygon(n)) {
        frame.index = i + 1;
        stack.push({ axis: n.children, isBranchContainer: false, index: 0, out: [] });
        break;
      }
      frame.index = i + 1;
      frame.out.push(n);
    }

    if (!finished && stack[stack.length - 1] !== frame) {
      continue;
    }

    stack.pop();
    if (stack.length === 0) {
      return frame.out as readonly Exclude<Node, CutNode>[];
    }

    const parentFrame = stack[stack.length - 1]!;
    if (frame.isBranchContainer) {
      if (!cutAtStart) {
        parentFrame.out.push({ kind: BRANCH_KIND, children: frame.out });
      }
    } else {
      parentFrame.out.push({ kind: POLYGON_KIND, children: frame.out });
    }
  }
}

/**
 * Iteratively expand compound modules in `word` using `rules` until fixed point
 * (up to `maxDepth`, default `16`).
 */
export function decompose<
  In,
  const Entries extends readonly RuleEntry<unknown, never>[],
>(
  word: readonly In[],
  rules: Entries,
  options: Omit<HomomorphismOptions<InferParamsFromEntries<Entries>>, 'unmatched'> = {},
): readonly NormalizeNode<In | NodesOfEntry<Entries[number]>>[] {
  type Params = InferParamsFromEntries<Entries>;
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DECOMP_DEPTH;
  if (!Number.isInteger(maxDepth) || maxDepth < 1) {
    throw new RangeError(`maxDepth must be a positive integer, got ${String(maxDepth)}`);
  }
  const maxNodes = resolveMaxNodes(options.maxNodes);
  const random = options.random ?? createRandom(options.seed ?? 0);
  const helpers = buildVisibilityHelpers(options.ignore, options.consider);
  const table = compileRuleTable(flattenRuleEntries<Params>(rules));
  const result = runDecompositionLoop(
    word,
    table,
    options.resolution ?? 'specificity',
    helpers,
    maxDepth,
    options.step ?? 0,
    random,
    options.params as Params,
    maxNodes,
  );
  return result as readonly NormalizeNode<In | NodesOfEntry<Entries[number]>>[];
}

/**
 * Map domain modules in `word` into visual/target primitives (`lpfg` homomorphism / interpretation rules)
 * without mutating the developmental word, preserving `branch(...)` and `polygon(...)` structure.
 */
export function homomorphism<
  In,
  const Entries extends readonly RuleEntry<unknown, never>[],
>(
  word: readonly In[],
  rules: Entries,
  options: HomomorphismOptions<InferParamsFromEntries<Entries>> & {
    readonly unmatched: 'drop';
  },
): readonly SystemNode<
  ExtractLeaf<OutNodesOfEntry<Entries[number]>>,
  HasBranchIn<In | OutNodesOfEntry<Entries[number]>>,
  HasPolygonIn<In | OutNodesOfEntry<Entries[number]>>,
  HasCutIn<OutNodesOfEntry<Entries[number]>>
>[];
export function homomorphism<
  In,
  const Entries extends readonly RuleEntry<unknown, never>[],
>(
  word: readonly In[],
  rules: Entries,
  options?: HomomorphismOptions<InferParamsFromEntries<Entries>>,
): readonly NormalizeNode<In | NodesOfEntry<Entries[number]>>[];
export function homomorphism<
  In,
  const Entries extends readonly RuleEntry<unknown, never>[],
>(
  word: readonly In[],
  rules: Entries,
  options: HomomorphismOptions<InferParamsFromEntries<Entries>> = {},
): readonly unknown[] {
  type Params = InferParamsFromEntries<Entries>;
  const explicitMaxDepth = options.maxDepth !== undefined;
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DECOMP_DEPTH;
  if (!Number.isInteger(maxDepth) || maxDepth < 1) {
    throw new RangeError(`maxDepth must be a positive integer, got ${String(maxDepth)}`);
  }
  const maxNodes = resolveMaxNodes(options.maxNodes);
  const unmatched = options.unmatched ?? 'keep';
  const random = options.random ?? createRandom(options.seed ?? 0);
  const resolution = options.resolution ?? 'specificity';
  const helpers = buildVisibilityHelpers(options.ignore, options.consider);
  const stepIndex = options.step ?? 0;
  const params = options.params as Params;
  const table = compileRuleTable(flattenRuleEntries<Params>(rules));

  // First pass applies `unmatched` mode ('keep' or 'drop'); subsequent macro passes keep already-emitted target primitives.
  const firstCounter: NodeCounter = { count: 0, maxNodes };
  const firstPass = rewriteAxis(
    word,
    null,
    0,
    table,
    resolution,
    helpers,
    stepIndex,
    random,
    params,
    firstCounter,
    unmatched,
  );

  if (!firstPass.changed || maxDepth === 1) {
    return firstPass.nodes;
  }

  let current: readonly unknown[] = firstPass.nodes;
  for (let pass = 1; pass < maxDepth; pass++) {
    const counter: NodeCounter = { count: 0, maxNodes };
    const next = rewriteAxis(
      current,
      null,
      0,
      table,
      resolution,
      helpers,
      stepIndex,
      random,
      params,
      counter,
      'keep',
      'preserve',
    );
    if (!next.changed) return current;
    current = next.nodes;
  }

  if (!explicitMaxDepth) {
    const probeCounter: NodeCounter = { count: 0, maxNodes };
    const probe = rewriteAxis(
      current,
      null,
      0,
      table,
      resolution,
      helpers,
      stepIndex,
      random,
      params,
      probeCounter,
      'keep',
      'preserve',
    );
    if (probe.changed) {
      throw new RangeError(
        `Homomorphism did not converge within maxDepth (${maxDepth}) passes (pass { maxDepth: 1 } for single-pass endomorphisms or an explicit maxDepth for bounded subdivision)`,
      );
    }
  }

  return current;
}
