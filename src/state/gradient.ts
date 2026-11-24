// Editing a layer's gradient fill (Properties → Fill and the handles on the canvas).
// The gradient is the `fillGradient` property: edits write it at the playhead (a key when it is
// animated), like any other property, so undo, Draw / Animate and the timeline treat it the same.

import { defaultGradient, formatGradient, middleColor, parseGradient, switchKind, uniformGradient } from '../core/gradient';
import type { Gradient, GradientKind } from '../core/gradient';
import { resolveProps } from '../core/interpolate';
import { setPropValue } from '../core/keyframes';
import { outlineBox } from '../core/style';
import { findNode } from '../core/tree';
import type { SceneNode } from '../core/types';
import { edit, getState } from './store';

const visible = (c: string | undefined) => !!c && c !== 'none' && c !== 'transparent';

/** The gradient a layer shows at time t (null: a plain colour). */
export function gradientOf(node: SceneNode, t: number): Gradient | null {
  return parseGradient(resolveProps(node, t).fillGradient);
}

/** Writes a gradient on a layer at time t (null: back to the plain colour). */
function writeGradient(n: SceneNode, g: Gradient | null, t: number): void {
  if (n.tracks.fillGradient?.length) {
    // Animated: a key at the playhead. "Solid" is a gradient of one colour, so it still blends.
    const cur = parseGradient(resolveProps(n, t).fillGradient);
    const fill = visible(resolveProps(n, t).fill) ? resolveProps(n, t).fill : '#000000';
    const v = g ?? (cur ? uniformGradient(cur, fill) : null);
    if (v) setPropValue(n, 'fillGradient', t, formatGradient(v));
    return;
  }
  if (!g) { delete n.base.fillGradient; return; }
  n.base.fillGradient = formatGradient(g);
  // The fill colour is the fallback (and must be on for the gradient to show).
  if (!n.tracks.fill?.length) n.base.fill = middleColor(g);
}

/** Sets the gradient of one layer at the playhead. history: false while dragging (after beginGesture). */
export function setFillGradient(id: string, g: Gradient | null, history = true): void {
  const t = getState().time;
  edit((p) => {
    const n = findNode(p.nodes, id);
    if (n && n.type !== 'group' && n.type !== 'text') writeGradient(n, g, t);
  }, { history });
}

/**
 * Solid / Linear / Radial. A new gradient spans the layer from its fill colour to a lighter one.
 * Changing the kind of an animated gradient changes every key (one kind per layer, so it blends).
 */
export function setFillKind(id: string, kind: 'solid' | GradientKind): void {
  const s = getState();
  const t = s.time;
  const node = findNode(s.project.nodes, id);
  if (!node) return;
  if (kind === 'solid') { setFillGradient(id, null); return; }
  const cur = gradientOf(node, t);
  if (cur?.kind === kind) return;
  edit((p) => {
    const n = findNode(p.nodes, id);
    if (!n) return;
    if (cur && n.tracks.fillGradient?.length) {
      n.tracks.fillGradient = n.tracks.fillGradient.map((k) => {
        const g = parseGradient(String(k.value));
        return g ? { ...k, value: formatGradient(switchKind(g, kind)) } : k;
      });
      return;
    }
    const props = resolveProps(n, t);
    const box = outlineBox(n, t) ?? { x: 0, y: 0, w: 100, h: 100 };
    writeGradient(n, cur ? switchKind(cur, kind) : defaultGradient(kind, visible(props.fill) ? props.fill : '#ea580c', box), t);
  });
}
