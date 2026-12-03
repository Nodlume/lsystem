# @quokkaquery/lsystem

> Built and maintained by [QuokkaQuery](https://quokkaquery.com). Source on [GitHub](https://github.com/Nodlume/lsystem).

A zero-dependency, generic, strongly typed L-system library for TypeScript built around **composable custom primitives** instead of string/expression text parsing.

Traditional L-system libraries parse single-character ASCII strings (`"A(s, w) : s > 1.5 -> !(w) F(s) [ +(22) A(...) ]"`), forcing untyped positional `number[]` parameters, custom string expression evaluators, fragile unmatched `'['` / `']'` tokens, and coupling the rewriting engine to turtle graphics.

`@quokkaquery/lsystem` models L-systems directly as typed TypeScript values and structural containers:

- **Custom Primitives (`primitive`, `primitiveProps`)** — Define unit symbols (`primitive('X')`) and typed parametric modules (`primitive('Apex', (s: number, w: number) => ({ s, w }))`) that emit pure JSON-serializable `{ kind, ... }` objects with built-in `.is(...)` type guards.
- **Balanced Structural Containers (`branch`, `polygon`, `Cut`)** — Branches and polygons are structural AST containers (`branch(...)`, `polygon(...)`) rather than unmatched `'['`/`']'`/`'{'`/`'}'` tokens, making unbalanced brackets impossible by construction.
- **Exact Closed Union Inference** — `defineSystem(...)` infers the exact closed module union across `axiom`, `rules`, and `decomposition`. Non-branching grammars never pollute their output union with `Branch` or `PolygonNode`.
- **Fluent Context-Sensitive & Stochastic Rules (`rule`, `on`)** — Full ABOP §1.8 bracketed left/right context matching (including lateral basipetal signals via `inBranch(...)`, `where(...)`, `anyOf(...)`, `not(...)`, `any()`, `ignore`, and `consider`) with exact TypeScript tuple inference on `.left(...)` and `.right(...)`.
- **`lpfg`-Style Decomposition & Homomorphism (`decompose`, `homomorphism`)** — Keep domain grammars (`Internode`, `Apex`, `Room`, `Chord`) completely separate from visual/audio projection rules.
- **Domain-Agnostic & Graphical Interpreters (`interpretState`, `interpretTurtle`, `toSvg`)** — Interpret words into polyphonic MIDI, dungeon layouts, or scene graphs with automatic branch state stacking (`interpretState`), or into 2D/3D segments, leaf polygons, tropism curves, and standalone SVG (`interpretTurtle` + `toSvg`).

## Install

```bash
npm install @quokkaquery/lsystem
```

## Quick Start

### 1. Parametric Botanical Tree (Zero Text Parsing)

```ts
import {
  Forward,
  SetWidth,
  Yaw,
  branch,
  defineSystem,
  derive,
  interpretTurtle,
  primitive,
  rule,
  toSvg,
} from '@quokkaquery/lsystem';

const Apex = primitive('Apex', (length: number, width: number) => ({ length, width }));

const tree = defineSystem({
  axiom: [Apex(60, 4)],
  rules: [
    rule(
      Apex,
      ({ length, width }) => [
        SetWidth(width),
        Forward(length),
        branch(Yaw(22), Apex(length * 0.74, width * 0.72)),
        branch(Yaw(-30), Apex(length * 0.68, width * 0.68)),
      ],
      { when: ({ length }) => length > 2 },
    ),
  ],
});

const word = derive(tree, 9);
const geometry = interpretTurtle(word);
const svg = toSvg(geometry, { width: 640, height: 640 });
```

### 2. Bracketed Context-Sensitive & Basipetal Signals

```ts
import {
  Forward,
  TURTLE_IGNORE,
  TurnLeft,
  branch,
  defineSystem,
  derive,
  inBranch,
  on,
  primitive,
} from '@quokkaquery/lsystem';

const Internode = primitive('Internode', (id: number, hormone: number) => ({ id, hormone }));
const Signal = primitive('Signal', (strength: number) => ({ strength }));

const signaling = defineSystem({
  axiom: [Internode(1, 0), TurnLeft(25), branch(Signal(0.8))],
  ignore: TURTLE_IGNORE,
  rules: [
    on(Internode)
      .right(inBranch(Signal))
      .to((node, { right: [[sig]] }) => [Internode(node.id, node.hormone + sig.strength)]),
  ],
});

const next = derive(signaling, 1);
```

### 3. Generic Non-Graphical Domain: Polyphonic Music Grammar

```ts
import { branch, defineSystem, derive, interpretState, primitive, rule } from '@quokkaquery/lsystem';

const Note = primitive('Note');
const Transpose = primitive('Transpose', (semitones: number) => ({ semitones }));
const Faster = primitive('Faster', (factor: number) => ({ factor }));

interface MidiNote {
  readonly time: number;
  readonly pitch: number;
  readonly duration: number;
}

const motif = defineSystem({
  axiom: [Note],
  rules: [
    rule(Note, () => [
      Note,
      branch(Transpose(4), Faster(2), Note, Transpose(3), Note),
      Transpose(7),
      Note,
    ]),
  ],
});

const { outputs } = interpretState(derive(motif, 2), {
  initialState: { time: 0, pitch: 60, duration: 0.5 },
  outputs: [] as MidiNote[],
  handlers: {
    Note: (_m, { state, emit }) => {
      emit({ time: state.time, pitch: state.pitch, duration: state.duration });
      state.time += state.duration;
    },
    Transpose: ({ semitones }, { state }) => {
      state.pitch += semitones;
    },
    Faster: ({ factor }, { state }) => {
      state.duration /= factor;
    },
  },
});
```

### 4. Separation of Domain Model & Visual Homomorphism

```ts
import {
  Forward,
  SetWidth,
  Yaw,
  branch,
  defineSystem,
  derive,
  homomorphism,
  interpretTurtle,
   on,
  primitive,
  rule,
} from '@quokkaquery/lsystem';

const Stem = primitive('Stem', (len: number, radius: number) => ({ len, radius }));
const Bud = primitive('Bud', (energy: number) => ({ energy }));

const plantModel = defineSystem({
  axiom: [Bud(10)],
  rules: [
    on(Bud)
      .when(({ energy }) => energy > 2)
      .to(({ energy }) => [
        Stem(energy * 4, energy * 0.3),
        branch(Yaw(28), Bud(energy * 0.7)),
        branch(Yaw(-24), Bud(energy * 0.65)),
      ]),
  ],
});

const visualWord = homomorphism(derive(plantModel, 6), [
  rule(Stem, ({ len, radius }) => [SetWidth(radius * 2), Forward(len)]),
  on(Bud).erase(),
]);

const geometry = interpretTurtle(visualWord);
```

### 5. Classic Text Grammars

Grammars written in the notation of *The Algorithmic Beauty of Plants* can be loaded from text through the `@quokkaquery/lsystem/text` entry point. They run on the same engine, so everything above (context matching, `Cut`, `derivations`, `toSvg`) applies to them, and code-defined rules can be mixed in.

```ts
import { derive, toSvg } from '@quokkaquery/lsystem';
import { formatTextWord, interpretText, numberSetting, parseLSystem, turtleSettings } from '@quokkaquery/lsystem/text';

const plant = parseLSystem(`
  // ABOP fig. 1.24d
  axiom: X
  angle: 20
  iterations: 7
  X -> F[+X]F[-X]+X
  F -> FF
`);

const word = derive(plant.system, numberSetting(plant, 'iterations', 5));
const svg = toSvg(interpretText(word, turtleSettings(plant.settings)));
formatTextWord(derive(plant.system, 1)); // 'F[+X]F[-X]+X'
```

Rules take the form `[left <] pred [> right] [: condition] -> successor [: weight]`, with parametric modules such as `A(x,y)`, arithmetic and boolean expressions, `ignore:` and `consider:` lines, and `%` for cutting a branch. See [`API.md`](./API.md#text-grammars-quokkaquerylsystemtext).

## Documentation

- [`API.md`](./API.md) — Compact type signatures and behavioral summary.

## License

MIT © [QuokkaQuery](https://quokkaquery.com)

---

Part of the open-source tooling behind [QuokkaQuery](https://quokkaquery.com).
