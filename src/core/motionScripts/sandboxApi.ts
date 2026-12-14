// The helpers custom motion scripts get as `h` (docs/motion-scripts.md → Custom motion scripts).
//
// Copied into the sandbox's worker as SOURCE TEXT (state/scriptSandbox.ts): `motionSandboxApi`
// must stay self-contained (no imports, nothing from outside the function). Its easing and
// sampling repeat core/easing.ts and core/interpolate.ts exactly for numbers; a test checks they
// agree. Colours are not blended here (sample gives the key before), and X / Y follow keys in a
// straight line (a curved motion path's bend is not followed).

/* eslint-disable @typescript-eslint/no-explicit-any */

export function motionSandboxApi() {
  type Key = { id?: string; time: number; value: any; easing: string; bezier?: number[]; pathIn?: any; pathOut?: any };
  type Target = { id: string; tracks: Record<string, Key[] | undefined>; base: Record<string, any> };

  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

  function cubicBezier(b: number[], x: number): number {
    const [x1, y1, x2, y2] = b;
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
    const sy = (t: number) => ((ay * t + by) * t + cy) * t;
    const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = sx(t) - x;
      if (Math.abs(err) < 1e-6) return sy(t);
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    let lo = 0, hi = 1;
    t = x;
    for (let i = 0; i < 40; i++) {
      const v = sx(t);
      if (Math.abs(v - x) < 1e-6) break;
      if (v < x) lo = t; else hi = t;
      t = (lo + hi) / 2;
    }
    return sy(t);
  }

  /** Progress u (0…1) through an easing: 'linear', 'easeIn', 'easeOut', 'easeInOut', 'backOut', 'hold', 'custom' (with bezier). */
  function ease(name: string, u: number, bezier?: number[]): number {
    const t = clamp(u, 0, 1);
    switch (name) {
      case 'linear': return t;
      case 'easeIn': return t * t * t;
      case 'easeOut': return 1 - Math.pow(1 - t, 3);
      case 'easeInOut': return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      case 'backOut': { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); }
      case 'hold': return t >= 1 ? 1 : 0;
      case 'custom': return cubicBezier(bezier ?? [0.25, 0.1, 0.25, 1], t);
      default: return t;
    }
  }

  /** The keys of a target's property (a copy; [] when it has none). */
  const keys = (target: Target, prop: string): Key[] => (target.tracks[prop] ?? []).map((k) => ({ ...k }));

  /** A list of keys at time t (numbers blend with the key's easing; anything else is the key before). */
  function valueOf(list: Key[], t: number, fallback: any): any {
    if (!list.length) return fallback;
    if (t <= list[0].time) return list[0].value;
    const last = list[list.length - 1];
    if (t >= last.time) return last.value;
    for (let i = 0; i < list.length - 1; i++) {
      const a = list[i], b = list[i + 1];
      if (t >= a.time && t <= b.time) {
        const span = b.time - a.time;
        const p = span <= 0 ? 1 : ease(a.easing, (t - a.time) / span, a.bezier);
        return typeof a.value === 'number' && typeof b.value === 'number' ? a.value + (b.value - a.value) * p : a.value;
      }
    }
    return last.value;
  }

  /** A target's property at time t, as the editor plays it (its resting value when it has no keys). */
  const sample = (target: Target, prop: string, t: number): any => valueOf(target.tracks[prop] ?? [], t, target.base?.[prop]);

  /** Every frame from the range's start to its end (both included). */
  function frames(input: { range: { start: number; end: number }; fps: number }, step = 1): number[] {
    const { start, end } = input.range, f = input.fps;
    const out: number[] = [];
    for (let i = Math.ceil(start * f - 1e-9); i / f <= end + 1e-9; i += Math.max(1, Math.round(step))) out.push(i / f);
    if (!out.length || out[0] > start + 1e-9) out.unshift(start);
    if (out[out.length - 1] < end - 1e-9) out.push(end);
    return out;
  }

  /** A copy of the keys with one at time t (replacing a key within 0.1 ms of it). */
  function setKey(list: Key[], t: number, value: any, easing = 'easeInOut'): Key[] {
    const out = list.filter((k) => Math.abs(k.time - t) > 1e-4).map((k) => ({ ...k }));
    out.push({ time: t, value, easing });
    return out.sort((a, b) => a.time - b.time);
  }

  /**
   * The keys outside the range and on its edges, with `inside` put between. Where the track has no
   * key on an edge (a property with no keys yet), `inside`'s own key there is used, so the layer
   * stays as it was before and after the range.
   */
  function replace(list: Key[], range: { start: number; end: number }, inside: Key[]): Key[] {
    const near = (t: number, e: number) => Math.abs(t - e) <= 1e-4;
    const keep = list.filter((k) => k.time <= range.start + 1e-4 || k.time >= range.end - 1e-4).map((k) => ({ ...k }));
    const add = inside.filter((k) => (k.time > range.start + 1e-4 && k.time < range.end - 1e-4) || (near(k.time, range.start) && !keep.some((x) => near(x.time, range.start))) || (near(k.time, range.end) && !keep.some((x) => near(x.time, range.end)))).map((k) => ({ ...k }));
    return [...keep, ...add].sort((a, b) => a.time - b.time);
  }

  /** The keys strictly inside the range. */
  const between = (list: Key[], range: { start: number; end: number }): Key[] => list.filter((k) => k.time > range.start + 1e-4 && k.time < range.end - 1e-4).map((k) => ({ ...k }));

  /** One key per moment (times and values side by side), all with the same easing. */
  const keysFrom = (times: number[], values: any[], easing = 'linear'): Key[] => times.map((t, i) => ({ time: t, value: values[i], easing }));

  /** random(seed): rnd() gives 0…1, the same each run for the same seed. */
  function random(seed: number) {
    let a = (Math.floor(seed) >>> 0) || 1;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  }

  /** noise(seed): n(t) gives a smooth wander between −1 and 1 (about one swing per unit of t). */
  function noise(seed: number) {
    const rnd = random(seed), table: number[] = [];
    for (let i = 0; i < 256; i++) table.push(rnd() * 2 - 1);
    return (t: number) => {
      const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f);
      const a = table[((i % 256) + 256) % 256], b = table[(((i + 1) % 256) + 256) % 256];
      return a + (b - a) * u;
    };
  }

  /**
   * follow(values, fps, stiffness?, wobble?): the values as a spring chasing them would go: it lags
   * and catches up (stiffness 0 floppy … 1 stiff), swinging past more with wobble (0 … 1). One
   * value per frame in, one per frame out. For follow-through and overlap.
   */
  function follow(values: number[], fps: number, stiffness = 0.5, wobble = 0.3): number[] {
    if (!values.length) return [];
    const w = 2 * Math.PI * Math.pow(8, clamp(stiffness, 0, 1)), z = 1 - 0.95 * clamp(wobble, 0, 1);
    const n = 8, dt = 1 / (fps * n);
    let x = values[0], v = 0;
    const out = [x];
    for (let i = 1; i < values.length; i++) {
      const a = values[i - 1], b = values[i];
      for (let k = 0; k < n; k++) {
        // Damped by its own speed (not the target's): it trails a moving target, and with no
        // wobble it never swings past.
        const target = a + ((b - a) * (k + 1)) / n;
        v += (-w * w * (x - target) - 2 * z * w * v) * dt;
        x += v * dt;
      }
      out.push(x);
    }
    return out;
  }

  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const round = (v: number, places = 2) => { const k = Math.pow(10, places); return Math.round(v * k) / k; };

  /** An empty result to fill in: set (whole tracks) and note. */
  const result = () => ({ set: [] as any[], note: '' as string, duration: undefined as number | undefined });

  /**
   * Puts a whole new track in the result. fewer: menagori keeps only the keys needed to look the
   * same inside the range (for a key on every frame).
   */
  function set(out: { set: any[] }, target: Target | string, prop: string, list: Key[], options?: { fewer?: boolean }) {
    out.set.push({ id: typeof target === 'string' ? target : target.id, prop, keys: list, ...(options?.fewer ? { fewer: true } : {}) });
  }

  return { ease, easings: ['linear', 'easeIn', 'easeOut', 'easeInOut', 'backOut', 'hold'], sample, keys, valueOf, frames, setKey, replace, between, keysFrom, random, noise, follow, lerp, clamp, round, result, set };
}
