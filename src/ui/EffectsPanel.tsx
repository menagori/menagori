import { useEffect, useMemo, useRef, useState } from 'react';
import { rectPoints } from '../core/pathPoints';
import type { Preset, PresetCategory } from '../core/presets';
import { applyPreset, PRESET_CATEGORIES, PRESETS } from '../core/presets';
import type { SceneNode } from '../core/types';
import { defaultBase } from '../core/types';
import { applyPresetToSelection } from '../state/actions';
import { userPreset } from '../core/userEffects';
import { deleteEffect, effectSource, exportEffects, importEffectsFile, renameEffect, saveSelectionAsEffect, setMyEffectSettings, useMyEffects, useMyEffectSettings } from './userEffectsPrefs';
import { useEditor } from '../state/store';
import { Icon } from './Icon';
import { NodeView } from './SceneSvg';
import { nodeEl, screenBox } from './measure';

/** Orders layers for a stagger by where they are on the canvas (or keeps layer-list order). */
function staggerOrder(ids: string[], by: 'x' | 'y' | 'layers'): string[] | undefined {
  if (by === 'layers') return undefined;
  const pos = new Map(ids.map((id) => { const el = nodeEl(id); const b = el ? screenBox(el) : null; return [id, b ? (by === 'x' ? b.left : b.top) : 0]; }));
  return [...ids].sort((a, b) => pos.get(a)! - pos.get(b)!);
}

/** A small demo layer with the preset applied, for the hover preview. */
function demoFor(preset: Preset): { node: SceneNode; length: number } {
  const node: SceneNode = preset.textOnly
    ? { id: 'demo', name: 'demo', type: 'text', base: defaultBase({ fill: '#1c1917' }), anchor: { x: 50, y: 50 }, geom: { text: 'Abc', x: 50, y: 62, fontSize: 34, fontWeight: 700, textAnchor: 'middle', fontFamily: 'Inter, system-ui, sans-serif' }, tracks: {} }
    : { id: 'demo', name: 'demo', type: 'path', base: defaultBase({ fill: '#f97316', stroke: '#c2410c', strokeWidth: 4 }), anchor: { x: 50, y: 50 }, geom: { points: rectPoints(28, 28, 44, 44, 8), closed: true }, tracks: {} };
  const end = preset.loop ? 2.4 : 3;
  applyPreset(node, preset, 0.15, end);
  const last = Math.max(0, ...Object.values(node.tracks).flatMap((ks) => (ks ?? []).map((k) => k.time)));
  return { node, length: Math.min(2.6, last + 0.5) };
}

function PresetButton({ preset, disabled, onApply, title }: { preset: Preset; disabled: boolean; onApply: () => void; title: string }) {
  const demo = useMemo(() => demoFor(preset), [preset]);
  const [t, setT] = useState<number | null>(null);
  const raf = useRef(0);

  const start = () => {
    const t0 = performance.now();
    const tick = (now: number) => {
      setT(((now - t0) / 1000) % demo.length);
      raf.current = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(tick);
  };
  const stop = () => { cancelAnimationFrame(raf.current); setT(null); };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  return (
    <button
      type="button"
      className="preset-btn"
      onClick={onApply}
      onMouseEnter={start}
      onMouseLeave={stop}
      onFocus={start}
      onBlur={stop}
      disabled={disabled}
      title={title}
    >
      <span className="preset-thumb" aria-hidden="true">
        {t == null ? (
          <Icon d={preset.icon} size={16} stroke="var(--accent)" />
        ) : (
          <svg viewBox="0 0 100 100" width="24" height="24">
            <NodeView node={demo.node} time={t} />
          </svg>
        )}
      </span>
      <span>{preset.label}</span>
    </button>
  );
}

/** The effect gallery: pick a category, hover to preview, click to add at the playhead. */
export function EffectsPanel() {
  const { selectedIds, project } = useEditor();
  const [category, setCategory] = useState<PresetCategory>('Entrances');
  const [stagger, setStagger] = useState('0.1');
  const [orderBy, setOrderBy] = useState<'x' | 'y' | 'layers'>('x');
  const many = selectedIds.length > 1;
  const staggerValue = Math.max(0, Math.min(5, parseFloat(stagger) || 0));
  const hasText = useMemo(() => {
    const ids = new Set(selectedIds);
    let found = false;
    const visit = (nodes: SceneNode[]) => nodes.forEach((n) => { if (ids.has(n.id) && n.type === 'text') found = true; if (n.children) visit(n.children); });
    visit(project.nodes);
    return found;
  }, [selectedIds, project]);

  return (
    <div className="effects-panel">
      <div className="panel-head with-border">
        <h2>Effects</h2>
        <span className="hint">Hover to preview</span>
      </div>
      <div className="fx-tabs" role="tablist" aria-label="Effect categories">
        {[...PRESET_CATEGORIES, 'Mine' as const].map((c) => (
          <button key={c} type="button" role="tab" aria-selected={category === c} className={category === c ? 'on' : ''} title={c === 'Mine' ? 'Your own effects: save a layer’s animation and use it on any layer' : undefined} onClick={() => setCategory(c)}>{c}</button>
        ))}
      </div>
      {many && (
        <label className="stagger-row">
          <span>{selectedIds.length} layers · stagger</span>
          <input inputMode="decimal" data-min={0} data-step={0.05} value={stagger} onChange={(e) => setStagger(e.target.value)} aria-label="Stagger in seconds" />
          <span className="unit">s</span>
          <select value={orderBy} onChange={(e) => setOrderBy(e.target.value as 'x' | 'y' | 'layers')} aria-label="Stagger order">
            <option value="x">left → right</option>
            <option value="y">top → bottom</option>
            <option value="layers">layer order</option>
          </select>
        </label>
      )}
      {category === 'Text' && !hasText && <p className="empty-note small">Text effects work on text layers. Add one with the Text tool (T).</p>}
      {category === 'Loops' && <p className="empty-note small">Loops repeat from the playhead to the end.</p>}
      {category === 'Mine' ? <MineTab many={many} apply={(p) => applyPresetToSelection(p, many ? staggerValue : 0, many ? staggerOrder(selectedIds, orderBy) : undefined)} /> : (
      <div className="preset-grid">
        {PRESETS.filter((p) => p.category === category).map((p) => (
          <PresetButton
            key={p.id}
            preset={p}
            disabled={!selectedIds.length}
            onApply={() => applyPresetToSelection(p.id, many ? staggerValue : 0, many ? staggerOrder(selectedIds, orderBy) : undefined)}
            title={!selectedIds.length ? 'Select a layer first' : many ? `Add ${p.label} to ${selectedIds.length} layers, ${staggerValue}s apart` : `Add ${p.label} at the playhead`}
          />
        ))}
      </div>
      )}
    </div>
  );
}

/** Effects → Mine: save the selected layer's animation as an effect; your effects with their settings. */
function MineTab({ many, apply }: { many: boolean; apply: (p: Preset) => void }) {
  const { selectedIds, selectedKeys, selectedId } = useEditor();
  const list = useMyEffects();
  const st = useMyEffectSettings();
  const fileRef = useRef<HTMLInputElement>(null);
  const src = effectSource();
  const someKeys = !!selectedId && selectedKeys.some((r) => r.nodeId === selectedId);
  const pct = (v: string) => Math.max(0, Math.min(400, parseFloat(v) || 0));
  return (
    <>
      <div className="mine-save">
        <button type="button" className="btn-chip" disabled={!src.ok} title={src.ok ? (someKeys ? 'Save the selected keys as an effect of your own' : 'Save this layer’s animation as an effect of your own') : src.why} onClick={saveSelectionAsEffect}>
          {someKeys ? 'Save keys as effect…' : 'Save as effect…'}
        </button>
        <button type="button" className="btn-chip" title="Add effects from a .menagori-effect.json file" onClick={() => fileRef.current?.click()}>Import…</button>
        {list.length > 0 && <button type="button" className="btn-chip" title="Save all your effects to one file, to share or keep" onClick={() => exportEffects()}>Export all</button>}
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importEffectsFile(f); e.target.value = ''; }} />
      </div>
      {list.length > 0 && (
        <div className="mine-settings">
          <label title="How long the effect takes, in seconds (empty: as it was made)">Length<input inputMode="decimal" data-min={0} data-step={0.05} placeholder="as made" value={st.length ? String(st.length) : ''} onChange={(e) => setMyEffectSettings({ length: Math.max(0, parseFloat(e.target.value) || 0) || undefined })} aria-label="Length in seconds" /><span className="unit">s</span></label>
          <label title="How far it moves (%): 100 as made, 50 half as far, 200 twice">Distance<input inputMode="decimal" data-min={0} data-step={5} value={st.distance ?? 100} onChange={(e) => setMyEffectSettings({ distance: pct(e.target.value) })} aria-label="Distance in percent" /><span className="unit">%</span></label>
          <label title="How strong its turns, size and fading changes are (%): 100 as made">Strength<input inputMode="decimal" data-min={0} data-step={5} value={st.strength ?? 100} onChange={(e) => setMyEffectSettings({ strength: pct(e.target.value) })} aria-label="Strength in percent" /><span className="unit">%</span></label>
          <label title="Turn the effect round: left and right swap, or up and down">Flip<select value={st.flip ?? 'none'} onChange={(e) => setMyEffectSettings({ flip: e.target.value as 'none' | 'h' | 'v' })}><option value="none">No</option><option value="h">Left ↔ right</option><option value="v">Up ↔ down</option></select></label>
        </div>
      )}
      {!list.length && <p className="empty-note small">Animate a layer, select it and press <b>Save as effect…</b>: it lands here, ready for any other layer. Selected keys only? Select them in the timeline first.</p>}
      <div className="preset-grid">
        {list.map((fx) => {
          const preset = userPreset(fx, st);
          return (
            <div key={fx.id} className="mine-item">
              <PresetButton preset={preset} disabled={!selectedIds.length} onApply={() => apply(preset)} title={!selectedIds.length ? 'Select a layer first' : many ? `Add ${fx.name} to ${selectedIds.length} layers` : `Add ${fx.name} at the playhead (${fx.length.toFixed(2)} s as made)`} />
              <span className="mine-actions">
                <button type="button" className="mini-btn" aria-label={`Rename ${fx.name}`} title="Rename" onClick={() => renameEffect(fx.id)}>✎</button>
                <button type="button" className="mini-btn" aria-label={`Export ${fx.name}`} title="Save it to a file, to share" onClick={() => exportEffects([fx])}>⤓</button>
                <button type="button" className="mini-btn" aria-label={`Delete ${fx.name}`} title="Delete it (layers that use it keep their keys)" onClick={() => deleteEffect(fx.id)}>×</button>
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}
