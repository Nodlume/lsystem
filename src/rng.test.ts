import { describe, expect, it } from 'vitest';
import { createRandom, hashSeed, randomBetween } from './rng.js';

function take(random: () => number, n: number): number[] {
  return Array.from({ length: n }, () => random());
}

describe('hashSeed', () => {
  it('is deterministic and returns an unsigned 32-bit integer', () => {
    for (const seed of [0, 1, -1, 42, 2 ** 31, Number.MAX_SAFE_INTEGER, 'abc', '', 0.5]) {
      const h = hashSeed(seed);
      expect(h).toBe(hashSeed(seed));
      expect(Number.isInteger(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThanOrEqual(0xffffffff);
    }
  });

  it('distinguishes non-integer numbers, strings and neighbouring integers', () => {
    expect(hashSeed(0.25)).not.toBe(hashSeed(0.75));
    expect(hashSeed(0)).not.toBe(hashSeed(1));
    expect(hashSeed('a')).not.toBe(hashSeed('b'));
    expect(hashSeed('')).not.toBe(0);
  });

  it('handles non-finite numbers without throwing', () => {
    expect(() => hashSeed(NaN)).not.toThrow();
    expect(hashSeed(Infinity)).not.toBe(hashSeed(-Infinity));
  });
});

describe('createRandom', () => {
  it('produces the same sequence for the same seed', () => {
    expect(take(createRandom(123), 20)).toEqual(take(createRandom(123), 20));
    expect(take(createRandom('forest'), 20)).toEqual(take(createRandom('forest'), 20));
  });

  it('defaults to seed 0', () => {
    expect(take(createRandom(), 10)).toEqual(take(createRandom(0), 10));
  });

  it('produces different sequences for different seeds', () => {
    expect(take(createRandom(1), 5)).not.toEqual(take(createRandom(2), 5));
    expect(take(createRandom('a'), 5)).not.toEqual(take(createRandom('b'), 5));
  });

  it('keeps values within [0, 1) and roughly uniform', () => {
    const values = take(createRandom(7), 10000);
    expect(values.every((v) => v >= 0 && v < 1)).toBe(true);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    expect(mean).toBeGreaterThan(0.45);
    expect(mean).toBeLessThan(0.55);
  });

  it('keeps independent generators independent', () => {
    const a = createRandom(5);
    const b = createRandom(5);
    a();
    a();
    expect(b()).toBe(take(createRandom(5), 1)[0]);
  });
});

describe('randomBetween', () => {
  it('maps the source linearly onto [min, max)', () => {
    expect(randomBetween(() => 0, 10, 20)).toBe(10);
    expect(randomBetween(() => 0.5, 10, 20)).toBe(15);
    expect(randomBetween(() => 0.25, -4, 4)).toBe(-2);
  });

  it('stays in range for a seeded generator', () => {
    const random = createRandom('range');
    for (let i = 0; i < 500; i++) {
      const v = randomBetween(random, -5, 5);
      expect(v).toBeGreaterThanOrEqual(-5);
      expect(v).toBeLessThan(5);
    }
  });

  it('returns min when the range is empty', () => {
    expect(randomBetween(createRandom(1), 3, 3)).toBe(3);
  });

  it('consumes exactly one draw per call', () => {
    const a = createRandom(9);
    const b = createRandom(9);
    randomBetween(a, 0, 1);
    b();
    expect(a()).toBe(b());
  });
});
