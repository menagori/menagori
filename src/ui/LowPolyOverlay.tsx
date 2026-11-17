// The Low-poly tool on the canvas. Over the mesh being built (the selected group, or the group of
// the selected face):
//  - click on empty canvas: start an outline; click its first point (or Enter, or double-click) to close it
//  - click inside a face or on an edge: a new point splits it (hold to place it exactly)
//  - click just outside the outline: a triangle grows from the nearest edge
//  - drag a point: every face on it follows · Alt-click an edge: flip it
//  - Backspace: remove the point under the pointer, else the face under it (or the last outline point) · Esc: drop the outline
//  - Shift-click faces (or Shift-drag round them) to pick them, then Make part: they turn on their own at the joint
//  - ⌘/Ctrl: place a point without snapping to the reference's edges
// A dashed preview shows what a click would do.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { findNode } from '../core/tree';
import type { Vec } from '../core/types';
import { addPoint, delaunay, edges, faceAt, flip, moveVertex, nearestEdge, nearestVertex, removeFace, removeVertex, boundary } from '../core/mesh';
import type { Mesh } from '../core/mesh';
import { apply, insideMatrix, invert, readMesh } from '../core/meshGroup';
import type { Mat2D } from '../core/drawList';
import { mulMat } from '../core/drawList';
import { editMesh, lowPolyOutline, lowPolyTarget, makeMeshPart, moveJoinedArt, selectNode } from '../state/actions';
import { facesInLasso, planPart } from '../core/meshParts';
import { beginGesture, getState, showToast, useEditor } from '../state/store';
import { prepareReferences, snapToImageEdge } from './lowPolyRef';

const HIT = 8; // screen pixels

interface Frame {
  /** Artboard → layer pixels, and back. */
  artToScreen: Mat2D;
  screenToArt: Mat2D;
  /** Mesh inside coordinates → layer pixels, and back; screen pixels per mesh unit. */
  toScreen: Mat2D | null;
  fromScreen: Mat2D | null;
  k: number;
}

export function LowPolyOverlay({ canvasEl }: { canvasEl: () => HTMLElement | null }) {
  const { project, time, tool, selectedId, view, toolOptions } = useEditor();
  const layerRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Vec[]>([]);
  const [cursor, setCursor] = useState<{ x: number; y: number; alt: boolean } | null>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  /** Faces picked for a part (layer ids), the chosen hinge (mesh units), a lasso being drawn (screen). */
  const [picks, setPicks] = useState<string[]>([]);
  const [hinge, setHinge] = useState<Vec | null>(null);
  const [lasso, setLasso] = useState<Vec[] | null>(null);
  const active = tool === 'lowpoly';
  const target = active ? lowPolyTarget() : null;
  const group = target ? findNode(project.nodes, target) : null;
  const mesh: Mesh | null = group ? readMesh(group, time) : null;

  // Where things are on screen (the artboard's transform, and the mesh group's inside).
  useLayoutEffect(() => {
    if (!active) return;
    const art = document.querySelector('svg.artboard') as SVGSVGElement | null;
    const layer = layerRef.current;
    const ctm = art?.getScreenCTM();
    if (!art || !layer || !ctm) { setFrame(null); return; }
    const r = layer.getBoundingClientRect();
    const artToScreen: Mat2D = [ctm.a, ctm.b, ctm.c, ctm.d, ctm.e - r.left, ctm.f - r.top];
    const M = target ? insideMatrix(project.nodes, target, time) : null;
    const toScreen = M ? mulMat(artToScreen, M) : null;
    setFrame({ artToScreen, screenToArt: invert(artToScreen), toScreen, fromScreen: toScreen ? invert(toScreen) : null, k: toScreen ? Math.sqrt(Math.abs(toScreen[0] * toScreen[3] - toScreen[1] * toScreen[2])) : 1 });
  }, [active, project, time, view, target, selectedId, canvasEl]);

  // Picks belong to one mesh.
  useEffect(() => { setPicks([]); setHinge(null); }, [target]);

  // The reference images' pixels, for snapping and colours.
  useEffect(() => { if (active) prepareReferences(project.references); }, [active, project.references]);

  // Keys while the tool is on (before the editor's own: Backspace must not delete the layer).
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]')) return;
      if (e.key === 'Escape' && draft.length) { setDraft([]); e.stopImmediatePropagation(); e.preventDefault(); }
      else if (e.key === 'Escape' && picks.length) { setPicks([]); setHinge(null); e.stopImmediatePropagation(); e.preventDefault(); }
      else if (e.key === 'Enter' && draft.length >= 3) { closeOutline(draft); e.stopImmediatePropagation(); e.preventDefault(); }
      else if (e.key === 'Backspace' || e.key === 'Delete') {
        if (draft.length) { setDraft(draft.slice(0, -1)); e.stopImmediatePropagation(); e.preventDefault(); return; }
        const hit = cursor && mesh && frame?.fromScreen ? nearestVertex(mesh, apply(frame.fromScreen, cursor), HIT / frame.k) : -1;
        if (hit >= 0 && target && mesh) {
          const at = mesh.verts[hit];
          editMesh(target, (m) => { const v = nearestVertex(m, at, 0.01); return v >= 0 ? removeVertex(m, v, !!getState().toolOptions.lpKeep) : null; });
          e.stopImmediatePropagation(); e.preventDefault();
          return;
        }
        const fi = cursor && mesh && frame?.fromScreen ? faceAt(mesh, apply(frame.fromScreen, cursor)) : -1;
        if (fi >= 0 && target && mesh) {
          const id = mesh.faces[fi].id;
          editMesh(target, (m) => { const i = m.faces.findIndex((f) => f.id === id); return i >= 0 ? removeFace(m, i) : null; });
          e.stopImmediatePropagation(); e.preventDefault();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  if (!active) return null;

  const tol = frame ? HIT / frame.k : 1;
  /** How far outside the outline a click still grows a triangle (mesh units). */
  const reach = (() => {
    if (!mesh || !frame) return 0;
    const es = [...edges(mesh).values()];
    const avg = es.reduce((s, e) => s + Math.hypot(mesh.verts[e.a].x - mesh.verts[e.b].x, mesh.verts[e.a].y - mesh.verts[e.b].y), 0) / Math.max(1, es.length);
    return Math.max(avg * 1.2, 40 / frame.k);
  })();
  const local = (e: { clientX: number; clientY: number }) => { const r = layerRef.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const keep = !!toolOptions.lpKeep;
  /** A screen point → artboard, pulled onto an edge of the reference image when snapping is on (Shift: not). */
  const toArtSnapped = (p: Vec, free: boolean): Vec => {
    const a = apply(frame!.screenToArt, p);
    return toolOptions.lpSnap !== false && !free ? snapToImageEdge(a, 12 / Math.sqrt(Math.abs(frame!.artToScreen[0] * frame!.artToScreen[3] - frame!.artToScreen[1] * frame!.artToScreen[2]))) : a;
  };
  const toInside = (a: Vec) => (frame?.toScreen ? apply(frame.fromScreen!, apply(frame.artToScreen, a)) : a);

  function closeOutline(pts: Vec[]) {
    if (pts.length < 3) return;
    lowPolyOutline(pts, HIT / Math.sqrt(Math.abs(frame!.artToScreen[0] * frame!.artToScreen[3] - frame!.artToScreen[1] * frame!.artToScreen[2])));
    setDraft([]);
  }

  /** What a click at p (mesh units) does. */
  const intent = (p: Vec, alt: boolean): { kind: 'vertex'; v: number } | { kind: 'flip'; a: number; b: number } | { kind: 'add'; result: Mesh; v: number } | { kind: 'outline' } => {
    if (!mesh) return { kind: 'outline' };
    const v = nearestVertex(mesh, p, tol);
    if (v >= 0) return { kind: 'vertex', v };
    if (alt) {
      const e = nearestEdge(mesh, p, tol);
      if (e && e.faces.length === 2) return { kind: 'flip', a: e.a, b: e.b };
      // Alt away from inner edges: a new outline (e.g. a leg drawn from the body's corner).
      if (faceAt(mesh, p) < 0) return { kind: 'outline' };
    }
    const r = addPoint(mesh, p, tol, reach, keep);
    if (r.how === 'none' || r.vertex < 0) return { kind: 'outline' };
    return { kind: 'add', result: r.mesh, v: r.vertex };
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || e.currentTarget.closest('.canvas')?.classList.contains('panning') || !frame) return;
    e.stopPropagation();
    e.preventDefault();
    const s = local(e);
    // Drawing an outline: add a point, or close it at the first one.
    if (draft.length) {
      const first = apply(frame.artToScreen, draft[0]);
      if (draft.length >= 3 && Math.hypot(first.x - s.x, first.y - s.y) <= HIT + 2) { closeOutline(draft); return; }
      let a = toArtSnapped(s, e.metaKey || e.ctrlKey);
      // On a corner of the mesh: exactly there (the new faces join it).
      if (mesh && frame.toScreen) { const v = nearestVertex(mesh, apply(frame.fromScreen!, s), tol); if (v >= 0) a = apply(frame.screenToArt, apply(frame.toScreen, mesh.verts[v])); }
      const last = apply(frame.artToScreen, draft[draft.length - 1]);
      if (Math.hypot(last.x - s.x, last.y - s.y) > 3) setDraft([...draft, a]);
      return;
    }
    // Shift: pick faces for a part (click one, or drag round several).
    if (e.shiftKey && mesh) {
      const pts: Vec[] = [s];
      const mv = (ev: PointerEvent) => { pts.push(local(ev)); setLasso([...pts]); };
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', mv);
        window.removeEventListener('pointerup', up);
        setLasso(null);
        const e2 = local(ev);
        const far = pts.some((q) => Math.hypot(q.x - s.x, q.y - s.y) > 6);
        let ids: string[];
        if (far && pts.length > 2) ids = facesInLasso(mesh, pts.map((q) => apply(frame.fromScreen!, q))).map((i) => mesh.faces[i].id!).filter(Boolean);
        else { const fi = faceAt(mesh, apply(frame.fromScreen!, e2)); ids = fi >= 0 && mesh.faces[fi].id ? [mesh.faces[fi].id!] : []; }
        if (!ids.length) return;
        setHinge(null);
        // A click toggles one; a lasso adds.
        setPicks((cur) => (!far && ids.length === 1 && cur.includes(ids[0]) ? cur.filter((x) => x !== ids[0]) : [...new Set([...cur, ...ids])]));
      };
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
      return;
    }
    const art = toArtSnapped(s, e.metaKey || e.ctrlKey);
    const p = toInside(art);
    const it = intent(p, e.altKey);
    if (it.kind === 'flip') {
      editMesh(target!, (m) => { const a = nearestVertex(m, mesh!.verts[it.a], 0.01), b = nearestVertex(m, mesh!.verts[it.b], 0.01); const f = a >= 0 && b >= 0 ? flip(m, a, b) : null; if (!f) showToast('This edge cannot flip: the two triangles together are not convex.'); return f; });
      return;
    }
    if (it.kind === 'outline') {
      // On another mesh's face: switch to that mesh. Otherwise start an outline here.
      const layer = layerRef.current!;
      layer.style.pointerEvents = 'none';
      const hitEl = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('svg.artboard [data-node-id]');
      layer.style.pointerEvents = '';
      const hitId = hitEl?.getAttribute('data-node-id');
      if (hitId && !mesh?.faces.some((f) => f.id === hitId)) {
        const hn = findNode(getState().project.nodes, hitId);
        if (hn) { selectNode(hitId); return; }
      }
      // Starting on a corner of the mesh: exactly there.
      const v0 = mesh ? nearestVertex(mesh, p, tol) : -1;
      setDraft([v0 >= 0 && frame.toScreen ? apply(frame.screenToArt, apply(frame.toScreen, mesh!.verts[v0])) : art]);
      return;
    }
    // A point to drag: an existing one, or the one just added.
    let at: Vec;
    if (it.kind === 'add') {
      editMesh(target!, () => it.result);
      at = it.result.verts[it.v];
    } else at = mesh!.verts[it.v];
    let began = it.kind === 'add';
    const start = s;
    // The mesh's own faces move with editMesh; other layers' corners on the same spot follow (parts).
    const own = new Set(mesh?.faces.map((f) => f.id!).filter(Boolean) ?? []);
    const insideToArt = (q: Vec) => apply(frame.screenToArt, apply(frame.toScreen!, q));
    const move = (ev: PointerEvent) => {
      const q = local(ev);
      if (!began && Math.hypot(q.x - start.x, q.y - start.y) < 3) return;
      if (!began) { beginGesture(); began = true; }
      const next = toInside(toArtSnapped(q, ev.metaKey || ev.ctrlKey));
      const from = at;
      editMesh(target!, (m) => { const v = nearestVertex(m, from, 0.01); return v >= 0 ? moveVertex(m, v, next) : null; }, false);
      moveJoinedArt(insideToArt(from), insideToArt(next), own);
      at = next;
      setCursor({ ...q, alt: ev.altKey });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      // A click (no drag) on a shared corner of the picked faces: that is where the part will turn.
      if (!began && it.kind === 'vertex' && plan?.shared.includes(it.v)) setHinge(mesh!.verts[it.v]);
      // Tidy the triangles round the moved point.
      if (began && !getState().toolOptions.lpKeep) editMesh(target!, (m) => delaunay(m), false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onDouble = () => { if (frame && draft.length >= 3) closeOutline(draft); };

  const pickedIdx = mesh ? mesh.faces.map((f, i) => (f.id && picks.includes(f.id) ? i : -1)).filter((i) => i >= 0) : [];
  const hv = hinge && mesh ? nearestVertex(mesh, hinge, 0.5) : -1;
  const plan = mesh && pickedIdx.length ? planPart(mesh, pickedIdx, hv >= 0 ? hv : undefined) : null;

  // ---------- drawing ----------
  const S = (p: Vec) => (frame?.toScreen ? apply(frame.toScreen, p) : p);
  const A = (p: Vec) => (frame ? apply(frame.artToScreen, p) : p);
  let preview: React.ReactNode = null;
  if (cursor && frame && !draft.length) {
    const p = toInside(apply(frame.screenToArt, cursor));
    const it = intent(p, cursor.alt);
    if (it.kind === 'vertex') { const q = S(mesh!.verts[it.v]); preview = <circle className="lp-hot" cx={q.x} cy={q.y} r={7} />; }
    else if (it.kind === 'flip') { const a = S(mesh!.verts[it.a]), b = S(mesh!.verts[it.b]); preview = <line className="lp-flip" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />; }
    else if (it.kind === 'add') {
      const r = it.result, nv = r.verts[it.v];
      const faces = r.faces.filter((f) => f.v.includes(it.v));
      const c = S(nv);
      preview = <g className="lp-preview">{faces.map((f, i) => <polygon key={i} points={f.v.map((k) => { const q = S(r.verts[k]); return `${q.x},${q.y}`; }).join(' ')} />)}<circle cx={c.x} cy={c.y} r={3.5} /></g>;
    }
  }
  const bset = mesh ? new Set(boundary(mesh).map(([a, b]) => (a < b ? `${a},${b}` : `${b},${a}`))) : new Set<string>();
  return (
    <div ref={layerRef} className="lowpoly-layer"
      onPointerDown={onDown}
      onDoubleClick={onDouble}
      onPointerMove={(e) => { if (!e.buttons) setCursor({ ...local(e), alt: e.altKey }); }}
      onPointerLeave={() => setCursor(null)}>
      <svg className="lowpoly-svg" aria-hidden="true">
        {mesh && frame && [...edges(mesh).values()].map((e) => {
          const a = S(mesh.verts[e.a]), b = S(mesh.verts[e.b]);
          return <line key={`${e.a},${e.b}`} className={bset.has(`${e.a},${e.b}`) ? 'lp-edge outer' : 'lp-edge'} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
        })}
        {mesh && frame && mesh.verts.map((v, i) => { const q = S(v); return <circle key={i} className="lp-vert" cx={q.x} cy={q.y} r={2.6} />; })}
        {mesh && frame && pickedIdx.map((i) => <polygon key={`p${i}`} className="lp-picked" points={mesh.faces[i].v.map((k) => { const q = S(mesh.verts[k]); return `${q.x},${q.y}`; }).join(' ')} />)}
        {plan && frame && plan.shared.map((v) => { const q = S(mesh!.verts[v]); return <circle key={`s${v}`} className="lp-shared" cx={q.x} cy={q.y} r={5} />; })}
        {plan && frame && (() => { const q = S(plan.hinge); return <g className="lp-hinge"><circle cx={q.x} cy={q.y} r={8} /><line x1={q.x - 11} y1={q.y} x2={q.x + 11} y2={q.y} /><line x1={q.x} y1={q.y - 11} x2={q.x} y2={q.y + 11} /></g>; })()}
        {lasso && <polygon className="lp-lasso" points={lasso.map((q) => `${q.x},${q.y}`).join(' ')} />}
        {preview}
        {draft.length > 0 && frame && (
          <g className="lp-draft">
            <polyline points={[...draft.map(A), ...(cursor ? [cursor] : [])].map((q) => `${q.x},${q.y}`).join(' ')} />
            {draft.map((d, i) => { const q = A(d); return <circle key={i} cx={q.x} cy={q.y} r={i === 0 && draft.length >= 3 ? 6 : 3} className={i === 0 && draft.length >= 3 ? 'lp-close' : ''} />; })}
          </g>
        )}
      </svg>
      {plan && (
        <div className="lp-parts" onPointerDown={(e) => e.stopPropagation()}>
          <span>{pickedIdx.length} face{pickedIdx.length > 1 ? 's' : ''} picked · {plan.shared.length === 1 ? 'one shared corner: turns without gaps' : plan.shared.length ? `${plan.shared.length} shared corners (red): click one to turn there; a joint cap will cover the gap` : 'loose: turns round its middle'}</span>
          <button type="button" className="btn small primary" onClick={() => { makeMeshPart(target!, picks, plan.hinge); setPicks([]); setHinge(null); }}>Make part</button>
          <button type="button" className="btn small" onClick={() => { setPicks([]); setHinge(null); }}>Clear</button>
        </div>
      )}
      {active && !plan && (
        <div className="lp-hint">{draft.length
          ? `Outline: ${draft.length} point${draft.length > 1 ? 's' : ''} · click the first point, Enter or double-click to close · Backspace takes one back · Esc drops it`
          : mesh
            ? 'Click in a face or on an edge to add a point · just outside to grow · drag points · Alt-click an edge to flip, Alt-click outside to start a new outline · Backspace removes the point (or face) under the pointer · Shift-click or Shift-drag faces to make a part'
            : 'Click round the shape to outline it (over a reference image, points snap to its edges; ⌘/Ctrl: free)'}</div>
      )}
    </div>
  );
}
