import { liveEffects } from './effects';
import { newId } from './ids';
import { resolveProps, sortKeys } from './interpolate';
import type { BaseProps, Bezier, EasingName, EffectClip, Keyframe, PropName, PropValue, SceneNode, Vec } from './types';

/**
 * A preset is a recipe for keyframes, starting at the playhead.
 * Once applied, the result is ordinary keyframes grouped as one effect bar.
 */
export type PresetCategory = 'Entrances' | 'Exits' | 'Emphasis' | 'Loops' | 'Text' | 'Mine';
/** The built-in categories (Mine: your own effects, core/userEffects.ts). */
export const PRESET_CATEGORIES: PresetCategory[] = ['Entrances', 'Exits', 'Emphasis', 'Loops', 'Text'];

/** A key to make: time, value, easing; a custom curve (`b`) and motion path handles (`pi` / `po`, X only) for saved effects. */
export type Step = { t: number; v: PropValue; e?: EasingName; b?: Bezier; pi?: Vec; po?: Vec };
export type Plan = Partial<Record<PropName, Step[]>>;

export interface Preset {
  id: string;
  label: string;
  /** Short SVG path for the effect icon (24×24, stroked). */
  icon: string;
  category: PresetCategory;
  /** Text presets only work on text layers. */
  textOnly?: boolean;
  /** On a group, applies to every shape inside (staggered) instead of the group itself. */
  perShape?: boolean;
  /** Loops repeat until the end of the animation. */
  loop?: boolean;
  /** Prepares the layer (e.g. gives it an outline to draw). */
  setup?(node: SceneNode): void;
  /** p = the layer's values at the start time; end = end of the animation. */
  build(p: BaseProps, start: number, end: number, node: SceneNode): Plan;
}

const k = (t: number, v: PropValue, e?: EasingName): Step => ({ t, v, e });

/** Alternates between a and b every `half` seconds from start to end, ending back on a when it fits. */
function oscillate(start: number, end: number, half: number, a: number, b: number, e: EasingName = 'easeInOut'): Step[] {
  const out: Step[] = [];
  for (let i = 0; start + i * half <= end + 1e-9; i++) out.push(k(start + i * half, i % 2 ? b : a, e));
  if (out.length < 2) return [k(start, a, e), k(start + half, b, e)];
  if (out.length % 2 === 0) out.pop(); // finish on the resting value
  return out.length >= 2 ? out : [k(start, a, e), k(start + half, b, e)];
}

const textLength = (n: SceneNode) => Array.from(n.geom.text ?? '').length || 1;

export const PRESETS: Preset[] = [
  // ---- Entrances ----
  { id: 'fadeIn', label: 'Fade in', category: 'Entrances', icon: 'M12 4a8 8 0 1 0 0 16M12 4v16',
    build: (p, s) => ({ opacity: [k(s, 0, 'easeOut'), k(s + 0.6, p.opacity || 1)] }) },
  { id: 'slideUp', label: 'Slide up', category: 'Entrances', icon: 'M12 19V5M6 11l6-6 6 6',
    build: (p, s) => ({ y: [k(s, p.y + 40, 'easeOut'), k(s + 0.6, p.y)], opacity: [k(s, 0, 'easeOut'), k(s + 0.5, p.opacity || 1)] }) },
  { id: 'slideDown', label: 'Slide down', category: 'Entrances', icon: 'M12 5v14M6 13l6 6 6-6',
    build: (p, s) => ({ y: [k(s, p.y - 40, 'easeOut'), k(s + 0.6, p.y)], opacity: [k(s, 0, 'easeOut'), k(s + 0.5, p.opacity || 1)] }) },
  { id: 'slideLeft', label: 'Slide left', category: 'Entrances', icon: 'M19 12H5M11 6l-6 6 6 6',
    build: (p, s) => ({ x: [k(s, p.x + 60, 'easeOut'), k(s + 0.6, p.x)], opacity: [k(s, 0, 'easeOut'), k(s + 0.5, p.opacity || 1)] }) },
  { id: 'slideRight', label: 'Slide right', category: 'Entrances', icon: 'M5 12h14M13 6l6 6-6 6',
    build: (p, s) => ({ x: [k(s, p.x - 60, 'easeOut'), k(s + 0.6, p.x)], opacity: [k(s, 0, 'easeOut'), k(s + 0.5, p.opacity || 1)] }) },
  { id: 'zoomIn', label: 'Zoom in', category: 'Entrances', icon: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12M20 20l-4.5-4.5M11 8v6M8 11h6',
    build: (p, s) => ({ scale: [k(s, p.scale * 0.6, 'easeOut'), k(s + 0.5, p.scale)], opacity: [k(s, 0, 'easeOut'), k(s + 0.4, p.opacity || 1)] }) },
  { id: 'pop', label: 'Pop', category: 'Entrances', icon: 'M12 3v3M12 18v3M3 12h3M18 12h3M7 7l2 2M15 15l2 2M17 7l-2 2M7 17l2-2',
    build: (p, s) => ({ scale: [k(s, 0, 'easeOut'), k(s + 0.25, p.scale * 1.12, 'easeInOut'), k(s + 0.4, p.scale)] }) },
  { id: 'spinIn', label: 'Spin in', category: 'Entrances', icon: 'M20 12a8 8 0 1 1-3-6.2M20 4v5h-5',
    build: (p, s) => ({ rotation: [k(s, p.rotation - 180, 'easeOut'), k(s + 0.8, p.rotation)], scale: [k(s, 0, 'easeOut'), k(s + 0.8, p.scale)] }) },
  { id: 'drawOn', label: 'Draw on', category: 'Entrances', perShape: true, icon: 'M4 18c4-10 8 2 12-8 1.5-3.5 3-4 4-4',
    build: (_p, s) => ({ draw: [k(s, 0, 'easeOut'), k(s + 1.2, 1)] }) },
  { id: 'fillReveal', label: 'Fill reveal', category: 'Entrances', perShape: true, icon: 'M5 19h14M7 15h10M9 11h6M11 7h2',
    setup: (n) => {
      // Fill reveal draws the outline first, so the shape needs one.
      if (n.base.stroke === 'none') {
        n.base.stroke = n.base.fill !== 'none' ? n.base.fill : '#1c1917';
        n.base.strokeWidth = Math.max(2, n.base.strokeWidth);
      }
    },
    build: (p, s) => ({
      draw: [k(s, 0, 'easeInOut'), k(s + 1.0, 1)],
      fillOpacity: [k(s, 0, 'linear'), k(s + 0.7, 0, 'easeOut'), k(s + 1.3, p.fillOpacity || 1)],
    }) },

  // ---- Exits ----
  { id: 'fadeOut', label: 'Fade out', category: 'Exits', icon: 'M12 4a8 8 0 1 1 0 16M12 4v16',
    build: (p, s) => ({ opacity: [k(s, p.opacity || 1, 'easeIn'), k(s + 0.5, 0)] }) },
  { id: 'zoomOut', label: 'Zoom out', category: 'Exits', icon: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12M20 20l-4.5-4.5M8 11h6',
    build: (p, s) => ({ scale: [k(s, p.scale, 'easeIn'), k(s + 0.4, p.scale * 0.6)], opacity: [k(s, p.opacity || 1, 'easeIn'), k(s + 0.4, 0)] }) },
  { id: 'slideOut', label: 'Slide out', category: 'Exits', icon: 'M12 5v14M6 13l6 6 6-6M5 21h14',
    build: (p, s) => ({ y: [k(s, p.y, 'easeIn'), k(s + 0.5, p.y + 40)], opacity: [k(s, p.opacity || 1, 'easeIn'), k(s + 0.5, 0)] }) },

  // ---- Emphasis ----
  { id: 'pulse', label: 'Pulse', category: 'Emphasis', icon: 'M3 12h4l2-6 4 12 2-6h6',
    build: (p, s) => ({ scale: [k(s, p.scale), k(s + 0.3, p.scale * 1.1), k(s + 0.6, p.scale)] }) },
  { id: 'shake', label: 'Shake', category: 'Emphasis', icon: 'M8 4L4 12l4 8M16 4l4 8-4 8',
    build: (p, s) => ({ x: [0, -10, 10, -8, 8, -4, 0].map((d, i) => k(s + i * 0.07, p.x + d, 'easeInOut')) }) },
  { id: 'bounce', label: 'Bounce', category: 'Emphasis', icon: 'M5 20h14M12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6M12 4v3',
    build: (p, s) => ({ y: [k(s, p.y, 'easeOut'), k(s + 0.2, p.y - 30, 'easeIn'), k(s + 0.4, p.y, 'easeOut'), k(s + 0.55, p.y - 12, 'easeIn'), k(s + 0.7, p.y)] }) },

  // ---- Loops (repeat to the end) ----
  { id: 'wiggle', label: 'Wiggle', category: 'Loops', loop: true, icon: 'M3 12c2-4 4-4 6 0s4 4 6 0 4-4 6 0',
    build: (p, s, end) => {
      const steps: Step[] = [];
      for (let i = 0; s + i * 0.15 <= end + 1e-9; i++) steps.push(k(s + i * 0.15, p.rotation + (i === 0 ? 0 : i % 2 ? 6 : -6), 'easeInOut'));
      return { rotation: steps.length >= 2 ? steps : [k(s, p.rotation), k(s + 0.15, p.rotation + 6)] };
    } },
  { id: 'float', label: 'Float', category: 'Loops', loop: true, icon: 'M8 15a4 4 0 1 1 8 0M6 20h12M12 4v3',
    build: (p, s, end) => ({ y: oscillate(s, end, 1, p.y, p.y - 10) }) },
  { id: 'spin', label: 'Spin', category: 'Loops', loop: true, icon: 'M20 12a8 8 0 1 1-8-8M20 4v4h-4',
    build: (p, s, end) => {
      const turn = 2; // seconds per turn
      const steps: Step[] = [k(s, p.rotation, 'linear')];
      for (let t = s + turn; t <= end + 1e-9; t += turn) steps.push(k(t, p.rotation + ((t - s) / turn) * 360, 'linear'));
      const last = steps[steps.length - 1].t;
      if (end - last > 0.05) steps.push(k(end, p.rotation + ((end - s) / turn) * 360, 'linear'));
      return { rotation: steps.length >= 2 ? steps : [k(s, p.rotation, 'linear'), k(s + turn, p.rotation + 360)] };
    } },
  { id: 'breathe', label: 'Breathe', category: 'Loops', loop: true, icon: 'M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12M12 2v2M12 20v2',
    build: (p, s, end) => ({ scale: oscillate(s, end, 0.8, p.scale, p.scale * 1.06) }) },
  { id: 'blink', label: 'Blink', category: 'Loops', loop: true, icon: 'M2 12s4-6 10-6 10 6 10 6M2 12s4 6 10 6 10-6 10-6',
    build: (p, s, end) => {
      const o = p.opacity || 1;
      const steps: Step[] = [];
      for (let t = s; t + 0.15 <= end + 1e-9; t += 1) steps.push(k(t, o, 'hold'), k(t + 0.85, 0, 'hold'), k(Math.min(end, t + 1), o, 'hold'));
      const dedup = steps.filter((st, i) => i === 0 || Math.abs(st.t - steps[i - 1].t) > 1e-6);
      return { opacity: dedup.length >= 2 ? dedup : [k(s, o, 'hold'), k(s + 0.5, 0, 'hold')] };
    } },

  // ---- Text ----
  { id: 'typewriter', label: 'Typewriter', category: 'Text', textOnly: true, icon: 'M4 7V5h16v2M12 5v14M9 19h6',
    setup: (n) => { n.geom.revealMode = 'type'; },
    build: (_p, s, _e, n) => ({ reveal: [k(s, 0, 'linear'), k(s + Math.max(0.5, textLength(n) * 0.07), 1)] }) },
  { id: 'lettersFade', label: 'Letters fade in', category: 'Text', textOnly: true, icon: 'M4 18l4-12 4 12M5.5 14h5M15 18V9M20 18V12',
    setup: (n) => { n.geom.revealMode = 'fade'; },
    build: (_p, s, _e, n) => ({ reveal: [k(s, 0, 'easeOut'), k(s + Math.max(0.6, textLength(n) * 0.06 + 0.4), 1)] }) },
];

export function presetById(id: string): Preset | undefined {
  return PRESETS.find((p) => p.id === id);
}

/** Shapes inside a group that a per-shape preset applies to. */
function shapesIn(node: SceneNode): SceneNode[] {
  const out: SceneNode[] = [];
  const visit = (n: SceneNode) => {
    if (n.hidden) return;
    if (n.type === 'group') n.children?.forEach(visit);
    else if (n.type !== 'text') out.push(n);
  };
  node.children?.forEach(visit);
  return out;
}

/**
 * Applies a preset to a layer at `start`. Returns the effect clips it made (empty if it does not apply).
 * Per-shape presets on a group go onto every shape inside, `childStagger` seconds apart.
 */
export function applyPreset(node: SceneNode, preset: Preset, start: number, duration: number, childStagger = 0.1): EffectClip[] {
  if (preset.textOnly && node.type !== 'text') return [];
  if (preset.perShape && node.type === 'group') {
    return shapesIn(node).flatMap((child, i) => applyPreset(child, preset, start + i * childStagger, duration, childStagger));
  }
  preset.setup?.(node);
  const p = resolveProps(node, start);
  const plan = preset.build(p, start, duration, node);

  // Keep effects inside the animation: shift a one-shot effect earlier if it would run past the end.
  let shift = 0;
  if (!preset.loop) {
    const last = Math.max(...Object.values(plan).flatMap((st) => (st ?? []).map((x) => x.t)));
    if (last > duration) shift = Math.max(-start, duration - last);
  }

  const clipKeys: EffectClip['keys'] = [];
  for (const [prop, rawSteps] of Object.entries(plan) as [PropName, Step[]][]) {
    const steps = rawSteps
      .map((st) => ({ ...st, t: Number((st.t + shift).toFixed(4)) }))
      .filter((st) => st.t >= -1e-6 && st.t <= duration + 1e-6);
    if (!steps.length) continue;
    const lo = steps[0].t;
    const hi = steps[steps.length - 1].t;
    const kept = (node.tracks[prop] ?? []).filter((kf) => kf.time < lo - 1e-4 || kf.time > hi + 1e-4);
    const added: Keyframe[] = steps.map((st) => ({
      id: newId('k'), time: Math.max(0, st.t), value: st.v, easing: st.e ?? 'easeInOut',
      ...(st.b ? { bezier: [...st.b] as Bezier } : {}), ...(st.pi ? { pathIn: { ...st.pi } } : {}), ...(st.po ? { pathOut: { ...st.po } } : {}),
    }));
    node.tracks[prop] = sortKeys([...kept, ...added]);
    for (const kf of added) clipKeys.push({ prop, keyId: kf.id });
  }
  if (!clipKeys.length) return [];
  const clip: EffectClip = { id: newId('fx'), presetId: preset.id, label: preset.label, keys: clipKeys };
  node.effects = [...liveEffects(node), clip];
  return [clip];
}
