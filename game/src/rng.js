// Seeded deterministic random helpers for Ember Courier.
// Every random-looking value in the game comes from these functions so a
// given seed always produces the same world, gusts and particle sparkle.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(x, y, seed) {
  let h = (seed >>> 0) ^ Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Smooth 1-D value noise over an integer tick, used for wind gusts.
export function gustNoise(tick, seed) {
  const cell = 90; // ticks per gust cell (1.5 s at 60 Hz)
  const i = Math.floor(tick / cell);
  const f = (tick - i * cell) / cell;
  const a = hash2(i, 77, seed);
  const b = hash2(i + 1, 77, seed);
  const s = f * f * (3 - 2 * f);
  return a + (b - a) * s; // 0..1
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function dist2d(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  return Math.sqrt(dx * dx + dy * dy);
}
