/**
 * Deterministic 32-bit seeded PRNG (Mulberry32).
 * Produces identical sequences across V8, SpiderMonkey, JavaScriptCore, and Node.
 */
export interface SeededRng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform float in [min, max). */
  range(min: number, max: number): number;
  /** Uniform integer in [min, max] (inclusive). */
  int(min: number, max: number): number;
  /** Uniform float in [-1, 1). */
  signed(): number;
  /** Derive an independent deterministic child stream from current state and salt. */
  fork(salt: number): SeededRng;
  /** Current unsigned 32-bit internal state. */
  getState(): number;
}

export function createSeededRng(seed = 1): SeededRng {
  let state = (seed >>> 0) || 1;

  function nextUint32(): number {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }

  function next(): number {
    return nextUint32() / 4294967296;
  }

  function range(min: number, max: number): number {
    return min + next() * (max - min);
  }

  function int(min: number, max: number): number {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (hi <= lo) return lo;
    return lo + Math.floor(next() * (hi - lo + 1));
  }

  function signed(): number {
    return next() * 2 - 1;
  }

  function fork(salt: number): SeededRng {
    // Mix state and salt with MurmurHash3 finalizer constants without advancing parent stream
    let h = (state ^ Math.imul((salt >>> 0) + 0x9e3779b9, 0x85ebca6b)) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
    return createSeededRng(h || 1);
  }

  function getState(): number {
    return state >>> 0;
  }

  return { next, range, int, signed, fork, getState };
}
