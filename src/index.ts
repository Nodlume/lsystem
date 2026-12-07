/**
 * Public entry point for the L-system package. Re-exports the supported
 * surface of each source module so consumers import from one path; anything
 * not listed here stays private to its module.
 */

// Word building blocks: primitives, branches, polygons, cuts, and the
// pattern helpers used to match them.
export {
  BRANCH_KIND,
  CUT_KIND,
  Cut,
  PATTERN_SYM,
  POLYGON_KIND,
  PRIMITIVE_SYM,
  any,
  anyOf,
  branch,
  byKind,
  cut,
  deepEqual,
  inBranch,
  isBranch,
  isCut,
  isParametricPrimitive,
  isPattern,
  isPolygon,
  isRecord,
  isStructuralNode,
  matchAxisRightPrefix,
  not,
  polygon,
  primitive,
  primitiveProps,
  toPattern,
  where,
  type AlphabetOfPattern,
  type AlphabetOfTuple,
  type AnyPrimitive,
  type Branch,
  type CutNode,
  type KindedModule,
  type LNode,
  type MatchedOf,
  type MatchedTuple,
  type ModuleOf,
  type ParametricModule,
  type ParametricPrimitive,
  type Pattern,
  type PatternLike,
  type PatternMatchHelpers,
  type PatternMatchResult,
  type PolygonNode,
  type RecursiveBranch,
  type RecursivePolygon,
  type SystemNode,
  type UnitPrimitive,
  type Word,
} from './primitives.js';

// Production definitions: the rule builder and its match/context types.
export {
  RuleBuilder,
  matchAxisLeft,
  on,
  rule,
  type BoundProductionMatch,
  type MatchExecutionEnv,
  type ParentAxisLink,
  type Production,
  type RuleContext,
  type SimpleRuleOptions,
  type StochasticChoice,
} from './rules.js';

// System definition and rewriting: defineSystem, single steps, multi-step
// derivation, homomorphisms, decomposition, and pruning.
export {
  decompose,
  defineSystem,
  derivations,
  derive,
  homomorphism,
  matchProductions,
  prune,
  step,
  type AllNodes,
  type CompiledRuleTable,
  type ConflictResolution,
  type DeriveOptions,
  type ExtractLeaf,
  type HasBranchIn,
  type HasCutIn,
  type HasPolygonIn,
  type HomomorphismOptions,
  type LSystem,
  type NormalizeNode,
  type RuleEntry,
  type StepOptions,
  type SystemConfig,
} from './system.js';

// Generic word inspection: walking, flattening, formatting, metrics, and
// stateful interpretation not tied to a turtle.
export {
  countByKind,
  flattenWord,
  formatWord,
  interpretState,
  measureWord,
  walkWord,
  type FormatWordOptions,
  type KindHandlerMap,
  type StateHandler,
  type StateInterpreterConfig,
  type StateInterpreterContext,
  type StateInterpreterResult,
  type WordMetrics,
  type WordVisitor,
} from './interpret.js';

// Turtle graphics: the turtle command modules, their interpreter, and SVG
// rendering of the result.
export {
  Forward,
  IncColor,
  Move,
  Pitch,
  PitchDown,
  PitchUp,
  Reverse,
  Roll,
  RollLeft,
  RollRight,
  RollToHorizontal,
  ScaleWidth,
  SetColor,
  SetWidth,
  TURTLE_IGNORE,
  TurnLeft,
  TurnRight,
  Turtle,
  Vertex,
  Yaw,
  interpretTurtle,
  toSvg,
  turtlePrimitives,
  type Bounds,
  type Polygon,
  type Segment,
  type SvgRenderOptions,
  type TropismConfig,
  type TurtleHandler,
  type TurtleHandlerMap,
  type TurtleModule,
  type TurtleOptions,
  type TurtleResult,
  type TurtleState,
  type Vec3,
} from './turtle.js';

// Seedable randomness for stochastic rules.
export {
  createRandom,
  hashSeed,
  randomBetween,
  type RandomSource,
} from './rng.js';
