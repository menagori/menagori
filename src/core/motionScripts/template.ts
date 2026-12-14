// What a new custom motion script starts as: every input field, the result and every helper with a
// line each, then a working script (Shake). A new helper in sandboxApi.ts goes in this list too.

export const MOTION_SCRIPT_TEMPLATE = `// A custom motion script. menagori calls run(input, h) and uses what it returns.
// It runs on what the Motion tool has: the time lasso, the selected layers, or the whole animation.
//
// INPUT
//   input.range    { start, end }: the stretch of time, in seconds
//   input.fps, input.duration
//   input.targets  the layers: [{ id, name, type, order, at, anchor, base, tracks }]
//                  tracks: { x: [{ time, value, easing }], rotation: [...], ... }, each split
//                  exactly at the range's edges (so keys there exist); base: the resting values
//                  (x, y, rotation, scale, opacity, fill …); at: its pivot on the artboard at the
//                  start; order: its place in Layers (0 is the top); box: { x, y, width, height },
//                  where its drawing is on the artboard at the start (pieces cut from one
//                  shape share its pivot: tell them apart by their boxes)
//   input.values   your settings (below), by key
//
// RESULT: h.result() makes an empty one to fill in:
//   set:  whole new tracks, h.set(out, target, 'x', keys). Keys outside the range should stay as
//         they were: h.replace(keys, input.range, inside) keeps them and puts yours between.
//         An empty list removes the track. Numbers for x, y, rotation, scale, opacity …;
//         colours ('#ff8800') for fill and stroke.
//   note: said after running    duration: make the animation at least this long (seconds)
//   Easings: linear, easeIn, easeOut, easeInOut, backOut, hold (or custom with bezier: [x1, y1, x2, y2]).
//
// HELPERS (h.…)
//  Reading   sample(target, prop, t): the value at t, as it plays   keys(target, prop): a copy of its keys
//            valueOf(keys, t, fallback): any list of keys at t     frames(input, step?): every frame in the range
//  Writing   setKey(keys, t, value, easing?): a copy with a key at t   keysFrom(times, values, easing?)
//            replace(keys, input.range, inside): keys outside the range, yours inside (your
//            keys on the edges count where the track has none there)
//            between(keys, input.range): the keys inside the range
//            set(out, target, prop, keys, { fewer: true }?): put a track in the result; fewer: menagori
//            keeps only the keys needed to look the same (for a key on every frame)
//  Motion    ease(name, u, bezier?): 0…1 through an easing
//            follow(values, fps, stiffness?, wobble?): one value per frame, as a spring chasing
//            them (it lags and swings past: follow-through)
//            noise(seed): n(t), a smooth wander between −1 and 1   random(seed): rnd() gives 0…1
//  Numbers   lerp(a, b, t)  clamp(v, lo, hi)  round(v, places?)
//
// The keys must stay on time: put them on frames (h.frames) unless you mean to.

const settings = [
  { key: 'amount', label: 'Amount', kind: 'number', unit: 'px', min: 0, max: 60, default: 8,
    tip: 'How far it shakes: small trembles, large rattles' },
  { key: 'speed', label: 'Speed', kind: 'number', min: 1, max: 30, default: 10,
    tip: 'Shakes per second: low wobbles slowly, high buzzes' },
  { key: 'fade', label: 'Fade out', kind: 'toggle', default: true,
    tip: 'On: it shakes hardest at the start and settles by the end. Off: the same all through' },
];

// Shakes the layers inside the range: it starts and ends where they were, so nothing jumps.
function run(input, h) {
  const out = h.result();
  const { amount, speed, fade } = input.values;
  const { start, end } = input.range;
  const times = h.frames(input);
  for (const t of input.targets) {
    const nx = h.noise(1 + t.order * 2), ny = h.noise(2 + t.order * 2);
    for (const [prop, n] of [['x', nx], ['y', ny]]) {
      const inside = times.map((time) => {
        const u = (time - start) / Math.max(1e-6, end - start);
        // 0 at both edges (no jump), strongest early when it fades.
        const strength = Math.sin(Math.PI * u) * (fade ? 1 - u : 1);
        return { time, value: h.sample(t, prop, time) + amount * strength * n(time * speed), easing: 'linear' };
      });
      h.set(out, t, prop, h.replace(h.keys(t, prop), input.range, inside), { fewer: true });
    }
  }
  out.note = 'Shook ' + input.targets.length + ' layer' + (input.targets.length === 1 ? '' : 's') + '.';
  return out;
}
`;
