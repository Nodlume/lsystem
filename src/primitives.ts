/**
 * @module
 * Building blocks for L-system words and rule patterns: user-defined module
 * primitives, the structural nodes (branch, polygon, cut), the pattern
 * combinators used for predecessors and context (`where`, `anyOf`, `not`, `any`,
 * `byKind`, `inBranch`), and the right-context axis matcher with a bounded
 * backtracking budget.
 */

/** Internal brand symbols (never placed on Word/Module data so words remain pure JSON). */
export const PRIMITIVE_SYM: unique symbol = Symbol.for('@quokkaquery/lsystem/primitive');
/** Brand marking an object as a compiled `Pattern`; `isPattern` checks for this key. */
export const PATTERN_SYM: unique symbol = Symbol.for('@quokkaquery/lsystem/pattern');
const MATCH_ALL_SYM: unique symbol = Symbol.for('@quokkaquery/lsystem/patternMatchAll');

/** Reserved `kind` discriminants for structural L-system nodes. */
export const BRANCH_KIND = '$branch' as const;
/** Reserved `kind` of `PolygonNode`; `primitive` and `byKind` reject it as a user kind. */
export const POLYGON_KIND = '$polygon' as const;
/** Reserved `kind` of the `Cut` marker; `primitive` and `byKind` reject it as a user kind. */
export const CUT_KIND = '$cut' as const;

const RESERVED_KINDS = new Set<string>([BRANCH_KIND, POLYGON_KIND, CUT_KIND]);

/** Base shape for modules created via `primitive(...)`. */
export interface KindedModule<K extends string = string> {
  readonly kind: K;
}

/** A 0-parameter primitive value `{ readonly kind: K }`, usable both as a module and as a pattern. */
export type UnitPrimitive<K extends string = string> = Readonly<{ kind: K }>;

/** A module instance constructed by a `ParametricPrimitive`. */
export type ParametricModule<
  K extends string,
  Props extends object,
> = Readonly<Omit<Props, 'kind'> & { kind: K }>;

/** A typed factory + runtime type guard + pattern target for parametric modules. */
export interface ParametricPrimitive<
  K extends string = string,
  Args extends unknown[] = never[],
  Props extends object = Record<string, unknown>,
> {
  (...args: Args): ParametricModule<K, Props>;
  readonly kind: K;
  is(value: unknown): value is ParametricModule<K, Props>;
  readonly [PRIMITIVE_SYM]: true;
}

/** Any primitive definition created by `primitive(...)`. */
export type AnyPrimitive =
  | UnitPrimitive<string>
  | ParametricPrimitive<string, never[], object>;

/** Extract the concrete module type produced by one or more primitives. */
export type ModuleOf<P> = P extends ParametricPrimitive<infer K, infer _Args, infer Props>
  ? ParametricModule<K, Props>
  : P extends UnitPrimitive<infer K>
    ? UnitPrimitive<K>
    : never;

/** A structural branch container (`[ ... ]` in classic L-system notation, balanced by construction). */
export interface Branch<N = unknown> {
  readonly kind: typeof BRANCH_KIND;
  readonly children: readonly N[];
}

/** A structural polygon container (`{ ... }` in classic ABOP notation, balanced by construction). */
export interface PolygonNode<N = unknown> {
  readonly kind: typeof POLYGON_KIND;
  readonly children: readonly N[];
}

/** Branch truncation marker (`%` in ABOP §3.3.3): severs remaining nodes on the enclosing axis. */
export interface CutNode {
  readonly kind: typeof CUT_KIND;
}

/** Recursive branch helper interface avoiding TypeScript eager type-alias circularity. */
export interface RecursiveBranch<
  Leaf,
  HasP extends boolean = false,
  HasC extends boolean = false,
> {
  readonly kind: typeof BRANCH_KIND;
  readonly children: readonly SystemNode<Leaf, true, HasP, HasC>[];
}

/** Recursive polygon helper interface avoiding TypeScript eager type-alias circularity. */
export interface RecursivePolygon<
  Leaf,
  HasB extends boolean = false,
  HasC extends boolean = false,
> {
  readonly kind: typeof POLYGON_KIND;
  readonly children: readonly SystemNode<Leaf, HasB, true, HasC>[];
}

/**
 * Exact node union for an L-system whose leaf modules are `Leaf`:
 * includes `Branch`, `PolygonNode`, or `CutNode` if and only if used in the system.
 */
export type SystemNode<
  Leaf,
  HasB extends boolean = false,
  HasP extends boolean = false,
  HasC extends boolean = false,
> =
  | Leaf
  | (HasB extends true ? RecursiveBranch<Leaf, HasP, HasC> : never)
  | (HasP extends true ? RecursivePolygon<Leaf, HasB, HasC> : never)
  | (HasC extends true ? CutNode : never);

/** General recursive L-system node when any structural container may appear. */
export type LNode<M> = SystemNode<M, true, true, true>;

/** General L-system word (ordered sequence of modules and/or structural containers). */
export type Word<M> = readonly M[];

function assertValidKind(kind: string): void {
  if (typeof kind !== 'string' || kind.length === 0) {
    throw new TypeError('Primitive kind must be a non-empty string');
  }
  if (RESERVED_KINDS.has(kind)) {
    throw new RangeError(`Primitive kind "${kind}" is reserved for structural L-system nodes`);
  }
}

/**
 * Define a custom L-system primitive:
 * - `primitive('X')` creates a frozen unit module `{ kind: 'X' }` usable directly in words and rules.
 * - `primitive('Apex', (s: number, w: number) => ({ s, w }))` creates a typed parametric constructor.
 */
export function primitive<K extends string>(kind: K): UnitPrimitive<K>;
export function primitive<
  K extends string,
  Args extends unknown[],
  Props extends object,
>(kind: K, create: (...args: Args) => Props): ParametricPrimitive<K, Args, Props>;
export function primitive<
  K extends string,
  Args extends unknown[],
  Props extends object,
>(
  kind: K,
  create?: (...args: Args) => Props,
): UnitPrimitive<K> | ParametricPrimitive<K, Args, Props> {
  assertValidKind(kind);
  if (create === undefined) {
    return Object.freeze({ kind });
  }
  if (typeof create !== 'function') {
    throw new TypeError(`Primitive "${kind}" factory must be a function`);
  }
  const fn = ((...args: Args): ParametricModule<K, Props> => {
    const props = create(...args);
    if (typeof props !== 'object' || props === null || Array.isArray(props)) {
      throw new TypeError(`Primitive "${kind}" factory must return a plain object`);
    }
    return { ...props, kind } as ParametricModule<K, Props>;
  }) as ParametricPrimitive<K, Args, Props>;

  Object.defineProperties(fn, {
    kind: { value: kind, enumerable: true, writable: false, configurable: false },
    is: {
      value: (value: unknown): value is ParametricModule<K, Props> =>
        isRecord(value) && value.kind === kind,
      enumerable: false,
      writable: false,
      configurable: false,
    },
    [PRIMITIVE_SYM]: { value: true, enumerable: false, writable: false, configurable: false },
  });
  return fn;
}

/** Curried helper for defining a props-object primitive: `primitiveProps<Props>()('Leaf')`. */
export function primitiveProps<Props extends object>() {
  return <K extends string>(
    kind: K,
  ): ParametricPrimitive<K, [props: Props], Props> => primitive(kind, (props: Props) => props);
}

/** Create a balanced branch container (`[ ... ]`). */
export function branch<const Items extends readonly unknown[]>(
  ...children: Items
): Branch<Items[number]> {
  return { kind: BRANCH_KIND, children };
}

/** Create a balanced polygon container (`{ ... }`). */
export function polygon<const Items extends readonly unknown[]>(
  ...children: Items
): PolygonNode<Items[number]> {
  return { kind: POLYGON_KIND, children };
}

/** Singleton branch-pruning marker (`%` in ABOP §3.3.3). */
export const Cut: CutNode = Object.freeze({ kind: CUT_KIND });

/** Functional alias returning the `Cut` branch-pruning marker. */
export function cut(): CutNode {
  return Cut;
}

/** True for any non-null object (arrays, `Date`, `Map`, etc. included); functions return false. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Type guard for `Branch` container nodes. */
export function isBranch<N = unknown>(node: unknown): node is Branch<N> {
  return isRecord(node) && node.kind === BRANCH_KIND && Array.isArray(node.children);
}

/** Type guard for `PolygonNode` container nodes. */
export function isPolygon<N = unknown>(node: unknown): node is PolygonNode<N> {
  return isRecord(node) && node.kind === POLYGON_KIND && Array.isArray(node.children);
}

/** Type guard for `Cut` truncation markers. */
export function isCut(node: unknown): node is CutNode {
  return isRecord(node) && node.kind === CUT_KIND;
}

/** True if `node` is a structural container or marker (`$branch`, `$polygon`, `$cut`). */
export function isStructuralNode(node: unknown): node is Branch | PolygonNode | CutNode {
  return isRecord(node) && typeof node.kind === 'string' && RESERVED_KINDS.has(node.kind);
}

/** True if `value` is a `ParametricPrimitive` constructor function. */
export function isParametricPrimitive(
  value: unknown,
): value is ParametricPrimitive<string, unknown[], object> {
  return typeof value === 'function' && PRIMITIVE_SYM in value;
}

// ---------------------------------------------------------------------------
// Pattern matching primitives
// ---------------------------------------------------------------------------

/** Link to the enclosing parent axis when rewriting inside a `Branch` or `PolygonNode`. */
export interface ParentAxisLink {
  readonly axis: readonly unknown[];
  /** Index on `axis` where the child container sits. */
  readonly containerIndex: number;
  /** True when the container on `axis[containerIndex]` is a `Branch` (transparent to basipetal left context). */
  readonly isBranchContainer: boolean;
  readonly parent: ParentAxisLink | null;
}

/** Bounded step budget preventing combinatorial blowup on pathological sibling-branch patterns. */
export interface BacktrackBudget {
  steps: number;
  readonly maxSteps: number;
}

/** Step limit used when `where` or `visitAxisRight` creates its own `BacktrackBudget`. */
export const DEFAULT_MAX_BACKTRACK_STEPS = 10_000;

/** Helpers supplied during context matching (needed by `inBranch(...)`). */
export interface PatternMatchHelpers {
  readonly isVisible: (node: unknown) => boolean;
}

/** Outcome of `Pattern.match`: the bound value on success, no payload on failure. */
export type PatternMatchResult<Out> =
  | { readonly ok: true; readonly value: Out }
  | { readonly ok: false };

/** Compiled pattern descriptor capable of matching a module or lateral branch. */
export interface Pattern<out Out = unknown, out Alphabet = never> {
  readonly [PATTERN_SYM]: true;
  /** Known `kind` discriminants for O(1) dispatch, or `undefined` if open/wildcard. */
  readonly targetKinds?: readonly string[] | undefined;
  /** True when this pattern can match a `Branch` container (`inBranch(...)`). */
  readonly matchesBranch?: boolean | undefined;
  /** True when this pattern can match a non-structural leaf module. Defaults to `!matchesBranch`. */
  readonly matchesLeaf?: boolean | undefined;
  /** Number of elementary context symbols represented by this pattern (for specificity). */
  readonly specificityWeight: number;
  match(node: unknown, helpers: PatternMatchHelpers): PatternMatchResult<Out>;
  /** @internal Lazy multi-match continuation for backtracking across nested `inBranch` / `anyOf`. */
  readonly [MATCH_ALL_SYM]?:
    | ((
        node: unknown,
        helpers: PatternMatchHelpers,
        budget: BacktrackBudget,
        emit: (value: Out) => boolean,
      ) => boolean)
    | undefined;
  /** Phantom covariant carrier for alphabet inference. */
  readonly __alphabet?: Alphabet | undefined;
}

/** Anything accepted as a predecessor or context pattern in `rule`, `on`, `.left`, `.right`. */
export type PatternLike =
  | Pattern<unknown, unknown>
  | ParametricPrimitive<string, never[], object>
  | ((node: never) => boolean)
  | unknown;

/** Extract the narrowed TypeScript value bound when `P` matches. */
export type MatchedOf<P> = P extends Pattern<infer Out, unknown>
  ? Out
  : P extends ParametricPrimitive<infer K, infer _Args, infer Props>
    ? ParametricModule<K, Props>
    : P extends (
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          node: any
        ) => node is infer Sub
      ? Sub
      : P extends (node: infer In) => boolean
        ? In
        : P;

/** Extract leaf module types referenced by a pattern for system alphabet inference. */
export type AlphabetOfPattern<P> = P extends Pattern<unknown, infer A>
  ? A
  : P extends ParametricPrimitive<infer K, infer _Args, infer Props>
    ? ParametricModule<K, Props>
    : P extends (node: infer In) => boolean
      ? In
      : P extends Branch<infer _> | PolygonNode<infer _> | CutNode
        ? never
        : P;

/** Map a tuple of `PatternLike`s to the tuple of their bound match outputs. */
export type MatchedTuple<Ps extends readonly unknown[]> = {
  readonly [I in keyof Ps]: MatchedOf<Ps[I]>;
};

/** Union of alphabets across a tuple of `PatternLike`s. */
export type AlphabetOfTuple<Ps extends readonly unknown[]> = Ps extends readonly []
  ? never
  : AlphabetOfPattern<Ps[number]>;

/** True if `value` carries the `PATTERN_SYM` brand, i.e. is already a compiled `Pattern`. */
export function isPattern(value: unknown): value is Pattern<unknown, unknown> {
  return isRecord(value) && PATTERN_SYM in value;
}

function deepEqualInner(
  a: unknown,
  b: unknown,
  seen: WeakMap<object, WeakSet<object>> | undefined,
): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (!isRecord(a) || !isRecord(b)) return false;

  if (a instanceof Date || b instanceof Date) {
    if (!(a instanceof Date && b instanceof Date)) return false;
    return Object.is(a.getTime(), b.getTime());
  }
  if (a instanceof RegExp || b instanceof RegExp) {
    return a instanceof RegExp && b instanceof RegExp && a.source === b.source && a.flags === b.flags;
  }

  let pairSet = seen?.get(a);
  if (pairSet?.has(b)) return true;
  const nextSeen = seen ?? new WeakMap<object, WeakSet<object>>();
  if (!pairSet) {
    pairSet = new WeakSet<object>();
    nextSeen.set(a, pairSet);
  }
  pairSet.add(b);

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqualInner(a[i], b[i], nextSeen)) return false;
    }
    return true;
  }

  const isSharedArrayBuffer = (x: unknown): x is SharedArrayBuffer =>
    typeof SharedArrayBuffer === 'function' && x instanceof SharedArrayBuffer;

  if (
    a instanceof ArrayBuffer ||
    b instanceof ArrayBuffer ||
    isSharedArrayBuffer(a) ||
    isSharedArrayBuffer(b)
  ) {
    const aIsAB = a instanceof ArrayBuffer;
    const bIsAB = b instanceof ArrayBuffer;
    const aIsSAB = isSharedArrayBuffer(a);
    const bIsSAB = isSharedArrayBuffer(b);
    if (aIsAB !== bIsAB || aIsSAB !== bIsSAB) return false;
    const abA = a as unknown as ArrayBufferLike;
    const abB = b as unknown as ArrayBufferLike;
    if (abA.byteLength !== abB.byteLength) return false;
    const va = new Uint8Array(abA);
    const vb = new Uint8Array(abB);
    for (let i = 0; i < va.length; i++) {
      if (va[i] !== vb[i]) return false;
    }
    return true;
  }

  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b)) return false;
    if (a.constructor !== b.constructor || a.byteLength !== b.byteLength) return false;
    if (a instanceof DataView && b instanceof DataView) {
      for (let i = 0; i < a.byteLength; i++) {
        if (a.getUint8(i) !== b.getUint8(i)) return false;
      }
      return true;
    }
    const ta = a as unknown as ArrayLike<unknown>;
    const tb = b as unknown as ArrayLike<unknown>;
    for (let i = 0; i < ta.length; i++) {
      if (!deepEqualInner(ta[i], tb[i], nextSeen)) return false;
    }
    return true;
  }

  if (a instanceof Set || b instanceof Set) {
    if (!(a instanceof Set && b instanceof Set) || a.size !== b.size) return false;
    const bItems = Array.from(b.values());
    const used = new Uint8Array(bItems.length);
    for (const itemA of a.values()) {
      let found = false;
      for (let j = 0; j < bItems.length; j++) {
        if (!used[j] && deepEqualInner(itemA, bItems[j], nextSeen)) {
          used[j] = 1;
          found = true;
          break;
        }
      }
      if (!found) return false;
    }
    return true;
  }

  if (a instanceof Map || b instanceof Map) {
    if (!(a instanceof Map && b instanceof Map) || a.size !== b.size) return false;
    const bEntries = Array.from(b.entries());
    const used = new Uint8Array(bEntries.length);
    for (const [kA, vA] of a.entries()) {
      let found = false;
      for (let j = 0; j < bEntries.length; j++) {
        const entryB = bEntries[j];
        if (
          !used[j] &&
          entryB !== undefined &&
          deepEqualInner(kA, entryB[0], nextSeen) &&
          deepEqualInner(vA, entryB[1], nextSeen)
        ) {
          used[j] = 1;
          found = true;
          break;
        }
      }
      if (!found) return false;
    }
    return true;
  }

  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) {
    return false;
  }

  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, k) || !deepEqualInner(a[k], b[k], nextSeen)) {
      return false;
    }
  }
  return true;
}

/** Structural value equality (`-0 === +0`, `NaN === NaN`, collections, typed arrays, dates, cycles). */
export function deepEqual(a: unknown, b: unknown): boolean {
  return deepEqualInner(a, b, undefined);
}

const DEFAULT_HELPERS: PatternMatchHelpers = {
  isVisible: () => true,
};

/** @internal Invoke a pattern's multi-match continuation (or fall back to `.match`). */
export function matchPatternAll<Out>(
  pattern: Pattern<Out, unknown>,
  node: unknown,
  helpers: PatternMatchHelpers,
  budget: BacktrackBudget,
  emit: (value: Out) => boolean,
): boolean {
  const multi = pattern[MATCH_ALL_SYM];
  if (multi !== undefined) {
    return multi(node, helpers, budget, emit);
  }
  const res = pattern.match(node, helpers);
  return res.ok ? emit(res.value) : false;
}

/** Normalize any `PatternLike` value into a compiled `Pattern`. */
export function toPattern<P>(input: P): Pattern<MatchedOf<P>, AlphabetOfPattern<P>> {
  if (isPattern(input)) {
    return input as Pattern<MatchedOf<P>, AlphabetOfPattern<P>>;
  }
  if (isParametricPrimitive(input)) {
    const expectedKind = input.kind;
    return {
      [PATTERN_SYM]: true,
      targetKinds: [expectedKind],
      matchesBranch: false,
      matchesLeaf: true,
      specificityWeight: 1,
      match(node: unknown) {
        if (isRecord(node) && node.kind === expectedKind) {
          return { ok: true, value: node as MatchedOf<P> };
        }
        return { ok: false };
      },
    };
  }
  if (typeof input === 'function') {
    const predicate = input as (node: unknown) => boolean;
    return {
      [PATTERN_SYM]: true,
      targetKinds: undefined,
      matchesBranch: false,
      matchesLeaf: true,
      specificityWeight: 1,
      match(node: unknown) {
        if (isStructuralNode(node)) return { ok: false };
        return predicate(node) ? { ok: true, value: node as MatchedOf<P> } : { ok: false };
      },
    };
  }
  if (isBranch(input) || isPolygon(input) || isCut(input)) {
    throw new TypeError(
      'Structural nodes (branch, polygon, cut) cannot be used directly as module patterns; use inBranch(...) to match lateral branches',
    );
  }
  const targetKinds =
    isRecord(input) && typeof input.kind === 'string' ? [input.kind] : undefined;
  return {
    [PATTERN_SYM]: true,
    targetKinds,
    matchesBranch: false,
    matchesLeaf: true,
    specificityWeight: 1,
    match(node: unknown) {
      if (isStructuralNode(node)) return { ok: false };
      return deepEqual(node, input) ? { ok: true, value: node as MatchedOf<P> } : { ok: false };
    },
  };
}

/** Refine any pattern or primitive with a type guard or boolean predicate. */
export function where<P, Sub extends MatchedOf<P>>(
  base: P,
  guard: (value: MatchedOf<P>) => value is Sub,
): Pattern<Sub, AlphabetOfPattern<P>>;
export function where<P>(
  base: P,
  guard: (value: MatchedOf<P>) => boolean,
): Pattern<MatchedOf<P>, AlphabetOfPattern<P>>;
export function where<P>(
  base: P,
  guard: (value: MatchedOf<P>) => boolean,
): Pattern<MatchedOf<P>, AlphabetOfPattern<P>> {
  const compiled = toPattern(base);
  const matchesBranch = Boolean(compiled.matchesBranch);
  const matchesLeaf = compiled.matchesLeaf ?? !matchesBranch;

  return {
    [PATTERN_SYM]: true,
    targetKinds: compiled.targetKinds,
    matchesBranch,
    matchesLeaf,
    specificityWeight: compiled.specificityWeight,
    match(node: unknown, helpers = DEFAULT_HELPERS) {
      let matchedVal: MatchedOf<P> | undefined;
      let ok = false;
      const budget: BacktrackBudget = { steps: 0, maxSteps: DEFAULT_MAX_BACKTRACK_STEPS };
      matchPatternAll(compiled, node, helpers, budget, (val) => {
        if (guard(val)) {
          matchedVal = val;
          ok = true;
          return true;
        }
        return false;
      });
      return ok ? { ok: true, value: matchedVal as MatchedOf<P> } : { ok: false };
    },
    [MATCH_ALL_SYM](node, helpers, budget, emit) {
      return matchPatternAll(compiled, node, helpers, budget, (val) =>
        guard(val) ? emit(val) : false,
      );
    },
  };
}

/** Match if any of the given patterns matches (preserving O(1) kind indexing when possible). */
export function anyOf<const Ps extends readonly [ unknown, ...unknown[] ]>(
  ...patterns: Ps
): Pattern<MatchedOf<Ps[number]>, AlphabetOfTuple<Ps>> {
  if (patterns.length === 0) {
    throw new RangeError('anyOf(...) requires at least one pattern');
  }
  const compiled = patterns.map((p) => toPattern(p));
  const matchesBranch = compiled.some((c) => Boolean(c.matchesBranch));
  const matchesLeaf = compiled.some((c) => c.matchesLeaf ?? !c.matchesBranch);
  const allHaveKinds = compiled.every((c) => c.targetKinds !== undefined && !c.matchesBranch);
  const targetKinds = allHaveKinds
    ? Array.from(new Set(compiled.flatMap((c) => c.targetKinds!)))
    : undefined;
  const specificityWeight = Math.min(...compiled.map((c) => c.specificityWeight));

  return {
    [PATTERN_SYM]: true,
    targetKinds,
    matchesBranch,
    matchesLeaf,
    specificityWeight,
    match(node: unknown, helpers = DEFAULT_HELPERS) {
      for (const candidate of compiled) {
        const res = candidate.match(node, helpers);
        if (res.ok) return res as PatternMatchResult<MatchedOf<Ps[number]>>;
      }
      return { ok: false };
    },
    [MATCH_ALL_SYM](node, helpers, budget, emit) {
      for (const candidate of compiled) {
        if (
          matchPatternAll(
            candidate,
            node,
            helpers,
            budget,
            emit as (value: unknown) => boolean,
          )
        ) {
          return true;
        }
      }
      return false;
    },
  };
}

/** Match any non-structural module that does NOT satisfy `excluded`. */
export function not<M = unknown, P = unknown>(excluded: P): Pattern<M, never> {
  const compiled = toPattern(excluded);
  if (compiled.matchesBranch) {
    throw new TypeError(
      'not(...) cannot negate a branch-matching pattern (inBranch(...)); lateral branches are skipped during axial context scanning',
    );
  }
  return {
    [PATTERN_SYM]: true,
    targetKinds: undefined,
    matchesBranch: false,
    matchesLeaf: true,
    specificityWeight: 1,
    match(node: unknown, helpers = DEFAULT_HELPERS) {
      if (isStructuralNode(node)) return { ok: false };
      return compiled.match(node, helpers).ok
        ? { ok: false }
        : { ok: true, value: node as M };
    },
  };
}

/** Wildcard pattern matching any non-structural leaf module. */
export function any<M = unknown>(): Pattern<M, never> {
  return {
    [PATTERN_SYM]: true,
    targetKinds: undefined,
    matchesBranch: false,
    matchesLeaf: true,
    specificityWeight: 1,
    match(node: unknown) {
      if (isStructuralNode(node)) return { ok: false };
      return { ok: true, value: node as M };
    },
  };
}

/** Match any module with a specific `kind` string discriminant. */
export function byKind<
  K extends string,
  M extends KindedModule<K> = KindedModule<K>,
>(kind: K): Pattern<M, M> {
  assertValidKind(kind);
  return {
    [PATTERN_SYM]: true,
    targetKinds: [kind],
    matchesBranch: false,
    matchesLeaf: true,
    specificityWeight: 1,
    match(node: unknown) {
      return isRecord(node) && node.kind === kind
        ? { ok: true, value: node as M }
        : { ok: false };
    },
  };
}

/**
 * Explore right-context matches of `patterns` starting at `(axis, startIndex)`,
 * skipping invisible modules and unrelated lateral branches, climbing out of transparent
 * `PolygonNode` containers, stopping at `Branch` ends, and backtracking across sibling branches.
 */
export function visitAxisRight(
  axis: readonly unknown[],
  startIndex: number,
  parent: ParentAxisLink | null,
  patterns: readonly Pattern<unknown, unknown>[],
  helpers: PatternMatchHelpers,
  onComplete: (values: unknown[]) => boolean,
  budget: BacktrackBudget = { steps: 0, maxSteps: DEFAULT_MAX_BACKTRACK_STEPS },
): boolean {
  const len = patterns.length;
  if (len === 0) return onComplete([]);
  const values = new Array<unknown>(len);

  function stepAt(
    curAxis: readonly unknown[],
    startJ: number,
    curParent: ParentAxisLink | null,
    k: number,
  ): boolean {
    if (k === len) {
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

    while (true) {
      while (j >= axisRef.length && parentRef !== null && !parentRef.isBranchContainer) {
        j = parentRef.containerIndex + 1;
        axisRef = parentRef.axis;
        parentRef = parentRef.parent;
      }
      if (j >= axisRef.length) {
        return false;
      }

      const node = axisRef[j];

      if (isCut(node)) {
        return false;
      }

      if (isPolygon(node)) {
        // Decorative surface containers are transparent to axial context: descend into children.
        parentRef = {
          axis: axisRef,
          containerIndex: j,
          isBranchContainer: false,
          parent: parentRef,
        };
        axisRef = node.children;
        j = 0;
        continue;
      }

      if (isBranch(node)) {
        if (wantBranches) {
          const matched = matchPatternAll(want, node, helpers, budget, (val) => {
            values[k] = val;
            return stepAt(axisRef, j + 1, parentRef, k + 1);
          });
          if (matched) return true;
        }
        // Unmatched or non-satisfying lateral branch is skipped along the axis.
        j++;
        continue;
      }

      if (!helpers.isVisible(node)) {
        j++;
        continue;
      }

      if (!wantLeaves) {
        // Reached the next visible axial module without finding a matching lateral branch.
        return false;
      }

      return matchPatternAll(want, node, helpers, budget, (val) => {
        values[k] = val;
        return stepAt(axisRef, j + 1, parentRef, k + 1);
      });
    }
  }

  return stepAt(axis, startIndex, parent, 0);
}

/**
 * Match a sequence of patterns as a right-context prefix of `axis` starting at `startIndex`,
 * skipping invisible modules and unrelated lateral branches (ABOP §1.8 semantics).
 */
export function matchAxisRightPrefix(
  axis: readonly unknown[],
  startIndex: number,
  patterns: readonly Pattern<unknown, unknown>[],
  helpers: PatternMatchHelpers,
  parent: ParentAxisLink | null = null,
): { readonly ok: true; readonly values: unknown[] } | { readonly ok: false } {
  let matchedValues: unknown[] | null = null;
  const ok = visitAxisRight(axis, startIndex, parent, patterns, helpers, (vals) => {
    matchedValues = vals;
    return true;
  });
  return ok && matchedValues !== null ? { ok: true, values: matchedValues } : { ok: false };
}

/**
 * Match a lateral `Branch` container whose visible prefix matches `patterns`
 * (e.g. basipetal signal rules `I > [ S ]` from ABOP §1.8).
 * Binds the tuple of matched inner elements!
 */
export function inBranch<const Ps extends readonly [ unknown, ...unknown[] ]>(
  ...patterns: Ps
): Pattern<MatchedTuple<Ps>, AlphabetOfTuple<Ps>> {
  if (patterns.length === 0) {
    throw new RangeError('inBranch(...) requires at least one inner pattern');
  }
  const compiled = patterns.map((p) => toPattern(p));
  const weight = compiled.reduce((sum, c) => sum + c.specificityWeight, 0);

  return {
    [PATTERN_SYM]: true,
    targetKinds: [BRANCH_KIND],
    matchesBranch: true,
    matchesLeaf: false,
    specificityWeight: weight,
    match(node: unknown, helpers = DEFAULT_HELPERS) {
      if (!isBranch(node)) return { ok: false };
      const prefix = matchAxisRightPrefix(node.children, 0, compiled, helpers, null);
      if (!prefix.ok) return { ok: false };
      return { ok: true, value: prefix.values as unknown as MatchedTuple<Ps> };
    },
    [MATCH_ALL_SYM](node, helpers, budget, emit) {
      if (!isBranch(node)) return false;
      return visitAxisRight(
        node.children,
        0,
        null,
        compiled,
        helpers,
        (vals) => emit(vals as unknown as MatchedTuple<Ps>),
        budget,
      );
    },
  };
}
