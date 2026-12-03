/** A uniform pseudo-random number generator returning values in `[0, 1)`. */
export type RandomSource = () => number;

/**
 * Hash a numeric or string seed into an unsigned 32-bit integer.
 * Non-integer numbers (e.g. `0.25` vs `0.75`) and strings are hashed with FNV-1a
 * followed by a Murmur3 avalanche finalizer so distinct inputs never alias to `0`.
 */
export function hashSeed(seed: number | string): number {
  if (typeof seed === 'number' && Number.isInteger(seed) && Number.isSafeInteger(seed)) {
    let h = seed | 0;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
  }
  const str = String(seed);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Create a deterministic `mulberry32` pseudo-random generator in `[0, 1)`.
 * Defaults to seed `0`.
 */
export function createRandom(seed: number | string = 0): RandomSource {
  let state = hashSeed(seed);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sample uniformly from `[min, max)`. */
export function randomBetween(random: RandomSource, min: number, max: number): number {
  return min + random() * (max - min);
}
