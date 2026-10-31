import type { Module, Word } from './types.js';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Segment {
  from: Vec3;
  to: Vec3;
  width: number;
  /** Color index (incremented by `'`). */
  color: number;
  /** Bracket nesting depth where the segment was drawn. */
  depth: number;
}

export interface Polygon {
  points: Vec3[];
  color: number;
  depth: number;
}

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

export interface TurtleState {
  position: Vec3;
  heading: Vec3;
  left: Vec3;
  up: Vec3;
  width: number;
  color: number;
  depth: number;
}

export type CommandName =
  | 'forward'
  | 'move'
  | 'turnLeft'
  | 'turnRight'
  | 'pitchDown'
  | 'pitchUp'
  | 'rollLeft'
  | 'rollRight'
  | 'reverse'
  | 'push'
  | 'pop'
  | 'widthDec'
  | 'widthInc'
  | 'colorInc'
  | 'colorDec'
  | 'polygonBegin'
  | 'polygonEnd'
  | 'vertex'
  | 'ignore';

/** Either a built-in command name or a custom handler. */
export type Command = CommandName | ((turtle: Turtle, module: Module) => void);

export interface TurtleOptions {
  /** Default turn angle in degrees. Default 90. */
  angle?: number;
  /** Default forward distance. Default 10. */
  step?: number;
  /** Initial line width. Default 1. */
  width?: number;
  /** Multiplier applied by `!` (widthDec) and divided by `#` (widthInc) when no parameter is given. Default 0.8. */
  widthFactor?: number;
  /** Symbol → command map, merged over `DEFAULT_COMMANDS`. Map a symbol to `'ignore'` to silence it. */
  commands?: Record<string, Command>;
  /** Start position. Default origin. */
  position?: Vec3;
  /** Initial heading. Default +Y (up on screen with y-up math coordinates). */
  heading?: Vec3;
  /** Initial up vector. Default +Z (out of the screen). */
  up?: Vec3;
}

export interface TurtleResult {
  segments: Segment[];
  polygons: Polygon[];
  /** Bounding box of everything drawn, or null if nothing was drawn. */
  bounds: Bounds | null;
  state: TurtleState;
}

/** Standard symbol bindings (ABOP conventions). */
export const DEFAULT_COMMANDS: Record<string, CommandName> = {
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
  '[': 'push',
  ']': 'pop',
  '!': 'widthDec',
  '#': 'widthInc',
  "'": 'colorInc',
  '"': 'colorDec',
  '{': 'polygonBegin',
  '}': 'polygonEnd',
  '.': 'vertex',
};

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const clone = (a: Vec3): Vec3 => ({ x: a.x, y: a.y, z: a.z });
const cross = (a: Vec3, b: Vec3): Vec3 => v(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
function normalize(a: Vec3): Vec3 {
  const l = Math.hypot(a.x, a.y, a.z) || 1;
  return v(a.x / l, a.y / l, a.z / l);
}
/** Rodrigues rotation of `vec` about unit `axis` by `rad`. */
function rotate(vec: Vec3, axis: Vec3, rad: number): Vec3 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const k = cross(axis, vec);
  const d = dot(axis, vec) * (1 - c);
  return v(vec.x * c + k.x * s + axis.x * d, vec.y * c + k.y * s + axis.y * d, vec.z * c + k.z * s + axis.z * d);
}

/** A 3D turtle (works as a 2D turtle when only yaw commands are used; z stays 0). */
export class Turtle {
  readonly segments: Segment[] = [];
  readonly polygons: Polygon[] = [];
  state: TurtleState;
  readonly angle: number;
  readonly step: number;
  readonly widthFactor: number;
  private readonly stack: TurtleState[] = [];
  private readonly polygonStack: Polygon[] = [];
  private min: Vec3 | null = null;
  private max: Vec3 | null = null;

  constructor(options: TurtleOptions = {}) {
    this.angle = options.angle ?? 90;
    this.step = options.step ?? 10;
    this.widthFactor = options.widthFactor ?? 0.8;
    const heading = normalize(options.heading ?? v(0, 1, 0));
    let up = normalize(options.up ?? v(0, 0, 1));
    const left = normalize(cross(up, heading));
    up = normalize(cross(heading, left));
    this.state = {
      position: clone(options.position ?? v(0, 0, 0)),
      heading,
      left,
      up,
      width: options.width ?? 1,
      color: 0,
      depth: 0,
    };
  }

  get bounds(): Bounds | null {
    return this.min && this.max ? { min: clone(this.min), max: clone(this.max) } : null;
  }

  private track(p: Vec3): void {
    if (!this.min || !this.max) {
      this.min = clone(p);
      this.max = clone(p);
      return;
    }
    this.min.x = Math.min(this.min.x, p.x);
    this.min.y = Math.min(this.min.y, p.y);
    this.min.z = Math.min(this.min.z, p.z);
    this.max.x = Math.max(this.max.x, p.x);
    this.max.y = Math.max(this.max.y, p.y);
    this.max.z = Math.max(this.max.z, p.z);
  }

  private advance(distance: number): Vec3 {
    const s = this.state;
    const to = v(s.position.x + s.heading.x * distance, s.position.y + s.heading.y * distance, s.position.z + s.heading.z * distance);
    s.position = to;
    const poly = this.polygonStack[this.polygonStack.length - 1];
    if (poly) poly.points.push(clone(to));
    return to;
  }

  /** Move forward drawing a segment. */
  forward(distance = this.step): void {
    const from = clone(this.state.position);
    const to = this.advance(distance);
    this.track(from);
    this.track(to);
    this.segments.push({ from, to, width: this.state.width, color: this.state.color, depth: this.state.depth });
  }

  /** Move forward without drawing. */
  move(distance = this.step): void {
    this.advance(distance);
    if (this.polygonStack.length > 0) this.track(this.state.position);
  }

  /** Yaw about the up vector; positive turns left. */
  turn(degrees = this.angle): void {
    const r = (degrees * Math.PI) / 180;
    const s = this.state;
    s.heading = normalize(rotate(s.heading, s.up, r));
    s.left = normalize(rotate(s.left, s.up, r));
  }

  /** Pitch about the left vector; positive pitches down (heading toward -up). */
  pitch(degrees = this.angle): void {
    const r = (degrees * Math.PI) / 180;
    const s = this.state;
    s.heading = normalize(rotate(s.heading, s.left, r));
    s.up = normalize(rotate(s.up, s.left, r));
  }

  /** Roll about the heading; positive rolls left. */
  roll(degrees = this.angle): void {
    const r = (degrees * Math.PI) / 180;
    const s = this.state;
    s.left = normalize(rotate(s.left, s.heading, r));
    s.up = normalize(rotate(s.up, s.heading, r));
  }

  push(): void {
    const s = this.state;
    this.stack.push({
      position: clone(s.position),
      heading: clone(s.heading),
      left: clone(s.left),
      up: clone(s.up),
      width: s.width,
      color: s.color,
      depth: s.depth,
    });
    this.state = { ...s, position: clone(s.position), depth: s.depth + 1 };
  }

  pop(): void {
    const s = this.stack.pop();
    if (!s) throw new RangeError('turtle: "]" without matching "["');
    this.state = s;
  }

  polygonBegin(): void {
    const poly: Polygon = { points: [clone(this.state.position)], color: this.state.color, depth: this.state.depth };
    this.polygonStack.push(poly);
    this.track(this.state.position);
  }

  polygonEnd(): void {
    const poly = this.polygonStack.pop();
    if (!poly) throw new RangeError('turtle: "}" without matching "{"');
    if (poly.points.length >= 3) this.polygons.push(poly);
  }

  vertex(): void {
    const poly = this.polygonStack[this.polygonStack.length - 1];
    if (poly) {
      poly.points.push(clone(this.state.position));
      this.track(this.state.position);
    }
  }

  /** Execute one module according to a command. */
  exec(command: Command, module: Module): void {
    if (typeof command === 'function') {
      command(this, module);
      return;
    }
    const p = module.params[0];
    const s = this.state;
    switch (command) {
      case 'forward':
        this.forward(p);
        break;
      case 'move':
        this.move(p);
        break;
      case 'turnLeft':
        this.turn(p ?? this.angle);
        break;
      case 'turnRight':
        this.turn(-(p ?? this.angle));
        break;
      case 'pitchDown':
        this.pitch(p ?? this.angle);
        break;
      case 'pitchUp':
        this.pitch(-(p ?? this.angle));
        break;
      case 'rollLeft':
        this.roll(p ?? this.angle);
        break;
      case 'rollRight':
        this.roll(-(p ?? this.angle));
        break;
      case 'reverse':
        this.turn(180);
        break;
      case 'push':
        this.push();
        break;
      case 'pop':
        this.pop();
        break;
      case 'widthDec':
        s.width = p ?? s.width * this.widthFactor;
        break;
      case 'widthInc':
        s.width = p ?? s.width / this.widthFactor;
        break;
      case 'colorInc':
        s.color = p ?? s.color + 1;
        break;
      case 'colorDec':
        s.color = p ?? s.color - 1;
        break;
      case 'polygonBegin':
        this.polygonBegin();
        break;
      case 'polygonEnd':
        this.polygonEnd();
        break;
      case 'vertex':
        this.vertex();
        break;
      case 'ignore':
        break;
    }
  }
}

/** Interpret a word with a turtle and collect the geometry. */
export function interpret(word: Word, options: TurtleOptions = {}): TurtleResult {
  const commands: Record<string, Command> = { ...DEFAULT_COMMANDS, ...(options.commands ?? {}) };
  const turtle = new Turtle(options);
  for (const m of word) {
    const cmd = commands[m.symbol];
    if (cmd !== undefined) turtle.exec(cmd, m);
  }
  return { segments: turtle.segments, polygons: turtle.polygons, bounds: turtle.bounds, state: turtle.state };
}
