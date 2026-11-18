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
//   depth(uv)      the scene depth there: 1 = the main plane, 3 = three times as far, 0 or
//                  negative = in front of it; NO_DEPTH (very far) where there is no instance;
//                  isBackground(uv) says so. u_depthNear / u_depthFar: the nearest and
//                  furthest instance depth in the picture. The depth picture is only made when
//                  an effect calls depth() (see the renderer).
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

/** A custom effect to start from: its code and sliders are copied into the scene, to edit freely. */
export interface CustomExample { id: string; name: string; description: string; code: string; params: EffectParamDef[] }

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
//   depth(uv)    scene depth here (1 = main plane, 3 = far, 0 or less = in front);
//                isBackground(uv): nothing there (depth(uv) is then NO_DEPTH, very far)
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

/** Custom effects to start from (Add → "Custom example: …"). */
export const CUSTOM_EXAMPLES: CustomExample[] = [
  {
    id: 'depth', name: 'Depth haze and ink lines', description: 'Reads the depth: far layers fade, nearer layers get an outline',
    code: `// Reads how far away each pixel is.
//   depth(uv)   scene depth here: 1 = main plane, 3 = three times as far, 0 or less = in front;
//               NO_DEPTH (very far) where nothing is (the background)
//   isBackground(uv)          true where nothing is
//   u_depthNear, u_depthFar   nearest and furthest instance depth in the picture

vec4 effect(vec2 uv) {
  vec4 c = src(uv);
  float d = depth(uv);
  bool bg = isBackground(uv);

  // Haze: between Near and Far, layers fade towards a pale sky blue.
  if (!bg) {
    float k = clamp((d - p_near) / max(0.01, p_far - p_near), 0.0, 1.0);
    c.rgb = mix(c.rgb, vec3(0.72, 0.80, 0.92), k * p_haze);
  }

  // Ink lines: a pixel with something further away next to it is the edge of a nearer layer.
  vec2 px = p_width / u_size;
  float jump = 0.0;
  jump = max(jump, depth(uv + vec2(px.x, 0.0)) - d);
  jump = max(jump, depth(uv - vec2(px.x, 0.0)) - d);
  jump = max(jump, depth(uv + vec2(0.0, px.y)) - d);
  jump = max(jump, depth(uv - vec2(0.0, px.y)) - d);
  if (!bg && jump > 0.05) c.rgb = mix(c.rgb, vec3(0.08, 0.07, 0.10), p_lines);

  // Depth view: near = white, far = dark grey, background = dark red.
  float v = 1.0 - clamp((d - u_depthNear) / max(0.01, u_depthFar - u_depthNear), 0.0, 1.0);
  vec4 view = bg ? vec4(0.25, 0.05, 0.05, 1.0) : vec4(vec3(0.15 + 0.85 * v), 1.0);
  return mix(c, view, p_view);
}
`,
    params: [
      { id: 'haze', label: 'Haze', default: 0.6, min: 0, max: 1, step: 0.05, title: 'How much far layers fade into the sky colour' },
      { id: 'near', label: 'Near', default: 1, min: -5, max: 10, step: 0.1, title: 'Depth where the haze starts' },
      { id: 'far', label: 'Far', default: 4, min: 0, max: 20, step: 0.1, title: 'Depth where the haze is full' },
      { id: 'lines', label: 'Lines', default: 0.8, min: 0, max: 1, step: 0.05, title: 'Ink lines on a layer\'s edge wherever something further away (or the background) is behind it. 0 = none' },
      { id: 'width', label: 'Line width', default: 2, min: 1, max: 8, step: 0.5, title: 'In pixels' },
      { id: 'view', label: 'Show depth', default: 0, min: 0, max: 1, step: 1, title: '1 = show the depth itself (near white, far dark, background red): handy while writing an effect' },
    ],
  },
  {
    id: 'shadows', name: 'Drop shadows between depths', description: 'Every layer casts a shadow on what is behind it',
    code: `// Drop shadows between depths: every layer casts a shadow on whatever is behind it.
// The further behind, the further the shadow falls, and the softer and fainter it gets.
//   depth(uv)   scene depth here: 1 = main plane, 3 = three times as far, 0 or less = in front
//   isBackground(uv)   nothing there
//
// How: from this pixel, walk back towards the light. A layer met there at depth dc shadows
// this pixel (at depth d) when its shadow falls exactly that far: (d - dc) x Length.
// Several walks, spread wider for bigger gaps, make the edges soft.

const int STEPS = 32;   // more: shadows land more exactly (slower)
const int TAPS = 8;     // more: smoother soft edges (slower)

vec4 effect(vec2 uv) {
  vec4 c = src(uv);
  float d = depth(uv);
  bool bg = isBackground(uv);
  if (bg && p_background < 0.5) return c;
  // The background catches shadows as if it were one step behind the furthest layer.
  if (bg) d = u_depthFar + 1.0;
  float maxGap = d - u_depthNear;
  if (maxGap < 0.01) return c;

  float a = radians(p_angle);
  vec2 dir = vec2(cos(a), -sin(a));          // where shadows fall (uv is y-up): 0 = right, 90 = down
  vec2 side = vec2(-dir.y, dir.x);
  float len = p_length / 100.0 * u_size.y;   // how far a shadow moves per depth step, in pixels
  float reach = maxGap * len;
  float stepPx = max(1.0, reach / float(STEPS));
  vec2 p = uv * u_size;

  float shade = 0.0;
  for (int k = 0; k < TAPS; k++) {
    // Spread the walks over a small disc (golden-angle spiral).
    float r = sqrt((float(k) + 0.5) / float(TAPS));
    vec2 o = vec2(cos(float(k) * 2.4), sin(float(k) * 2.4)) * r;
    float hit = 0.0;
    for (int i = 1; i <= STEPS; i++) {
      float x = stepPx * float(i);
      float blur = p_soft * 0.25 * x;        // a bigger gap gives a softer shadow
      vec2 q = p - dir * x + (dir * o.x + side * o.y) * blur;
      float dc = depth(q / u_size);
      if (dc > d - 0.01) continue;   // nothing there (NO_DEPTH), or not in front of this pixel   // nothing there, or not in front of this pixel
      float g = d - dc;
      if (abs(x - g * len) <= stepPx + blur) hit = max(hit, 1.0 / (1.0 + p_fade * g));
    }
    shade += hit;
  }
  shade *= p_amount / float(TAPS);
  vec3 ink = vec3(0.04, 0.04, 0.10);
  return vec4(mix(c.rgb, ink, shade), max(c.a, shade));
}
`,
    params: [
      { id: 'amount', label: 'Darkness', default: 0.55, min: 0, max: 1, step: 0.05, title: 'How dark the shadows are' },
      { id: 'angle', label: 'Angle', default: 45, min: -180, max: 180, step: 5, title: 'Which way shadows fall: 0 = to the right, 90 = down, -90 = up' },
      { id: 'length', label: 'Length', default: 2.5, min: 0, max: 15, step: 0.1, title: 'How far a shadow moves for each step of depth behind, in % of the picture height' },
      { id: 'soft', label: 'Softness', default: 0.5, min: 0, max: 2, step: 0.05, title: '0 = sharp shadows; higher = softer, more so the further behind' },
      { id: 'fade', label: 'Fade', default: 0.3, min: 0, max: 3, step: 0.05, title: 'How quickly shadows get fainter the further behind they fall (0 = never)' },
      { id: 'background', label: 'On background', default: 1, min: 0, max: 1, step: 1, title: '1 = the background catches shadows too (as one step behind the furthest layer)' },
    ],
  },
];

/** GLSL without its comments (to see what the code really calls). */
const codeOnly = (glsl: string) => glsl.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

/** A slider id as a GLSL-safe name. */
export const paramName = (id: string) => `p_${id.replace(/[^A-Za-z0-9_]/g, '_')}`;

/** Whether an effect's code reads the depth (then the renderer makes the depth picture). */
export const usesDepth = (glsl: string) => /\b(depth|isBackground)\s*\(/.test(codeOnly(glsl));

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
uniform sampler2D u_depth;
uniform vec2 u_depthSize;
uniform float u_depthNear;
uniform float u_depthFar;
uniform vec2 u_size;
uniform float u_time;
uniform float u_frame;
${def.params.map((p) => `uniform float ${paramName(p.id)};`).join('\n')}
out vec4 o_color;
vec4 src(vec2 uv) { vec4 c = texture(u_img, uv); return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
vec4 blurred(vec2 uv) { return texture(u_blur, uv); }
const float NO_DEPTH = 1e4;
vec4 depthTexel(vec2 uv) { return texelFetch(u_depth, ivec2(clamp(uv, 0.0, 0.99999) * u_depthSize), 0); }
bool isBackground(vec2 uv) { return depthTexel(uv).a < 0.5; }
float depth(vec2 uv) {
  vec4 c = depthTexel(uv);
  if (c.a < 0.5) return NO_DEPTH;
  float s = 2.0 * (floor(c.r * 255.0 + 0.5) * 256.0 + floor(c.g * 255.0 + 0.5)) / 65535.0 - 1.0;
  return s / max(1e-6, 1.0 - abs(s));
}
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
  /** It reads depth(uv): the renderer must make the depth picture. */
  usesDepth: boolean;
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
    out.push({ id: e.id, shader: effectShader(def), prefilter: prefilterShader(def), blurSigma: Math.max(0, radius) / 100, uniforms, usesDepth: usesDepth(def.glsl) });
  }
  return out;
}

export function newEffect(type: string): SceneEffect {
  const ex = type.startsWith('custom:') ? CUSTOM_EXAMPLES.find((x) => `custom:${x.id}` === type) : undefined;
  if (ex) return { id: newId('e'), type: 'custom', enabled: true, name: ex.name, params: { base: {}, tracks: {} }, code: ex.code, customParams: structuredClone(ex.params) };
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
