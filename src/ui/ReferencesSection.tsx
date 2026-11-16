// Project properties: reference images (add, show/hide, opacity, size, front/behind, lock, remove).

import { useRef } from 'react';
import type { RefImage } from '../core/types';
import { addReferenceImage, editReference, removeReference } from '../state/actions';
import { beginGesture, setUi, useEditor } from '../state/store';
import { Icon, ICONS } from './Icon';

function RefItem({ r, artW, artH }: { r: RefImage; artW: number; artH: number }) {
  const missing = r.src.startsWith('idb:');
  const pct = Math.round((r.width / (r.width / r.height >= artW / artH ? artW : (artH * r.width) / r.height)) * 100);
  const resizeTo = (percent: number) => {
    if (!(percent > 0)) return;
    // Percent of "fits the artboard"; keeps the image centred and its proportions.
    const fit = Math.min(artW / r.width, artH / r.height);
    const w = Math.round(r.width * fit * (percent / 100)), h = Math.round(r.height * fit * (percent / 100));
    editReference(r.id, { width: w, height: h, x: Math.round(r.x + (r.width - w) / 2), y: Math.round(r.y + (r.height - h) / 2) });
  };
  return (
    <li className="ref-item">
      <div className="ref-head">
        {missing ? <span className="ref-thumb" title="Image data not found" /> : <img className="ref-thumb" src={r.src} alt="" />}
        <span className="ref-name" title={r.name}>{r.name}{missing ? ' (missing)' : ''}</span>
        <button type="button" className="mini-btn" aria-label={r.visible ? `Hide ${r.name}` : `Show ${r.name}`} title={r.visible ? 'Hide' : 'Show'} onClick={() => editReference(r.id, { visible: !r.visible })}>
          <Icon d={r.visible ? ICONS.eye : ICONS.eyeOff} size={14} />
        </button>
        <button type="button" className={`mini-btn${r.locked ? '' : ' on'}`} aria-label={r.locked ? `Unlock ${r.name}` : `Lock ${r.name}`} title={r.locked ? 'Locked. Unlock to move and resize it on the canvas' : 'Unlocked: drag it on the canvas to move it, drag its corners to resize (Select tool)'} onClick={() => { editReference(r.id, { locked: !r.locked }); setUi({ selectedRef: r.locked ? r.id : null }); }}>
          <Icon d={r.locked ? ICONS.lock : ICONS.unlock} size={14} />
        </button>
        <button type="button" className="mini-btn" aria-label={`Remove ${r.name}`} title="Remove" onClick={() => removeReference(r.id)}>
          <Icon d={ICONS.close} size={14} />
        </button>
      </div>
      <label className="ref-row">
        Opacity
        <input
          type="range"
          min={5}
          max={100}
          value={Math.round(r.opacity * 100)}
          aria-label={`Opacity of ${r.name}`}
          onPointerDown={() => beginGesture()}
          onChange={(e) => editReference(r.id, { opacity: parseInt(e.target.value, 10) / 100 }, false)}
          onKeyDown={() => beginGesture()}
        />
        <span>{Math.round(r.opacity * 100)}%</span>
      </label>
      <div className="ref-row">
        <label>Size <input type="number" min={1} max={2000} defaultValue={pct} key={pct} aria-label={`Size of ${r.name} in percent`} onBlur={(e) => resizeTo(parseFloat(e.target.value))} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} /> %</label>
        <span className="spacer" />
        <div className="seg" role="group" aria-label={`Place ${r.name}`}>
          <button type="button" className={!r.front ? 'on' : ''} aria-pressed={!r.front} onClick={() => editReference(r.id, { front: false })}>Behind</button>
          <button type="button" className={r.front ? 'on' : ''} aria-pressed={!!r.front} onClick={() => editReference(r.id, { front: true })}>In front</button>
        </div>
      </div>
    </li>
  );
}

export function ReferencesSection() {
  const { project, canvasPrefs } = useEditor();
  const fileRef = useRef<HTMLInputElement>(null);
  const refs = project.references ?? [];
  return (
    <section className="section">
      <h2>Reference images</h2>
      <p className="note">
        Images to trace or time against. Only shown here: never exported.{!canvasPrefs.showRefs && refs.length ? ' (Hidden now: turn them on in the View menu.)' : ''}
      </p>
      {refs.length > 0 && (
        <ul className="ref-list">
          {refs.map((r) => <RefItem key={r.id} r={r} artW={project.width} artH={project.height} />)}
        </ul>
      )}
      <button type="button" className="btn small" style={{ marginTop: 8, marginLeft: 0 }} onClick={() => fileRef.current?.click()}>
        <Icon d={ICONS.plus} size={14} /> Add image…
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        aria-label="Reference image file"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) addReferenceImage(f); e.target.value = ''; }}
      />
    </section>
  );
}
