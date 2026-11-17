// FoxPack's WebGL2 renderer: draws a draw list (the scene at one moment) with the GPU.
// - Fills: "stencil, then cover". Each outline's triangle fan counts windings in the stencil
//   buffer (SVG's nonzero rule), then one quad paints where the count isn't zero.
// - Strokes: triangles for the outline, drawn through the stencil the same way, so where they
//   overlap (joins, a line crossing itself) a see-through stroke never doubles up.
// - Opacity of a group, echoes and masks: drawn into an offscreen buffer, then blended in, as
//   SVG composites them. A layer holding just one plain shape skips that and fades its colour.
// - Smooth edges: multisampling (4×). Colours are blended premultiplied, in sRGB like browsers.
// - Text: drawn by the browser's 2D canvas into a texture, then blended in like a layer.

import type { DrawItem, DrawLayer, DrawList, DrawShape, DrawText, Mat2D } from '../../core/drawList';
import { layerMatrix, mulMat } from '../../core/drawList';
import { paintColor, shapeOutline, shapePaint } from '../../core/drawGeometry';
import { dashPolylines, fillFans, flatten, strokeTriangles, trimPolylines } from '../../core/flatten';
import type { RGBA } from '../../core/color';
import { letterAlpha } from '../../core/svgExport';
import type { PostLook } from '../../core/scene';

const SOLID_VS = `#version 300 es
in vec2 a_pos;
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

// Bright parts only (for bloom).
const BRIGHT_FS = `#version 300 es
precision highp float;
uniform sampler2D u_tex; uniform vec2 u_size; uniform float u_threshold;
out vec4 o;
void main() {
  vec4 c = texture(u_tex, gl_FragCoord.xy / u_size);
  vec3 rgb = c.a > 0.0 ? c.rgb / c.a : vec3(0.0);
  // By brightness, keeping the colour: only parts brighter than the threshold glow, in their own colour.
  float l = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  float k = smoothstep(u_threshold, min(1.0, u_threshold + 0.25), l);
  o = vec4(rgb * k * c.a, c.a);
}`;

// The final pass: chromatic aberration, bloom, exposure, contrast, saturation, warmth, vignette, grain.
const POST_FS = `#version 300 es
precision highp float;
uniform sampler2D u_img; uniform sampler2D u_bloomTex; uniform vec2 u_size;
uniform float u_exposure, u_contrast, u_saturation, u_warmth, u_vignette, u_grain, u_bloom, u_ab, u_seed;
uniform int u_hasBloom;
out vec4 o;
float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec2 c = uv - 0.5;
  vec4 col;
  if (u_ab > 0.0) {
    vec2 off = c * u_ab * 0.008;
    vec4 g = texture(u_img, uv);
    col = vec4(texture(u_img, uv - off).r, g.g, texture(u_img, uv + off).b, g.a);
  } else col = texture(u_img, uv);
  float a = col.a;
  vec3 rgb = a > 0.0 ? col.rgb / a : vec3(0.0);
  if (u_hasBloom == 1) rgb += texture(u_bloomTex, uv).rgb * u_bloom * 0.6;
  rgb *= exp2(u_exposure);
  rgb = (rgb - 0.5) * (1.0 + u_contrast) + 0.5;
  float l = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  rgb = mix(vec3(l), rgb, 1.0 + u_saturation);
  rgb += vec3(0.08, 0.02, -0.08) * u_warmth;
  float aspect = u_size.x / u_size.y;
  float d = length(c * vec2(aspect, 1.0)) / length(vec2(aspect, 1.0) * 0.5);
  rgb *= mix(1.0, 1.0 - smoothstep(0.35, 1.05, d), clamp(u_vignette, 0.0, 1.0));
  if (u_grain > 0.0) rgb += (hash(gl_FragCoord.xy + u_seed * 31.7) - 0.5) * u_grain * 0.2;
  o = vec4(clamp(rgb, 0.0, 1.0) * a, a);
}`;

interface Target { fb: WebGLFramebuffer; color: WebGLRenderbuffer; ds: WebGLRenderbuffer; rfb: WebGLFramebuffer; tex: WebGLTexture }

export interface RenderOptions {
  /** Pixel size of the output (the artboard is scaled to fit). */
  width: number;
  height: number;
  /** Leave the background out (transparent pixels). */
  transparent?: boolean;
  /** The final pass over the picture (grading, vignette, grain, bloom, aberration); none = as drawn. */
  post?: PostLook;
  /**
   * Draw this many times larger, then average down (1–4). With the 4× multisampling that gives
   * 16–64 samples per pixel: smoother edges for video, at the cost of time. Default 1.
   */
  supersample?: number;
}

export class GLRenderer {
  readonly gl: WebGL2RenderingContext;
  private solid: WebGLProgram;
  private quad: WebGLProgram;
  private down: WebGLProgram;
  private blurProg: WebGLProgram;
  private brightProg: WebGLProgram;
  private postProg: WebGLProgram;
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
    this.quad = program(gl, QUAD_VS, QUAD_FS);
    this.down = program(gl, QUAD_VS, DOWN_FS);
    this.blurProg = program(gl, QUAD_VS, BLUR_FS);
    this.brightProg = program(gl, QUAD_VS, BRIGHT_FS);
    this.postProg = program(gl, QUAD_VS, POST_FS);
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
    const post = o.post && postActive(o.post) ? o.post : null;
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
      if (post) this.postPass(img, W, H, post);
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
        const lm = mulMat(m, layerMatrix(it));
        const a = Math.max(0, Math.min(1, it.opacity));
        if (a <= 0) return;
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

  private shape(it: DrawShape, m: Mat2D, alpha: number): void {
    const p = shapePaint(it);
    if (!p.fill && !p.stroke) return;
    const s = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    const tol = 0.2 / s;
    const lines = flatten(shapeOutline(it), tol);
    if (p.fill && p.fillOpacity > 0) this.stencilCover(fillFans(lines), m, p.fill, p.fillOpacity * alpha, true);
    if (p.stroke) {
      let ls = lines;
      if (p.draw < 0.9999) ls = trimPolylines(lines, p.draw);
      else if (p.dash) ls = dashPolylines(lines, p.dash, p.dashOffset);
      if (p.draw > 0) this.stencilCover(strokeTriangles(ls, p.strokeWidth, p.cap, p.join, tol), m, p.stroke, alpha, false);
    }
  }

  /** Triangles into the stencil (windings for fills, plain coverage for strokes), then one colour quad over them. */
  private stencilCover(tris: number[], m: Mat2D, c: RGBA, alpha: number, nonzero: boolean): void {
    if (tris.length < 6) return;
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
    const tc = this.tinted(c);
    const a = tc[3] * alpha;
    gl.uniform4f(this.loc.color, tc[0] * a, tc[1] * a, tc[2] * a, a);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([x0, y0, x1, y0, x1, y1, x0, y0, x1, y1, x0, y1]), gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.disable(gl.STENCIL_TEST);
  }

  /** Text: the browser lays it out and draws it (same font rules as SVG), then it is blended in. */
  private text(it: DrawText, m: Mat2D, alpha: number, into: Target): void {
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
    if (reveal >= 0.999) {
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

  /** The final pass into the canvas: bloom (bright parts, blurred, added back) and the grading. */
  private postPass(img: WebGLTexture, W: number, H: number, p: PostLook): void {
    const gl = this.gl;
    let bloomTex: WebGLTexture | null = null;
    if (p.bloom > 0) {
      // At half size: bright pass, then blur across and down.
      const bw = Math.max(1, W >> 1), bh = Math.max(1, H >> 1);
      const a = this.outBuf(1, bw, bh), b = this.outBuf(2, bw, bh);
      gl.viewport(0, 0, bw, bh);
      gl.bindFramebuffer(gl.FRAMEBUFFER, a.fb);
      gl.useProgram(this.brightProg);
      gl.bindTexture(gl.TEXTURE_2D, img);
      gl.uniform1i(gl.getUniformLocation(this.brightProg, 'u_tex'), 0);
      gl.uniform2f(gl.getUniformLocation(this.brightProg, 'u_size'), bw, bh);
      gl.uniform1f(gl.getUniformLocation(this.brightProg, 'u_threshold'), Math.min(0.99, Math.max(0, p.bloomThreshold)));
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      const sigma = Math.max(1, bh * 0.025);
      gl.useProgram(this.blurProg);
      const u = (n: string) => gl.getUniformLocation(this.blurProg, n);
      gl.uniform1i(u('u_tex'), 0);
      gl.uniform1f(u('u_sigma'), sigma);
      gl.uniform2f(u('u_size'), bw, bh);
      gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb);
      gl.bindTexture(gl.TEXTURE_2D, a.tex);
      gl.uniform2f(u('u_step'), 1, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindFramebuffer(gl.FRAMEBUFFER, a.fb);
      gl.bindTexture(gl.TEXTURE_2D, b.tex);
      gl.uniform2f(u('u_step'), 0, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      bloomTex = a.tex;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.useProgram(this.postProg);
    const u = (n: string) => gl.getUniformLocation(this.postProg, n);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, img);
    gl.uniform1i(u('u_img'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloomTex);
    gl.uniform1i(u('u_bloomTex'), 1);
    gl.uniform1i(u('u_hasBloom'), bloomTex ? 1 : 0);
    gl.uniform2f(u('u_size'), W, H);
    gl.uniform1f(u('u_exposure'), p.exposure);
    gl.uniform1f(u('u_contrast'), p.contrast);
    gl.uniform1f(u('u_saturation'), p.saturation);
    gl.uniform1f(u('u_warmth'), p.warmth);
    gl.uniform1f(u('u_vignette'), p.vignette);
    gl.uniform1f(u('u_grain'), p.grain);
    gl.uniform1f(u('u_bloom'), p.bloom);
    gl.uniform1f(u('u_ab'), p.aberration);
    gl.uniform1f(u('u_seed'), p.seed % 1000);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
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

  private layerTarget(): Target { this.depth++; return this.target(this.depth); }

  /** Clears the target, draws into it, then resolves it to its texture (a mask's coverage is its alpha). */
  private drawInto(t: Target, draw: () => void): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    draw();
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

/** Does the final pass change anything? */
function postActive(p: PostLook): boolean {
  return Math.abs(p.exposure) > 1e-4 || Math.abs(p.contrast) > 1e-4 || Math.abs(p.saturation) > 1e-4 || Math.abs(p.warmth) > 1e-4
    || p.vignette > 1e-4 || p.grain > 1e-4 || p.bloom > 1e-4 || p.aberration > 1e-4;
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

