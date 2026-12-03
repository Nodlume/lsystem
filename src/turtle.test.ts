import { describe, expect, it } from 'vitest';
import {
  Forward,
  IncColor,
  Move,
  PitchDown,
  PitchUp,
  Reverse,
  RollLeft,
  RollRight,
  RollToHorizontal,
  ScaleWidth,
  SetColor,
  SetWidth,
  TurnLeft,
  TurnRight,
  Turtle,
  Vertex,
  Yaw,
  branch,
  defineSystem,
  derive,
  interpretTurtle,
  polygon,
  primitive,
  rule,
  toSvg,
  type Vec3,
} from './index.js';

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function norm(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

describe('Turtle 2D & 3D geometry', () => {
  it('traces a closed 2D square returning to the origin with exact bounds and z = 0', () => {
    const word = [
      Forward(10),
      TurnLeft(90),
      Forward(10),
      TurnLeft(90),
      Forward(10),
      TurnLeft(90),
      Forward(10),
      TurnLeft(90),
    ];
    const res = interpretTurtle(word);
    expect(res.segments).toHaveLength(4);
    expect(res.state.position.x).toBeCloseTo(0, 10);
    expect(res.state.position.y).toBeCloseTo(0, 10);
    expect(res.state.position.z).toBe(0);
    expect(res.bounds).not.toBeNull();
    expect(res.bounds!.min.x).toBeCloseTo(-10, 10);
    expect(res.bounds!.min.y).toBeCloseTo(0, 10);
    expect(res.bounds!.max.x).toBeCloseTo(0, 10);
    expect(res.bounds!.max.y).toBeCloseTo(10, 10);
  });

  it('draws Sierpinski arrowhead via custom draw: [A, B] shorthand', () => {
    const A = primitive('A');
    const B = primitive('B');
    const sierpinski = defineSystem({
      axiom: [A],
      rules: [
        rule(A, () => [B, TurnRight(), A, TurnRight(), B]),
        rule(B, () => [A, TurnLeft(), B, TurnLeft(), A]),
      ],
    });
    const geom = interpretTurtle(derive(sierpinski, 4), {
      angle: 60,
      step: 5,
      draw: [A, B],
    });
    expect(geom.segments).toHaveLength(3 ** 4);
  });

  it('maintains a right-handed orthonormal 3D frame across yaw, pitch, roll, and collinear init', () => {
    // Regression check: heading = +Z matches default up = +Z; constructor must pick orthogonal fallback!
    const collinearTurtle = new Turtle({ heading: { x: 0, y: 0, z: 1 } });
    expect(norm(collinearTurtle.state.heading)).toBeCloseTo(1, 12);
    expect(norm(collinearTurtle.state.left)).toBeCloseTo(1, 12);
    expect(norm(collinearTurtle.state.up)).toBeCloseTo(1, 12);
    expect(dot(collinearTurtle.state.heading, collinearTurtle.state.left)).toBeCloseTo(0, 12);
    expect(dot(collinearTurtle.state.heading, collinearTurtle.state.up)).toBeCloseTo(0, 12);

    expect(() => new Turtle({ heading: { x: 0, y: 0, z: 0 } })).toThrow(RangeError);
    expect(() => new Turtle({ up: { x: 0, y: 0, z: 0 } })).toThrow(RangeError);
    expect(() => new Turtle({ width: -1 })).toThrow(RangeError);
    expect(() => interpretTurtle([Forward(Number.NaN)])).toThrow(RangeError);
    expect(() => interpretTurtle([Yaw(Number.POSITIVE_INFINITY)])).toThrow(RangeError);
    expect(() => interpretTurtle([SetWidth(-2)])).toThrow(RangeError);
    expect(() => interpretTurtle([ScaleWidth(-0.5)])).toThrow(RangeError);

    // 200 mixed 3D rotations preserve orthonormality:
    const cmds = [];
    for (let i = 0; i < 50; i++) {
      cmds.push(Yaw(17.3), PitchDown(23.1), RollRight(31.7), PitchUp(11.2), RollLeft(9.4), Forward(1));
    }
    const res = interpretTurtle(cmds);
    const { heading, left, up } = res.state;
    expect(norm(heading)).toBeCloseTo(1, 12);
    expect(norm(left)).toBeCloseTo(1, 12);
    expect(norm(up)).toBeCloseTo(1, 12);
    expect(dot(heading, left)).toBeCloseTo(0, 12);
    expect(dot(heading, up)).toBeCloseTo(0, 12);
    expect(dot(left, up)).toBeCloseTo(0, 12);
  });

  it('supports RollToHorizontal ($) and avoids singularities when heading is vertical', () => {
    const res = interpretTurtle([
      Yaw(-45),
      PitchDown(30),
      RollLeft(37),
      RollToHorizontal,
    ]);
    // Relative to default sky +Y, `left` must now have y == 0 (horizontal in XZ plane)!
    expect(res.state.left.y).toBeCloseTo(0, 12);
    expect(norm(res.state.left)).toBeCloseTo(1, 12);
    expect(dot(res.state.heading, res.state.left)).toBeCloseTo(0, 12);

    // When heading is already parallel to sky (+Y), RollToHorizontal is a safe no-op:
    const vertical = interpretTurtle([RollLeft(25), RollToHorizontal]);
    expect(norm(vertical.state.left)).toBeCloseTo(1, 12);
  });

  it('builds 3D bush with leaf polygons and deduplicates degenerate consecutive vertices', () => {
    const A = primitive('A');
    const S = primitive('S');
    const L = primitive('L');
    const r = () => RollRight();

    // Preset 10 (ABOP 3D bush with leaves) expressed cleanly in custom primitives:
    const bush = defineSystem({
      axiom: [A],
      rules: [
        rule(A, () => [
          branch(PitchDown(), Forward(), L, ScaleWidth(), A),
          r(), r(), r(), r(), r(),
          IncColor(),
          branch(PitchDown(), Forward(), L, ScaleWidth(), A),
          r(), r(), r(), r(), r(), r(), r(),
          IncColor(),
          branch(PitchDown(), Forward(), L, ScaleWidth(), A),
        ]),
        rule(Forward, () => [S, r(), r(), r(), r(), r(), Forward()]),
        rule(S, () => [Forward(), L]),
        rule(L, () => [
          branch(
            IncColor(3),
            PitchUp(),
            PitchUp(),
            polygon(
              TurnRight(), Move(), TurnLeft(), Move(), TurnLeft(), Move(), TurnRight(),
              Reverse,
              TurnRight(), Move(), TurnLeft(), Move(), TurnLeft(), Move(),
            ),
          ),
        ]),
      ],
    });

    const geom = interpretTurtle(derive(bush, 4), { angle: 22.5, step: 6, width: 2 });
    expect(geom.segments.length).toBeGreaterThan(20);
    expect(geom.polygons.length).toBeGreaterThan(5);
    expect(geom.polygons[0]!.points.length).toBeGreaterThanOrEqual(4);

    // Regression: `[Vertex, Move(10), Vertex]` only visits 2 distinct coordinates and must NOT emit a polygon!
    const degenerate = interpretTurtle([polygon(Vertex, Move(10), Vertex)]);
    expect(degenerate.polygons).toHaveLength(0);

    // Closed square polygon strips closing duplicate vertex so it has 4 vertices (not 5):
    const closedPoly = interpretTurtle([
      SetColor(2),
      polygon(Move(5), TurnLeft(90), Move(5), TurnLeft(90), Move(5), TurnLeft(90), Move(5)),
    ]);
    expect(closedPoly.polygons).toHaveLength(1);
    expect(closedPoly.polygons[0]!.points).toHaveLength(4);
    expect(closedPoly.polygons[0]!.color).toBe(2);
  });

  it('bends branches smoothly toward tropism vector without overshooting', () => {
    const shoot = Array.from({ length: 12 }, () => Forward(5));
    const curved = interpretTurtle(shoot, {
      heading: { x: 1, y: 0, z: 0 },
      tropism: { vector: { x: 0, y: 1, z: 0 }, susceptibility: 0.25 },
    });

    // Started moving purely in +X; upward phototropism bends it progressively into +Y:
    expect(curved.state.position.x).toBeGreaterThan(10);
    expect(curved.state.position.y).toBeGreaterThan(15);
    expect(curved.state.heading.x).toBeGreaterThanOrEqual(0);
    expect(curved.state.heading.y).toBeGreaterThan(0.8);
  });

  it('supports custom typed primitive handlers in interpretTurtle', () => {
    const Stem = primitive('Stem', (len: number, w: number) => ({ len, w }));
    const geom = interpretTurtle([Stem(15, 3)], {
      handlers: {
        Stem: (t, { len, w }) => {
          t.state.width = w;
          t.forward(len);
        },
      },
    });
    expect(geom.segments).toHaveLength(1);
    expect(geom.segments[0]!.width).toBe(3);
    expect(geom.segments[0]!.to.y).toBeCloseTo(15, 10);
  });

  it('isolates branch(...) state restoration and depth from manual turtle.push()/pop() in custom handlers', () => {
    const Save = primitive('Save');
    const Restore = primitive('Restore');
    const LeakyBranchOp = primitive('LeakyBranchOp');
    const BadPopOp = primitive('BadPopOp');

    const res = interpretTurtle(
      [
        Forward(10), // root segment 0: (0,0)->(0,10), depth=0
        Save, // manual root push (depth becomes 1)
        TurnLeft(90),
        Forward(5), // root segment 1: (0,10)->(-5,10), depth=1
        branch(
          // structural branch enters at (-5,10), heading=-X, depth=2
          LeakyBranchOp, // does manual t.push(), turns, draws at depth=3, forgets t.pop()!
        ),
        // After branch exits, state MUST be (-5,10), heading=-X, depth=1, and root manual stack MUST still have Save!
        Forward(5), // segment 3: (-5,10)->(-10,10), depth=1
        Restore, // pops root Save -> (0,10), heading=+Y, depth=0
        Forward(10), // segment 4: (0,10)->(0,20), depth=0
      ],
      {
        handlers: {
          Save: (t) => t.push(),
          Restore: (t) => t.pop(),
          LeakyBranchOp: (t) => {
            t.push();
            t.turn(90);
            t.state.width = 9;
            t.forward(4);
          },
        },
      },
    );

    expect(res.segments).toHaveLength(5);
    expect(res.segments[0]!.depth).toBe(0);
    expect(res.segments[1]!.depth).toBe(1);
    expect(res.segments[2]!.depth).toBe(3);
    expect(res.segments[3]!.depth).toBe(1);
    expect(res.segments[3]!.width).toBe(1);
    expect(res.segments[3]!.to.x).toBeCloseTo(-10, 10);
    expect(res.segments[3]!.to.y).toBeCloseTo(10, 10);
    expect(res.segments[4]!.depth).toBe(0);
    expect(res.segments[4]!.from.x).toBeCloseTo(0, 10);
    expect(res.segments[4]!.from.y).toBeCloseTo(10, 10);
    expect(res.segments[4]!.to.x).toBeCloseTo(0, 10);
    expect(res.segments[4]!.to.y).toBeCloseTo(20, 10);
    expect(res.state.depth).toBe(0);

    // Unbalanced manual `t.pop()` inside `branch(...)` throws RangeError instead of popping structural branch state:
    expect(() =>
      interpretTurtle([branch(branch(BadPopOp))], {
        handlers: {
          BadPopOp: (t) => t.pop(),
        },
      }),
    ).toThrow(RangeError);

    // Unclosed manual `t.polygonBegin()` inside `branch(...)` or `polygon(...)` does not corrupt enclosing structural `polygon(...)`:
    const LeakyPolyBegin = primitive('LeakyPolyBegin');
    const BadPolyEnd = primitive('BadPolyEnd');
    const NestedManualPoly = primitive('NestedManualPoly');

    const isolatedPoly = interpretTurtle(
      [
        polygon(
          Move(10),
          TurnLeft(90),
          branch(LeakyPolyBegin, Move(5)),
          NestedManualPoly,
          Move(10),
          TurnLeft(90),
          Move(10),
        ),
      ],
      {
        handlers: {
          LeakyPolyBegin: (t) => t.polygonBegin(),
          NestedManualPoly: (t) => {
            t.polygonBegin();
            t.push();
            t.move(3);
            t.turn(120);
            t.move(3);
            t.turn(120);
            t.move(3);
            t.pop();
            t.polygonEnd();
          },
        },
      },
    );
    expect(isolatedPoly.polygons).toHaveLength(2);
    // Nested manual polygon emitted first (depth 0), followed by intact outer structural polygon (depth 0, 4 distinct perimeter points):
    expect(isolatedPoly.polygons[1]!.depth).toBe(0);
    expect(isolatedPoly.polygons[1]!.points).toHaveLength(4);

    // Unmatched manual `t.polygonEnd()` inside structural `polygon(...)` throws immediately inside the offending handler:
    let afterBadEndReached = false;
    const AfterBadEnd = primitive('AfterBadEnd');
    expect(() =>
      interpretTurtle([polygon(Move(10), BadPolyEnd, AfterBadEnd)], {
        handlers: {
          BadPolyEnd: (t) => t.polygonEnd(),
          AfterBadEnd: () => {
            afterBadEndReached = true;
          },
        },
      }),
    ).toThrow(/matching manual polygonBegin/);
    expect(afterBadEndReached).toBe(false);
  });

  it('renders valid SVG for empty, 1D-collinear, and 3D polygon+segment scenes', () => {
    const emptySvg = toSvg(interpretTurtle([]));
    expect(emptySvg).toContain('<svg ');
    expect(emptySvg).not.toContain('NaN');

    const singleLineSvg = toSvg(interpretTurtle([SetWidth(2), SetColor(-1), Forward(20)]), {
      background: '#fff"unsafe',
    });
    expect(singleLineSvg).toContain('<line ');
    expect(singleLineSvg).toContain('&quot;');
    expect(singleLineSvg).not.toContain('NaN');

    const polyScene = interpretTurtle([
      Forward(10),
      polygon(Move(4), TurnLeft(120), Move(4), TurnLeft(120), Move(4)),
    ]);
    const svg3d = toSvg(polyScene, { yaw: 30, pitch: -20, width: 400, height: 300 });
    expect(svg3d).toContain('<polygon ');
    expect(svg3d).toContain('<line ');
    expect(svg3d).not.toContain('NaN');

    expect(() => toSvg(polyScene, { width: 0 })).toThrow(RangeError);
    expect(() => toSvg(polyScene, { height: -10 })).toThrow(RangeError);
    expect(() => toSvg(polyScene, { padding: -1 })).toThrow(RangeError);
    expect(() => toSvg(polyScene, { yaw: Number.NaN })).toThrow(RangeError);
  });

  it('supports ABOP §2.5.2 explicit Vertex rib leaves, keeps empty/degenerate bounds null, clamps negative tropism, and depth-sorts 3D SVG', () => {
    // Empty or degenerate polygons emit 0 geometry and keep `bounds === null`:
    expect(interpretTurtle([polygon()]).bounds).toBeNull();
    expect(interpretTurtle([polygon(Vertex, Move(100), Vertex)]).bounds).toBeNull();

    // ABOP Fig. 2.20 cordate leaf style: multi-segment `Move` ribs inside `branch(...)` do NOT pollute explicit `Vertex` boundary:
    const cordate = interpretTurtle([
      polygon(
        Vertex,
        branch(TurnLeft(30), Move(5), Move(5), Vertex),
        branch(TurnLeft(60), Move(5), Move(5), Vertex),
        Move(12),
        Vertex,
      ),
    ]);
    expect(cordate.polygons).toHaveLength(1);
    expect(cordate.polygons[0]!.points).toHaveLength(4);

    // Negative tropism clamps cleanly at `-tropism.vector` without overshooting or oscillating:
    const negTrop = interpretTurtle([Forward(1), Forward(1), Forward(1)], {
      heading: { x: Math.sin((10 * Math.PI) / 180), y: -Math.cos((10 * Math.PI) / 180), z: 0 },
      tropism: { vector: { x: 0, y: 1, z: 0 }, susceptibility: -3.0 },
    });
    expect(negTrop.state.heading.x).toBeCloseTo(0, 12);
    expect(negTrop.state.heading.y).toBeCloseTo(-1, 12);

    // 3D painter's algorithm in `toSvg`: foreground polygon (z = +5) renders AFTER background line (z = -5):
    const scene3d = interpretTurtle([
      // Segment at z = -5:
      branch(PitchDown(90), Move(5), PitchUp(90), SetColor(0), Forward(10)),
      // Polygon at z = +5:
      branch(
        PitchUp(90),
        Move(5),
        PitchDown(90),
        SetColor(1),
        polygon(Move(4), TurnLeft(120), Move(4), TurnLeft(120), Move(4)),
      ),
    ]);
    const svg = toSvg(scene3d, { palette: ['#000000', '#00ff00'] });
    expect(svg.indexOf('<line ')).toBeLessThan(svg.indexOf('<polygon '));
  });

  it('narrows custom handlers across derived multi-primitive parametric unions', () => {
    const DragonEdge = primitive(
      'DragonEdge',
      (length: number, polarity: 1 | -1, gen: number) => ({ length, polarity, gen }),
    );
    const dragon = defineSystem({
      axiom: [DragonEdge(20, 1, 0)],
      rules: [
        rule(DragonEdge, ({ length, polarity, gen }) => [
          Yaw(polarity * 45),
          DragonEdge(length * Math.SQRT1_2, 1, gen + 1),
          Yaw(-polarity * 90),
          DragonEdge(length * Math.SQRT1_2, -1, gen + 1),
        ]),
      ],
    });
    const geom = interpretTurtle(derive(dragon, 2), {
      handlers: {
        DragonEdge: (turtle, mod) => {
          turtle.state.color = mod.polarity > 0 ? mod.gen : mod.gen + 1;
          turtle.forward(mod.length);
        },
      },
    });
    expect(geom.segments).toHaveLength(4);
  });
});
