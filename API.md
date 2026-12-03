# @quokkaquery/lsystem — API Reference

Zero-dependency generic L-system engine for TypeScript built around typed custom primitives, structural `branch(...)` / `polygon(...)` containers, fluent context-sensitive rules, `lpfg` decomposition/homomorphism, and generic + 3D/2D turtle interpreters.

```ts
import {
  primitive, primitiveProps, branch, polygon, Cut, cut,
  where, anyOf, not, any, byKind, inBranch,
  rule, on,
  defineSystem, step, derive, derivations, matchProductions, prune, decompose, homomorphism,
  interpretState, walkWord, flattenWord, countByKind, measureWord, formatWord,
  Turtle, interpretTurtle, toSvg, turtlePrimitives, TURTLE_IGNORE,
  Forward, Move, TurnLeft, TurnRight, Yaw, PitchDown, PitchUp, Pitch,
  RollLeft, RollRight, Roll, Reverse, RollToHorizontal,
  SetWidth, ScaleWidth, SetColor, IncColor, Vertex,
  createRandom, hashSeed, randomBetween,
} from '@quokkaquery/lsystem';
```

## Primitives & Structural Containers (`primitives.ts`)

```ts
type UnitPrimitive<K extends string = string> = Readonly<{ kind: K }>;
type ParametricModule<K extends string, Props extends object> = Readonly<Omit<Props, 'kind'> & { kind: K }>;

interface ParametricPrimitive<K extends string, Args extends unknown[], Props extends object> {
  (...args: Args): ParametricModule<K, Props>;
  readonly kind: K;
  is(value: unknown): value is ParametricModule<K, Props>;
}

type ModuleOf<P> = /* extracts concrete module union from primitive definitions */;

function primitive<K extends string>(kind: K): UnitPrimitive<K>;
function primitive<K extends string, Args extends unknown[], Props extends object>(
  kind: K,
  create: (...args: Args) => Props,
): ParametricPrimitive<K, Args, Props>;

function primitiveProps<Props extends object>(): <K extends string>(
  kind: K,
) => ParametricPrimitive<K, [props: Props], Props>;

interface Branch<N = unknown>      { readonly kind: '$branch';  readonly children: readonly N[] }
interface PolygonNode<N = unknown> { readonly kind: '$polygon'; readonly children: readonly N[] }
interface CutNode                  { readonly kind: '$cut' }

function branch<const Items extends readonly unknown[]>(...children: Items): Branch<Items[number]>;
function polygon<const Items extends readonly unknown[]>(...children: Items): PolygonNode<Items[number]>;
const Cut: CutNode;
function cut(): CutNode;

function isBranch<N = unknown>(node: unknown): node is Branch<N>;
function isPolygon<N = unknown>(node: unknown): node is PolygonNode<N>;
function isCut(node: unknown): node is CutNode;
function isStructuralNode(node: unknown): node is Branch | PolygonNode | CutNode;
```

## Pattern Combinators (`primitives.ts`)

Patterns are accepted in `rule(target, ...)`, `on(target)`, `.left(...)`, `.right(...)`, `ignore`, and `consider`:

- **Unit primitive** (`A`): matches `{ kind: 'A' }`.
- **Parametric primitive** (`Apex`): matches any `{ kind: 'Apex', ... }` regardless of field values.
- **Value exemplar** (`Bit(1)` or `{ type: 'wall' }` or `42`): matches non-structural modules deeply equal (`-0 === +0`, `NaN === NaN`) to the exemplar.
- **Predicate / type guard** (`(m: M) => boolean` or `(m: M): m is Sub => ...`): matches arbitrary user types.

```ts
function where<P, Sub extends MatchedOf<P>>(base: P, guard: (v: MatchedOf<P>) => v is Sub): Pattern<Sub, AlphabetOfPattern<P>>;
function where<P>(base: P, guard: (v: MatchedOf<P>) => boolean): Pattern<MatchedOf<P>, AlphabetOfPattern<P>>;
function anyOf<const Ps extends readonly [unknown, ...unknown[]]>(...patterns: Ps): Pattern<MatchedOf<Ps[number]>, AlphabetOfTuple<Ps>>;
function not<M = unknown, P = unknown>(excluded: P): Pattern<M, never>;
function any<M = unknown>(): Pattern<M, never>;
function byKind<K extends string, M extends KindedModule<K> = KindedModule<K>>(kind: K): Pattern<M, M>;
function inBranch<const Ps extends readonly [unknown, ...unknown[]]>(...patterns: Ps): Pattern<MatchedTuple<Ps>, AlphabetOfTuple<Ps>>;
```

## Rules (`rules.ts`)

```ts
interface RuleContext<Left extends readonly unknown[] = readonly [], Right extends readonly unknown[] = readonly [], Params = unknown> {
  readonly left: Left;
  readonly right: Right;
  readonly step: number;       // 0-based generation index
  readonly index: number;      // 0-based index on enclosing axis
  readonly depth: number;      // branch nesting depth (0 at root)
  readonly random: () => number;
  readonly params: Params;
}

function rule<Target, Out, Params = unknown>(
  target: Target,
  successor: (pred: MatchedOf<Target>, ctx: RuleContext<readonly [], readonly [], Params>) => readonly Out[],
  options?: { when?: (pred: MatchedOf<Target>, ctx: RuleContext<readonly [], readonly [], Params>) => boolean; weight?: number; priority?: number; label?: string },
): Production<AlphabetOfPattern<Target> | Out, Params>;

function on<Target>(target: Target): RuleBuilder<MatchedOf<Target>, AlphabetOfPattern<Target>>;
// RuleBuilder methods (immutable):
//   .withParams<Params>()
//   .left(...patterns)           // must precede .when(...)
//   .right(...patterns)          // must precede .when(...)
//   .when((pred, ctx) => bool)   // multiple .when() calls AND together
//   .weight(number)              // finite >= 0 (default 1; weight 0 never fires)
//   .priority(number)            // finite (default 0)
//   .label(string)
//   .to((pred, ctx) => readonly Out[])
//   .erase()                     // shorthand for .to(() => [])
//   .stochastic([[weight, (pred, ctx) => readonly Out[]], ...])
```

## System, Derivation, Decomposition & Homomorphism (`system.ts`)

```ts
type ConflictResolution = 'specificity' | 'first';

interface SystemConfig<Ax, Entries, DecompEntries> {
  readonly axiom: readonly Ax[];
  readonly rules: Entries;                       // accepts Production or Production[] from .stochastic()
  readonly decomposition?: DecompEntries;        // iterative within-step expansion
  readonly maxDecompositionDepth?: number;       // default 16
  readonly ignore?: readonly unknown[];          // context blacklist
  readonly consider?: readonly unknown[];        // context whitelist (#consider in lpfg)
  readonly resolution?: ConflictResolution;      // default 'specificity' (priority > context len > guard)
}

function defineSystem<Ax, const Entries, const DecompEntries>(config: SystemConfig<Ax, Entries, DecompEntries>): LSystem<Node, Params>;
function step<Node, Params>(word: readonly Node[], system: LSystem<Node, Params>, options?: StepOptions<Params>): readonly Node[];
function derive<Node, Params>(system: LSystem<Node, Params>, iterations: number, options?: DeriveOptions<Params>): readonly Node[];
function* derivations<Node, Params>(system: LSystem<Node, Params>, iterations: number, options?: DeriveOptions<Params>): Generator<readonly Node[], void, void>;
function matchProductions<Node, Params>(word: readonly Node[], indexOrPath: number | readonly number[], system: LSystem<Node, Params>, options?: StepOptions<Params>): readonly BoundProductionMatch[];
function prune<Node>(word: readonly Node[]): readonly Exclude<Node, CutNode>[];
function decompose<In, const Entries>(word: readonly In[], rules: Entries, options?): readonly OutNode[];
function homomorphism<In, const Entries>(word: readonly In[], rules: Entries, options?: HomomorphismOptions): readonly OutNode[];
```

## Generic Interpreter & Word Utilities (`interpret.ts`)

```ts
function interpretState<Node, State, Out = unknown, Leaf = ExtractLeaf<Node>>(
  word: readonly Node[],
  config: {
    initialState: State;
    outputs?: readonly Out[];
    cloneState?: (state: State) => State;
    handlers: KindHandlerMap<Leaf, State, Out>;
    fallback?: StateHandler<NoInfer<Leaf>, State, Out>;
    onBranchEnter?: (ctx) => void; onBranchExit?: (ctx) => void;
    onPolygonEnter?: (ctx) => void; onPolygonExit?: (ctx) => void;
  },
): { readonly outputs: Out[]; readonly state: State };

function walkWord<Node>(word: readonly Node[], visitor: WordVisitor<ExtractLeaf<Node>>): void;
function flattenWord<Node>(word: readonly Node[]): ExtractLeaf<Node>[];
function countByKind(word: readonly unknown[]): Record<string, number>;
function measureWord(word: readonly unknown[]): { modules: number; branches: number; polygons: number; cuts: number; maxDepth: number };
function formatWord<Node>(word: readonly Node[], options?: { separator?: string; formatModule?: (m: ExtractLeaf<Node>) => string }): string;
```

## 3D / 2D Turtle & SVG (`turtle.ts`)

Built-in primitives: `Forward(distance?)`, `Move(distance?)`, `TurnLeft(angle?)`, `TurnRight(angle?)`, `Yaw(angle)`, `PitchDown(angle?)`, `PitchUp(angle?)`, `Pitch(angle)`, `RollLeft(angle?)`, `RollRight(angle?)`, `Roll(angle)`, `Reverse`, `RollToHorizontal`, `SetWidth(width)`, `ScaleWidth(factor?)`, `SetColor(color)`, `IncColor(delta?)`, `Vertex`, plus `TURTLE_IGNORE`.

```ts
function interpretTurtle<Node, Leaf = ExtractLeaf<Node>>(word: readonly Node[], options?: TurtleOptions<Leaf>): TurtleResult;
function toSvg(result: TurtleResult, options?: SvgRenderOptions): string;
class Turtle {
  constructor(options?: TurtleOptions);
  readonly segments: Segment[];
  readonly polygons: Polygon[];
  readonly bounds: Bounds | null;
  state: TurtleState;
  forward(d?: number): void; move(d?: number): void;
  turn(deg?: number): void; pitch(deg?: number): void; roll(deg?: number): void; rollToHorizontal(): void;
  push(): void; pop(): void;
  polygonBegin(): void; polygonEnd(): void; vertex(): void;
}
```

## Text Grammars (`@quokkaquery/lsystem/text`)

A separate entry point that reads classic text L-systems (ABOP notation) into the core engine. Parsed words are plain `{ kind, params }` modules inside real `branch`/`polygon` nodes, so `step`, `derive`, `matchProductions`, `interpretState`, `toSvg` and code-defined rules all work on them.

```ts
import { parseLSystem, interpretText, turtleSettings } from '@quokkaquery/lsystem/text';

interface TextModule { readonly kind: string; readonly params: readonly number[] }   // kind = one character
type TextNode = TextModule | Branch<TextNode> | PolygonNode<TextNode> | CutNode;

// Grammar files: one statement per line, whole-line `//` comments.
//   axiom: <word>          ignore: <symbols>          consider: <symbols>
//   <key>: <value>         → settings (keys lower-cased)
//   [left <] pred [> right] [: condition] -> successor [: weight]
// In words: [ ] → branch(...), { } → polygon(...), % → Cut. Right context may use [ ] (→ inBranch).
// Predecessor arity is strict; a context module without parameters matches any arity.
// Rank: context (2 per side) + condition (1) is the rule's `priority`; equal-rank matches compete by weight.
interface TextLSystem {
  readonly system: LSystem<TextNode>; readonly axiom: readonly TextNode[];
  readonly rules: readonly Production<TextNode, unknown>[];
  readonly ignore: readonly string[]; readonly consider: readonly string[];
  readonly settings: Readonly<Record<string, string>>;
}
function parseLSystem(text: string, options?: { resolution?: ConflictResolution }): TextLSystem;  // SyntaxError "line N: …"
function parseTextRule(line: string): Production<TextNode, unknown>;
function numberSetting(parsed: { settings }, key: string, fallback: number): number;

function tokenizeWord(text: string): { symbol: string; args: string[] }[];
function parseTextWord(text: string, env?: Env): TextNode[];        // params = constant expressions
function compileTextWord(text: string): (env: Env) => TextNode[];
function formatTextWord(word: readonly unknown[]): string;          // F(10)+[A(1,2.5)]{.F.}%
function textModule(kind: string, ...params: number[]): TextModule;
function isTextModule(node: unknown): node is TextModule;

type Env = Readonly<Record<string, number>>;
function compileExpr(src: string): (env: Env) => number;  // + - * / % ^, < <= > >= == != =, && || !, PI E,
function evalExpr(src: string, env?: Env): number;        // sin cos tan asin acos atan atan2 sqrt abs min max pow exp log floor ceil round sign hypot rad deg

// Turtle: F G draw, f g move, + - turn, & ^ pitch, \ / roll, | reverse, $ roll to horizontal,
// ! # width down/up, ' " color up/down, . vertex. A first parameter overrides the default
// distance/angle, or sets width/color outright. Unbound symbols are skipped.
const TEXT_COMMANDS: Readonly<Record<string, TextCommandName>>;
type TextCommand = TextCommandName | ((turtle: Turtle, module: TextModule) => void);
function interpretText(word: readonly TextNode[], options?: TurtleOptions & { commands?: Record<string, TextCommand> }): TurtleResult;
function turtleSettings(settings: Record<string, string>): { angle?; step?; width?; widthFactor? };  // from numeric settings
```
