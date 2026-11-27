// Typing on the canvas: a text box laid exactly over the text layer being edited (same font,
// size, spacing, turn and scale, through the text element's screen matrix), while the layer
// itself is hidden. Every key updates the layer live; the whole edit is one undo step. Enter,
// Esc or a click elsewhere finishes; a text left empty is removed. Text along a path is edited
// in Properties instead (its letters don't sit on a line).

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { textCenter } from '../core/shapes';
import { letterAdvances } from '../core/textMeasure';
import { removeNode, lookupNode } from '../core/tree';
import { editNode } from '../state/actions';
import { beginGesture, edit, getState, setUi, useEditor } from '../state/store';
import { nodeEl } from './measure';

export function TextEditOverlay({ canvasEl }: { canvasEl: () => HTMLElement | null }) {
  const { textEdit, project, time, view } = useEditor();
  const node = textEdit ? lookupNode(project.nodes, textEdit.id) : null;
  const [m, setM] = useState<DOMMatrix | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const began = useRef<string | null>(null);

  // The text's own coordinates → this overlay (as the canvas pans, zooms and turns).
  useLayoutEffect(() => {
    const wrap = canvasEl();
    const el = node ? nodeEl(node.id)?.querySelector('text') as SVGGraphicsElement | null : null;
    const ctm = el?.getScreenCTM();
    if (!wrap || !ctm) { setM(null); return; }
    const r = wrap.getBoundingClientRect();
    setM(new DOMMatrix().translate(-r.left, -r.top).multiply(ctm));
  }, [project, time, node, view, canvasEl]);

  // Opening: one undo step for the whole edit; focus, with a new text's placeholder selected.
  useEffect(() => {
    if (!textEdit || !node) { began.current = null; return; }
    if (began.current === textEdit.id) return;
    began.current = textEdit.id;
    beginGesture();
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus();
      if (textEdit.fresh) el.select(); else el.setSelectionRange(el.value.length, el.value.length);
    });
  }, [textEdit, node]);

  // The layer was removed (undo, delete): stop editing.
  useEffect(() => { if (textEdit && !node) setUi({ textEdit: null }); }, [textEdit, node]);

  if (!textEdit || !node || node.type !== 'text' || !m) return null;
  const g = node.geom;
  const size = g.fontSize ?? 16;
  const font = { family: g.fontFamily ?? 'sans-serif', size, weight: g.fontWeight ?? 400 };
  const value = g.text ?? '';
  const textW = letterAdvances(value, font, g.letterSpacing ?? 0).advance.reduce((a, b) => a + b, 0);
  const w = Math.max(size * 0.6, textW) + size * 0.4; // room for the caret
  const anchor = g.textAnchor ?? 'start';
  const x = g.x ?? 0, y = g.y ?? 0;
  const left = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w + size * 0.2 : x - size * 0.2;
  const fill = node.base.fill && node.base.fill !== 'none' ? node.base.fill : '#1c1917';

  const finish = () => {
    const id = textEdit.id;
    setUi({ textEdit: null });
    const n = lookupNode(getState().project.nodes, id);
    if (n && !(n.geom.text ?? '').trim()) {
      edit((p) => { removeNode(p.nodes, id); }, { history: false });
      setUi({ selectedId: null });
    }
  };

  return (
    <div className="text-edit-layer">
      {/* The layer itself is hidden while its text box shows. */}
      <style>{`svg.artboard [data-node-id="${CSS.escape(node.id)}"] text { opacity: 0; }`}</style>
      <div className="text-edit-space" style={{ transform: `matrix(${m.a}, ${m.b}, ${m.c}, ${m.d}, ${m.e}, ${m.f})` }}>
        <input
          ref={input}
          className="text-edit-input"
          aria-label="Text"
          value={value}
          spellCheck={false}
          style={{
            left, top: y - size * 0.98, width: w, height: size * 1.3,
            fontSize: size, fontFamily: font.family, fontWeight: font.weight, letterSpacing: g.letterSpacing ?? 0,
            textAlign: anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left',
            padding: `0 ${size * 0.2}px`, color: fill,
          }}
          onChange={(e) => editNode(node.id, (n) => { n.geom.text = e.target.value.replace(/\n/g, ' '); n.anchor = textCenter(n.geom); }, false)}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); finish(); } }}
          onBlur={finish}
          onPointerDown={(e) => e.stopPropagation()}
        />
      </div>
    </div>
  );
}
