# @quokkaquery/lsystem

> Built and maintained by [QuokkaQuery](https://quokkaquery.com). Source on [GitHub](https://github.com/Nodlume/lsystem).

Generic **L-system** library in TypeScript: parametric, stochastic and context-sensitive
rewriting, a compact text grammar with an expression evaluator, and a 2D/3D turtle
interpreter that produces plain geometry (segments and polygons) for any renderer.

## Install

```bash
npm install @quokkaquery/lsystem
```

ESM and CommonJS builds with type declarations. No runtime dependencies.

## Quick start

```ts
import { parseLSystem, derive, interpret, numberSetting } from '@quokkaquery/lsystem';

const sys = parseLSystem(`
  axiom: X
  angle: 25
  iterations: 6
  X -> F+[[X]-X]-F[-FX]+X
  F -> FF
`);

const word = derive(sys, numberSetting(sys, 'iterations', 5));
const { segments, polygons, bounds } = interpret(word, { angle: numberSetting(sys, 'angle', 90), step: 5 });

for (const s of segments) ctx.lineTo(s.to.x, -s.to.y); // y is "up" in turtle space
```

## Text grammar

One statement per line. Lines starting with `//` are comments (trailing comments are not
supported because `/` is the turtle roll symbol):

| Line | Meaning |
|---|---|
| `axiom: F--F--F` | Start word (parameters allowed: `A(10, 1.5)`, constant expressions ok) |
| `ignore: +-F` | Symbols skipped while matching context |
| `angle: 60`, `step: 5`, anything else `key: value` | Stored in `system.settings`; read with `numberSetting()` |
| `F -> F+F--F+F` | Production |
| `A(s, w) : s > 1 -> !(w) F(s) [ +(25) A(s*0.7, w*0.8) ]` | Parametric: parameter names bind, `:` guards, successor params are expressions |
| `F -> F[+F]F : 0.33` | Stochastic: trailing `: weight` (default 1) |
| `0 < 1 > 1 -> 0` | Context-sensitive: `left < pred > right`; patterns may bind params too |

Expressions support `+ - * / % ^`, comparisons, `&& || !`, `PI`, `E`, and `sin cos tan sqrt abs
min max pow exp log floor ceil round rad deg …`.

Rule selection: for each module, only the most specific tier of matching productions is
considered (context > condition > plain). Within the tier a weighted random choice is made,
so a single matching rule is deterministic. Predecessor arity is strict: `F` does not match `F(1)`.
Context patterns without parameters match any arity. Left context skips closed sibling branches
(`[...]`) and `[`; right context skips branches and stops at `]`.

## Programmatic API

```ts
import { derivations, step, parseWord, wordToString, compileSuccessor } from '@quokkaquery/lsystem';

for (const w of derivations(sys, 4, { seed: 'abc' })) console.log(wordToString(w));

const sys2: LSystem = {
  axiom: parseWord('A(3)'),
  productions: [{
    symbol: 'A', params: ['n'],
    condition: ({ n }) => n > 0,
    successor: compileSuccessor('F(n) A(n-1)'),   // or (env) => [{ symbol: 'F', params: [env.n] }, …]
  }],
};
```

## Turtle

`interpret(word, options)` runs a 3D turtle (heading +Y, up +Z) over the word and returns
`{ segments, polygons, bounds, state }`. Default symbol bindings follow *The Algorithmic Beauty of Plants*:

| Symbols | Command | Parameter |
|---|---|---|
| `F` `G` / `f` `g` | forward draw / move | distance (default `step`) |
| `+` `-` | yaw left / right | degrees (default `angle`) |
| `&` `^` | pitch down / up | degrees |
| `\` `/` | roll left / right | degrees |
| `\|` | turn around | |
| `[` `]` | push / pop state (depth +1) | |
| `!` `#` | width × / ÷ `widthFactor` | set width |
| `'` `"` | color index + / − 1 | set index |
| `{` `}` `.` | polygon begin / end / vertex | |

Override or extend with `commands: { A: 'forward', L: (turtle, module) => … , X: 'ignore' }`.
Segments carry `width`, `color` and bracket `depth` so renderers can style by any of them.

## Behaviour and gotchas

- **Arity is strict for predecessors**: `F -> FF` does not rewrite `F(10)`; write `F(x) -> F(x)F(x)`.
- **Most-specific tier wins**: a context-sensitive rule beats a plain rule for the same symbol, and
  weights only compete within a tier. A plain `F -> …` is a fallback, not a 50/50 competitor.
- **`:` is overloaded**: before `->` it starts a condition, after the successor it is a weight. The
  successor itself cannot contain `:`, and `<` / `>` cannot be used as letters.
- **Comments are whole lines only.** A trailing `// note` after a rule parses as roll symbols.
- **Digits are symbols** (`F1F1`), so `1 -> 0` is a valid rule. Parameters always need parentheses.
- **Stochastic runs are deterministic per `seed`** (default 0). Pass a new seed to vary.
- **Growth is exponential**: `derive` throws `RangeError` past `maxLength` (default 5M modules).
- **Turtle heading is +Y, up is +Z**; canvases must flip y. `+` turns left, `&` pitches down.
- **`!` without a parameter multiplies width by `widthFactor`** (0.8); `!(w)` sets it absolutely.
- **Polygons**: `{` records the current position, every `F` / `f` / `.` inside appends a vertex, `}`
  closes. Polygons with fewer than 3 points are dropped.
- Unknown symbols are ignored by the turtle; map extra letters with `commands: { A: 'forward' }`.

## Patterns

- **Growth animation**: draw `segments.slice(0, n)` with increasing `n`, or iterate `derivations()` and
  re-interpret each word.
- **3D**: use `& ^ \ /`, then project `{x, y, z}` yourself (a yaw/pitch rotation followed by an
  orthographic drop of z is enough for previews).
- **Custom leaf symbol**:
  `commands: { L: (t) => { t.polygonBegin(); t.forward(2); t.turn(120); t.forward(2); t.polygonEnd(); } }`.

## API

See [API.md](./API.md) for the full type surface.

## License

MIT © [QuokkaQuery](https://quokkaquery.com)

---

Part of the open-source tooling behind [QuokkaQuery](https://quokkaquery.com).
