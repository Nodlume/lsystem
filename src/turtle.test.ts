import { describe, expect, it } from 'vitest';
import { parseLSystem } from './parse.js';
import { derive } from './rewrite.js';
import { Turtle, interpret } from './turtle.js';
import { parseWord } from './word.js';

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

describe('turtle', () => {
  it('draws a closed square and reports bounds', () => {
    const r = interpret(parseWord('F+F+F+F'), { angle: 90, step: 10 });
    expect(r.segments).toHaveLength(4);
    const last = r.segments[3].to;
    expect(near(last.x, 0) && near(last.y, 0)).toBe(true);
    const b = r.bounds!;
    expect([b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].map((n) => Math.round(n * 1e9) / 1e9 + 0)).toEqual([-10, 0, 0, 0, 10, 0]);
  });

  it('+ turns left (counter-clockwise with y up)', () => {
    const r = interpret(parseWord('+F'), { angle: 90, step: 1 });
    expect(near(r.segments[0].to.x, -1)).toBe(true);
    expect(near(r.segments[0].to.y, 0)).toBe(true);
  });

  it('push/pop restores state and tracks depth', () => {
    const r = interpret(parseWord('F[+F]F'), { angle: 90, step: 1 });
    expect(r.segments).toHaveLength(3);
    expect(r.segments[1].depth).toBe(1);
    expect(r.segments[2].depth).toBe(0);
    expect(r.segments[2].from).toEqual({ x: 0, y: 1, z: 0 });
    expect(r.segments[2].to).toEqual({ x: 0, y: 2, z: 0 });
    expect(() => interpret(parseWord(']'))).toThrow(/without matching/);
  });

  it('uses module parameters for distance, angle, width and color', () => {
    const r = interpret(parseWord("!(3)'(2)F(5)+(45)F(1)"), { angle: 90, step: 10 });
    expect(r.segments[0].width).toBe(3);
    expect(r.segments[0].color).toBe(2);
    expect(r.segments[0].to.y).toBe(5);
    const d = r.segments[1];
    expect(near(d.to.x - d.from.x, -Math.SQRT1_2)).toBe(true);
    expect(near(d.to.y - d.from.y, Math.SQRT1_2)).toBe(true);
  });

  it('! scales width by widthFactor without a parameter', () => {
    const r = interpret(parseWord('F!F!F'), { width: 10, widthFactor: 0.5 });
    expect(r.segments.map((s) => s.width)).toEqual([10, 5, 2.5]);
  });

  it('pitch and roll move out of the plane', () => {
    const r = interpret(parseWord('&F'), { angle: 90, step: 1 });
    expect(near(r.segments[0].to.z, -1)).toBe(true);
    const roll = interpret(parseWord('\\&F'), { angle: 90, step: 1 });
    // After rolling 90° about the heading, pitching moves sideways instead of in z.
    expect(near(roll.segments[0].to.z, 0)).toBe(true);
    expect(near(Math.abs(roll.segments[0].to.x), 1)).toBe(true);
  });

  it('reverse flips heading', () => {
    const r = interpret(parseWord('F|F'), { step: 1 });
    expect(near(r.segments[1].to.y, 0)).toBe(true);
  });

  it('collects polygons', () => {
    const r = interpret(parseWord('{F+F+F}'), { angle: 120, step: 1 });
    expect(r.polygons).toHaveLength(1);
    expect(r.polygons[0].points).toHaveLength(4);
    expect(r.segments).toHaveLength(3);
    expect(() => interpret(parseWord('}'))).toThrow(/without matching/);
  });

  it('honours custom commands and ignore', () => {
    const r = interpret(parseWord('AFB'), { step: 1, commands: { A: 'forward', F: 'ignore', B: (t) => t.turn(90) } });
    expect(r.segments).toHaveLength(1);
    expect(near(r.state.heading.x, -1)).toBe(true);
  });

  it('end-to-end: Koch snowflake is closed', () => {
    const sys = parseLSystem('axiom: F--F--F\nangle: 60\nF -> F+F--F+F');
    const r = interpret(derive(sys, 3), { angle: 60, step: 1 });
    expect(r.segments).toHaveLength(3 * 4 ** 3);
    const end = r.state.position;
    expect(near(end.x, 0) && near(end.y, 0)).toBe(true);
  });

  it('Turtle class can be driven directly', () => {
    const t = new Turtle({ step: 2 });
    t.forward();
    t.turn(-90);
    t.forward(3);
    expect(t.state.position).toEqual({ x: 3, y: 2, z: 0 });
    expect(t.bounds!.max).toEqual({ x: 3, y: 2, z: 0 });
  });
});
