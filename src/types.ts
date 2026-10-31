/** Variable bindings available to conditions and successor expressions. */
export type Env = Record<string, number>;

/** One letter of an L-system word, optionally carrying numeric parameters (parametric L-systems). */
export interface Module {
  symbol: string;
  params: number[];
}

/** A string of modules. */
export type Word = Module[];

/** A module pattern used in predecessors and contexts: parameters are variable names to bind. */
export interface ModulePattern {
  symbol: string;
  params: string[];
}

/** A rewriting rule. */
export interface Production {
  /** Strict predecessor: symbol and parameter names. The module must have exactly this many parameters. */
  symbol: string;
  params: string[];
  /** Required left context (modules before, nearest last). Patterns without params match any arity. */
  left?: ModulePattern[];
  /** Required right context (modules after). */
  right?: ModulePattern[];
  /** Guard evaluated with the bound parameters. */
  condition?: (env: Env) => boolean;
  /** Builds the replacement word from the bound parameters. */
  successor: (env: Env) => Word;
  /** Relative probability among competing productions of equal specificity. Default 1. */
  weight?: number;
  /** Original rule text, when parsed. */
  source?: string;
}

export interface LSystem {
  axiom: Word;
  productions: Production[];
  /** Symbols skipped when matching context (typically turtle commands like + - F). */
  ignore?: string[];
  /** Key/value directives found in the text definition (angle, iterations, step, …). */
  settings?: Record<string, string>;
}

export interface DeriveOptions {
  /** Seed for stochastic productions. Ignored when `random` is supplied. */
  seed?: number | string;
  /** Custom uniform random source in [0, 1). */
  random?: () => number;
  /** Abort if the word grows beyond this many modules. Default 5_000_000. */
  maxLength?: number;
}
