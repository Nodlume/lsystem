import {
  isBranch,
  isCut,
  isPolygon,
  isRecord,
  type Branch,
  type PolygonNode,
} from './primitives.js';
import type { ExtractLeaf } from './system.js';

/** Visitor callbacks for `walkWord`. */
export interface WordVisitor<Leaf> {
  readonly onModule?: ((module: Leaf, depth: number) => void) | undefined;
  readonly onBranchEnter?: ((node: Branch<unknown>, depth: number) => void) | undefined;
  readonly onBranchExit?: ((node: Branch<unknown>, depth: number) => void) | undefined;
  readonly onPolygonEnter?: ((node: PolygonNode<unknown>, depth: number) => void) | undefined;
  readonly onPolygonExit?: ((node: PolygonNode<unknown>, depth: number) => void) | undefined;
  readonly onCut?: ((depth: number) => void) | undefined;
}

/** Structural summary returned by `measureWord`. */
export interface WordMetrics {
  readonly modules: number;
  readonly branches: number;
  readonly polygons: number;
  readonly cuts: number;
  readonly maxDepth: number;
}

/** Traverse `word` in pre-order, invoking callbacks on modules and structural containers. */
export function walkWord<Node>(
  word: readonly Node[],
  visitor: WordVisitor<ExtractLeaf<Node>>,
): void {
  interface WalkFrame {
    readonly axis: readonly unknown[];
    readonly depth: number;
    readonly container: Branch<unknown> | PolygonNode<unknown> | null;
    readonly isBranchContainer: boolean;
    index: number;
  }

  const stack: WalkFrame[] = [
    { axis: word, depth: 0, container: null, isBranchContainer: false, index: 0 },
  ];

  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (frame.index >= frame.axis.length) {
      stack.pop();
      if (frame.container !== null) {
        if (frame.isBranchContainer) {
          visitor.onBranchExit?.(frame.container as Branch<unknown>, frame.depth - 1);
        } else {
          visitor.onPolygonExit?.(frame.container as PolygonNode<unknown>, frame.depth);
        }
      }
      continue;
    }

    const node = frame.axis[frame.index++];
    if (isBranch(node)) {
      visitor.onBranchEnter?.(node, frame.depth);
      stack.push({
        axis: node.children,
        depth: frame.depth + 1,
        container: node,
        isBranchContainer: true,
        index: 0,
      });
    } else if (isPolygon(node)) {
      visitor.onPolygonEnter?.(node, frame.depth);
      stack.push({
        axis: node.children,
        depth: frame.depth,
        container: node,
        isBranchContainer: false,
        index: 0,
      });
    } else if (isCut(node)) {
      visitor.onCut?.(frame.depth);
    } else {
      visitor.onModule?.(node as ExtractLeaf<Node>, frame.depth);
    }
  }
}

/** Collect all leaf modules in pre-order (stripping `branch`, `polygon`, and `cut` containers). */
export function flattenWord<Node>(word: readonly Node[]): ExtractLeaf<Node>[] {
  const leaves: ExtractLeaf<Node>[] = [];
  walkWord(word, {
    onModule(m) {
      leaves.push(m);
    },
  });
  return leaves;
}

/** Count leaf modules grouped by their `kind` discriminant (or `String(module)` for raw values). */
export function countByKind(word: readonly unknown[]): Record<string, number> {
  const counts: Record<string, number> = {};
  walkWord(word, {
    onModule(m) {
      const key = isRecord(m) && typeof m.kind === 'string' ? m.kind : String(m);
      counts[key] = (counts[key] ?? 0) + 1;
    },
  });
  return counts;
}

/** Compute structural size and nesting depth metrics for `word`. */
export function measureWord(word: readonly unknown[]): WordMetrics {
  let modules = 0;
  let branches = 0;
  let polygons = 0;
  let cuts = 0;
  let maxDepth = 0;

  walkWord(word, {
    onModule(_m, depth) {
      modules++;
      if (depth > maxDepth) maxDepth = depth;
    },
    onBranchEnter(_b, depth) {
      branches++;
      if (depth + 1 > maxDepth) maxDepth = depth + 1;
    },
    onPolygonEnter(_p, depth) {
      polygons++;
      if (depth > maxDepth) maxDepth = depth;
    },
    onCut(depth) {
      cuts++;
      if (depth > maxDepth) maxDepth = depth;
    },
  });

  return { modules, branches, polygons, cuts, maxDepth };
}

export interface FormatWordOptions<Leaf> {
  /** Delimiter between adjacent formatted tokens on the same axis. Default `' '`. */
  readonly separator?: string | undefined;
  /** Custom leaf module formatter. */
  readonly formatModule?: ((module: Leaf) => string) | undefined;
}

function defaultFormatScalar(val: unknown): string {
  if (typeof val === 'number') {
    return Number.isInteger(val) ? String(val) : Number(val.toFixed(6)).toString();
  }
  if (typeof val === 'string') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(defaultFormatScalar).join(', ')}]`;
  if (isRecord(val)) {
    const entries = Object.entries(val)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${k}: ${defaultFormatScalar(v)}`);
    return `{${entries.join(', ')}}`;
  }
  return String(val);
}

function defaultFormatLeaf(leaf: unknown): string {
  if (isRecord(leaf) && typeof leaf.kind === 'string') {
    const entries = Object.entries(leaf).filter(
      ([k, v]) => k !== 'kind' && v !== undefined,
    );
    if (entries.length === 0) return leaf.kind;
    if (entries.length === 1) {
      const first = entries[0]!;
      return `${leaf.kind}(${defaultFormatScalar(first[1])})`;
    }
    const args = entries.map(([k, v]) => `${k}=${defaultFormatScalar(v)}`).join(', ');
    return `${leaf.kind}(${args})`;
  }
  return defaultFormatScalar(leaf);
}

/** Format `word` as a readable diagnostic string without requiring a text parser. */
export function formatWord<Node>(
  word: readonly Node[],
  options: FormatWordOptions<ExtractLeaf<Node>> = {},
): string {
  const sep = options.separator ?? ' ';
  const fmt = options.formatModule ?? defaultFormatLeaf;

  interface FormatFrame {
    readonly axis: readonly unknown[];
    readonly open: string;
    readonly close: string;
    index: number;
    readonly parts: string[];
  }

  const stack: FormatFrame[] = [
    { axis: word, open: '', close: '', index: 0, parts: [] },
  ];

  while (true) {
    const frame = stack[stack.length - 1]!;
    while (frame.index < frame.axis.length) {
      const node = frame.axis[frame.index++];
      if (isBranch(node)) {
        stack.push({ axis: node.children, open: '[', close: ']', index: 0, parts: [] });
        break;
      }
      if (isPolygon(node)) {
        stack.push({ axis: node.children, open: '{', close: '}', index: 0, parts: [] });
        break;
      }
      if (isCut(node)) {
        frame.parts.push('%');
      } else {
        frame.parts.push(fmt(node as ExtractLeaf<Node>));
      }
    }

    if (stack[stack.length - 1] !== frame) {
      continue;
    }

    stack.pop();
    const rendered = `${frame.open}${frame.parts.join(sep)}${frame.close}`;
    const parentFrame = stack[stack.length - 1];
    if (parentFrame === undefined) {
      return rendered;
    }
    parentFrame.parts.push(rendered);
  }
}

// ---------------------------------------------------------------------------
// Generic stack-based state interpreter (music, layout, scene graphs, ASTs…)
// ---------------------------------------------------------------------------

export interface StateInterpreterContext<State, Out> {
  /** Mutable state for the active branch frame (automatically saved/restored across `branch(...)`). */
  state: State;
  /** Current branch nesting depth (`0` at root). */
  readonly depth: number;
  /** Current polygon nesting depth (`0` outside `polygon(...)`). */
  readonly polygonDepth: number;
  /** Emit a domain output item (MIDI event, mesh command, room placement, etc.). */
  emit(item: Out): void;
  /** Manually push a cloned state onto the interpreter stack. */
  pushState(): void;
  /** Manually pop and restore the previous state from the interpreter stack. */
  popState(): void;
}

export type StateHandler<M, State, Out> = (
  module: M,
  ctx: StateInterpreterContext<State, Out>,
) => void;

export type KindHandlerMap<Leaf, State, Out> = {
  readonly [K in Extract<Leaf, { readonly kind: string }>['kind']]?:
    | StateHandler<Extract<Leaf, { readonly kind: K }>, State, Out>
    | undefined;
};

interface NodeBufferConstructor {
  isBuffer(value: unknown): boolean;
  from(arrayBuffer: ArrayBufferLike, byteOffset?: number, length?: number): Uint8Array;
}

function getNodeBufferCtor(): NodeBufferConstructor | undefined {
  const maybe = (globalThis as { Buffer?: unknown }).Buffer;
  if (
    typeof maybe === 'function' &&
    'isBuffer' in maybe &&
    'from' in maybe &&
    typeof maybe.isBuffer === 'function' &&
    typeof maybe.from === 'function'
  ) {
    return maybe as unknown as NodeBufferConstructor;
  }
  return undefined;
}

function cloneInner<T>(value: T, seen: WeakMap<object, unknown>): T {
  if (value === null || typeof value !== 'object') return value;

  const cached = seen.get(value as object);
  if (cached !== undefined) return cached as T;

  if (value instanceof Date) {
    const d = new Date(value.getTime());
    seen.set(value, d);
    return d as unknown as T;
  }
  if (value instanceof RegExp) {
    const re = new RegExp(value.source, value.flags);
    re.lastIndex = value.lastIndex;
    seen.set(value, re);
    return re as unknown as T;
  }
  if (
    value instanceof ArrayBuffer ||
    (typeof SharedArrayBuffer === 'function' && value instanceof SharedArrayBuffer)
  ) {
    const buf = value.slice(0);
    seen.set(value, buf);
    return buf as unknown as T;
  }
  if (ArrayBuffer.isView(value)) {
    const slice = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
    const bufCtor = getNodeBufferCtor();
    const view =
      bufCtor !== undefined && bufCtor.isBuffer(value)
        ? bufCtor.from(slice)
        : value instanceof DataView
          ? new DataView(slice)
          : new (value.constructor as new (b: ArrayBufferLike) => unknown)(slice);
    seen.set(value, view);
    return view as unknown as T;
  }
  if (Array.isArray(value)) {
    const arr = new Array<unknown>(value.length);
    seen.set(value, arr);
    for (let i = 0; i < value.length; i++) {
      arr[i] = cloneInner(value[i], seen);
    }
    return arr as unknown as T;
  }
  if (value instanceof Map) {
    const out = new Map();
    seen.set(value, out);
    for (const [k, v] of value.entries()) {
      out.set(cloneInner(k, seen), cloneInner(v, seen));
    }
    return out as unknown as T;
  }
  if (value instanceof Set) {
    const out = new Set();
    seen.set(value, out);
    for (const v of value.values()) {
      out.add(cloneInner(v, seen));
    }
    return out as unknown as T;
  }

  const proto = Object.getPrototypeOf(value);
  const copy: Record<string, unknown> =
    proto === Object.prototype ? {} : Object.create(proto);
  seen.set(value as object, copy);
  for (const key of Object.keys(value as Record<string, unknown>)) {
    copy[key] = cloneInner((value as Record<string, unknown>)[key], seen);
  }
  return copy as T;
}

function defaultCloneValue<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  return cloneInner(value, new WeakMap<object, unknown>());
}

export interface StateInterpreterConfig<Leaf, State, Out = unknown> {
  /** Initial interpreter state (cloned before execution so the passed object is not mutated). */
  readonly initialState: State;
  /** Optional typed seed output array (e.g. `[] as MidiEvent[]`) to infer `Out` without manual generics. */
  readonly outputs?: readonly Out[] | undefined;
  /** Custom state cloner used when entering `branch(...)`. Defaults to recursive structural clone. */
  readonly cloneState?: ((state: NoInfer<State>) => NoInfer<State>) | undefined;
  /** Per-primitive `kind` handlers with automatic TypeScript narrowing of `module`. */
  readonly handlers: KindHandlerMap<Leaf, NoInfer<State>, NoInfer<Out>>;
  /** Optional catch-all handler for unhandled primitives or non-`kind` module values. */
  readonly fallback?: StateHandler<NoInfer<Leaf>, NoInfer<State>, NoInfer<Out>> | undefined;
  readonly onBranchEnter?:
    | ((ctx: StateInterpreterContext<NoInfer<State>, NoInfer<Out>>) => void)
    | undefined;
  readonly onBranchExit?:
    | ((ctx: StateInterpreterContext<NoInfer<State>, NoInfer<Out>>) => void)
    | undefined;
  readonly onPolygonEnter?:
    | ((ctx: StateInterpreterContext<NoInfer<State>, NoInfer<Out>>) => void)
    | undefined;
  readonly onPolygonExit?:
    | ((ctx: StateInterpreterContext<NoInfer<State>, NoInfer<Out>>) => void)
    | undefined;
}

export interface StateInterpreterResult<State, Out> {
  readonly outputs: Out[];
  readonly state: State;
}

/**
 * Interpret any L-system `word` with a generic branch-stacked state machine.
 * Entering `branch(...)` automatically pushes a cloned copy of `state` and restores it on exit,
 * making polyphonic music, layout trees, dungeon grammars, and custom renderers effortless.
 */
export function interpretState<Node, State, Out = unknown, Leaf = ExtractLeaf<Node>>(
  word: readonly Node[],
  config: StateInterpreterConfig<Leaf, State, Out>,
): StateInterpreterResult<State, Out> {
  const clone = (config.cloneState as ((s: State) => State) | undefined) ?? defaultCloneValue;
  interface ManualStateEntry {
    readonly state: State;
    readonly depth: number;
  }

  let manualStack: ManualStateEntry[] = [];
  const outputs: Out[] = config.outputs ? [...config.outputs] : [];

  let currentDepth = 0;
  let currentPolygonDepth = 0;

  const ctx: StateInterpreterContext<State, Out> = {
    state: clone(config.initialState),
    get depth() {
      return currentDepth;
    },
    get polygonDepth() {
      return currentPolygonDepth;
    },
    emit(item: Out) {
      outputs.push(item);
    },
    pushState() {
      manualStack.push({ state: clone(ctx.state), depth: currentDepth });
      currentDepth++;
    },
    popState() {
      const entry = manualStack.pop();
      if (entry === undefined) {
        throw new RangeError('interpretState: popState() called with an empty state stack');
      }
      ctx.state = entry.state;
      currentDepth = entry.depth;
    },
  };

  const handlerRecord = config.handlers as Record<
    string,
    StateHandler<unknown, State, Out> | undefined
  >;

  type ExecFrame =
    | {
        readonly axis: readonly unknown[];
        readonly kind: 'root' | 'polygon';
        index: number;
      }
    | {
        readonly axis: readonly unknown[];
        readonly kind: 'branch';
        index: number;
        readonly savedState: State;
        readonly savedDepth: number;
        readonly savedManualStack: ManualStateEntry[];
      };

  const execStack: ExecFrame[] = [{ axis: word, kind: 'root', index: 0 }];

  while (execStack.length > 0) {
    const frame = execStack[execStack.length - 1]!;
    if (frame.index >= frame.axis.length) {
      execStack.pop();
      if (frame.kind === 'branch') {
        config.onBranchExit?.(ctx);
        ctx.state = frame.savedState;
        currentDepth = frame.savedDepth;
        manualStack = frame.savedManualStack;
      } else if (frame.kind === 'polygon') {
        config.onPolygonExit?.(ctx);
        currentPolygonDepth--;
      }
      continue;
    }

    const node = frame.axis[frame.index++];
    if (isCut(node)) {
      frame.index = frame.axis.length;
      continue;
    }
    if (isBranch(node)) {
      const savedState = ctx.state;
      const savedDepth = currentDepth;
      const savedManualStack = manualStack;
      ctx.state = clone(savedState);
      currentDepth = savedDepth + 1;
      manualStack = [];
      config.onBranchEnter?.(ctx);
      execStack.push({
        axis: node.children,
        kind: 'branch',
        index: 0,
        savedState,
        savedDepth,
        savedManualStack,
      });
      continue;
    }
    if (isPolygon(node)) {
      currentPolygonDepth++;
      config.onPolygonEnter?.(ctx);
      execStack.push({ axis: node.children, kind: 'polygon', index: 0 });
      continue;
    }

    if (isRecord(node) && typeof node.kind === 'string') {
      const handler = handlerRecord[node.kind];
      if (handler !== undefined) {
        handler(node, ctx);
        continue;
      }
    }
    config.fallback?.(node as Leaf, ctx);
  }

  return { outputs, state: ctx.state };
}
