import { ECHO_FADE, echoCount, echoTime, linesSource, trailNodesAt, trailSource } from '../core/smear';
import { layerTransformSvg } from '../core/stretch';
import { drawnGeom } from '../core/size';
import { closeSeams } from '../core/joints';
import { Fragment, memo, useContext, useEffect, useRef, useState } from 'react';
import { ChainCtx, OUTSIDE_FADE, PICTURE_MIN_LAYERS, PictureCtx, fitsAt, getPicture, layersInside, pictureMargin, plainInside, putPicture, rasterize } from './pictures';
import type { ReactNode } from 'react';
import { MASK_REGION, maskPlan } from '../core/masks';
import { pouchSkinD } from '../core/drawList';
import { expandStrokeAlign, strokeStyleAttrs } from '../core/strokes';
import { expandWidthStroke, hasWidthProfile } from '../core/widthStroke';
import { resolveProps } from '../core/interpolate';
import { pointsToD } from '../core/pathPoints';
import { gradientId, gradientSvg } from '../core/gradient';
import { lettersAlong } from '../core/textPath';
import { blurFilterSvg, paintGradient, shadowFilterSvg } from '../core/svgExport';
import { morphDAt } from '../core/morph';
import type { Project, SceneNode } from '../core/types';

/**
 * Draws the whole scene at time t.
 * The same function will drive preview, scrubbing and (later) PNG/MP4 export,
 * so what you see is always what you get.
 */
export function SceneContent({ project, time, under, over, outlineIds }: { project: Project; time: number; under?: ReactNode; over?: ReactNode; outlineIds?: string[] }) {
  sceneRoot = project.nodes;
  return (
    <>
      <MaskFilters />
      <rect x={0} y={0} width={project.width} height={project.height} fill={project.background} />
      {under}
      <NodeList nodes={trailNodesAt(project.seams ? closeSeams(project.nodes) : project.nodes, time, project.fps)} time={time} fps={project.fps} />
      {over}
      {outlineIds?.length ? <MaskOutlines nodes={project.nodes} time={time} ids={outlineIds} /> : null}
    </>
  );
}

/** The layer tree being drawn (text along a path looks its path up in it). Set while rendering. */
let sceneRoot: SceneNode[] = [];

/** Colour filters used by masks (defined once per document). */
export function MaskFilters() {
  return (
    <defs>
      <filter id="kf-mask-white" colorInterpolationFilters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 1 0" /></filter>
      <filter id="kf-mask-black" colorInterpolationFilters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" /></filter>
    </defs>
  );
}

interface ListProps {
  nodes: SceneNode[];
  time: number;
  /** Copies (onion skins, mask contents): no layer ids, so measuring and clicking ignore them. */
  ghost?: boolean;
  /** Keeps mask ids unique when the scene is drawn more than once. */
  prefix?: string;
  /** Frame rate (echoes are spaced in frames). */
  fps?: number;
}

// ---------- Skipping layers that didn't change ----------
// Edits keep untouched layers the very same objects (core/share.ts), so a layer is redrawn only
// when its node object, the time (if it moves at all) or how it is drawn changes. With a thousand
// layers this is what keeps panning, drawing and dragging smooth.

const timelessCache = new WeakMap<SceneNode, boolean>();
/** Nothing in this layer (or inside it) changes with time: no track with two keys or more, no smear, no pouch. */
function timeless(n: SceneNode): boolean {
  let v = timelessCache.get(n);
  if (v === undefined) {
    v = !n.smear && !n.pouch && !Object.values(n.tracks).some((k) => (k?.length ?? 0) > 1) && (n.children ?? []).every(timeless);
    timelessCache.set(n, v);
  }
  return v;
}
const followsCache = new WeakMap<SceneNode, boolean>();
/** Text along a path somewhere in this layer: it depends on another layer, so it is always redrawn. */
function followsPath(n: SceneNode): boolean {
  let v = followsCache.get(n);
  if (v === undefined) {
    v = (n.type === 'text' && !!n.geom.onPath) || (n.children ?? []).some(followsPath);
    followsCache.set(n, v);
  }
  return v;
}
/** A group that may be drawn as a picture: many layers, none of them moving, no text or blend modes inside. */
function pictureable(n: SceneNode): boolean {
  const kids = n.children;
  return !!kids && !n.pouch && layersInside(kids) >= PICTURE_MIN_LAYERS && plainInside(kids) && kids.every(timeless) && !kids.some(followsPath);
}

/** A group's inside drawn as one picture while nothing is done in it (ui/pictures.ts). */
function GroupPicture({ node, children }: { node: SceneNode; children: ReactNode }) {
  const ctx = useContext(PictureCtx);
  return <Picture cacheKey={`g:${node.id}`} layers={node.children!} on={!!ctx?.on && !ctx.live.has(node.id)}>{children}</Picture>;
}

/** Layers that can be one picture together: enough of them, none moving, no text or blend modes, nothing following a path. */
const pictureableRun = (run: SceneNode[]) =>
  layersInside(run) >= PICTURE_MIN_LAYERS && plainInside(run) && run.every(timeless) && !run.some(followsPath);

/**
 * Layers drawn as one picture: the picture when there is one at about this zoom, else the live
 * layers (drawn once, then captured to make it). `fade`: drawn faded (layers outside the group
 * you are in; while live, the canvas fades them itself).
 */
function Picture({ cacheKey, layers, on, fade, children }: { cacheKey: string; layers: SceneNode[]; on: boolean; fade?: number; children: ReactNode }) {
  const ctx = useContext(PictureCtx);
  const scale = ctx?.scale ?? 1;
  // Too deep a zoom for a sharp bitmap: live (fitsAt).
  const kept = on && ctx ? getPicture(cacheKey, layers) : undefined;
  const want = on && !!ctx && (!kept || fitsAt(kept, scale));
  const [, redraw] = useState(0);
  const liveRef = useRef<SVGGElement>(null);
  const known = want ? getPicture(cacheKey, layers) : undefined;
  useEffect(() => {
    if (!want) return;
    let gone = false;
    const had = getPicture(cacheKey, layers);
    // Kept when it is at least as sharp as the screen needs (a bigger one shrinks cleanly, up to 2×).
    if (had?.url && had.asked >= scale * 0.97 && had.asked <= scale * 2) return;
    // First the live drawing is on screen (and the pointer free), then the picture is made; on
    // zoom, a sharper one a moment after it stops.
    const t = setTimeout(async () => {
      let e = getPicture(cacheKey, layers);
      if (!e) {
        const g = liveRef.current;
        if (!g) return;
        let b: DOMRect;
        try { b = g.getBBox(); } catch { return; }
        if (!(b.width > 0 || b.height > 0)) return;
        const m = pictureMargin(layers);
        // The canvas fades layers outside an entered group with a CSS rule, which the markup doesn't
        // carry: the picture is made unfaded and faded where it is shown.
        const markup = new XMLSerializer().serializeToString(g);
        e = putPicture(cacheKey, layers, { markup, box: { x: b.x, y: b.y, w: b.width, h: b.height }, padded: { x: b.x - m, y: b.y - m, w: b.width + 2 * m, h: b.height + 2 * m }, url: null, scale: 0, asked: 0, job: 0 });
      }
      const job = ++e.job;
      const r = await rasterize(e, scale);
      if (!r || e.job !== job) { if (r) URL.revokeObjectURL(r.url); return; }
      const old = e.url;
      e.url = r.url; e.scale = r.scale; e.asked = scale;
      if (old) setTimeout(() => URL.revokeObjectURL(old), 2000);
      if (!gone) redraw((x) => x + 1);
    }, had ? 160 : 80);
    return () => { gone = true; clearTimeout(t); };
  }, [want, cacheKey, layers, scale]);
  if (known?.url) {
    const p = known.padded, b = known.box;
    const img = <image href={known.url} x={p.x} y={p.y} width={p.w} height={p.h} preserveAspectRatio="none" data-picture-box={`${b.x} ${b.y} ${b.w} ${b.h}`} />;
    return fade !== undefined ? <g opacity={fade} pointerEvents="none">{img}</g> : img;
  }
  // While it is being captured, everything inside is drawn live: a picture inside a picture would
  // be blank (an SVG drawn as an image can't load other images).
  return <g ref={liveRef}>{want && ctx ? <PictureCtx.Provider value={{ ...ctx, on: false }}>{children}</PictureCtx.Provider> : children}</g>;
}

type ViewProps = { node: SceneNode; time: number; ghost?: boolean; outline?: boolean; prefix?: string; fps?: number };
const sameView = (a: ViewProps, b: ViewProps): boolean =>
  a.node === b.node && a.ghost === b.ghost && a.outline === b.outline && a.prefix === b.prefix && a.fps === b.fps
  && (a.time === b.time || timeless(b.node)) && !followsPath(b.node);

/** A layer with its echoes behind it. */
const WithEchoes = memo(WithEchoesView, sameView as (a: { node: SceneNode; time: number; ghost?: boolean; prefix: string; fps: number }, b: { node: SceneNode; time: number; ghost?: boolean; prefix: string; fps: number }) => boolean);
function WithEchoesView({ node, time, ghost, prefix, fps }: { node: SceneNode; time: number; ghost?: boolean; prefix: string; fps: number }) {
  const count = node.hidden ? 0 : echoCount(node);
  const main = <NodeView node={node} time={time} ghost={ghost} prefix={prefix} fps={fps} />;
  if (!count) return main;
  const src = trailSource.get(node) ?? node;
  const copies: ReactNode[] = [];
  for (let k = count; k >= 1; k--) {
    copies.push(<g key={k} opacity={ECHO_FADE ** k} pointerEvents="none"><NodeView node={src} time={echoTime(node, time, k, fps)} ghost prefix={`${prefix}e${k}-`} fps={fps} /></g>);
  }
  return <>{copies}{main}</>;
}

/** Sibling layers, with masks applied. Mask layers are kept (invisible) so they can still be measured. */
export const NodeList = memo(NodeListView, (a: ListProps, b: ListProps) =>
  a.nodes === b.nodes && a.ghost === b.ghost && a.prefix === b.prefix && a.fps === b.fps && (a.time === b.time || b.nodes.every(timeless)) && !b.nodes.some(followsPath));
function NodeListView({ nodes, time, ghost, prefix = '', fps = 30 }: ListProps) {
  const plan = maskPlan(nodes);
  const r = MASK_REGION;
  // Inside an entered group: at each level, the layers before the group you are in (under it)
  // and after it (over it) are drawn as pictures, faded. Lists with masks stay live.
  const chain = useContext(ChainCtx);
  const at = chain && !ghost && !prefix && !plan.sources.size && !plan.targets.size ? nodes.findIndex((n) => chain.has(n.id)) : -1;
  if (at >= 0) {
    const before = nodes.slice(0, at), after = nodes.slice(at + 1);
    const pid = nodes[at].id;
    const run = (list: SceneNode[], side: string) => !list.length ? null : pictureableRun(list)
      ? <Picture key={`run-${side}`} cacheKey={`r:${side}:${pid}`} layers={list} on fade={OUTSIDE_FADE}><NodeListView nodes={list} time={time} fps={fps} /></Picture>
      : <NodeListView key={`run-${side}`} nodes={list} time={time} fps={fps} />;
    return (
      <>
        {run(before, 'under')}
        <WithEchoes key={pid} node={nodes[at]} time={time} prefix={prefix} fps={fps} />
        {run(after, 'over')}
      </>
    );
  }
  return (
    <>
      {nodes.map((n) => {
        if (plan.sources.has(n.id)) {
          return ghost ? null : <g key={n.id} visibility="hidden" pointerEvents="none"><NodeView node={n} time={time} prefix={prefix} /></g>;
        }
        // Motion lines are drawn, but can't be clicked or measured (they belong to their layer).
        const view = linesSource.has(n)
          ? <g pointerEvents="none"><NodeView node={n} time={time} ghost prefix={`${prefix}l-`} fps={fps} /></g>
          : <WithEchoes node={n} time={time} ghost={ghost} prefix={prefix} fps={fps} />;
        const m = plan.targets.get(n.id);
        if (!m) return <Fragment key={n.id}>{view}</Fragment>;
        const id = `${prefix}kfm-${n.id}`;
        const invert = !!n.mask!.invert;
        return (
          <Fragment key={n.id}>
            <mask id={id} maskUnits="userSpaceOnUse" x={r.x} y={r.y} width={r.w} height={r.h}>
              {invert && <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="#fff" />}
              <g filter={`url(#kf-mask-${invert ? 'black' : 'white'})`}><NodeView node={m} time={time} ghost prefix={`${prefix}m-`} /></g>
            </mask>
            <g mask={`url(#${id})`}>{view}</g>
          </Fragment>
        );
      })}
    </>
  );
}

/** Dashed outlines of (otherwise invisible) mask layers, so you can see what you are editing. */
function MaskOutlines({ nodes, time, ids }: { nodes: SceneNode[]; time: number; ids: string[] }) {
  const found: { node: SceneNode; path: SceneNode[] }[] = [];
  const visit = (list: SceneNode[], parents: SceneNode[]) => {
    for (const n of list) {
      if (ids.includes(n.id)) found.push({ node: n, path: parents });
      if (n.children) visit(n.children, [...parents, n]);
    }
  };
  visit(nodes, []);
  return (
    <g className="mask-outlines" pointerEvents="none">
      {found.map(({ node, path }) => {
        // Re-create the parents' transforms around the outline.
        const inner = <NodeView node={node} time={time} ghost outline prefix="o-" />;
        return <Fragment key={node.id}>{path.reduceRight<ReactNode>((acc, g) => <ParentFrame node={g} time={time}>{acc}</ParentFrame>, inner)}</Fragment>;
      })}
    </g>
  );
}

function ParentFrame({ node, time, children }: { node: SceneNode; time: number; children: ReactNode }) {
  const p = resolveProps(node, time);
  const a = node.anchor;
  return <g transform={layerTransformSvg(p.x, p.y, a, p.rotation, p.scale, p.stretch, p.stretchAngle, String, p.skew)}>{node.geom.transform ? <g transform={node.geom.transform}>{children}</g> : children}</g>;
}

export const NodeView = memo(NodeViewImpl, sameView);
function NodeViewImpl({ node: original, time, ghost, outline, prefix = '', fps = 30 }: ViewProps) {
  if (original.hidden) return null;
  // Inside / outside strokes become a small masked group (its parts are not separate layers).
  const node = outline ? original : hasWidthProfile(original) ? expandWidthStroke(original, time) : expandStrokeAlign(original);
  const expanded = node !== original;
  const p = resolveProps(node, time);
  const a = node.anchor;
  const transform = layerTransformSvg(p.x, p.y, a, p.rotation, p.scale, p.stretch, p.stretchAngle, String, p.skew);
  const g = drawnGeom(node, p);

  // A gradient fill: defined next to the shape (the same gradient always gets the same id).
  const grad = outline || node.type === 'group' || node.type === 'text' ? null : paintGradient(p);
  const gradDefs = grad ? <defs dangerouslySetInnerHTML={{ __html: gradientSvg(grad.id, grad.g) }} /> : null;
  const paint = outline
    ? { fill: 'none', fillOpacity: undefined, stroke: '#0ea5e9', strokeWidth: 1.5, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const, strokeDasharray: '5 4', vectorEffect: 'non-scaling-stroke' as const }
    : (() => {
        const st = strokeStyleAttrs(node.strokeStyle, p);
        return {
          fill: grad ? `url(#${grad.id})` : p.fill,
          fillOpacity: p.fillOpacity < 0.999 ? Math.max(0, p.fillOpacity) : undefined,
          stroke: p.stroke,
          strokeWidth: p.strokeWidth,
          strokeLinejoin: st['stroke-linejoin'] as 'round',
          strokeLinecap: st['stroke-linecap'] as 'round',
          strokeDasharray: st['stroke-dasharray'],
          strokeDashoffset: st['stroke-dashoffset'],
        };
      })();
  // "Draw" reveals the outline: dash = visible part, gap = the rest.
  const draw = Math.min(1, Math.max(0, p.draw));
  // Drawn on to nothing: the stroke is hidden (a zero-length dash with round ends shows a dot), but still clickable.
  const dash = outline ? {} : draw < 0.0005 ? { strokeOpacity: 0 } : draw < 0.9999 ? { pathLength: 1, strokeDasharray: `${draw} 1` } : {};

  let inner: React.ReactNode = null;
  switch (node.type) {
    case 'group':
      inner = <NodeList nodes={node.children ?? []} time={time} ghost={ghost || expanded} prefix={expanded ? `${prefix}s-` : prefix} fps={fps} />;
      // A big still group on the canvas: one picture while nothing is done inside it (ui/pictures.ts).
      if (!ghost && !outline && !expanded && !prefix && pictureable(node)) inner = <GroupPicture node={node}>{inner}</GroupPicture>;
      if (node.pouch && !outline) {
        // Shape Pouch: the skin behind the children, the children clipped to it, or both.
        const d = pouchSkinD(node, time, fps);
        const o = node.pouch;
        const clipId = `kfpouch-${prefix}${node.id}`;
        const skin = d && o.use !== 'clip' ? <path d={d} fill={o.fill} stroke={o.stroke} strokeWidth={o.strokeWidth} data-pouch-skin={ghost ? undefined : node.id} /> : null;
        inner = o.use === 'skin'
          ? <>{skin}{inner}</>
          : d
            ? <>{skin}<clipPath id={clipId}><path d={d} /></clipPath><g clipPath={`url(#${clipId})`}>{inner}</g></>
            : null;
      }
      break;
    case 'path':
      inner = <path d={node.tracks.shape?.length ? morphDAt(node.tracks.shape, time) : node.tracks.pathData?.length ? p.pathData : g.points ? pointsToD(g.points, !!g.closed, g.arrow, p.strokeWidth) : g.d} {...paint} {...dash} />;
      break;
    case 'rect':
      inner = <rect x={g.x} y={g.y} width={g.width} height={g.height} rx={g.rx} ry={g.ry} {...paint} {...dash} />;
      break;
    case 'ellipse':
      inner = <ellipse cx={g.cx} cy={g.cy} rx={g.rx} ry={g.ry} {...paint} {...dash} />;
      break;
    case 'text': {
      // While "reveal" animates, letters appear one by one (typewriter) or fade in one by one.
      const chars = Array.from(g.text ?? '');
      const reveal = Math.min(1, Math.max(0, p.reveal ?? 1));
      const n = chars.length;
      const letterAlpha = (i: number) =>
        g.revealMode === 'fade' ? Math.min(1, Math.max(0, reveal * (n + 1.5) - i)) / 1 : i < Math.floor(reveal * n + 1e-6) ? 1 : 0;
      const content = reveal >= 0.999
        ? g.text
        : chars.map((c, i) => {
            const a = letterAlpha(i) * (p.fillOpacity ?? 1);
            return <tspan key={i} fillOpacity={a} strokeOpacity={letterAlpha(i)}>{c}</tspan>;
          });
      // Along a path: every letter has its own place and turn.
      const along = g.onPath ? lettersAlong(sceneRoot, node, time) : null;
      inner = (
        <text
          x={along ? along.x.join(' ') : g.x}
          y={along ? along.y.join(' ') : g.y}
          rotate={along ? along.rotate.join(' ') : undefined}
          fontSize={g.fontSize}
          fontFamily={g.fontFamily}
          fontWeight={g.fontWeight}
          letterSpacing={along ? undefined : g.letterSpacing}
          textAnchor={along ? 'start' : g.textAnchor}
          style={{ whiteSpace: 'pre' }}
          fill={outline ? 'none' : p.fill}
          fillOpacity={reveal >= 0.999 ? paint.fillOpacity : undefined}
          stroke={outline ? '#0ea5e9' : p.stroke}
          strokeWidth={outline ? 1 : p.strokeWidth}
          vectorEffect={outline ? 'non-scaling-stroke' : undefined}
        >
          {content}
        </text>
      );
      break;
    }
  }

  // Blur softens what is inside the layer; a shadow and a blend mode go round it (the shadow's
  // offset in the parent's coordinates, as in every export).
  const blur = !outline && (p.blur ?? 0) > 0.01 ? p.blur! : 0;
  const blurId = blur ? gradientId(`blur${Math.round(blur * 100) / 100}`, 'kfb-') : '';
  const content = g.transform ? <g transform={g.transform}>{inner}</g> : inner;
  const layer = (
    <g data-node-id={ghost ? undefined : node.id} data-locked={original.locked && !ghost ? '' : undefined} pointerEvents={original.locked && !ghost ? 'none' : undefined} transform={transform} opacity={outline ? 1 : p.opacity}>
      {gradDefs}
      {blur ? <><defs dangerouslySetInnerHTML={{ __html: blurFilterSvg(blurId, blur) }} /><g filter={`url(#${blurId})`}>{content}</g></> : content}
    </g>
  );
  const shadow = !outline && node.shadow && node.shadow.opacity > 0 ? node.shadow : null;
  const blend = !outline ? node.blend : undefined;
  if (!shadow && !blend) return layer;
  const shadowId = shadow ? gradientId(`shadow${JSON.stringify(shadow)}`, 'kfs-') : '';
  const shadowed = shadow ? <><defs dangerouslySetInnerHTML={{ __html: shadowFilterSvg(shadowId, shadow) }} /><g filter={`url(#${shadowId})`}>{layer}</g></> : layer;
  return blend ? <g style={{ mixBlendMode: blend }}>{shadowed}</g> : shadowed;
}
