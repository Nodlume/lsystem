export type { DeriveOptions, Env, LSystem, Module, ModulePattern, Production, Word } from './types.js';

export { compileExpr, evalExpr, type CompiledExpr } from './expr.js';

export {
  tokenizeWord,
  parseWord,
  parsePattern,
  compileSuccessor,
  mod,
  wordToString,
  countSymbols,
  type SymbolToken,
} from './word.js';

export { parseLSystem, parseProduction, numberSetting } from './parse.js';

export { derive, derivations, step, matchProductions } from './rewrite.js';

export {
  Turtle,
  interpret,
  DEFAULT_COMMANDS,
  type Bounds,
  type Command,
  type CommandName,
  type Polygon,
  type Segment,
  type TurtleOptions,
  type TurtleResult,
  type TurtleState,
  type Vec3,
} from './turtle.js';

export { createRandom, hashSeed } from './rng.js';
