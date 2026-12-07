/**
 * Barrel for the text-notation layer of the L-system library. It re-exports
 * four submodules: expression compiling and evaluation (`expr`), word
 * tokenizing, parsing and formatting (`word`), parsing of whole L-system
 * definitions and rules (`parse`), and turtle interpretation of text words
 * (`turtle`). This file defines nothing itself; each symbol is documented
 * where it is declared.
 */
export { compileExpr, evalExpr, type CompiledExpr, type Env } from './expr.js';

export {
  compileTextWord,
  formatTextWord,
  isTextModule,
  parseTextWord,
  textModule,
  tokenizeWord,
  type SymbolToken,
  type TextModule,
  type TextNode,
} from './word.js';

export {
  numberSetting,
  parseLSystem,
  parseTextRule,
  type ParseLSystemOptions,
  type TextLSystem,
} from './parse.js';

export {
  TEXT_COMMANDS,
  interpretText,
  turtleSettings,
  type TextCommand,
  type TextCommandName,
  type TextTurtleOptions,
} from './turtle.js';
