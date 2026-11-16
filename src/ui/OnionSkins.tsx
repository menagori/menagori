// Onion skinning: faint, tinted copies of the scene a few frames before (orange) and after
// (blue) the playhead, drawn under the current frame. Editor only; never exported.

import type { Project } from '../core/types';
import { useEditor } from '../state/store';
import { NodeList } from './SceneSvg';

const BEFORE = '#f97316';
const AFTER = '#0ea5e9';

/** Colour filter: paints a copy in one colour, keeping its transparency and some of its shading. */
function tintMatrix(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
  // Mix of the tint and the original brightness (so shapes stay readable).
  const k = 0.35;
  const row = (c: number) => `${k * 0.3} ${k * 0.59} ${k * 0.11} 0 ${(1 - k) * c}`;
  return `${row(r)} ${row(g)} ${row(b)} 0 0 0 1 0`;
}

export function OnionSkins({ project, time }: { project: Project; time: number }) {
  const { canvasPrefs: p, playing } = useEditor();
  if (!p.onion || playing) return null;
  const dt = p.onionStep / project.fps;
  const copies: { t: number; color: 'b' | 'a'; i: number; n: number }[] = [];
  for (let i = p.onionBefore; i >= 1; i--) { const t = time - i * dt; if (t >= -1e-9) copies.push({ t: Math.max(0, t), color: 'b', i, n: p.onionBefore }); }
  for (let i = p.onionAfter; i >= 1; i--) { const t = time + i * dt; if (t <= project.duration + 1e-9) copies.push({ t: Math.min(project.duration, t), color: 'a', i, n: p.onionAfter }); }
  if (!copies.length) return null;
  return (
    <g className="onion-skins" pointerEvents="none" aria-hidden="true">
      <defs>
        <filter id="kf-onion-b" colorInterpolationFilters="sRGB"><feColorMatrix type="matrix" values={tintMatrix(BEFORE)} /></filter>
        <filter id="kf-onion-a" colorInterpolationFilters="sRGB"><feColorMatrix type="matrix" values={tintMatrix(AFTER)} /></filter>
      </defs>
      {copies.map((c) => (
        // Nearer moments are stronger.
        <g key={`${c.color}${c.i}`} filter={`url(#kf-onion-${c.color})`} opacity={0.42 * (1 - (c.i - 1) / (c.n + 0.5))}>
          <NodeList nodes={project.nodes} time={c.t} ghost prefix={`on${c.color}${c.i}-`} />
        </g>
      ))}
    </g>
  );
}
