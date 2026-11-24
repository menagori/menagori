// FoxPack's WebGL2 renderer: draws a draw list (the scene at one moment) with the GPU.
// - Fills: "stencil, then cover". Each outline's triangle fan counts windings in the stencil
//   buffer (SVG's nonzero rule), then one quad paints where the count isn't zero.
// - Strokes: triangles for the outline, drawn through the stencil the same way, so where they
//   overlap (joins, a line crossing itself) a see-through stroke never doubles up.
// - Opacity of a group, echoes and masks: drawn into an offscreen buffer, then blended in, as
//   SVG composites them. A layer holding just one plain shape skips that and fades its colour.
// - Smooth edges: multisampling (4×). Colours are blended premultiplied, in sRGB like browsers.
// - Text: drawn by the browser's 2D canvas into a texture, then blended in like a layer.
// - Depth for effects: when an effect calls depth(uv), each instance is drawn offscreen and,
//   where it covers more than half a pixel, its depth is written into a depth picture (far
//   first, so the nearest wins; no blending, so edges never mix two depths). The depth is
//   stored as u = (1 + d / (1 + |d|)) / 2 in 16 bits (red = high byte, green = low byte,
//   alpha = 1 where something is): fine steps near the main plane, any depth fits, negative too.

import type { DrawItem, DrawLayer, DrawList, DrawShape, DrawText, Mat2D } from '../../core/drawList';
import { layerMatrix, mulMat } from '../../core/drawList';
import { maxAxisScale } from '../../core/stretch';
import { paintColor, shapeOutline, shapePaint } from '../../core/drawGeometry';
import { dashPolylines, fillFans, flatten, strokeTriangles, trimPolylines } from '../../core/flatten';
import type { Polyline } from '../../core/flatten';
import type { PathPoint } from '../../core/types';
import type { RGBA } from '../../core/color';
import { letterAlpha, paintGradient } from '../../core/svgExport';
import type { Gradient } from '../../core/gradient';
import type { ResolvedEffect } from '../effects';
import { faceShade } from '../lighting';
import type { SceneLight } from '../lighting';
import { shapeAt } from '../../core/keyframes';

const SOLID_VS = `#version 300 es
layout(location = 0) in vec2 a_pos;
uniform vec3 u_m0; uniform vec3 u_m1; uniform vec2 u_size;
void main() {
  vec2 p = vec2(dot(u_m0, vec3(a_pos, 1.0)), dot(u_m1, vec3(a_pos, 1.0)));
  gl_Position = vec4(p.x / u_size.x * 2.0 - 1.0, 1.0 - p.y / u_size.y * 2.0, 0.0, 1.0);
}`;
const SOLID_FS = `#version 300 es
precision mediump float;
uniform vec4 u_color;
out vec4 o;
void main() { o = u_color; }`;
// Gradient fills: like SOLID, but the colour comes from where the pixel is along the gradient
// (layer coordinates). Up to MAX_STOPS stops; colours straight (not premultiplied), a = opacity.
const MAX_STOPS = 16;
const GRAD_VS = `#version 300 es
layout(location = 0) in vec2 a_pos;
uniform vec3 u_m0; uniform vec3 u_m1; uniform vec2 u_size;
out vec2 v_p;
void main() {
  v_p = a_pos;
  vec2 p = vec2(dot(u_m0, vec3(a_pos, 1.0)), dot(u_m1, vec3(a_pos, 1.0)));
  gl_Position = vec4(p.x / u_size.x * 2.0 - 1.0, 1.0 - p.y / u_size.y * 2.0, 0.0, 1.0);
}`;
const GRAD_FS = `#version 300 es
precision highp float;
in vec2 v_p;
uniform int u_kind; uniform vec2 u_a; uniform vec2 u_b; uniform int u_n;
uniform float u_at[${MAX_STOPS}]; uniform vec4 u_col[${MAX_STOPS}]; uniform float u_alpha;
out vec4 o;
void main() {
  vec2 d = u_b - u_a;
  float t;
  if (u_kind == 1) { float r = length(d); t = r > 0.0 ? length(v_p - u_a) / r : 1.0; }
  else { float l2 = dot(d, d); t = l2 > 0.0 ? dot(v_p - u_a, d) / l2 : 0.0; }
  t = clamp(t, 0.0, 1.0);
  vec4 c = u_col[0];
  for (int i = 1; i < ${MAX_STOPS}; i++) {
    if (i >= u_n) break;
    if (t >= u_at[i - 1]) {
      float span = u_at[i] - u_at[i - 1];
      c = mix(u_col[i - 1], u_col[i], span > 0.0 ? clamp((t - u_at[i - 1]) / span, 0.0, 1.0) : 1.0);
    }
  }
  float a = c.a * u_alpha;
  o = vec4(c.rgb * a, a);
}`;
// Batched triangles: positions already in pixels, colour per vertex (premultiplied).
const BATCH_VS = `#version 300 es
in vec2 a_pos; in vec4 a_col;
uniform vec2 u_size;
out vec4 v_col;
void main() {
  v_col = a_col;
  gl_Position = vec4(a_pos.x / u_size.x * 2.0 - 1.0, 1.0 - a_pos.y / u_size.y * 2.0, 0.0, 1.0);
}`;
const BATCH_FS = `#version 300 es
precision mediump float;
in vec4 v_col;
out vec4 o;
void main() { o = v_col; }`;
const QUAD_VS = `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;
// Blends an offscreen layer in: its pixels × opacity, × the mask's coverage when masked.
const QUAD_FS = `#version 300 es
precision mediump float;
uniform sampler2D u_tex; uniform sampler2D u_mask;
uniform float u_alpha; uniform int u_mask_mode; uniform int u_flip; uniform float u_h;
out vec4 o;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  if (u_flip == 1) c.y = int(u_h) - 1 - c.y;
  vec4 col = texelFetch(u_tex, c, 0) * u_alpha;
  if (u_mask_mode != 0) {
    float m = texelFetch(u_mask, ivec2(gl_FragCoord.xy), 0).a;
    col *= u_mask_mode == 1 ? m : 1.0 - m;
  }
  o = col;
}`;

// Blend modes: the layer (u_src, premultiplied, × u_alpha) mixed with what is behind it (u_dst),
// as CSS mix-blend-mode does (separable modes; result = src over dst with B(cb, cs) where both are).
const BLEND_FS = `#version 300 es
precision highp float;
uniform sampler2D u_src; uniform sampler2D u_dst; uniform float u_alpha; uniform int u_mode;
out vec4 o;
float dodge(float b, float s) { return b <= 0.0 ? 0.0 : s >= 1.0 ? 1.0 : min(1.0, b / (1.0 - s)); }
float burn(float b, float s) { return b >= 1.0 ? 1.0 : s <= 0.0 ? 0.0 : 1.0 - min(1.0, (1.0 - b) / s); }
float hard(float b, float s) { return s <= 0.5 ? 2.0 * b * s : 1.0 - 2.0 * (1.0 - b) * (1.0 - s); }
vec3 mixed(vec3 b, vec3 s) {
  if (u_mode == 1) return b * s;
  if (u_mode == 2) return b + s - b * s;
  if (u_mode == 3) return vec3(hard(s.r, b.r), hard(s.g, b.g), hard(s.b, b.b));
  if (u_mode == 4) return min(b, s);
  if (u_mode == 5) return max(b, s);
  if (u_mode == 6) return vec3(dodge(b.r, s.r), dodge(b.g, s.g), dodge(b.b, s.b));
  if (u_mode == 7) return vec3(burn(b.r, s.r), burn(b.g, s.g), burn(b.b, s.b));
  if (u_mode == 8) return abs(b - s);
  return s;
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(u_src, c, 0) * u_alpha;
  vec4 d = texelFetch(u_dst, c, 0);
  vec3 cs = s.a > 0.0 ? s.rgb / s.a : vec3(0.0);
  vec3 cb = d.a > 0.0 ? d.rgb / d.a : vec3(0.0);
  o = vec4(s.rgb * (1.0 - d.a) + d.rgb * (1.0 - s.a) + s.a * d.a * mixed(cb, cs), s.a + d.a * (1.0 - s.a));
}`;
const BLEND_MODES: Record<string, number> = { multiply: 1, screen: 2, overlay: 3, darken: 4, lighten: 5, 'color-dodge': 6, 'color-burn': 7, difference: 8 };

// Averages each block of n × n pixels of the big picture into one (box filter).
const DOWN_FS = `#version 300 es
precision highp float;
uniform sampler2D u_tex; uniform int u_n;
out vec4 o;
void main() {
  ivec2 base = ivec2(gl_FragCoord.xy) * u_n;
  vec4 sum = vec4(0.0);
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    if (x < u_n && y < u_n) sum += texelFetch(u_tex, base + ivec2(x, y), 0);
  }
  o = sum / float(u_n * u_n);
}`;

// One direction of a Gaussian blur (run twice: across, then down).
const BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D u_tex; uniform vec2 u_step; uniform float u_sigma; uniform vec2 u_size;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  float n = min(48.0, ceil(u_sigma * 3.0));
  float spacing = max(1.0, u_sigma * 3.0 / n);
  vec4 sum = vec4(0.0); float wsum = 0.0;
  for (float i = -48.0; i <= 48.0; i += 1.0) {
    if (abs(i) > n) continue;
    float d = i * spacing;
    float w = exp(-0.5 * d * d / (u_sigma * u_sigma));
    sum += texture(u_tex, uv + u_step * d / u_size) * w;
    wsum += w;
  }
  o = sum / wsum;
}`;

// Writes one instance's depth where its offscreen picture covers more than half the pixel.
const STAMP_FS = `#version 300 es
precision highp float;
uniform sampler2D u_tex; uniform float u_code;
out vec4 o;
void main() {
  if (texelFetch(u_tex, ivec2(gl_FragCoord.xy), 0).a < 0.5) discard;
  float q = floor(u_code * 65535.0 + 0.5);
  float hi = floor(q / 256.0);
  o = vec4(hi / 255.0, (q - hi * 256.0) / 255.0, 0.0, 1.0);
}`;

/** A depth as the stamp stores it (0..1, both ends left out). */
export const depthCode = (d: number) => Math.min(65534 / 65535, Math.max(1 / 65535, (1 + d / (1 + Math.abs(d))) / 2));
/** A stored depth back (what depth(uv) does in GLSL). */
export const depthDecode = (u: number) => { const s = 2 * u - 1; return s / Math.max(1e-6, 1 - Math.abs(s)); };

// Passes the picture through unchanged (when every effect failed).
const COPY_FS = `#version 300 es
precision highp float;
uniform sampler2D u_img; uniform vec2 u_size;
out vec4 o;
void main() { o = texture(u_img, gl_FragCoord.xy / u_size); }`;

interface Target { fb: WebGLFramebuffer; color: WebGLRenderbuffer; ds: WebGLRenderbuffer; rfb: WebGLFramebuffer; tex: WebGLTexture }

export interface RenderOptions {
  /** Pixel size of the output (the artboard is scaled to fit). */
  width: number;
  height: number;
  /** Leave the background out (transparent pixels). */
  transparent?: boolean;
  /** Picture-wide effects, run in order over the finished picture (see foxpack/effects.ts). */
  effects?: ResolvedEffect[];
  /** The moment (seconds) and frame number, for effects that change over time (grain …). */
  time?: number;
  frame?: number;
  /**
   * Draw this many times larger, then average down (1–4). With the 4× multisampling that gives
   * 16–64 samples per pixel: smoother edges for video, at the cost of time. Default 1.
   */
  supersample?: number;
  /** The scene light: faces with heights are shaded by it (see foxpack/lighting.ts). */
  light?: SceneLight;
  /**
   * Depth of the layers that stand for instances (by draw-list id), for effects that read
   * depth(uv) (see sceneDepths in core/scene.ts). Without it everything is background (depth(uv) = NO_DEPTH).
   */
  depths?: { layers: Map<string, number>; near: number; far: number };
}

export class GLRenderer {
  readonly gl: WebGL2RenderingContext;
  private solid: WebGLProgram;
  private gradProg: WebGLProgram;
  private blendProg: WebGLProgram;
  private batchProg: WebGLProgram;
  private batchVao: WebGLVertexArrayObject;
  private batchBuf: WebGLBuffer;
  /** Triangles waiting to be drawn in one go: x, y, r, g, b, a per vertex. */
  private batch = new Float32Array(6 * 3 * 4096);
  private batchLen = 0;
  /** Tessellated shapes, by draw item and detail (particles share their items: tessellated once). */
  private geoCache = new WeakMap<DrawShape, ShapeEntry>();
  /** Counters of the last render (for tuning): shapes batched / drawn with the stencil, draw calls. */
  readonly stats = { batched: 0, stencil: 0, calls: 0 };
  private quad: WebGLProgram;
  private down: WebGLProgram;
  private blurProg: WebGLProgram;
  private stampProg: WebGLProgram;
  /** While drawing for an effect that reads depth: layer id → depth, and where depths go. */
  private depthLayers: Map<string, number> | null = null;
  private depthBuf: { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number } | null = null;
  /** Effect programs by their source (an Error when it did not compile). */
  private effectPrograms = new Map<string, WebGLProgram | Error>();
  private uniformCache = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  /** Effects that failed in the last render: effect id → the compiler's message. */
  readonly effectErrors = new Map<string, string>();
  /** Output-size and bloom-size buffers for the final pass. */
  private outBufs: { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number }[] = [];
  private scratch: { fb: WebGLFramebuffer; tex: WebGLTexture }[] = [];
  /** Fog and other tints in force (outermost first): colours are mixed towards each in turn. */
  private tints: { color: RGBA; amount: number }[] = [];
  private buf: WebGLBuffer;
  private quadBuf: WebGLBuffer;
  private vao: WebGLVertexArrayObject;
  private quadVao: WebGLVertexArrayObject;
  private pool: Target[] = [];
  private depth = 0;
  private w = 0;
  private h = 0;
  private samples: number;
  private textCanvas: OffscreenCanvas | HTMLCanvasElement | null = null;
  private textTex: WebGLTexture | null = null;
  private loc: { m0: WebGLUniformLocation; m1: WebGLUniformLocation; size: WebGLUniformLocation; color: WebGLUniformLocation; tex: WebGLUniformLocation; mask: WebGLUniformLocation; alpha: WebGLUniformLocation; mode: WebGLUniformLocation; flip: WebGLUniformLocation; qh: WebGLUniformLocation };

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas, opts: { samples?: number } = {}) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true, stencil: false, depth: false }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;
    this.samples = Math.min(opts.samples ?? 4, gl.getParameter(gl.MAX_SAMPLES) as number);
    this.solid = program(gl, SOLID_VS, SOLID_FS);
    this.gradProg = program(gl, GRAD_VS, GRAD_FS);
    this.blendProg = program(gl, QUAD_VS, BLEND_FS);
    this.batchProg = program(gl, BATCH_VS, BATCH_FS);
    this.quad = program(gl, QUAD_VS, QUAD_FS);
    this.down = program(gl, QUAD_VS, DOWN_FS);
    this.blurProg = program(gl, QUAD_VS, BLUR_FS);
    this.stampProg = program(gl, QUAD_VS, STAMP_FS);

    const u = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n)!;
    this.loc = {
      m0: u(this.solid, 'u_m0'), m1: u(this.solid, 'u_m1'), size: u(this.solid, 'u_size'), color: u(this.solid, 'u_color'),
      tex: u(this.quad, 'u_tex'), mask: u(this.quad, 'u_mask'), alpha: u(this.quad, 'u_alpha'), mode: u(this.quad, 'u_mask_mode'), flip: u(this.quad, 'u_flip'), qh: u(this.quad, 'u_h'),
    };
    this.buf = gl.createBuffer()!;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    const a = gl.getAttribLocation(this.solid, 'a_pos');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    this.batchBuf = gl.createBuffer()!;
    this.batchVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.batchVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.batchBuf);
    const bp = gl.getAttribLocation(this.batchProg, 'a_pos'), bc = gl.getAttribLocation(this.batchProg, 'a_col');
    gl.enableVertexAttribArray(bp);
    gl.vertexAttribPointer(bp, 2, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(bc);
    gl.vertexAttribPointer(bc, 4, gl.FLOAT, false, 24, 8);
    this.quadBuf = gl.createBuffer()!;
    this.quadVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.quadVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
    const qa = gl.getAttribLocation(this.quad, 'a_pos');
    gl.enableVertexAttribArray(qa);
    gl.vertexAttribPointer(qa, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  /** Draws the list into the canvas (resized to the output size). */
  render(list: DrawList, o: RenderOptions): void {
    const gl = this.gl;
    const W = Math.max(1, Math.round(o.width)), H = Math.max(1, Math.round(o.height));
    const ss = Math.max(1, Math.min(4, Math.round(o.supersample ?? 1)));
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    // Everything is drawn at the (possibly larger) working size.
    const w = W * ss, h = H * ss;
    if (w !== this.w || h !== this.h) { this.freeTargets(); this.w = w; this.h = h; }
    this.depth = 0;
    // The depth picture, only when an effect reads it (cleared: -1 = background everywhere).
    const wantDepth = !!o.effects?.some((e) => e.usesDepth);
    this.depthBuf = wantDepth ? this.outBuf(5, w, h) : null;
    this.depthLayers = wantDepth ? o.depths?.layers ?? null : null;
    if (this.depthBuf) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.depthBuf.fb);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    this.stats.batched = 0; this.stats.stencil = 0; this.stats.calls = 0;
    this.light = o.light && o.light.strength > 0 ? o.light : null;
    const main = this.target(0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, main.fb);
    gl.viewport(0, 0, w, h);
    const bg = o.transparent ? null : paintColor(list.background);
    if (bg) gl.clearColor(bg[0] * bg[3], bg[1] * bg[3], bg[2] * bg[3], bg[3]); else gl.clearColor(0, 0, 0, 0);
    gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const view: Mat2D = [w / list.width, 0, 0, h / list.height, 0, 0];
    this.items(list.items, view, 1, main);
    this.flush();
    const post = o.effects?.length ? o.effects : null;
    if (ss === 1 && !post) {
      // Multisampled → the canvas.
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, main.fb);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    } else {
      // Multisampled → a texture at the working size.
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, main.fb);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, main.rfb);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.disable(gl.BLEND);
      gl.bindVertexArray(this.quadVao);
      gl.activeTexture(gl.TEXTURE0);
      // Averaged down to the output size: into the canvas, or into a buffer for the final pass.
      let img = main.tex;
      if (ss > 1) {
        const out = post ? this.outBuf(0, W, H) : null;
        gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fb : null);
        gl.viewport(0, 0, W, H);
        gl.useProgram(this.down);
        gl.bindTexture(gl.TEXTURE_2D, main.tex);
        gl.uniform1i(gl.getUniformLocation(this.down, 'u_tex'), 0);
        gl.uniform1i(gl.getUniformLocation(this.down, 'u_n'), ss);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        if (out) img = out.tex;
      }
      if (post) this.effectChain(img, W, H, post, o.time ?? 0, o.frame ?? 0, o.depths);
      gl.enable(gl.BLEND);
      gl.bindVertexArray(this.vao);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // ---------- drawing ----------

  private items(items: DrawItem[], m: Mat2D, alpha: number, into: Target): void {
    for (const it of items) this.item(it, m, alpha, into);
  }

  private item(it: DrawItem, m: Mat2D, alpha: number, into: Target): void {
    switch (it.kind) {
      case 'shape': this.shape(it, m, alpha); return;
      case 'text': this.text(it, m, alpha, into); return;
      case 'layer': {
        const d = this.depthLayers?.get(it.id);
        if (d !== undefined) { this.depthLayer(it, m, alpha, into, d); return; }
        // A drop shadow first (under the layer), then the layer, mixed in with its blend mode if it has one.
        if (it.shadow) this.drawShadow(it, m, alpha, into);
        const lm = mulMat(m, layerMatrix(it));
        const a = Math.max(0, Math.min(1, it.opacity));
        if (a <= 0) return;
        if (it.blend && BLEND_MODES[it.blend]) { this.blendLayer(into, (t) => this.items(it.body, lm, 1, t), alpha * a, BLEND_MODES[it.blend]); return; }
        if (a >= 0.9999 || plain(it.body)) this.items(it.body, lm, alpha * a, into);
        else this.offscreen(into, (t) => this.items(it.body, lm, 1, t), alpha * a);
        return;
      }
      case 'fade': {
        if (plain(it.body)) this.items(it.body, m, alpha * it.opacity, into);
        else this.offscreen(into, (t) => this.items(it.body, m, 1, t), alpha * it.opacity);
        return;
      }
      case 'tint': {
        const c = paintColor(it.color);
        if (!c || it.amount <= 0) { this.items(it.body, m, alpha, into); return; }
        this.tints.push({ color: c, amount: Math.min(1, it.amount) });
        this.items(it.body, m, alpha, into);
        this.tints.pop();
        return;
      }
      case 'blur': {
        const px = it.radius * (Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1);
        if (px < 0.3) { this.items(it.body, m, alpha, into); return; }
        const t = this.layerTarget();
        this.drawInto(t, () => this.items(it.body, m, 1, t));
        const out = this.blurTexture(t.tex, px / 2);
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, into.fb);
        this.blend(out, alpha, null, false, false);
        this.depth--;
        return;
      }
      case 'masked': {
        const mask = this.layerTarget();
        this.drawInto(mask, () => this.items(it.mask, m, 1, mask));
        this.offscreen(into, (t) => this.items(it.body, m, 1, t), alpha, mask, it.invert);
        this.depth--;
        return;
      }
    }
  }

  private light: SceneLight | null = null;

  /** An instance while the depth picture is made: drawn offscreen, blended in, and its depth stamped where it covers. */
  private depthLayer(it: DrawLayer, m: Mat2D, alpha: number, into: Target, d: number): void {
    const gl = this.gl;
    const layers = this.depthLayers;
    const t = this.layerTarget();
    // Inside it, nothing stamps again.
    this.depthLayers = null;
    this.drawInto(t, () => this.item(it, m, 1, t));
    this.depthLayers = layers;
    gl.bindFramebuffer(gl.FRAMEBUFFER, into.fb);
    this.blend(t.tex, alpha, null, false, false);
    if (this.depthBuf) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.depthBuf.fb);
      gl.disable(gl.BLEND);
      gl.viewport(0, 0, this.w, this.h);
      gl.useProgram(this.stampProg);
      gl.bindVertexArray(this.quadVao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.uniform1i(this.uniform(this.stampProg, 'u_tex'), 0);
      gl.uniform1f(this.uniform(this.stampProg, 'u_code'), depthCode(d));
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.enable(gl.BLEND);
      gl.bindVertexArray(this.vao);
      gl.bindFramebuffer(gl.FRAMEBUFFER, into.fb);
    }
    this.depth--;
  }

  private shape(it: DrawShape, m: Mat2D, alpha: number): void {
    const e = this.entry(it);
    const p = e.paint;
    if (!p.fill && !p.stroke) return;
    const s = maxAxisScale(m);
    const g = this.geometry(it, e, 0.2 / s);
    if (p.fill && p.fillOpacity > 0 && g.fill.length >= 6) {
      let fill = p.fill;
      if (this.light && e.points === undefined) e.points = it.node.type === 'path' ? shapeAt(it.node, it.t)?.points ?? null : null;
      const pts = this.light ? e.points : null;
      const k = pts ? faceShade(pts, m, this.light!) : null;
      if (k !== null) fill = [Math.min(1, fill[0] * k), Math.min(1, fill[1] * k), Math.min(1, fill[2] * k), fill[3]];
      // A gradient: the stencil marks the fill, then the gradient program colours it.
      if (e.grad === undefined) e.grad = paintGradient(it.props)?.g ?? null;
      if (e.grad) this.stencilCover(g.fill, m, fill, p.fillOpacity * alpha, true, { g: e.grad, shade: k });
      // A convex outline: its fan covers it exactly once, no stencil needed.
      else if (g.convex) this.push(g.fill, m, fill, p.fillOpacity * alpha);
      else this.stencilCover(g.fill, m, fill, p.fillOpacity * alpha, true);
    }
    if (p.stroke && g.stroke && g.stroke.length >= 6) {
      // Opaque strokes may overlap themselves harmlessly; see-through ones need the stencil.
      if (this.tinted(p.stroke)[3] * alpha >= 0.999) this.push(g.stroke, m, p.stroke, alpha);
      else this.stencilCover(g.stroke, m, p.stroke, alpha, false);
    }
  }

  /** Fill and stroke triangles of a shape at this detail (cached; detail rounded to powers of two). */
  private entry(it: DrawShape): ShapeEntry {
    let e = this.geoCache.get(it);
    if (!e) { e = { paint: shapePaint(it), byTol: new Map() }; this.geoCache.set(it, e); }
    return e;
  }

  private geometry(it: DrawShape, e: ShapeEntry, tol: number): ShapeGeo {
    const p = e.paint, byTol = e.byTol;
    const bucket = Math.floor(Math.log2(tol));
    let g = byTol.get(bucket);
    if (g) return g;
    const t = 2 ** bucket;
    const lines = flatten(shapeOutline(it), t);
    let stroke: number[] | null = null;
    if (p.stroke && p.draw > 0) {
      let ls = lines;
      if (p.draw < 0.9999) ls = trimPolylines(lines, p.draw);
      else if (p.dash) ls = dashPolylines(lines, p.dash, p.dashOffset);
      stroke = strokeTriangles(ls, p.strokeWidth, p.cap, p.join, t);
    }
    g = { fill: p.fill ? fillFans(lines) : [], convex: !!p.fill && isConvex(lines), stroke };
    byTol.set(bucket, g);
    return g;
  }

  /** Adds triangles (layer coordinates) to the batch, in pixels, with their colour. */
  private push(tris: number[], m: Mat2D, c: RGBA, alpha: number): void {
    const tc = this.tinted(c);
    const a = tc[3] * alpha;
    if (a <= 0) return;
    const r = tc[0] * a, gg = tc[1] * a, b = tc[2] * a;
    const n = tris.length / 2;
    if ((this.batchLen + n) * 6 > this.batch.length) {
      // Grow (up to ~4M vertices), so a whole picture is usually one draw call.
      if (this.batch.length < 24e6) { const big = new Float32Array(Math.max(this.batch.length * 2, (this.batchLen + n) * 6)); big.set(this.batch.subarray(0, this.batchLen * 6)); this.batch = big; }
      else this.flush();
    }
    const B = this.batch;
    let o = this.batchLen * 6;
    for (let i = 0; i < tris.length; i += 2) {
      const x = tris[i], y = tris[i + 1];
      B[o] = m[0] * x + m[2] * y + m[4]; B[o + 1] = m[1] * x + m[3] * y + m[5];
      B[o + 2] = r; B[o + 3] = gg; B[o + 4] = b; B[o + 5] = a;
      o += 6;
    }
    this.batchLen += n;
    this.stats.batched++;
  }

  /** Draws the waiting triangles (before anything that changes buffers or needs the stencil). */
  private flush(): void {
    if (!this.batchLen) return;
    const gl = this.gl;
    gl.useProgram(this.batchProg);
    gl.bindVertexArray(this.batchVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.batchBuf);
    gl.uniform2f(this.uniform(this.batchProg, 'u_size')!, this.w, this.h);
    gl.bufferData(gl.ARRAY_BUFFER, this.batch.subarray(0, this.batchLen * 6), gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, this.batchLen);
    this.batchLen = 0;
    this.stats.calls++;
    gl.bindVertexArray(this.vao);
  }

  /** Triangles into the stencil (windings for fills, plain coverage for strokes), then one colour quad over them. */
  private stencilCover(tris: number[], m: Mat2D, c: RGBA, alpha: number, nonzero: boolean, grad?: { g: Gradient; shade: number | null }): void {
    if (tris.length < 6) return;
    this.flush();
    this.stats.stencil++;
    this.stats.calls += 2;
    const gl = this.gl;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < tris.length; i += 2) { const x = tris[i], y = tris[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    gl.useProgram(this.solid);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.uniform3f(this.loc.m0, m[0], m[2], m[4]);
    gl.uniform3f(this.loc.m1, m[1], m[3], m[5]);
    gl.uniform2f(this.loc.size, this.w, this.h);
    gl.enable(gl.STENCIL_TEST);
    gl.colorMask(false, false, false, false);
    gl.stencilFunc(gl.ALWAYS, 0, 0xff);
    if (nonzero) {
      gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.INCR_WRAP);
      gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.DECR_WRAP);
    } else {
      gl.stencilFunc(gl.ALWAYS, 1, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    }
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(tris), gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, tris.length / 2);
    // Cover: paint where the stencil says, and reset it on the way.
    gl.colorMask(true, true, true, true);
    gl.stencilFunc(gl.NOTEQUAL, 0, 0xff);
    gl.stencilOp(gl.ZERO, gl.ZERO, gl.ZERO);
    if (grad) this.useGradient(grad.g, m, alpha, grad.shade);
    else {
      const tc = this.tinted(c);
      const a = tc[3] * alpha;
      gl.uniform4f(this.loc.color, tc[0] * a, tc[1] * a, tc[2] * a, a);
    }
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([x0, y0, x1, y0, x1, y1, x0, y0, x1, y1, x0, y1]), gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.disable(gl.STENCIL_TEST);
  }

  /**
   * A layer's drop shadow: the layer drawn in the shadow colour (the tint stack at full strength),
   * moved by the offset in its parent's coordinates, blurred, and blended in under it.
   */
  private drawShadow(it: DrawLayer, m: Mat2D, alpha: number, into: Target): void {
    const s = it.shadow!;
    const c = paintColor(s.color);
    if (!c || s.opacity <= 0) return;
    const sm = mulMat(m, [1, 0, 0, 1, s.x, s.y]);
    const t = this.layerTarget();
    this.drawInto(t, () => {
      this.tints.push({ color: [c[0], c[1], c[2], 1], amount: 1 });
      this.items([{ ...it, shadow: undefined, blend: undefined }], sm, 1, t);
      this.tints.pop();
    });
    const px = s.blur * (Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1);
    const tex = px >= 0.3 ? this.blurTexture(t.tex, px / 2) : t.tex;
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, into.fb);
    this.blend(tex, alpha * s.opacity * c[3], null, false, false);
    this.depth--;
  }

  /** A layer with a blend mode: drawn on its own, then mixed with what is behind it (read from `into`). */
  private blendLayer(into: Target, draw: (t: Target) => void, alpha: number, mode: number): void {
    const t = this.layerTarget();
    this.drawInto(t, () => draw(t));
    const gl = this.gl;
    // What is behind it so far, into `into`'s texture.
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, into.fb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, into.rfb);
    gl.blitFramebuffer(0, 0, this.w, this.h, 0, 0, this.w, this.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, into.fb);
    gl.viewport(0, 0, this.w, this.h);
    gl.disable(gl.BLEND);
    const P = this.blendProg;
    gl.useProgram(P);
    gl.bindVertexArray(this.quadVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.uniform1i(this.uniform(P, 'u_src'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, into.tex);
    gl.uniform1i(this.uniform(P, 'u_dst'), 1);
    gl.uniform1f(this.uniform(P, 'u_alpha'), alpha);
    gl.uniform1i(this.uniform(P, 'u_mode'), mode);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND);
    this.stats.calls++;
    this.depth--;
  }

  /** Switches to the gradient program for the cover quad: its line, stops (tinted, shaded) and opacity. */
  private useGradient(g: Gradient, m: Mat2D, alpha: number, shade: number | null): void {
    const gl = this.gl, P = this.gradProg;
    gl.useProgram(P);
    gl.uniform3f(this.uniform(P, 'u_m0'), m[0], m[2], m[4]);
    gl.uniform3f(this.uniform(P, 'u_m1'), m[1], m[3], m[5]);
    gl.uniform2f(this.uniform(P, 'u_size'), this.w, this.h);
    gl.uniform1i(this.uniform(P, 'u_kind'), g.kind === 'radial' ? 1 : 0);
    gl.uniform2f(this.uniform(P, 'u_a'), g.a.x, g.a.y);
    gl.uniform2f(this.uniform(P, 'u_b'), g.b.x, g.b.y);
    const stops = g.stops.slice(0, MAX_STOPS);
    gl.uniform1i(this.uniform(P, 'u_n'), stops.length);
    gl.uniform1fv(this.uniform(P, 'u_at'), new Float32Array(stops.map((st) => st.at)));
    const cols = new Float32Array(stops.length * 4);
    stops.forEach((st, i) => {
      const c = this.tinted(paintColor(st.color) ?? [0, 0, 0, 1]);
      const k = shade ?? 1;
      cols.set([Math.min(1, c[0] * k), Math.min(1, c[1] * k), Math.min(1, c[2] * k), c[3] * st.opacity], i * 4);
    });
    gl.uniform4fv(this.uniform(P, 'u_col'), cols);
    gl.uniform1f(this.uniform(P, 'u_alpha'), alpha);
  }

  /** Text: the browser lays it out and draws it (same font rules as SVG), then it is blended in. */
  private text(it: DrawText, m: Mat2D, alpha: number, into: Target): void {
    this.flush();
    const { node, props: p } = it;
    const g = node.geom;
    const text = g.text ?? '';
    if (!text) return;
    const W = this.w, H = this.h;
    if (!this.textCanvas) this.textCanvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
    const cv = this.textCanvas;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const ctx = cv.getContext('2d') as CanvasRenderingContext2D | null;
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    ctx.font = `${g.fontWeight ?? 400} ${g.fontSize ?? 16}px ${g.fontFamily ?? 'sans-serif'}`;
    (ctx as unknown as { letterSpacing: string }).letterSpacing = `${g.letterSpacing ?? 0}px`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = g.textAnchor === 'middle' ? 'center' : g.textAnchor === 'end' ? 'right' : 'left';
    const f0 = paintColor(p.fill), s0 = p.strokeWidth > 0 ? paintColor(p.stroke) : null;
    const fill = f0 && this.tinted(f0), stroke = s0 && this.tinted(s0);
    const css = (c: RGBA) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${c[3]})`;
    if (stroke) { ctx.lineWidth = p.strokeWidth; ctx.strokeStyle = css(stroke); ctx.lineJoin = 'miter'; }
    if (fill) ctx.fillStyle = css(fill);
    const reveal = Math.min(1, Math.max(0, p.reveal ?? 1));
    const x = g.x ?? 0, y = g.y ?? 0;
    if (it.along) {
      // Along a path: each letter at its own place, turned with the path (spacing is in the places).
      const al = it.along;
      ctx.textAlign = 'left';
      (ctx as unknown as { letterSpacing: string }).letterSpacing = '0px';
      Array.from(text).forEach((ch, i) => {
        const la = reveal >= 0.999 ? 1 : letterAlpha(node, reveal, i);
        if (la <= 0 || al.x[i] === undefined) return;
        ctx.save();
        ctx.translate(al.x[i], al.y[i]);
        ctx.rotate((al.rotate[i] * Math.PI) / 180);
        if (fill) { ctx.globalAlpha = la * Math.max(0, p.fillOpacity ?? 1); ctx.fillText(ch, 0, 0); }
        if (stroke) { ctx.globalAlpha = la; ctx.strokeText(ch, 0, 0); }
        ctx.restore();
      });
    } else if (reveal >= 0.999) {
      if (fill) { ctx.globalAlpha = Math.max(0, p.fillOpacity ?? 1); ctx.fillText(text, x, y); }
      if (stroke) { ctx.globalAlpha = 1; ctx.strokeText(text, x, y); }
    } else {
      // Letter by letter, each with its own visibility, laid out like the whole line.
      const chars = Array.from(text);
      const full = ctx.measureText(text).width;
      const left = ctx.textAlign === 'center' ? x - full / 2 : ctx.textAlign === 'right' ? x - full : x;
      ctx.textAlign = 'left';
      chars.forEach((ch, i) => {
        const la = letterAlpha(node, reveal, i);
        if (la <= 0) return;
        const cx = left + ctx.measureText(chars.slice(0, i).join('')).width;
        if (fill) { ctx.globalAlpha = la * Math.max(0, p.fillOpacity ?? 1); ctx.fillText(ch, cx, y); }
        if (stroke) { ctx.globalAlpha = la; ctx.strokeText(ch, cx, y); }
      });
    }
    ctx.globalAlpha = 1;
    const gl = this.gl;
    if (!this.textTex) this.textTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.textTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv as TexImageSource);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, into.fb);
    // Canvas rows run top-down: flip while blending in.
    this.blend(this.textTex!, alpha, null, false, true);
  }

  /** A compiled effect program (cached), or the compiler's error. */
  private effectProgram(src: string): WebGLProgram | Error {
    let p = this.effectPrograms.get(src);
    if (!p) {
      try { p = program(this.gl, QUAD_VS, src); } catch (e) { p = e instanceof Error ? e : new Error(String(e)); }
      this.effectPrograms.set(src, p);
    }
    return p;
  }

  private uniform(p: WebGLProgram, name: string): WebGLUniformLocation | null {
    let m = this.uniformCache.get(p);
    if (!m) { m = new Map(); this.uniformCache.set(p, m); }
    if (!m.has(name)) m.set(name, this.gl.getUniformLocation(p, name));
    return m.get(name)!;
  }

  /** Runs the effects in order over the picture, the last one into the canvas. */
  private effectChain(img: WebGLTexture, W: number, H: number, effects: ResolvedEffect[], time: number, frame: number, depths?: RenderOptions['depths']): void {
    const gl = this.gl;
    this.effectErrors.clear();
    // Only the ones that compile take part.
    const runs: { e: ResolvedEffect; main: WebGLProgram; pre: WebGLProgram | null }[] = [];
    for (const e of effects) {
      const main = this.effectProgram(e.shader);
      const pre = e.prefilter ? this.effectProgram(e.prefilter) : null;
      const bad = main instanceof Error ? main : pre instanceof Error ? pre : null;
      if (bad) { this.effectErrors.set(e.id, cleanError(bad.message)); continue; }
      runs.push({ e, main: main as WebGLProgram, pre: pre as WebGLProgram | null });
    }
    if (!runs.length) {
      // Nothing to run (all failed): the picture as it is.
      const copy = this.effectProgram(COPY_FS) as WebGLProgram;
      runs.push({ e: { id: 'copy', shader: COPY_FS, prefilter: null, blurSigma: 0, uniforms: {}, usesDepth: false }, main: copy, pre: null });
    }
    // The depth picture on unit 2 (an empty one reads as background everywhere).
    const depthBuf = this.depthBuf ?? this.outBuf(5, 1, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, depthBuf.tex);
    gl.activeTexture(gl.TEXTURE0);
    const common = (p: WebGLProgram, w: number, h: number) => {
      gl.uniform1i(this.uniform(p, 'u_img'), 0);
      gl.uniform1i(this.uniform(p, 'u_blur'), 1);
      gl.uniform1i(this.uniform(p, 'u_depth'), 2);
      gl.uniform2f(this.uniform(p, 'u_depthSize'), depthBuf.w, depthBuf.h);
      gl.uniform1f(this.uniform(p, 'u_depthNear'), depths?.near ?? 1);
      gl.uniform1f(this.uniform(p, 'u_depthFar'), depths?.far ?? 1);
      gl.uniform2f(this.uniform(p, 'u_size'), w, h);
      gl.uniform1f(this.uniform(p, 'u_time'), time);
      gl.uniform1f(this.uniform(p, 'u_frame'), frame);
    };
    runs.forEach(({ e, main, pre }, i) => {
      // The soft copy (half size): prefiltered, then blurred across and down.
      let blurTex: WebGLTexture | null = null;
      if (pre) {
        const bw = Math.max(1, W >> 1), bh = Math.max(1, H >> 1);
        const a = this.outBuf(1, bw, bh), b = this.outBuf(2, bw, bh);
        gl.viewport(0, 0, bw, bh);
        gl.bindFramebuffer(gl.FRAMEBUFFER, a.fb);
        gl.useProgram(pre);
        common(pre, bw, bh);
        for (const [k, v] of Object.entries(e.uniforms)) gl.uniform1f(this.uniform(pre, k), v);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, img);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        const sigma = Math.max(0.5, e.blurSigma * bh);
        gl.useProgram(this.blurProg);
        gl.uniform1i(this.uniform(this.blurProg, 'u_tex'), 0);
        gl.uniform1f(this.uniform(this.blurProg, 'u_sigma'), Math.min(sigma, 200));
        gl.uniform2f(this.uniform(this.blurProg, 'u_size'), bw, bh);
        gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb);
        gl.bindTexture(gl.TEXTURE_2D, a.tex);
        gl.uniform2f(this.uniform(this.blurProg, 'u_step'), 1, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.bindFramebuffer(gl.FRAMEBUFFER, a.fb);
        gl.bindTexture(gl.TEXTURE_2D, b.tex);
        gl.uniform2f(this.uniform(this.blurProg, 'u_step'), 0, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        blurTex = a.tex;
      }
      // The effect: into the next buffer, the last one into the canvas.
      const last = i === runs.length - 1;
      const out = last ? null : this.outBuf(3 + (i % 2), W, H);
      gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fb : null);
      gl.viewport(0, 0, W, H);
      gl.useProgram(main);
      common(main, W, H);
      for (const [k, v] of Object.entries(e.uniforms)) gl.uniform1f(this.uniform(main, k), v);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, blurTex);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, img);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      if (out) img = out.tex;
    });
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** A plain (not multisampled) buffer of the given size, reused between frames. */
  private outBuf(i: number, w: number, h: number): { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number } {
    const gl = this.gl;
    const b = this.outBufs[i];
    if (b && b.w === w && b.h === h) return b;
    if (b) { gl.deleteFramebuffer(b.fb); gl.deleteTexture(b.tex); }
    const tex = this.texture(w, h);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    this.outBufs[i] = { fb, tex, w, h };
    return this.outBufs[i];
  }

  /** A colour with the tints in force applied (alpha kept). */
  private tinted(c: RGBA): RGBA {
    let r = c[0], g = c[1], b = c[2];
    for (const t of this.tints) { r += (t.color[0] - r) * t.amount; g += (t.color[1] - g) * t.amount; b += (t.color[2] - b) * t.amount; }
    return [r, g, b, c[3]];
  }

  /** A Gaussian blur of a working-size texture (sigma in pixels); returns the blurred texture. */
  private blurTexture(src: WebGLTexture, sigma: number): WebGLTexture {
    const gl = this.gl;
    const [a, b] = [this.scratchTarget(0), this.scratchTarget(1)];
    gl.disable(gl.BLEND);
    gl.useProgram(this.blurProg);
    gl.bindVertexArray(this.quadVao);
    gl.viewport(0, 0, this.w, this.h);
    gl.activeTexture(gl.TEXTURE0);
    const u = (n: string) => gl.getUniformLocation(this.blurProg, n);
    gl.uniform1i(u('u_tex'), 0);
    gl.uniform1f(u('u_sigma'), Math.min(sigma, 200));
    gl.uniform2f(u('u_size'), this.w, this.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, a.fb);
    gl.bindTexture(gl.TEXTURE_2D, src);
    gl.uniform2f(u('u_step'), 1, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb);
    gl.bindTexture(gl.TEXTURE_2D, a.tex);
    gl.uniform2f(u('u_step'), 0, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.enable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    return b.tex;
  }

  private scratchTarget(i: number): { fb: WebGLFramebuffer; tex: WebGLTexture } {
    if (this.scratch[i]) return this.scratch[i];
    const gl = this.gl;
    const tex = this.texture(this.w, this.h);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    this.scratch[i] = { fb, tex };
    return this.scratch[i];
  }

  /** An RGBA texture that can be sampled smoothly (linear, clamped at the edges). */
  private texture(w: number, h: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  // ---------- offscreen layers ----------

  /** Draws `draw` into a fresh offscreen buffer, then blends it into `into` (× alpha, × mask). */
  private offscreen(into: Target, draw: (t: Target) => void, alpha: number, mask?: Target, invert = false): void {
    const t = this.layerTarget();
    this.drawInto(t, () => draw(t));
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, into.fb);
    this.blend(t.tex, alpha, mask ? mask.tex : null, invert, false);
    this.depth--;
  }

  /** The next offscreen buffer (waiting triangles go out first: making a buffer changes the binding). */
  private layerTarget(): Target { this.flush(); this.depth++; return this.target(this.depth); }

  /** Clears the target, draws into it, then resolves it to its texture (a mask's coverage is its alpha). */
  private drawInto(t: Target, draw: () => void): void {
    const gl = this.gl;
    this.flush();
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    draw();
    this.flush();
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.fb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.rfb);
    gl.blitFramebuffer(0, 0, this.w, this.h, 0, 0, this.w, this.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  }

  private blend(tex: WebGLTexture, alpha: number, mask: WebGLTexture | null, invert: boolean, flip: boolean): void {
    const gl = this.gl;
    gl.viewport(0, 0, this.w, this.h);
    gl.useProgram(this.quad);
    gl.bindVertexArray(this.quadVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(this.loc.tex, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, mask);
    gl.uniform1i(this.loc.mask, 1);
    gl.uniform1f(this.loc.alpha, alpha);
    gl.uniform1i(this.loc.mode, mask ? (invert ? 2 : 1) : 0);
    gl.uniform1i(this.loc.flip, flip ? 1 : 0);
    gl.uniform1f(this.loc.qh, this.h);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(this.vao);
  }

  private target(i: number): Target {
    if (this.pool[i]) return this.pool[i];
    const gl = this.gl;
    const fb = gl.createFramebuffer()!, color = gl.createRenderbuffer()!, ds = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, gl.RGBA8, this.w, this.h);
    gl.bindRenderbuffer(gl.RENDERBUFFER, ds);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, gl.DEPTH24_STENCIL8, this.w, this.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, ds);
    const tex = this.texture(this.w, this.h);
    const rfb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, rfb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const t = { fb, color, ds, rfb, tex };
    this.pool[i] = t;
    return t;
  }

  private freeTargets(): void {
    const gl = this.gl;
    for (const t of this.pool) {
      gl.deleteFramebuffer(t.fb); gl.deleteFramebuffer(t.rfb);
      gl.deleteRenderbuffer(t.color); gl.deleteRenderbuffer(t.ds);
      gl.deleteTexture(t.tex);
    }
    for (const t of this.scratch) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); }
    this.pool = [];
    this.scratch = [];
  }

  dispose(): void {
    this.freeTargets();
    for (const b of this.outBufs) { this.gl.deleteFramebuffer(b.fb); this.gl.deleteTexture(b.tex); }
    this.outBufs = [];
  }
}

/**
 * Can these items take a group's opacity directly (no offscreen buffer)? Only when nothing in
 * them overlaps: one shape with one paint (fill or stroke), or text, possibly inside layers.
 */
function plain(items: DrawItem[]): boolean {
  if (items.length !== 1) return false;
  const it = items[0];
  if (it.kind === 'text') return true;
  if (it.kind === 'layer') return plain((it as DrawLayer).body);
  if (it.kind !== 'shape') return false;
  const p = shapePaint(it);
  return !(p.fill && p.fillOpacity > 0 && p.stroke);
}

/** A compiler message without the driver's prefixes ("ERROR: 0:12: …" → "line 12: …"). */
function cleanError(m: string): string {
  return m.split('\n').map((l) => l.replace(/^ERROR:\s*\d+:(\d+):\s*/, 'line $1: ').trim()).filter(Boolean).join('\n');
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'program');
  return p;
}


interface ShapeGeo { fill: number[]; convex: boolean; stroke: number[] | null }
/** What the renderer keeps per drawn shape: its paint, its points (for lighting), its triangles by detail. */
interface ShapeEntry { paint: ReturnType<typeof shapePaint>; points?: PathPoint[] | null; grad?: Gradient | null; byTol: Map<number, ShapeGeo> }

/** One closed outline that turns the same way all round, once (a fan from its first point covers it exactly). */
export function isConvex(lines: Polyline[]): boolean {
  if (lines.length !== 1) return false;
  let pts = lines[0].points;
  const n0 = pts.length;
  if (n0 > 2 && Math.abs(pts[0].x - pts[n0 - 1].x) < 1e-9 && Math.abs(pts[0].y - pts[n0 - 1].y) < 1e-9) pts = pts.slice(0, -1);
  const n = pts.length;
  if (n < 3) return false;
  let sign = 0, turn = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n], c = pts[(i + 2) % n];
    const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
    const cr = ux * vy - uy * vx;
    if (Math.abs(cr) > 1e-9) {
      const sg = Math.sign(cr);
      if (sign && sg !== sign) return false;
      sign = sg;
    }
    if ((ux || uy) && (vx || vy)) turn += Math.atan2(cr, ux * vx + uy * vy);
  }
  // Once round (a star drawn in one line turns twice).
  return sign !== 0 && Math.abs(Math.abs(turn) - 2 * Math.PI) < 1e-3;
}
