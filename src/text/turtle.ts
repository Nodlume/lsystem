/**
 * Turtle interpretation for text-notation words: binds single-character symbols to turtle
 * actions and adapts parsed text settings into turtle defaults.
 */
import { interpretTurtle, type Turtle, type TurtleOptions, type TurtleResult } from '../turtle.js';
import { isTextModule, type TextModule, type TextNode } from './word.js';

/** Built-in turtle actions a text symbol can be bound to. Brackets, braces and `%` are structural and need none. */
export type TextCommandName =
  | 'forward'
  | 'move'
  | 'turnLeft'
  | 'turnRight'
  | 'pitchDown'
  | 'pitchUp'
  | 'rollLeft'
  | 'rollRight'
  | 'reverse'
  | 'rollToHorizontal'
  | 'widthDec'
  | 'widthInc'
  | 'colorInc'
  | 'colorDec'
  | 'vertex'
  | 'ignore';

/** A built-in action, or a custom handler receiving the turtle and the module. */
export type TextCommand = TextCommandName | ((turtle: Turtle, module: TextModule) => void);

/**
 * Standard symbol bindings (ABOP conventions). A first parameter, when present, overrides the
 * default distance or angle; for `!` `#` `'` `"` it sets the width or color outright.
 * `|`, `$` and `.` ignore parameters.
 */
export const TEXT_COMMANDS: Readonly<Record<string, TextCommandName>> = Object.freeze({
  F: 'forward',
  G: 'forward',
  f: 'move',
  g: 'move',
  '+': 'turnLeft',
  '-': 'turnRight',
  '&': 'pitchDown',
  '^': 'pitchUp',
  '\\': 'rollLeft',
  '/': 'rollRight',
  '|': 'reverse',
  $: 'rollToHorizontal',
  '!': 'widthDec',
  '#': 'widthInc',
  "'": 'colorInc',
  '"': 'colorDec',
  '.': 'vertex',
});

function run(command: TextCommandName, turtle: Turtle, m: TextModule): void {
  const p = m.params[0];
  const s = turtle.state;
  switch (command) {
    case 'forward':
      turtle.forward(p);
      break;
    case 'move':
      turtle.move(p);
      break;
    case 'turnLeft':
      turtle.turn(p ?? turtle.angle);
      break;
    case 'turnRight':
      turtle.turn(-(p ?? turtle.angle));
      break;
    case 'pitchDown':
      turtle.pitch(p ?? turtle.angle);
      break;
    case 'pitchUp':
      turtle.pitch(-(p ?? turtle.angle));
      break;
    case 'rollLeft':
      turtle.roll(p ?? turtle.angle);
      break;
    case 'rollRight':
      turtle.roll(-(p ?? turtle.angle));
      break;
    case 'reverse':
      turtle.turn(180);
      break;
    case 'rollToHorizontal':
      turtle.rollToHorizontal();
      break;
    case 'widthDec':
      s.width = p ?? s.width * turtle.widthFactor;
      break;
    case 'widthInc':
      s.width = p ?? s.width / turtle.widthFactor;
      break;
    case 'colorInc':
      s.color = p ?? s.color + 1;
      break;
    case 'colorDec':
      s.color = p ?? s.color - 1;
      break;
    case 'vertex':
      turtle.vertex();
      break;
    case 'ignore':
      break;
  }
}

/**
 * Options for `interpretText`: the generic turtle options without `handlers`, `draw` and `move`,
 * plus `commands`. `interpretText` builds `handlers` itself from the symbol bindings.
 */
export interface TextTurtleOptions extends Omit<TurtleOptions<TextNode>, 'handlers' | 'draw' | 'move'> {
  /** Symbol → command, merged over `TEXT_COMMANDS`. Map a symbol to `'ignore'` to silence it. */
  readonly commands?: Readonly<Record<string, TextCommand>> | undefined;
}

/**
 * Interpret a text word with the 2D/3D turtle. Symbols are looked up in `TEXT_COMMANDS`
 * (plus `options.commands`); unbound symbols such as `A` or `X` are skipped.
 * Branches push/pop the turtle state and polygons collect vertices, as in `interpretTurtle`.
 */
export function interpretText(word: readonly TextNode[], options: TextTurtleOptions = {}): TurtleResult {
  const { commands: extra, ...turtleOptions } = options;
  const commands: Record<string, TextCommand> = { ...TEXT_COMMANDS, ...(extra ?? {}) };
  const handlers: Record<string, (turtle: Turtle, module: unknown) => void> = {};
  for (const [symbol, command] of Object.entries(commands)) {
    handlers[symbol] = (turtle, module) => {
      if (!isTextModule(module)) return;
      if (typeof command === 'function') command(turtle, module);
      else run(command, turtle, module);
    };
  }
  return interpretTurtle(word, { ...turtleOptions, handlers } as TurtleOptions<TextNode>);
}

/** Turtle defaults from parsed settings: `angle`, `step`, `width` and `widthfactor` when numeric. */
export function turtleSettings(settings: Readonly<Record<string, string>>): Pick<
  TextTurtleOptions,
  'angle' | 'step' | 'width' | 'widthFactor'
> {
  const num = (key: string): number | undefined => {
    const v = settings[key];
    if (v === undefined) return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const out: { angle?: number; step?: number; width?: number; widthFactor?: number } = {};
  const angle = num('angle');
  const step = num('step');
  const width = num('width');
  const widthFactor = num('widthfactor');
  if (angle !== undefined) out.angle = angle;
  if (step !== undefined) out.step = step;
  if (width !== undefined) out.width = width;
  if (widthFactor !== undefined) out.widthFactor = widthFactor;
  return out;
}
