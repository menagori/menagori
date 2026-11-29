// A script's settings as small inputs: number fields, choices and checkboxes. Shared by the
// Polish menu and bar (PolishSettings) and the Motion menu and bar.

import type { SettingSpec } from '../core/polish/types';

type V = number | boolean | string;

export function SettingInputs({ settings, get, set }: { settings: SettingSpec[]; get: (key: string) => V; set: (key: string, v: V) => void }) {
  return (
    <>
      {settings.map((st) => st.kind === 'choice' ? (
        <label key={st.key} className="opt polish-opt" title={st.tip}>
          {st.label}
          <select value={get(st.key) as string} onChange={(e) => set(st.key, e.target.value)}>
            {st.options.map((op) => <option key={op.value} value={op.value}>{op.label}</option>)}
          </select>
        </label>
      ) : st.kind === 'number' ? (
        <label key={st.key} className="opt polish-opt" title={st.tip}>
          {st.label}
          <input
            type="number"
            min={st.min}
            max={st.max}
            step={st.step ?? 1}
            value={get(st.key) as number}
            onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) set(st.key, Math.min(st.max, Math.max(st.min, v))); }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); e.stopPropagation(); }}
          />
          {st.unit && <span className="opt-unit">{st.unit === 'len' ? 'px' : st.unit}</span>}
        </label>
      ) : (
        <label key={st.key} className="opt polish-opt" title={st.tip}>
          <input type="checkbox" checked={get(st.key) as boolean} onChange={(e) => set(st.key, e.target.checked)} /> {st.label}
        </label>
      ))}
    </>
  );
}
