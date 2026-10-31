# @quokkaquery/lsystem — API

Compact signatures. Import from `@quokkaquery/lsystem`.

## Types

```ts
type Env = Record<string, number>
interface Module { symbol: string; params: number[] }
type Word = Module[]
interface ModulePattern { symbol: string; params: string[] }          // variable names
interface Production {
  symbol: string; params: string[]                                    // strict arity
  left?: ModulePattern[]; right?: ModulePattern[]
  condition?(env: Env): boolean; successor(env: Env): Word; weight?: number; source?: string
}
interface LSystem { axiom: Word; productions: Production[]; ignore?: string[]; settings?: Record<string, string> }
interface DeriveOptions { seed?: number | string; random?(): number; maxLength?: number /* 5e6 */ }
```

## Parsing

```ts
function parseLSystem(text: string): LSystem           // axiom:, ignore:, key: value, rules; throws SyntaxError "line N: …"
function parseProduction(line: string): Production     // [left <] pred [> right] [: cond] -> succ [: weight]
function numberSetting(system: LSystem, key: string, fallback: number): number
function tokenizeWord(text): { symbol: string; args: string[] }[]
function parseWord(text, env?: Env): Word              // params = constant expressions
function parsePattern(text): ModulePattern[]
function compileSuccessor(text): (env: Env) => Word
function wordToString(word): string; function countSymbols(word): Record<string, number>; function mod(symbol, ...params): Module
```

## Expressions

```ts
type CompiledExpr = (env: Env) => number
function compileExpr(src: string): CompiledExpr        // + - * / % ^, < <= > >= == !=, && || !, PI E, Math fns, rad(), deg()
function evalExpr(src: string, env?: Env): number
```

## Rewriting

```ts
function step(word, system, random?: () => number, maxLength?): Word
function derive(system, iterations, options?: DeriveOptions): Word
function* derivations(system, iterations, options?): Generator<Word>   // yields axiom first
function matchProductions(word, i, system, ignore?: Set<string>): { production; env }[]  // most specific tier only
```

## Turtle

```ts
interface Vec3 { x; y; z }
interface Segment { from: Vec3; to: Vec3; width: number; color: number; depth: number }
interface Polygon { points: Vec3[]; color: number; depth: number }
interface Bounds { min: Vec3; max: Vec3 }
type CommandName = 'forward' | 'move' | 'turnLeft' | 'turnRight' | 'pitchDown' | 'pitchUp' | 'rollLeft' | 'rollRight'
  | 'reverse' | 'push' | 'pop' | 'widthDec' | 'widthInc' | 'colorInc' | 'colorDec' | 'polygonBegin' | 'polygonEnd' | 'vertex' | 'ignore'
type Command = CommandName | ((turtle: Turtle, module: Module) => void)
interface TurtleOptions { angle?: 90; step?: 10; width?: 1; widthFactor?: 0.8; commands?: Record<string, Command>; position?; heading?: +Y; up?: +Z }
const DEFAULT_COMMANDS: Record<string, CommandName>      // F G f g + - & ^ \ / | [ ] ! # ' " { } .
class Turtle {
  constructor(options?); state: TurtleState; segments; polygons; get bounds(): Bounds | null
  forward(d?); move(d?); turn(deg?); pitch(deg?); roll(deg?); push(); pop(); polygonBegin(); polygonEnd(); vertex(); exec(command, module)
}
function interpret(word, options?): { segments; polygons; bounds: Bounds | null; state: TurtleState }
```

## RNG

```ts
function createRandom(seed?: number | string): () => number   // mulberry32
function hashSeed(seed): number
```
