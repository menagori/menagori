// FoxPack's picture-wide effects. Each one is a short GLSL function, run as a pass over the
// finished picture, in the order the scene lists them:
//
//   vec4 effect(vec2 uv)   → the colour of this pixel (straight rgba, 0..1)
//
// It can read:
//   src(uv)        the picture so far (straight rgba)       uv: 0..1 across, (0,0) = bottom left
//   blurred(uv)    a soft copy of it (premultiplied rgba), when the effect uses it; define
//                  vec4 prefilter(vec4 c) to choose what goes into that copy (e.g. bright parts)
//   u_size         the picture's size in pixels             u_time, u_frame  the moment
//   luma(rgb), hash(p)                                       helpers
//   p_<name>       its sliders (each can be keyframed)
//
// Built-in effects are defined below the same way; a custom effect is the same thing typed in
// FoxPack. To add a built-in: add an entry to EFFECTS. Nothing else needs changing.

import type { EffectParamDef, Scene, SceneEffect } from '../core/scene';
import { newId } from '../core/ids';
import { valueAt } from '../core/interpolate';
import type { Keyframe } from '../core/types';

export interface EffectDef {
  id: string;
  name: string;
  description: string;
  params: EffectParamDef[];
  glsl: string;
  /** The soft copy: blur radius as a percentage of the picture height (or the slider giving it). */
  blur?: { radiusParam?: string; radius?: number };
}

export const EFFECTS: EffectDef[] = [
  {
    id: 'grade', name: 'Colour grade', description: 'Exposure, contrast, saturation and warmth.',
    params: [
      { id: 'exposure', label: 'Exposure', default: 0, min: -4, max: 4, step: 0.1, title: 'Brighter (+) or darker (−), in stops' },
      { id: 'contrast', label: 'Contrast', default: 0, min: -1, max: 2, step: 0.05 },
      { id: 'saturation', label: 'Colour', default: 0, min: -1, max: 2, step: 0.05, title: '−1 = grey, +1 = twice as strong' },
      { id: 'warmth', label: 'Warmth', default: 0, min: -2, max: 2, step: 0.05, title: '+ warmer (orange), − cooler (blue)' },
    ],
    glsl: `vec4 effect(vec2 uv) {
  vec4 c = src(uv);
  vec3 rgb = c.rgb * exp2(p_exposure);
  rgb = (rgb - 0.5) * (1.0 + p_contrast) + 0.5;
  rgb = mix(vec3(luma(rgb)), rgb, 1.0 + p_saturation);
  rgb += vec3(0.08, 0.02, -0.08) * p_warmth;
  return vec4(rgb, c.a);
}`,
  },
  {
    id: 'vignette', name: 'Vignette', description: 'Darker corners.',
    params: [
      { id: 'amount', label: 'Amount', default: 0.6, min: 0, max: 1, step: 0.05 },
      { id: 'softness', label: 'Softness', default: 1, min: 0, max: 1.4, step: 0.05, title: 'How far into the picture it fades' },
    ],
    glsl: `vec4 effect(vec2 uv) {
  vec4 c = src(uv);
  float aspect = u_size.x / u_size.y;
  float d = length((uv - 0.5) * vec2(aspect, 1.0)) / length(vec2(aspect, 1.0) * 0.5);
  float v = 1.0 - smoothstep(1.05 - p_softness * 0.7, 1.05, d);
  c.rgb *= mix(1.0, v, clamp(p_amount, 0.0, 1.0));
  return c;
}`,
  },
  {
    id: 'grain', name: 'Film grain', description: 'Noise, new every frame.',
    params: [
      { id: 'amount', label: 'Amount', default: 0.2, min: 0, max: 1, step: 0.05 },
      { id: 'size', label: 'Size', default: 1, min: 1, max: 8, step: 1, title: 'Grain size in pixels' },
    ],
    glsl: `vec4 effect(vec2 uv) {
  vec4 c = src(uv);
  vec2 cell = floor(gl_FragCoord.xy / max(1.0, p_size));
  c.rgb += (hash(cell + mod(u_frame, 1000.0) * 31.7) - 0.5) * p_amount * 0.2;
  return c;
}`,
  },
  {
    id: 'bloom', name: 'Bloom', description: 'Bright parts glow in their own colour.',
    params: [
      { id: 'amount', label: 'Amount', default: 0.8, min: 0, max: 3, step: 0.05 },
      { id: 'threshold', label: 'Glow from', default: 0.75, min: 0, max: 0.99, step: 0.05, title: 'How bright a part must be to glow' },
      { id: 'radius', label: 'Radius', default: 2.5, min: 0.2, max: 10, step: 0.1, title: 'Size of the glow, in % of the picture height' },
    ],
    blur: { radiusParam: 'radius' },
    glsl: `vec4 prefilter(vec4 c) {
  float k = smoothstep(p_threshold, min(1.0, p_threshold + 0.25), luma(c.rgb));
  return vec4(c.rgb * k, c.a);
}
vec4 effect(vec2 uv) {
  vec4 c = src(uv);
  c.rgb += blurred(uv).rgb * p_amount * 0.6;
  return c;
}`,
  },
  {
    id: 'fringe', name: 'Colour fringe', description: 'Chromatic aberration: red and blue drift apart towards the edges.',
    params: [{ id: 'amount', label: 'Amount', default: 0.5, min: 0, max: 3, step: 0.05 }],
    glsl: `vec4 effect(vec2 uv) {
  vec2 off = (uv - 0.5) * p_amount * 0.008;
  vec4 g = src(uv);
  return vec4(src(uv - off).r, g.g, src(uv + off).b, g.a);
}`,
  },
  {
    id: 'pixelate', name: 'Pixelate', description: 'Big square pixels (for a retro look).',
    params: [{ id: 'size', label: 'Pixel size', default: 8, min: 1, max: 64, step: 1, title: 'In output pixels' }],
    glsl: `vec4 effect(vec2 uv) {
  vec2 cell = max(1.0, p_size) / u_size;
  return src((floor(uv / cell) + 0.5) * cell);
}`,
  },
];

export const CUSTOM_TEMPLATE = `// Return the colour of this pixel. Straight rgba, 0..1.
//   src(uv)      the picture so far; uv = 0..1 across it, (0,0) = bottom left
//   u_size       picture size in pixels; u_time (seconds), u_frame
//   luma(rgb)    brightness; hash(p) noise 0..1
//   blurred(uv)  a soft copy of the picture (premultiplied); define
//                vec4 prefilter(vec4 c) to choose what goes into it
//   p_<name>     your sliders (add them below; every one can be keyed)
vec4 effect(vec2 uv) {
  vec4 c = src(uv);
  vec3 duo = mix(vec3(0.10, 0.12, 0.30), vec3(1.0, 0.75, 0.45), luma(c.rgb));
  return vec4(mix(c.rgb, duo, p_mix), c.a);
}
`;

export const CUSTOM_PARAMS: EffectParamDef[] = [{ id: 'mix', label: 'Mix', default: 1, min: 0, max: 1, step: 0.05 }];

/** GLSL without its comments (to see what the code really calls). */
const codeOnly = (glsl: string) => glsl.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

/** A slider id as a GLSL-safe name. */
export const paramName = (id: string) => `p_${id.replace(/[^A-Za-z0-9_]/g, '_')}`;

/** The definition an effect of the scene runs (custom ones from their own code and sliders). */
export function effectDef(e: SceneEffect): EffectDef | null {
  if (e.type === 'custom') {
    const code = e.code ?? '';
    return {
      id: 'custom', name: e.name || 'Custom', description: 'Your GLSL.', params: e.customParams ?? [], glsl: code,
      blur: /\bblurred\s*\(/.test(codeOnly(code)) ? { radiusParam: (e.customParams ?? []).some((p) => p.id === 'blur') ? 'blur' : undefined, radius: 2.5 } : undefined,
    };
  }
  return EFFECTS.find((d) => d.id === e.type) ?? null;
}

const HEADER = (def: EffectDef) => `#version 300 es
precision highp float;
uniform sampler2D u_img;
uniform sampler2D u_blur;
uniform vec2 u_size;
uniform float u_time;
uniform float u_frame;
${def.params.map((p) => `uniform float ${paramName(p.id)};`).join('\n')}
out vec4 o_color;
vec4 src(vec2 uv) { vec4 c = texture(u_img, uv); return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
vec4 blurred(vec2 uv) { return texture(u_blur, uv); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
#line 1
`;

/** The fragment shader of an effect's main pass. Line numbers in errors match the effect's own code. */
export function effectShader(def: EffectDef): string {
  return `${HEADER(def)}${def.glsl}
void main() {
  vec4 c = clamp(effect(gl_FragCoord.xy / u_size), 0.0, 1.0);
  o_color = vec4(c.rgb * c.a, c.a);
}`;
}

/** The pass that fills the soft copy (through prefilter when the effect has one), or null when it uses none. */
export function prefilterShader(def: EffectDef): string | null {
  if (!def.blur) return null;
  const has = /\bprefilter\s*\(/.test(codeOnly(def.glsl));
  return `${HEADER(def)}${def.glsl}
void main() {
  vec4 c = src(gl_FragCoord.xy / u_size);
  ${has ? 'c = clamp(prefilter(c), 0.0, 1.0);' : ''}
  o_color = vec4(c.rgb * c.a, c.a);
}`;
}

/** An effect ready for the renderer: its shaders and the values of its sliders at one moment. */
export interface ResolvedEffect {
  id: string;
  shader: string;
  prefilter: string | null;
  /** Soft copy blur: sigma as a fraction of the picture height. */
  blurSigma: number;
  uniforms: Record<string, number>;
}

export const effectValue = (e: SceneEffect, p: EffectParamDef, t: number) => valueAt(e.params.tracks[p.id] as Keyframe[] | undefined, t, e.params.base[p.id] ?? p.default) as number;

/** The scene's enabled effects at time t, in order. */
export function resolveEffects(scene: Scene, t: number): ResolvedEffect[] {
  const out: ResolvedEffect[] = [];
  for (const e of scene.effects ?? []) {
    if (!e.enabled) continue;
    const def = effectDef(e);
    if (!def || !def.glsl.trim()) continue;
    const uniforms: Record<string, number> = {};
    for (const p of def.params) uniforms[paramName(p.id)] = effectValue(e, p, t);
    const radius = def.blur ? (def.blur.radiusParam ? uniforms[paramName(def.blur.radiusParam)] : def.blur.radius ?? 2.5) : 0;
    out.push({ id: e.id, shader: effectShader(def), prefilter: prefilterShader(def), blurSigma: Math.max(0, radius) / 100, uniforms });
  }
  return out;
}

export function newEffect(type: string): SceneEffect {
  if (type === 'custom') return { id: newId('e'), type, enabled: true, name: 'Custom', params: { base: {}, tracks: {} }, code: CUSTOM_TEMPLATE, customParams: structuredClone(CUSTOM_PARAMS) };
  return { id: newId('e'), type, enabled: true, params: { base: {}, tracks: {} } };
}

/**
 * Scenes saved before effects kept grading in the Look (exposure … aberration): those values
 * become effects. Returns whether anything moved.
 */
export function migrateLookToEffects(scene: Scene): boolean {
  const base = (scene.look?.base ?? {}) as Record<string, number | undefined>;
  const tracks = (scene.look?.tracks ?? {}) as Record<string, Keyframe[] | undefined>;
  const moves: [string, Record<string, string>][] = [
    ['grade', { exposure: 'exposure', contrast: 'contrast', saturation: 'saturation', warmth: 'warmth' }],
    ['vignette', { vignette: 'amount' }],
    ['grain', { grain: 'amount' }],
    ['bloom', { bloom: 'amount', bloomThreshold: 'threshold' }],
    ['fringe', { aberration: 'amount' }],
  ];
  let moved = false;
  for (const [type, map] of moves) {
    const used = Object.keys(map).filter((k) => (base[k] !== undefined && base[k] !== 0 && !(k === 'bloomThreshold')) || tracks[k]?.length);
    const all = Object.keys(map).filter((k) => base[k] !== undefined || tracks[k]?.length);
    if (used.length) {
      const e = newEffect(type);
      for (const k of all) {
        if (base[k] !== undefined) e.params.base[map[k]] = base[k]!;
        if (tracks[k]?.length) e.params.tracks[map[k]] = tracks[k];
      }
      (scene.effects ??= []).push(e);
      moved = true;
    }
    for (const k of all) { delete base[k]; delete tracks[k]; }
  }
  return moved;
}
