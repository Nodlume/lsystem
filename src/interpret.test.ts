import { describe, expect, it } from 'vitest';
import {
  Cut,
  branch,
  countByKind,
  defineSystem,
  derive,
  flattenWord,
  formatWord,
  interpretState,
  measureWord,
  polygon,
  primitive,
  rule,
  walkWord,
} from './index.js';

describe('interpretState (generic non-graphical L-system domains)', () => {
  it('interprets a polyphonic musical L-system with automatic chord/branch state stacking', () => {
    const Note = primitive('Note');
    const Transpose = primitive('Transpose', (semitones: number) => ({ semitones }));
    const Faster = primitive('Faster', (factor: number) => ({ factor }));

    interface MidiEvent {
      readonly time: number;
      readonly pitch: number;
      readonly duration: number;
      readonly voiceDepth: number;
    }

    const scoreSystem = defineSystem({
      axiom: [Note],
      rules: [
        rule(Note, () => [
          Note,
          // Harmony branch plays simultaneously from current `time` without advancing main melody clock!
          branch(Transpose(4), Faster(2), Note, Transpose(3), Note),
          Transpose(7),
          Note,
        ]),
      ],
    });

    const word = derive(scoreSystem, 1);
    const { outputs, state } = interpretState(word, {
      initialState: { time: 0, pitch: 60, duration: 1 },
      outputs: [] as MidiEvent[],
      handlers: {
        Note: (_m, { state: s, depth, emit }) => {
          emit({ time: s.time, pitch: s.pitch, duration: s.duration, voiceDepth: depth });
          s.time += s.duration;
        },
        Transpose: ({ semitones }, { state: s }) => {
          s.pitch += semitones;
        },
        Faster: ({ factor }, { state: s }) => {
          s.duration /= factor;
        },
      },
    });

    expect(outputs).toEqual([
      // Root C4 from t=0..1
      { time: 0, pitch: 60, duration: 1, voiceDepth: 0 },
      // Branch arpeggio starting at t=1 (E4 0.5s, G4 0.5s)
      { time: 1, pitch: 64, duration: 0.5, voiceDepth: 1 },
      { time: 1.5, pitch: 67, duration: 0.5, voiceDepth: 1 },
      // Main melody resumes at t=1 (unaffected by branch clock/duration/pitch!), transposed +7 -> G4 1s
      { time: 1, pitch: 67, duration: 1, voiceDepth: 0 },
    ]);
    expect(state).toEqual({ time: 2, pitch: 67, duration: 1 });
  });

  it('interprets a 2D dungeon room-and-corridor layout grammar', () => {
    const Room = primitive('Room', (kindName: 'spawn' | 'hall' | 'vault') => ({ kindName }));
    const StepGrid = primitive('StepGrid', (dx: number, dy: number) => ({ dx, dy }));

    const dungeon = defineSystem({
      axiom: [Room('spawn')],
      rules: [
        rule(Room, (r) =>
          r.kindName === 'spawn'
            ? [
                Room('hall'),
                branch(StepGrid(0, 1), Room('vault')),
                StepGrid(1, 0),
                Room('hall'),
              ]
            : [r],
        ),
      ],
    });

    const initial = { x: 0, y: 0, visited: new Set<string>(), meta: new Map<string, number>() };
    const result = interpretState(derive(dungeon, 1), {
      initialState: initial,
      handlers: {
        Room: ({ kindName }, { state, emit }) => {
          state.visited.add(`${state.x},${state.y}`);
          state.meta.set(kindName, (state.meta.get(kindName) ?? 0) + 1);
          emit({ kindName, x: state.x, y: state.y });
        },
        StepGrid: ({ dx, dy }, { state }) => {
          state.x += dx;
          state.y += dy;
        },
      },
    });

    // Original initialState object was never mutated:
    expect(initial.visited.size).toBe(0);
    expect(result.outputs).toEqual([
      { kindName: 'hall', x: 0, y: 0 },
      { kindName: 'vault', x: 0, y: 1 },
      { kindName: 'hall', x: 1, y: 0 },
    ]);
    expect([...result.state.visited]).toEqual(['0,0', '1,0']);
  });

  it('handles undefined state values on the stack and guards empty popState()', () => {
    const Toggle = primitive('Toggle');
    const Read = primitive('Read');

    const res = interpretState([Read, branch(Toggle, Read), Read], {
      initialState: undefined as number | undefined,
      outputs: [] as (number | undefined)[],
      handlers: {
        Toggle: (_m, ctx) => {
          ctx.state = 99;
        },
        Read: (_m, ctx) => {
          ctx.emit(ctx.state);
        },
      },
    });

    expect(res.outputs).toEqual([undefined, 99, undefined]);

    expect(() =>
      interpretState([Toggle], {
        initialState: 0,
        handlers: {
          Toggle: (_m, ctx) => {
            ctx.popState();
          },
        },
      }),
    ).toThrow(RangeError);
  });

  it('stops axis execution at Cut and invokes fallback / lifecycle hooks', () => {
    const A = primitive('A');
    const log: string[] = [];

    interpretState([A, branch(A, Cut, A), polygon(A)], {
      initialState: { n: 0 },
      handlers: {},
      fallback: (_m, { depth, polygonDepth }) => {
        log.push(`mod(d=${depth},p=${polygonDepth})`);
      },
      onBranchEnter: () => log.push('b+'),
      onBranchExit: () => log.push('b-'),
      onPolygonEnter: () => log.push('p+'),
      onPolygonExit: () => log.push('p-'),
    });

    expect(log).toEqual([
      'mod(d=0,p=0)',
      'b+',
      'mod(d=1,p=0)',
      'b-',
      'p+',
      'mod(d=0,p=1)',
      'p-',
    ]);
  });

  it('clones TypedArrays, custom class prototypes, and cyclic state references across branches', () => {
    const Mutate = primitive('Mutate', (delta: number) => ({ delta }));

    class Cursor {
      constructor(public pos: number) {}
      advance(d: number): void {
        this.pos += d;
      }
    }

    interface CyclicNode {
      label: string;
      self?: CyclicNode;
    }
    const rootCyc: CyclicNode = { label: 'root' };
    rootCyc.self = rootCyc;

    const res = interpretState([Mutate(2), branch(Mutate(10)), Mutate(3)], {
      initialState: {
        matrix: new Float32Array([1, 2]),
        cursor: new Cursor(0),
        cyc: rootCyc,
      },
      handlers: {
        Mutate: ({ delta }, { state }) => {
          state.matrix[0] = (state.matrix[0] ?? 0) + delta;
          state.cursor.advance(delta);
          state.cyc.label = `d=${delta}`;
        },
      },
    });

    expect(res.state.matrix).toBeInstanceOf(Float32Array);
    expect(Array.from(res.state.matrix)).toEqual([6, 2]);
    expect(res.state.cursor).toBeInstanceOf(Cursor);
    expect(res.state.cursor.pos).toBe(5);
    expect(res.state.cyc.self).toBe(res.state.cyc);
    expect(res.state.cyc.label).toBe('d=3');
    // Original cyclic node was not mutated:
    expect(rootCyc.label).toBe('root');
  });

  it('isolates branch(...) state restoration and depth from manual pushState/popState calls', () => {
    const Save = primitive('Save');
    const Restore = primitive('Restore');
    const Add = primitive('Add', (n: number) => ({ n }));
    const Read = primitive('Read');

    // 1. Unbalanced manual `pushState()` inside `branch(...)` must NOT corrupt parent state, parent manual stack, or `depth`:
    const res = interpretState(
      [
        Add(1),
        Save,
        Add(10),
        branch(
          Add(100),
          Save, // unbalanced manual push inside branch!
          Add(1000),
          Read,
        ),
        Read, // must see state=11, depth=1 (from root Save)
        Restore, // must restore root Save -> state=1, depth=0
        Read,
      ],
      {
        initialState: { v: 0 },
        outputs: [] as Array<{ v: number; depth: number }>,
        handlers: {
          Save: (_m, ctx) => ctx.pushState(),
          Restore: (_m, ctx) => ctx.popState(),
          Add: ({ n }, { state }) => {
            state.v += n;
          },
          Read: (_m, { state, depth, emit }) => {
            emit({ v: state.v, depth });
          },
        },
      },
    );

    expect(res.outputs).toEqual([
      { v: 1111, depth: 3 },
      { v: 11, depth: 1 },
      { v: 1, depth: 0 },
    ]);
    expect(res.state).toEqual({ v: 1 });

    // 2. Unbalanced manual `popState()` inside `branch(...)` throws immediately rather than popping parent branch state:
    expect(() =>
      interpretState([Add(5), branch(branch(Restore)), Read], {
        initialState: { v: 0 },
        handlers: {
          Restore: (_m, ctx) => ctx.popState(),
          Add: ({ n }, { state }) => {
            state.v += n;
          },
        },
      }),
    ).toThrow(RangeError);
  });

  it('clones Node Buffer instances in defaultCloneValue without triggering DEP0005 deprecation warnings', () => {
    const BufCtor = (
      globalThis as {
        Buffer?: {
          from(data: readonly number[]): Uint8Array;
          isBuffer(v: unknown): boolean;
        };
      }
    ).Buffer;
    expect(BufCtor).toBeDefined();

    const proc = (
      globalThis as {
        process?: {
          on(event: 'warning', listener: (w: { code?: string; message?: string }) => void): void;
          off(event: 'warning', listener: (w: { code?: string; message?: string }) => void): void;
        };
      }
    ).process;

    const warnings: string[] = [];
    const onWarning = (w: { code?: string; message?: string }): void => {
      warnings.push(`${w.code ?? ''}:${w.message ?? ''}`);
    };
    proc?.on('warning', onWarning);

    try {
      const WriteByte = primitive('WriteByte', (idx: number, val: number) => ({ idx, val }));
      const origBuf = BufCtor!.from([10, 20, 30]);
      const slabSlice = BufCtor!.from([100, 110, 120, 130]).subarray(1, 3);
      const origPlain = new Uint8Array([4, 5]);
      const origSab = new SharedArrayBuffer(3);
      new Uint8Array(origSab).set([7, 8, 9]);

      const res = interpretState([WriteByte(0, 11), branch(WriteByte(0, 99)), WriteByte(1, 22)], {
        initialState: { buf: origBuf, sub: slabSlice, plain: origPlain, sab: origSab },
        handlers: {
          WriteByte: ({ idx, val }, { state }) => {
            state.buf[idx] = val;
            if (idx < state.sub.length) {
              state.sub[idx] = val;
            }
            if (idx < state.plain.length) {
              state.plain[idx] = val;
            }
            new Uint8Array(state.sab)[idx] = val;
          },
        },
      });

      expect(BufCtor!.isBuffer(res.state.buf)).toBe(true);
      expect(BufCtor!.isBuffer(res.state.sub)).toBe(true);
      expect(BufCtor!.isBuffer(res.state.plain)).toBe(false);
      expect(res.state.sab).toBeInstanceOf(SharedArrayBuffer);
      expect(Array.from(res.state.buf)).toEqual([11, 22, 30]);
      expect(Array.from(origBuf)).toEqual([10, 20, 30]);
      expect(Array.from(res.state.sub)).toEqual([11, 22]);
      expect(Array.from(slabSlice)).toEqual([110, 120]);
      expect(Array.from(res.state.plain)).toEqual([11, 22]);
      expect(Array.from(origPlain)).toEqual([4, 5]);
      expect(Array.from(new Uint8Array(res.state.sab))).toEqual([11, 22, 9]);
      expect(Array.from(new Uint8Array(origSab))).toEqual([7, 8, 9]);
      expect(warnings).toEqual([]);
    } finally {
      proc?.off('warning', onWarning);
    }
  });
});

describe('word traversal, measurement & formatting utilities', () => {
  it('walks, flattens, counts, measures, and formats complex nested words', () => {
    const A = primitive('A');
    const Param = primitive('Param', (arr: number[], obj: { ok: boolean }) => ({ arr, obj }));
    const w = [A, branch(Param([1, 2], { ok: true }), polygon(A), Cut)];

    expect(flattenWord(w)).toEqual([A, Param([1, 2], { ok: true }), A]);
    expect(countByKind(w)).toEqual({ A: 2, Param: 1 });
    expect(measureWord(w)).toEqual({
      modules: 3,
      branches: 1,
      polygons: 1,
      cuts: 1,
      maxDepth: 1,
    });

    const events: string[] = [];
    walkWord(w, {
      onModule: (m, d) => events.push(`${m.kind}@${d}`),
      onBranchEnter: (_b, d) => events.push(`[${d}`),
      onBranchExit: (_b, d) => events.push(`]${d}`),
      onPolygonEnter: (_p, d) => events.push(`{${d}`),
      onPolygonExit: (_p, d) => events.push(`}${d}`),
      onCut: (d) => events.push(`%@${d}`),
    });
    expect(events).toEqual(['A@0', '[0', 'Param@1', '{1', 'A@1', '}1', '%@1', ']0']);

    expect(formatWord(w)).toBe('A [Param(arr=[1, 2], obj={ok: true}) {A} %]');
  });
});
