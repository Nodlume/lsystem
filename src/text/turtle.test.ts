import { describe, expect, it, vi } from 'vitest';
import type { Turtle } from '../turtle.js';
import { TEXT_COMMANDS, interpretText, turtleSettings } from './turtle.js';
import { parseTextWord, type TextModule } from './word.js';

describe('TEXT_COMMANDS', () => {
  it('binds the standard ABOP symbols and is frozen', () => {
    expect(TEXT_COMMANDS.F).toBe('forward');
    expect(TEXT_COMMANDS.f).toBe('move');
    expect(TEXT_COMMANDS['+']).toBe('turnLeft');
    expect(TEXT_COMMANDS['-']).toBe('turnRight');
    expect(TEXT_COMMANDS['|']).toBe('reverse');
    expect(TEXT_COMMANDS.A).toBeUndefined();
    expect(Object.isFrozen(TEXT_COMMANDS)).toBe(true);
  });
});

describe('interpretText', () => {
  it('draws forward with the default step and turns left by the default angle', () => {
    const result = interpretText(parseTextWord('F+F'));
    expect(result.segments).toHaveLength(2);
    expect(result.segments[0]!.from).toEqual({ x: 0, y: 0, z: 0 });
    expect(result.segments[0]!.to).toEqual({ x: 0, y: 10, z: 0 });
    expect(result.segments[1]!.to.x).toBeCloseTo(-10);
    expect(result.segments[1]!.to.y).toBeCloseTo(10);
  });

  it('turns right with "-" and uses a first parameter to override distance and angle', () => {
    const result = interpretText(parseTextWord('-(45)F(5)'), { angle: 90 });
    const seg = result.segments[0]!;
    expect(seg.to.x).toBeCloseTo(5 * Math.sin(Math.PI / 4));
    expect(seg.to.y).toBeCloseTo(5 * Math.cos(Math.PI / 4));
  });

  it('moves without drawing for "f" and reverses with "|"', () => {
    const result = interpretText(parseTextWord('f(4)|F(4)'));
    expect(result.segments).toHaveLength(1);
    expect(result.segments[0]!.from.y).toBeCloseTo(4);
    expect(result.segments[0]!.to.y).toBeCloseTo(0);
  });

  it('applies the angle option to pitch and roll symbols', () => {
    const pitched = interpretText(parseTextWord('&F'), { angle: 90 });
    expect(pitched.segments[0]!.to.z).toBeCloseTo(-10);
    const pitchedUp = interpretText(parseTextWord('^F'), { angle: 90 });
    expect(pitchedUp.segments[0]!.to.z).toBeCloseTo(10);
  });

  it('skips unbound symbols such as A and X', () => {
    const result = interpretText(parseTextWord('AXF(3)A(1,2)'));
    expect(result.segments).toHaveLength(1);
    expect(result.state.position.y).toBeCloseTo(3);
  });

  it('scales and sets width with "!" and "#"', () => {
    const dec = interpretText(parseTextWord('!F'), { width: 2, widthFactor: 0.5 });
    expect(dec.segments[0]!.width).toBeCloseTo(1);
    const inc = interpretText(parseTextWord('#F'), { width: 2, widthFactor: 0.5 });
    expect(inc.segments[0]!.width).toBeCloseTo(4);
    const set = interpretText(parseTextWord('!(7)F'));
    expect(set.segments[0]!.width).toBe(7);
  });

  it('increments, decrements and sets color with quote symbols', () => {
    const result = interpretText(parseTextWord(`'F'F"F'(5)F`), { color: 0 });
    expect(result.segments.map((s) => s.color)).toEqual([1, 2, 1, 5]);
  });

  it('restores state after a branch and records branch depth', () => {
    const result = interpretText(parseTextWord('F[+F]F'));
    expect(result.segments.map((s) => s.depth)).toEqual([0, 1, 0]);
    expect(result.segments[2]!.from.y).toBeCloseTo(10);
    expect(result.segments[2]!.to.y).toBeCloseTo(20);
  });

  it('emits a polygon from a brace scope', () => {
    const result = interpretText(parseTextWord('{F+F+F}'));
    expect(result.polygons).toHaveLength(1);
    expect(result.polygons[0]!.points.length).toBeGreaterThanOrEqual(3);
  });

  it('stops interpreting the rest of a scope at a cut', () => {
    const result = interpretText(parseTextWord('F[F%F]F'));
    expect(result.segments).toHaveLength(3);
  });

  it('lets options.commands rebind a symbol to a built-in action', () => {
    const result = interpretText(parseTextWord('FXF'), { commands: { X: 'forward', F: 'ignore' } });
    expect(result.segments).toHaveLength(1);
  });

  it('calls a custom handler with the turtle and the module', () => {
    const handler = vi.fn<(turtle: Turtle, module: TextModule) => void>((turtle, module) => {
      turtle.forward(module.params[0] ?? 1);
    });
    const result = interpretText(parseTextWord('L(3)'), { commands: { L: handler } });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]![1]).toEqual({ kind: 'L', params: [3] });
    expect(result.segments[0]!.to.y).toBeCloseTo(3);
  });

  it('does not mutate the shared TEXT_COMMANDS when merging commands', () => {
    interpretText(parseTextWord('F'), { commands: { Z: 'forward' } });
    expect(TEXT_COMMANDS.Z).toBeUndefined();
  });

  it('returns an empty result for an empty word', () => {
    const result = interpretText([]);
    expect(result.segments).toEqual([]);
    expect(result.polygons).toEqual([]);
    expect(result.bounds).toBeNull();
  });

  it('propagates turtle option validation errors', () => {
    expect(() => interpretText([], { angle: Number.NaN })).toThrow(RangeError);
  });
});

describe('turtleSettings', () => {
  it('converts numeric settings, mapping widthfactor to widthFactor', () => {
    expect(turtleSettings({ angle: '25.7', step: '3', width: '2', widthfactor: '0.9' })).toEqual({
      angle: 25.7,
      step: 3,
      width: 2,
      widthFactor: 0.9,
    });
  });

  it('omits missing and non-numeric settings', () => {
    expect(turtleSettings({ angle: 'abc', step: 'Infinity', other: '5' })).toEqual({});
    expect(turtleSettings({})).toEqual({});
  });

  it('can be spread straight into interpretText', () => {
    const result = interpretText(parseTextWord('F'), turtleSettings({ step: '7' }));
    expect(result.segments[0]!.to.y).toBeCloseTo(7);
  });
});
