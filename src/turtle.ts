/**
 * Turtle graphics for L-system words: built-in typed turtle primitives, a 3D/2D `Turtle`
 * interpreter that turns a word into line segments and filled polygons (with optional tropism),
 * and a dependency-free SVG renderer for the resulting geometry.
 */
import {
  isBranch,
  isCut,
  isParametricPrimitive,
  isPolygon,
  isRecord,
  primitive,
  type AnyPrimitive,
  type ModuleOf,
} from './primitives.js';
import type { ExtractLeaf } from './system.js';

// ---------------------------------------------------------------------------
// Built-in Turtle Primitives (zero text parsing, 100% typed plain-data modules)
// ---------------------------------------------------------------------------

/** Move forward by `distance` (default `options.step`), drawing a line segment. */
export const Forward = primitive('Forward', (distance?: number) => ({ distance }));

/** Move forward by `distance` (default `options.step`) without drawing. */
export const Move = primitive('Move', (distance?: number) => ({ distance }));

/** Yaw left (+angle around `up`, default `options.angle` degrees). */
export const TurnLeft = primitive('TurnLeft', (angle?: number) => ({ angle }));

/** Yaw right (-angle around `up`, default `options.angle` degrees). */
export const TurnRight = primitive('TurnRight', (angle?: number) => ({ angle }));

/** Signed yaw in degrees around `up` (positive = left, negative = right). */
export const Yaw = primitive('Yaw', (angle: number) => ({ angle }));

/** Pitch down (+angle around `left`, default `options.angle` degrees). */
export const PitchDown = primitive('PitchDown', (angle?: number) => ({ angle }));

/** Pitch up (-angle around `left`, default `options.angle` degrees). */
export const PitchUp = primitive('PitchUp', (angle?: number) => ({ angle }));

/** Signed pitch in degrees around `left` (positive = down, negative = up). */
export const Pitch = primitive('Pitch', (angle: number) => ({ angle }));

/** Roll left (+angle around `heading`, default `options.angle` degrees). */
export const RollLeft = primitive('RollLeft', (angle?: number) => ({ angle }));

/** Roll right (-angle around `heading`, default `options.angle` degrees). */
export const RollRight = primitive('RollRight', (angle?: number) => ({ angle }));

/** Signed roll in degrees around `heading` (positive = left, negative = right). */
export const Roll = primitive('Roll', (angle: number) => ({ angle }));

/** Turn 180 degrees around `up` (`|` in ABOP). */
export const Reverse = primitive('Reverse');

/** Roll around `heading` until `left` is horizontal relative to `sky` (`$` in ABOP §2.4.2). */
export const RollToHorizontal = primitive('RollToHorizontal');

/** Explicitly set current stroke width. */
export const SetWidth = primitive('SetWidth', (width: number) => ({ width }));

/** Multiply current stroke width by `factor` (default `options.widthFactor`). */
export const ScaleWidth = primitive('ScaleWidth', (factor?: number) => ({ factor }));

/** Explicitly set current palette color index. */
export const SetColor = primitive('SetColor', (color: number) => ({ color }));

/** Increment current palette color index by `delta` (default `1`). */
export const IncColor = primitive('IncColor', (delta = 1) => ({ delta }));

/** Explicitly record the current position as a polygon vertex (`.` in ABOP §5.1). */
export const Vertex = primitive('Vertex');

/** Grouped namespace of all built-in turtle primitives. */
export const turtlePrimitives = Object.freeze({
  Forward,
  Move,
  TurnLeft,
  TurnRight,
  Yaw,
  PitchDown,
  PitchUp,
  Pitch,
  RollLeft,
  RollRight,
  Roll,
  Reverse,
  RollToHorizontal,
  SetWidth,
  ScaleWidth,
  SetColor,
  IncColor,
  Vertex,
});

/** Union of all built-in turtle primitive module types. */
export type TurtleModule = ModuleOf<
  | typeof Forward
  | typeof Move
  | typeof TurnLeft
  | typeof TurnRight
  | typeof Yaw
  | typeof PitchDown
  | typeof PitchUp
  | typeof Pitch
  | typeof RollLeft
  | typeof RollRight
  | typeof Roll
  | typeof Reverse
  | typeof RollToHorizontal
  | typeof SetWidth
  | typeof ScaleWidth
  | typeof SetColor
  | typeof IncColor
  | typeof Vertex
>;

/**
 * Convenience list of all built-in geometric turtle primitives for `defineSystem({ ignore: TURTLE_IGNORE })`
 * in context-sensitive plant models.
 */
export const TURTLE_IGNORE: readonly AnyPrimitive[] = Object.freeze([
  Forward,
  Move,
  TurnLeft,
  TurnRight,
  Yaw,
  PitchDown,
  PitchUp,
  Pitch,
  RollLeft,
  RollRight,
  Roll,
  Reverse,
  RollToHorizontal,
  SetWidth,
  ScaleWidth,
  SetColor,
  IncColor,
  Vertex,
]);

// ---------------------------------------------------------------------------
// 3D / 2D Geometry & Turtle State Types
// ---------------------------------------------------------------------------

/** Immutable 3D point or direction. Vectors built by the turtle normalize `-0` to `0`. */
export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * One drawn line emitted by `Turtle.forward()`. `width` and `color` are the turtle state at the
 * time it was drawn; `depth` is the branch nesting depth (incremented by `push()` and `branch(...)`).
 */
export interface Segment {
  readonly from: Vec3;
  readonly to: Vec3;
  readonly width: number;
  readonly color: number;
  readonly depth: number;
}

/**
 * Filled polygon emitted when a polygon scope closes with at least 3 vertices. A closing vertex
 * that duplicates the first one is dropped. `color` and `depth` are captured when the polygon begins.
 */
export interface Polygon {
  readonly points: readonly Vec3[];
  readonly color: number;
  readonly depth: number;
}

/** Axis-aligned bounding box given by its minimum and maximum corners. */
export interface Bounds {
  readonly min: Vec3;
  readonly max: Vec3;
}

/**
 * Mutable turtle state. `heading`, `left` and `up` form the orientation frame (re-orthonormalized
 * after each rotation); `depth` counts branch nesting and is copied onto emitted geometry.
 */
export interface TurtleState {
  position: Vec3;
  heading: Vec3;
  left: Vec3;
  up: Vec3;
  width: number;
  color: number;
  depth: number;
}

/** Smooth tropism bending (`e * (H x T)` after each forward segment, ABOP §2.4.3). */
export interface TropismConfig {
  /** Target tropism direction (e.g. `{ x: 0, y: -1, z: 0 }` for gravity, `{ x: 0, y: 1, z: 0 }` for sky). */
  readonly vector: Vec3;
  /** Bending susceptibility `e` in radians per segment (positive bends toward `vector`). */
  readonly susceptibility: number;
}

/** Custom interpretation of one module; mutates `turtle` directly in place of the built-in behaviour. */
export type TurtleHandler<M> = (turtle: Turtle, module: M) => void;

/**
 * Optional handlers keyed by the `kind` of each leaf module type, with the module argument narrowed
 * to that kind. In `interpretTurtle`, a handler takes precedence over `draw`/`move` and built-in primitives.
 */
export type TurtleHandlerMap<Leaf> = {
  readonly [K in Extract<Leaf, { readonly kind: string }>['kind']]?:
    | TurtleHandler<Extract<Leaf, { readonly kind: K }>>
    | undefined;
};

/**
 * Configuration for `Turtle` and `interpretTurtle`. The `Turtle` constructor throws `RangeError` when
 * `angle`, `step`, `color` or the `position` components are not finite, when `width` or `widthFactor`
 * is negative or not finite, or when `heading`, `up`, `sky` or a non-zero tropism's `vector` is zero
 * or non-finite. If `heading` and `up` are parallel, a fallback up axis is chosen to build the frame.
 * `interpretTurtle` dispatches each module to `handlers` first, then `draw`, then `move`, then built-ins.
 */
export interface TurtleOptions<Leaf = unknown> {
  /** Default turn/pitch/roll angle in degrees. Default `90`. */
  readonly angle?: number | undefined;
  /** Default forward/move step distance. Default `10`. */
  readonly step?: number | undefined;
  /** Initial stroke width. Default `1`. */
  readonly width?: number | undefined;
  /** Default multiplier for `ScaleWidth()`. Default `0.8`. */
  readonly widthFactor?: number | undefined;
  /** Initial color index. Default `0`. */
  readonly color?: number | undefined;
  /** Starting 3D position. Default `{ x: 0, y: 0, z: 0 }`. */
  readonly position?: Vec3 | undefined;
  /** Initial heading vector. Default `{ x: 0, y: 1, z: 0 }` (+Y up). */
  readonly heading?: Vec3 | undefined;
  /** Initial up vector. Default `{ x: 0, y: 0, z: 1 }` (+Z out of screen). */
  readonly up?: Vec3 | undefined;
  /** Vertical sky reference vector used by `RollToHorizontal`. Default `{ x: 0, y: 1, z: 0 }`. */
  readonly sky?: Vec3 | undefined;
  /** Optional smooth gravitropism / phototropism bending. */
  readonly tropism?: TropismConfig | undefined;
  /** Shorthand: custom primitives that should draw forward (`turtle.forward()`). */
  readonly draw?: readonly AnyPrimitive[] | undefined;
  /** Shorthand: custom primitives that should move without drawing (`turtle.move()`). */
  readonly move?: readonly AnyPrimitive[] | undefined;
  /** Custom per-primitive turtle callbacks with narrowed TypeScript module types. */
  readonly handlers?: TurtleHandlerMap<Leaf> | undefined;
}

/**
 * Output of `interpretTurtle`. `segments`, `polygons` and `state` are the interpreting turtle's own
 * objects, not copies; `state` is the turtle state after the last module.
 */
export interface TurtleResult {
  readonly segments: readonly Segment[];
  readonly polygons: readonly Polygon[];
  /** Axis-aligned 3D bounding box of all drawn geometry, or `null` if nothing was drawn. */
  readonly bounds: Bounds | null;
  readonly state: TurtleState;
}

// ---------------------------------------------------------------------------
// Vector math helpers
// ---------------------------------------------------------------------------

function assertFinite(value: number, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`Turtle ${label} must be a finite number, got ${String(value)}`);
  }
}

function assertNonNegativeFinite(value: number, label: string): void {
  assertFinite(value, label);
  if (value < 0) {
    throw new RangeError(`Turtle ${label} must be non-negative, got ${String(value)}`);
  }
}

const cleanZero = (n: number): number => (n === 0 ? 0 : n);

function vec(x: number, y: number, z: number): Vec3 {
  return { x: cleanZero(x), y: cleanZero(y), z: cleanZero(z) };
}

function cloneVec(a: Vec3): Vec3 {
  return { x: cleanZero(a.x), y: cleanZero(a.y), z: cleanZero(a.z) };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return vec(
    a.y * b.z - a.z * b.y,
    a.z * b.x - a.x * b.z,
    a.x * b.y - a.y * b.x,
  );
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function lengthOf(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

function assertNonZeroFiniteVec(a: Vec3, name: string): number {
  if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(a.z)) {
    throw new RangeError(`Turtle ${name} vector components must be finite numbers`);
  }
  const len = lengthOf(a);
  if (len < 1e-12) {
    throw new RangeError(`Turtle ${name} vector must be non-zero`);
  }
  return len;
}

function normalizeChecked(a: Vec3, name: string): Vec3 {
  const len = assertNonZeroFiniteVec(a, name);
  return vec(a.x / len, a.y / len, a.z / len);
}

function normalizeUnsafe(a: Vec3): Vec3 {
  const len = lengthOf(a) || 1;
  return vec(a.x / len, a.y / len, a.z / len);
}

/** Rodrigues rotation of `v` about unit `axis` by `radians`. */
function rotateAroundAxis(v: Vec3, axis: Vec3, radians: number): Vec3 {
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  const k = cross(axis, v);
  const d = dot(axis, v) * (1 - c);
  return vec(
    v.x * c + k.x * s + axis.x * d,
    v.y * c + k.y * s + axis.y * d,
    v.z * c + k.z * s + axis.z * d,
  );
}

function distSq(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

interface MutablePolygon {
  readonly implicitPoints: Vec3[];
  readonly explicitPoints: Vec3[];
  readonly color: number;
  readonly depth: number;
}

interface MutableBounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

interface TurtleScopeHooks {
  branchEnter(): void;
  branchExit(): void;
  polygonEnter(): void;
  polygonExit(): void;
}

const turtleScopeHooks = new WeakMap<Turtle, TurtleScopeHooks>();

function cloneTurtleState(s: TurtleState): TurtleState {
  return {
    position: cloneVec(s.position),
    heading: cloneVec(s.heading),
    left: cloneVec(s.left),
    up: cloneVec(s.up),
    width: s.width,
    color: s.color,
    depth: s.depth,
  };
}

/**
 * Stateful 3D/2D turtle interpreter maintaining a right-handed orthonormal `[heading, left, up]` basis.
 * When only 2D yaw primitives (`TurnLeft`, `TurnRight`, `Yaw`, `Reverse`) are used with default frame,
 * `z` remains identically `0`.
 */
export class Turtle {
  readonly segments: Segment[] = [];
  readonly polygons: Polygon[] = [];
  state: TurtleState;
  readonly angle: number;
  readonly step: number;
  readonly widthFactor: number;
  readonly sky: Vec3;
  private readonly tropismUnit: Vec3 | null;
  private readonly tropismSusceptibility: number;
  private stack: TurtleState[] = [];
  private readonly polygonStack: MutablePolygon[] = [];
  private minManualPolygonDepth = 0;
  private boundsAcc: MutableBounds | null = null;

  constructor(options: TurtleOptions<unknown> = {}) {
    this.angle = options.angle ?? 90;
    this.step = options.step ?? 10;
    this.widthFactor = options.widthFactor ?? 0.8;
    const initWidth = options.width ?? 1;
    const initColor = options.color ?? 0;

    assertFinite(this.angle, 'angle');
    assertFinite(this.step, 'step');
    assertNonNegativeFinite(this.widthFactor, 'widthFactor');
    assertNonNegativeFinite(initWidth, 'width');
    assertFinite(initColor, 'color');

    this.sky = normalizeChecked(options.sky ?? vec(0, 1, 0), 'sky');

    const heading = normalizeChecked(options.heading ?? vec(0, 1, 0), 'heading');
    const requestedUp = normalizeChecked(options.up ?? vec(0, 0, 1), 'up');

    let rawLeft = cross(requestedUp, heading);
    if (lengthOf(rawLeft) < 1e-9) {
      // `heading` and `up` were parallel; pick a guaranteed non-collinear fallback axis.
      const fallbackUp = Math.abs(heading.z) < 0.9 ? vec(0, 0, 1) : vec(0, 1, 0);
      rawLeft = cross(fallbackUp, heading);
    }
    const left = normalizeUnsafe(rawLeft);
    const up = normalizeUnsafe(cross(heading, left));

    if (options.tropism && options.tropism.susceptibility !== 0) {
      assertFinite(options.tropism.susceptibility, 'tropism.susceptibility');
      this.tropismUnit = normalizeChecked(options.tropism.vector, 'tropism.vector');
      this.tropismSusceptibility = options.tropism.susceptibility;
    } else {
      this.tropismUnit = null;
      this.tropismSusceptibility = 0;
    }

    const pos = options.position ?? vec(0, 0, 0);
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) {
      throw new RangeError('Turtle position components must be finite numbers');
    }

    this.state = {
      position: cloneVec(pos),
      heading,
      left,
      up,
      width: initWidth,
      color: initColor,
      depth: 0,
    };

    const branchScopes: Array<{
      readonly savedState: TurtleState;
      readonly savedStack: TurtleState[];
      readonly savedPolygonDepth: number;
      readonly savedMinManualPolygonDepth: number;
    }> = [];
    const polygonScopes: Array<{
      readonly polygonIndex: number;
      readonly savedMinManualPolygonDepth: number;
    }> = [];
    turtleScopeHooks.set(this, {
      branchEnter: () => {
        const snap = cloneTurtleState(this.state);
        const polyDepth = this.polygonStack.length;
        branchScopes.push({
          savedState: snap,
          savedStack: this.stack,
          savedPolygonDepth: polyDepth,
          savedMinManualPolygonDepth: this.minManualPolygonDepth,
        });
        this.stack = [];
        this.minManualPolygonDepth = polyDepth;
        this.state = {
          ...cloneTurtleState(snap),
          depth: snap.depth + 1,
        };
      },
      branchExit: () => {
        const scope = branchScopes.pop();
        if (!scope) {
          throw new RangeError('Turtle branch scope underflow');
        }
        this.polygonStack.length = scope.savedPolygonDepth;
        this.minManualPolygonDepth = scope.savedMinManualPolygonDepth;
        this.state = scope.savedState;
        this.stack = scope.savedStack;
      },
      polygonEnter: () => {
        this.polygonBegin();
        const polygonIndex = this.polygonStack.length - 1;
        polygonScopes.push({
          polygonIndex,
          savedMinManualPolygonDepth: this.minManualPolygonDepth,
        });
        this.minManualPolygonDepth = this.polygonStack.length;
      },
      polygonExit: () => {
        const scope = polygonScopes.pop();
        if (!scope) {
          throw new RangeError('Turtle polygon scope underflow');
        }
        this.polygonStack.length = scope.polygonIndex + 1;
        this.minManualPolygonDepth = scope.savedMinManualPolygonDepth;
        const poly = this.polygonStack.pop()!;
        this.finalizePolygon(poly);
      },
    });
  }

  get bounds(): Bounds | null {
    if (!this.boundsAcc) return null;
    const b = this.boundsAcc;
    return {
      min: vec(b.minX, b.minY, b.minZ),
      max: vec(b.maxX, b.maxY, b.maxZ),
    };
  }

  private trackPoint(p: Vec3): void {
    if (!this.boundsAcc) {
      this.boundsAcc = {
        minX: p.x,
        minY: p.y,
        minZ: p.z,
        maxX: p.x,
        maxY: p.y,
        maxZ: p.z,
      };
      return;
    }
    const b = this.boundsAcc;
    if (p.x < b.minX) b.minX = p.x;
    if (p.y < b.minY) b.minY = p.y;
    if (p.z < b.minZ) b.minZ = p.z;
    if (p.x > b.maxX) b.maxX = p.x;
    if (p.y > b.maxY) b.maxY = p.y;
    if (p.z > b.maxZ) b.maxZ = p.z;
  }

  private appendDedup(pts: Vec3[], p: Vec3): void {
    const last = pts[pts.length - 1];
    if (last === undefined || distSq(last, p) > 1e-18) {
      pts.push(cloneVec(p));
    }
  }

  private pushImplicitPolygonVertex(p: Vec3): void {
    const active = this.polygonStack[this.polygonStack.length - 1];
    if (!active) return;
    this.appendDedup(active.implicitPoints, p);
  }

  private reorthogonalize(): void {
    const s = this.state;
    s.heading = normalizeUnsafe(s.heading);
    s.left = normalizeUnsafe(cross(s.up, s.heading));
    s.up = normalizeUnsafe(cross(s.heading, s.left));
  }

  private applyTropism(): void {
    if (!this.tropismUnit || this.tropismSusceptibility === 0) return;
    const s = this.state;
    const hxT = cross(s.heading, this.tropismUnit);
    const sinTheta = lengthOf(hxT);
    if (sinTheta < 1e-12) return;

    const axis = vec(hxT.x / sinTheta, hxT.y / sinTheta, hxT.z / sinTheta);
    const maxAngle = Math.atan2(sinTheta, dot(s.heading, this.tropismUnit));
    const rawAlpha = this.tropismSusceptibility * sinTheta;
    const alpha =
      rawAlpha >= 0 ? Math.min(rawAlpha, maxAngle) : Math.max(rawAlpha, maxAngle - Math.PI);

    s.heading = rotateAroundAxis(s.heading, axis, alpha);
    s.left = rotateAroundAxis(s.left, axis, alpha);
    s.up = rotateAroundAxis(s.up, axis, alpha);
    this.reorthogonalize();
  }

  private advance(distance: number): Vec3 {
    const s = this.state;
    const to = vec(
      s.position.x + s.heading.x * distance,
      s.position.y + s.heading.y * distance,
      s.position.z + s.heading.z * distance,
    );
    s.position = to;
    this.pushImplicitPolygonVertex(to);
    return to;
  }

  /** Advance by `distance` (default `this.step`) and emit a drawn `Segment`. */
  forward(distance = this.step): void {
    assertFinite(distance, 'forward distance');
    const from = cloneVec(this.state.position);
    const to = this.advance(distance);
    this.trackPoint(from);
    this.trackPoint(to);
    this.segments.push({
      from,
      to,
      width: this.state.width,
      color: this.state.color,
      depth: this.state.depth,
    });
    this.applyTropism();
  }

  /** Advance by `distance` (default `this.step`) without emitting a `Segment`. */
  move(distance = this.step): void {
    assertFinite(distance, 'move distance');
    this.advance(distance);
  }

  /** Yaw around `up` by `degrees` (positive turns left). */
  turn(degrees = this.angle): void {
    assertFinite(degrees, 'turn angle');
    const rad = (degrees * Math.PI) / 180;
    const s = this.state;
    s.heading = rotateAroundAxis(s.heading, s.up, rad);
    s.left = rotateAroundAxis(s.left, s.up, rad);
    this.reorthogonalize();
  }

  /** Pitch around `left` by `degrees` (positive pitches down). */
  pitch(degrees = this.angle): void {
    assertFinite(degrees, 'pitch angle');
    const rad = (degrees * Math.PI) / 180;
    const s = this.state;
    s.heading = rotateAroundAxis(s.heading, s.left, rad);
    s.up = rotateAroundAxis(s.up, s.left, rad);
    this.reorthogonalize();
  }

  /** Roll around `heading` by `degrees` (positive rolls left). */
  roll(degrees = this.angle): void {
    assertFinite(degrees, 'roll angle');
    const rad = (degrees * Math.PI) / 180;
    const s = this.state;
    s.left = rotateAroundAxis(s.left, s.heading, rad);
    s.up = rotateAroundAxis(s.up, s.heading, rad);
    this.reorthogonalize();
  }

  /** Align `left` to lie horizontally relative to `this.sky` (`$` in ABOP §2.4.2). */
  rollToHorizontal(): void {
    const s = this.state;
    const vxh = cross(this.sky, s.heading);
    const len = lengthOf(vxh);
    if (len < 1e-9) return;
    s.left = vec(vxh.x / len, vxh.y / len, vxh.z / len);
    s.up = normalizeUnsafe(cross(s.heading, s.left));
  }

  /** Save the current turtle state onto the branch stack and increment `depth`. */
  push(): void {
    const s = this.state;
    this.stack.push(cloneTurtleState(s));
    this.state = {
      ...cloneTurtleState(s),
      depth: s.depth + 1,
    };
  }

  /** Restore the most recently pushed turtle state. */
  pop(): void {
    const prev = this.stack.pop();
    if (!prev) {
      throw new RangeError('Turtle.pop() called with an empty branch stack');
    }
    this.state = prev;
  }

  /** Start recording a filled polygon seeded with the current position. */
  polygonBegin(): void {
    const start = cloneVec(this.state.position);
    this.polygonStack.push({
      implicitPoints: [start],
      explicitPoints: [],
      color: this.state.color,
      depth: this.state.depth,
    });
  }

  private finalizePolygon(poly: MutablePolygon): void {
    // ABOP §2.5: When explicit `Vertex` (`.`) modules were used inside `{ ... }`, use only explicit
    // vertices so internal vein/rib movements do not corrupt the leaf boundary; otherwise use implicit perimeter points.
    const pts =
      poly.explicitPoints.length > 0 ? poly.explicitPoints : poly.implicitPoints;
    if (pts.length >= 2) {
      const first = pts[0]!;
      const last = pts[pts.length - 1]!;
      if (distSq(first, last) <= 1e-18) {
        pts.pop();
      }
    }
    if (pts.length >= 3) {
      for (const pt of pts) {
        this.trackPoint(pt);
      }
      this.polygons.push({
        points: pts,
        color: poly.color,
        depth: poly.depth,
      });
    }
  }

  /** Finish recording the active polygon (emitted when it has at least 3 distinct vertices). */
  polygonEnd(): void {
    if (this.polygonStack.length === 0) {
      throw new RangeError('Turtle.polygonEnd() called with an empty polygon stack');
    }
    if (this.polygonStack.length <= this.minManualPolygonDepth) {
      throw new RangeError(
        'Turtle.polygonEnd() called without a matching manual polygonBegin() in the current scope',
      );
    }
    const poly = this.polygonStack.pop()!;
    this.finalizePolygon(poly);
  }

  /** Explicitly record the current position on the active polygon (deduplicating consecutive points). */
  vertex(): void {
    const active = this.polygonStack[this.polygonStack.length - 1];
    if (!active) return;
    this.appendDedup(active.explicitPoints, this.state.position);
    this.appendDedup(active.implicitPoints, this.state.position);
  }
}

function primitiveKind(p: AnyPrimitive): string {
  if (isParametricPrimitive(p)) return p.kind;
  return p.kind;
}

/**
 * Interpret an L-system `word` with a 3D/2D `Turtle` and return segments, polygons, bounds, and state.
 * Structural `branch(...)` and `polygon(...)` containers automatically push/pop and close cleanly.
 */
export function interpretTurtle<Node, Leaf = ExtractLeaf<Node>>(
  word: readonly Node[],
  options: TurtleOptions<Leaf> = {},
): TurtleResult {
  const turtle = new Turtle(options);
  const drawKinds = new Set<string>((options.draw ?? []).map(primitiveKind));
  const moveKinds = new Set<string>((options.move ?? []).map(primitiveKind));
  const customHandlers = (options.handlers ?? {}) as Record<
    string,
    TurtleHandler<unknown> | undefined
  >;

  function execModule(mod: Record<string, unknown>, kind: string): void {
    const custom = customHandlers[kind];
    if (custom !== undefined) {
      custom(turtle, mod);
      return;
    }
    if (drawKinds.has(kind)) {
      const dist = typeof mod.distance === 'number' ? mod.distance : undefined;
      turtle.forward(dist);
      return;
    }
    if (moveKinds.has(kind)) {
      const dist = typeof mod.distance === 'number' ? mod.distance : undefined;
      turtle.move(dist);
      return;
    }

    switch (kind) {
      case Forward.kind:
        turtle.forward(typeof mod.distance === 'number' ? mod.distance : undefined);
        break;
      case Move.kind:
        turtle.move(typeof mod.distance === 'number' ? mod.distance : undefined);
        break;
      case TurnLeft.kind:
        turtle.turn(typeof mod.angle === 'number' ? mod.angle : turtle.angle);
        break;
      case TurnRight.kind:
        turtle.turn(-(typeof mod.angle === 'number' ? mod.angle : turtle.angle));
        break;
      case Yaw.kind:
        if (typeof mod.angle === 'number') turtle.turn(mod.angle);
        break;
      case PitchDown.kind:
        turtle.pitch(typeof mod.angle === 'number' ? mod.angle : turtle.angle);
        break;
      case PitchUp.kind:
        turtle.pitch(-(typeof mod.angle === 'number' ? mod.angle : turtle.angle));
        break;
      case Pitch.kind:
        if (typeof mod.angle === 'number') turtle.pitch(mod.angle);
        break;
      case RollLeft.kind:
        turtle.roll(typeof mod.angle === 'number' ? mod.angle : turtle.angle);
        break;
      case RollRight.kind:
        turtle.roll(-(typeof mod.angle === 'number' ? mod.angle : turtle.angle));
        break;
      case Roll.kind:
        if (typeof mod.angle === 'number') turtle.roll(mod.angle);
        break;
      case Reverse.kind:
        turtle.turn(180);
        break;
      case RollToHorizontal.kind:
        turtle.rollToHorizontal();
        break;
      case SetWidth.kind:
        if (typeof mod.width === 'number') {
          assertNonNegativeFinite(mod.width, 'SetWidth width');
          turtle.state.width = mod.width;
        }
        break;
      case ScaleWidth.kind: {
        const factor = typeof mod.factor === 'number' ? mod.factor : turtle.widthFactor;
        assertNonNegativeFinite(factor, 'ScaleWidth factor');
        turtle.state.width *= factor;
        break;
      }
      case SetColor.kind:
        if (typeof mod.color === 'number') {
          assertFinite(mod.color, 'SetColor color');
          turtle.state.color = mod.color;
        }
        break;
      case IncColor.kind: {
        const delta = typeof mod.delta === 'number' ? mod.delta : 1;
        assertFinite(delta, 'IncColor delta');
        turtle.state.color += delta;
        break;
      }
      case Vertex.kind:
        turtle.vertex();
        break;
      default:
        // Developmental / non-geometric modules (e.g. `X` apex markers) are ignored by default.
        break;
    }
  }

  interface TurtleWalkFrame {
    readonly axis: readonly unknown[];
    readonly kind: 'root' | 'branch' | 'polygon';
    index: number;
  }

  const scopeHooks = turtleScopeHooks.get(turtle)!;
  const walkStack: TurtleWalkFrame[] = [{ axis: word, kind: 'root', index: 0 }];

  while (walkStack.length > 0) {
    const frame = walkStack[walkStack.length - 1]!;
    if (frame.index >= frame.axis.length) {
      walkStack.pop();
      if (frame.kind === 'branch') {
        scopeHooks.branchExit();
      } else if (frame.kind === 'polygon') {
        scopeHooks.polygonExit();
      }
      continue;
    }

    const node = frame.axis[frame.index++];
    if (isCut(node)) {
      frame.index = frame.axis.length;
      continue;
    }
    if (isBranch(node)) {
      scopeHooks.branchEnter();
      walkStack.push({ axis: node.children, kind: 'branch', index: 0 });
      continue;
    }
    if (isPolygon(node)) {
      scopeHooks.polygonEnter();
      walkStack.push({ axis: node.children, kind: 'polygon', index: 0 });
      continue;
    }
    if (isRecord(node) && typeof node.kind === 'string') {
      execModule(node, node.kind);
    }
  }

  return {
    segments: turtle.segments,
    polygons: turtle.polygons,
    bounds: turtle.bounds,
    state: turtle.state,
  };
}

// ---------------------------------------------------------------------------
// Zero-dependency SVG projection & rendering (`toSvg`)
// ---------------------------------------------------------------------------

/**
 * Options for `toSvg`. `toSvg` throws `RangeError` when `width` or `height` is not a positive finite
 * number, when `padding` or `widthScale` is negative or not finite, or when `yaw` or `pitch` is not finite.
 */
export interface SvgRenderOptions {
  /** Viewport width in px. Default `512`. */
  readonly width?: number | undefined;
  /** Viewport height in px. Default `512`. */
  readonly height?: number | undefined;
  /** Margin around fitted geometry in px. Default `24`. */
  readonly padding?: number | undefined;
  /** Optional background fill color (omitted = transparent). */
  readonly background?: string | undefined;
  /** Palette indexed by `color` (`((color % len) + len) % len`). */
  readonly palette?: readonly string[] | undefined;
  /** Multiplier applied to segment widths. Default `1`. */
  readonly widthScale?: number | undefined;
  /** Camera yaw rotation in degrees around +Y for 3D geometry. Default `0`. */
  readonly yaw?: number | undefined;
  /** Camera pitch rotation in degrees around +X for 3D geometry. Default `0`. */
  readonly pitch?: number | undefined;
}

const DEFAULT_SVG_PALETTE: readonly string[] = [
  '#1f2937',
  '#16a34a',
  '#2563eb',
  '#d97706',
  '#dc2626',
  '#9333ea',
  '#0d9488',
  '#ea580c',
];

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function fmtNum(n: number): string {
  const cleaned = Math.abs(n) < 1e-9 ? 0 : n;
  return Number(cleaned.toFixed(3)).toString();
}

/**
 * Render `TurtleResult` geometry into a standalone `<svg>` markup string.
 * Fits and centers geometry automatically with `+Y` pointing upward on screen,
 * using back-to-front painter's depth sorting when 3D Z coordinates vary.
 */
export function toSvg(result: TurtleResult, options: SvgRenderOptions = {}): string {
  const width = options.width ?? 512;
  const height = options.height ?? 512;
  const padding = options.padding ?? 24;
  const palette =
    options.palette && options.palette.length > 0 ? options.palette : DEFAULT_SVG_PALETTE;
  const widthScale = options.widthScale ?? 1;
  const yawDeg = options.yaw ?? 0;
  const pitchDeg = options.pitch ?? 0;

  assertFinite(width, 'SVG width');
  assertFinite(height, 'SVG height');
  if (width <= 0 || height <= 0) {
    throw new RangeError('Turtle SVG width and height must be positive numbers');
  }
  assertNonNegativeFinite(padding, 'SVG padding');
  assertNonNegativeFinite(widthScale, 'SVG widthScale');
  assertFinite(yawDeg, 'SVG yaw');
  assertFinite(pitchDeg, 'SVG pitch');

  const yawRad = (yawDeg * Math.PI) / 180;
  const pitchRad = (pitchDeg * Math.PI) / 180;
  const cy = Math.cos(yawRad);
  const sy = Math.sin(yawRad);
  const cp = Math.cos(pitchRad);
  const sp = Math.sin(pitchRad);

  // Project 3D point with yaw around Y, pitch around X, and flip Y so +Y points upward in SVG.
  const project = (p: Vec3): { x: number; y: number; z: number } => {
    const x1 = p.x * cy + p.z * sy;
    const z1 = -p.x * sy + p.z * cy;
    const y2 = p.y * cp - z1 * sp;
    const z2 = p.y * sp + z1 * cp;
    return { x: x1, y: -y2, z: z2 };
  };

  const bgRect = options.background
    ? `<rect width="${fmtNum(width)}" height="${fmtNum(height)}" fill="${escapeAttr(options.background)}"/>`
    : '';

  if (result.segments.length === 0 && result.polygons.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmtNum(width)} ${fmtNum(height)}" width="${fmtNum(width)}" height="${fmtNum(height)}">${bgRect}</svg>`;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const updateBounds = (pt: { x: number; y: number }): void => {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  };

  type DrawItem =
    | {
        readonly kind: 'poly';
        readonly pts: readonly { x: number; y: number }[];
        readonly color: number;
        readonly z: number;
        readonly layer: 0;
        readonly order: number;
      }
    | {
        readonly kind: 'seg';
        readonly a: { x: number; y: number };
        readonly b: { x: number; y: number };
        readonly width: number;
        readonly color: number;
        readonly z: number;
        readonly layer: 1;
        readonly order: number;
      };

  const drawables: DrawItem[] = [];

  for (const [i, poly] of result.polygons.entries()) {
    let zSum = 0;
    const pts = poly.points.map((pt) => {
      const p2 = project(pt);
      updateBounds(p2);
      zSum += p2.z;
      return p2;
    });
    drawables.push({
      kind: 'poly',
      pts,
      color: poly.color,
      z: pts.length > 0 ? zSum / pts.length : 0,
      layer: 0,
      order: i,
    });
  }

  for (const [i, seg] of result.segments.entries()) {
    const a = project(seg.from);
    const b = project(seg.to);
    updateBounds(a);
    updateBounds(b);
    drawables.push({
      kind: 'seg',
      a,
      b,
      width: seg.width,
      color: seg.color,
      z: (a.z + b.z) * 0.5,
      layer: 1,
      order: i,
    });
  }

  drawables.sort((a, b) => {
    const dz = a.z - b.z;
    if (Math.abs(dz) > 1e-9) return dz;
    if (a.layer !== b.layer) return a.layer - b.layer;
    return a.order - b.order;
  });

  const innerW = Math.max(1, width - padding * 2);
  const innerH = Math.max(1, height - padding * 2);
  const spanX = Math.max(maxX - minX, 1e-6);
  const spanY = Math.max(maxY - minY, 1e-6);
  const scale = Math.min(innerW / spanX, innerH / spanY);
  const cx = (minX + maxX) / 2;
  const cyMid = (minY + maxY) / 2;

  const toScreenX = (x: number): number => width / 2 + (x - cx) * scale;
  const toScreenY = (y: number): number => height / 2 + (y - cyMid) * scale;
  const pickColor = (idx: number): string => {
    const n = palette.length;
    const mod = ((Math.trunc(idx) % n) + n) % n;
    return escapeAttr(palette[mod] ?? '#1f2937');
  };

  const elements: string[] = [];
  if (bgRect) elements.push(bgRect);

  for (const item of drawables) {
    if (item.kind === 'poly') {
      const pointsAttr = item.pts
        .map((p) => `${fmtNum(toScreenX(p.x))},${fmtNum(toScreenY(p.y))}`)
        .join(' ');
      elements.push(`<polygon points="${pointsAttr}" fill="${pickColor(item.color)}"/>`);
    } else {
      const sw = Math.max(0.25, item.width * widthScale);
      elements.push(
        `<line x1="${fmtNum(toScreenX(item.a.x))}" y1="${fmtNum(toScreenY(item.a.y))}" x2="${fmtNum(toScreenX(item.b.x))}" y2="${fmtNum(toScreenY(item.b.y))}" stroke="${pickColor(item.color)}" stroke-width="${fmtNum(sw)}" stroke-linecap="round"/>`,
      );
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmtNum(width)} ${fmtNum(height)}" width="${fmtNum(width)}" height="${fmtNum(height)}">${elements.join('')}</svg>`;
}
