// Raw SVG path data as keyframes (imported paths with several parts, which menagori can't edit
// as points yet). Between two keys whose commands match, every number blends (arc flags step),
// the same way browsers play such an animation; otherwise the value holds until the next key.

interface Parsed { cmds: string[]; nums: number[]; flags: boolean[] }

const ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

export function parsePathDataRaw(d: string): Parsed | null {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi);
  if (!tokens) return null;
  const cmds: string[] = [], nums: number[] = [], flags: boolean[] = [];
  let cmd = '', argIndex = 0;
  for (const tk of tokens) {
    if (/^[a-zA-Z]$/.test(tk)) {
      if (!(tk.toLowerCase() in ARGS)) return null;
      cmd = tk; cmds.push(tk); argIndex = 0;
      continue;
    }
    if (!cmd) return null;
    const per = ARGS[cmd.toLowerCase()];
    if (!per) return null;
    if (argIndex > 0 && argIndex % per === 0) cmds.push(cmd); // implicit repeat
    const k = argIndex % per;
    nums.push(parseFloat(tk));
    flags.push(cmd.toLowerCase() === 'a' && (k === 3 || k === 4));
    argIndex++;
  }
  return { cmds, nums, flags };
}

const same = (a: Parsed, b: Parsed) => a.cmds.length === b.cmds.length && a.nums.length === b.nums.length && a.cmds.every((c, i) => c === b.cmds[i]);

/** True when two path data strings can blend (same commands). */
export function pathDataMatch(a: string, b: string): boolean {
  const pa = parsePathDataRaw(a), pb = parsePathDataRaw(b);
  return !!pa && !!pb && same(pa, pb);
}

/** Path data part-way (p = 0…1) from a to b. */
export function lerpPathData(a: string, b: string, p: number): string {
  if (p <= 0) return a;
  if (p >= 1) return b;
  const pa = parsePathDataRaw(a), pb = parsePathDataRaw(b);
  if (!pa || !pb || !same(pa, pb)) return a;
  const out: string[] = [];
  let ni = 0;
  const f = (v: number) => String(Math.round(v * 1000) / 1000);
  for (let ci = 0; ci < pa.cmds.length; ci++) {
    const c = pa.cmds[ci];
    const per = ARGS[c.toLowerCase()];
    const parts: string[] = [];
    for (let k = 0; k < per; k++, ni++) {
      const v = pa.flags[ni] ? (p < 1 ? pa.nums[ni] : pb.nums[ni]) : pa.nums[ni] + (pb.nums[ni] - pa.nums[ni]) * p;
      parts.push(f(v));
    }
    out.push(c + parts.join(' '));
  }
  return out.join('');
}
