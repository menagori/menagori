import { flashFindings } from '../core/motionCheck';
import { liveSettled } from '../state/liveScripts';
import { physicsReady } from '../state/physics';
import { PlotWizard } from './PlotWizard';
import { isStill } from '../core/projectMode';
import { useEffect, useMemo, useRef, useState } from 'react';
import { animatedSvg, clipsSvg, exportCheck, staticSvg } from '../core/svgExport';
import { cleanSvg, describeClean } from '../core/svgClean';
import type { SvgNames } from '../core/svgNames';
import { describeReport } from '../core/optimize';
import { applySuggestion, applySuggestions, optimizeAnimation, selectNode } from '../state/actions';
import { layerBytes, listSuggestions, measurableLayers, suggestionSaving, svgBytes } from '../core/suggest';
import type { Suggestion } from '../core/suggest';
import { setTime, undo } from '../state/store';
import { runVisualCheck } from './visualCheck';
import type { CheckResult } from './visualCheck';
import { describeCheck, verdictOf } from '../core/visualCheck';
import type { Project } from '../core/types';
import type { ExportFormat } from '../core/svgExport';
import { getState, setUi, showToast, useEditor } from '../state/store';
import { downloadBlob, ExportCancelled, runClipsExport, runExport, warmPouches } from './exporter';
import { clipLoops, clipProject } from '../core/clips';
import { sheetLayout } from '../core/spriteSheet';
import { onlyLayers } from '../core/tree';

const FORMATS: { id: ExportFormat; label: string; ext: string; note: string }[] = [
  { id: 'svg', label: 'Animated SVG', ext: '.svg', note: 'Tiny file, sharp at any size. Plays in browsers, even inside an <img> tag.' },
  { id: 'lottie', label: 'Lottie', ext: '.json', note: 'Vector animation for apps and websites with a Lottie player. Clips become markers.' },
  { id: 'mp4', label: 'MP4 video', ext: '.mp4', note: 'Works everywhere: social media, slides, messaging apps.' },
  { id: 'webm', label: 'WebM video', ext: '.webm', note: 'Open video format for websites. Can be transparent.' },
  { id: 'gif', label: 'GIF', ext: '.gif', note: 'Loops anywhere, but large files and 256 colours.' },
  { id: 'webp', label: 'Animated WebP', ext: '.webp', note: 'Like GIF but full colour, smaller files and real transparency.' },
  { id: 'apng', label: 'Animated PNG', ext: '.png', note: 'Full quality and transparency, big files. Plays in browsers.' },
  { id: 'png', label: 'PNG image', ext: '.png', note: 'The frame at the playhead.' },
  { id: 'svg-still', label: 'Still SVG', ext: '.svg', note: 'The frame at the playhead as a plain picture: no animation, opens in any vector app.' },
  { id: 'png-seq', label: 'PNG sequence', ext: '.zip', note: 'Every frame as a PNG, zipped. For video editors.' },
  { id: 'sprite', label: 'Sprite sheet', ext: '.zip', note: 'All frames on one image plus a JSON map. For games and CSS.' },
  { id: 'plot', label: 'For a plotter or cutter', ext: '.svg / .dxf', note: 'The frame at the playhead as lines in mm, step by step: fills, overlaps, text (single-line or stencil), bridges, tidy-up, order.' },
];

/** What a still exports. */
const STILL_FORMATS: { id: ExportFormat; label: string; ext: string; note: string }[] = [
  { id: 'svg-still', label: 'SVG', ext: '.svg', note: 'Sharp at any size, small file. Opens in browsers and vector apps (Illustrator, Inkscape, Figma).' },
  { id: 'png', label: 'PNG image', ext: '.png', note: 'A picture in pixels, at the size you pick. Can be transparent.' },
  { id: 'plot', label: 'For a plotter or cutter', ext: '.svg / .dxf', note: 'Lines in mm for a pen plotter or a laser cutter (DXF), step by step: fills, overlaps, text (single-line or stencil), bridges, tidy-up, order.' },
];

const SCALES = [0.5, 1, 2, 3, 4];

/** The Export window: pick a format and options, see warnings, export with progress. */
export function ExportDialog() {
  const { exportOpen, project, time, selectedIds } = useEditor();
  const [onlySelected, setOnlySelected] = useState(false);
  const [picked, setFormat] = useState<ExportFormat>('svg');
  const still = isStill(project);
  const formats = still ? STILL_FORMATS : FORMATS;
  // A still offers only still formats: anything else falls back to its SVG.
  const format: ExportFormat = formats.some((f) => f.id === picked) ? picked : still ? 'svg-still' : 'svg';
  const [scale, setScale] = useState(1);
  const [customW, setCustomW] = useState<string | null>(null);
  const [quality, setQuality] = useState(90);
  const [columns, setColumns] = useState(0);
  const [loop, setLoop] = useState(true);
  const [transparent, setTransparent] = useState(false);
  const [precision, setPrecision] = useState<'auto' | 'high'>('auto');
  const [keepNames, setKeepNamesState] = useState(readKeepNames);
  const setKeepNames = (on: boolean) => { setKeepNamesState(on); try { localStorage.setItem(KEEP_NAMES_KEY, on ? '1' : '0'); } catch { /* private window: just for now */ } };
  const [devNames, setDevNamesState] = useState(() => readFlag(DEV_NAMES_KEY));
  // Clean still SVG: on unless turned off on this device.
  const [cleanStill, setCleanState] = useState(() => !readFlag(NO_CLEAN_KEY));
  // Clean animated SVG: off unless turned on on this device.
  const [cleanAnim, setCleanAnimState] = useState(() => readFlag(CLEAN_ANIM_KEY));
  const setCleanAnim = (on: boolean) => { setCleanAnimState(on); try { localStorage.setItem(CLEAN_ANIM_KEY, on ? '1' : '0'); } catch { /* private window: just for now */ } };
  const setClean = (on: boolean) => { setCleanState(on); try { localStorage.setItem(NO_CLEAN_KEY, on ? '0' : '1'); } catch { /* private window: just for now */ } };
  const setDevNames = (on: boolean) => { setDevNamesState(on); try { localStorage.setItem(DEV_NAMES_KEY, on ? '1' : '0'); } catch { /* private window: just for now */ } };
  /** What to export when the project has clips: 'all' (the whole timeline), a clip id, 'each' or 'one-svg'. */
  const [clipMode, setClipMode] = useState('all');
  const [busy, setBusy] = useState<{ done: number; total: number; label: string } | null>(null);
  const cancelRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!exportOpen) return;
    dialogRef.current?.querySelector<HTMLElement>('button[aria-pressed="true"]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopImmediatePropagation(); if (busy) cancelRef.current = true; else setUi({ exportOpen: false }); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [exportOpen, busy]);

  const clips = project.clips ?? [];
  const mode = clipMode === 'one-svg' && format !== 'svg' ? 'each' : clipMode;
  const oneClip = clips.find((c) => c.id === mode);
  // What the size panel measures (kept the same object between renders, so it isn't re-measured all the time).
  const sizeProject = useMemo(() => {
    if (!exportOpen) return project;
    const base = onlySelected && selectedIds.length ? onlyLayers(project, selectedIds) : project;
    return oneClip ? clipProject(base, oneClip) : base;
  }, [exportOpen, project, onlySelected, selectedIds, oneClip]);

  // Fast flashing is checked while the window is open (a hook: before the early return).
  const flashing = useMemo(() => (exportOpen ? flashFindings(project) : []), [exportOpen, project]);
  if (!exportOpen) return null;

  const raster = format !== 'svg' && format !== 'svg-still' && format !== 'lottie';
  const canTransparent = ['svg', 'svg-still', 'lottie', 'png', 'png-seq', 'webm', 'webp', 'apng', 'sprite'].includes(format);
  const canLoop = ['svg', 'gif', 'webp', 'apng'].includes(format);
  const svgFormat = format === 'svg' || format === 'svg-still';
  const names: SvgNames = svgFormat ? (keepNames ? (devNames ? 'dev' : 'ids') : 'off') : format === 'lottie' && devNames ? 'dev' : 'off';
  const notes = exportCheck(project, format, names);
  // Fast flashing is a seizure risk in every moving format: say so before it goes out.
  if (!still) for (const f of flashing) notes.unshift(`⚠ ${f.text}. The Motion tool's Check (⇧Q) can soften it.`);
  if (format === 'webm' && transparent) notes.push('Transparent WebM plays in Chrome, Edge and Firefox. Safari shows a black background; give Safari users WebP or APNG.');
  const frames = Math.round(project.duration * project.fps);
  // Custom width: any size, height follows the artboard's shape.
  const cw = customW !== null ? parseInt(customW, 10) : NaN;
  const effScale = customW !== null && cw >= 16 && cw <= 8192 ? cw / project.width : scale;
  const w = Math.round(project.width * effScale);
  const h = Math.round(project.height * effScale);
  const layout = format === 'sprite' ? sheetLayout(frames, w, h, columns) : null;


  const start = async () => {
    cancelRef.current = false;
    setBusy({ done: 0, total: 1, label: 'Starting' });
    try {
      // Live scripts still running get to finish, so the export has their latest keys.
      await liveSettled();
      if (physicsReady()) await (await import('../state/physicsWorker')).physicsSettled();
      const src = onlySelected && getState().selectedIds.length ? onlyLayers(getState().project, getState().selectedIds) : getState().project;
      const opts = { format, scale: effScale, loop, transparent: canTransparent && transparent, time, quality: quality / 100, columns, precision, names, clean: format === 'svg-still' ? cleanStill : format === 'svg' && cleanAnim };
      const live = getState().project.clips ?? [];
      const progress = (done: number, total: number, label: string) => setBusy({ done, total, label });
      const { blob, filename, note } = (mode === 'each' || mode === 'one-svg') && live.length
        ? await runClipsExport(src, live, mode, opts, progress, () => cancelRef.current)
        : await runExport(oneClip ? clipProject(src, oneClip) : src, opts, progress, () => cancelRef.current);
      downloadBlob(blob, filename);
      const kb = blob.size / 1024;
      showToast(`Exported ${filename} (${kb > 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(kb))} KB`}).${note ? ` ${note}` : ''}`);
      setUi({ exportOpen: false });
    } catch (e) {
      if (!(e instanceof ExportCancelled)) showToast((e as Error).message || 'Export failed.', 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget && !busy) setUi({ exportOpen: false }); }}>
      <div className={`modal${format === 'plot' ? ' plot-modal' : ''}`} role="dialog" aria-modal="true" aria-labelledby="export-title" ref={dialogRef}>
        <div className="modal-head">
          <h2 id="export-title">Export</h2>
          <span className="muted">{project.name} · {still ? `still picture · ${project.width} × ${project.height}` : `${project.duration}s · ${project.fps} fps`}</span>
        </div>

        <div className="format-grid" role="group" aria-label="Format">
          {formats.map((f) => (
            <button key={f.id} type="button" className={`format-card${format === f.id ? ' on' : ''}`} aria-pressed={format === f.id} onClick={() => setFormat(f.id)} disabled={!!busy}>
              <span className="format-name">{f.label} <span className="format-ext">{f.ext}</span></span>
              <span className="format-note">{f.note}</span>
            </button>
          ))}
        </div>

        {format === 'plot' ? <PlotWizard project={onlySelected && selectedIds.length ? onlyLayers(project, selectedIds) : project} time={time} name={project.name} /> : (<>
        <div className="export-options">
          <label className="field" htmlFor="export-scale">
            <span className="field-label">{raster ? 'Size' : 'Display size'}</span>
            <select
              id="export-scale"
              value={customW !== null ? 'custom' : String(scale)}
              onChange={(e) => { if (e.target.value === 'custom') setCustomW(String(w)); else { setCustomW(null); setScale(parseFloat(e.target.value)); } }}
              disabled={!!busy}
            >
              {SCALES.map((sc) => <option key={sc} value={String(sc)}>{sc}× · {Math.round(project.width * sc)} × {Math.round(project.height * sc)}</option>)}
              <option value="custom">Custom width…</option>
            </select>
          </label>
          {customW !== null && (
            <label className="field export-custom" htmlFor="export-width">
              <span className="field-label">Width</span>
              <input id="export-width" inputMode="numeric" value={customW} onChange={(e) => setCustomW(e.target.value.replace(/[^0-9]/g, ''))} disabled={!!busy} aria-describedby="export-height" />
              <span id="export-height" className="muted">× {h} px</span>
            </label>
          )}
          {format === 'webp' && (
            <label className="field export-quality" htmlFor="export-quality">
              <span className="field-label">Quality</span>
              <input id="export-quality" type="range" min={50} max={100} value={quality} onChange={(e) => setQuality(parseInt(e.target.value, 10))} disabled={!!busy} />
              <span className="muted">{quality === 100 ? 'lossless' : `${quality}%`}</span>
            </label>
          )}
          {format === 'sprite' && (
            <label className="field export-columns" htmlFor="export-columns">
              <span className="field-label">Columns</span>
              <input id="export-columns" inputMode="numeric" value={columns || ''} placeholder="auto" onChange={(e) => setColumns(Math.max(0, parseInt(e.target.value, 10) || 0))} disabled={!!busy} />
            </label>
          )}
          {clips.length > 0 && (
            <label className="field" htmlFor="export-clip">
              <span className="field-label">Clips</span>
              <select id="export-clip" value={mode} onChange={(e) => setClipMode(e.target.value)} disabled={!!busy}>
                <option value="all">Whole timeline</option>
                {clips.map((c) => <option key={c.id} value={c.id}>Only “{c.name}” ({(c.to - c.from).toFixed(2)} s)</option>)}
                <option value="each">Every clip, a file each (.zip)</option>
                {format === 'svg' && <option value="one-svg">All clips in one SVG (switchable)</option>}
              </select>
            </label>
          )}
          <label className="check" title="Leave everything else out of the file. The artboard size stays the same.">
            <input type="checkbox" checked={onlySelected && selectedIds.length > 0} onChange={(e) => setOnlySelected(e.target.checked)} disabled={!!busy || !selectedIds.length} /> Selected layers only{selectedIds.length ? ` (${selectedIds.length})` : ' (nothing selected)'}
          </label>
          {canLoop && mode !== 'each' && mode !== 'one-svg' && (
            <label className="check">
              <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} disabled={!!busy} /> Loop forever
            </label>
          )}
          {canTransparent && (
            <label className="check">
              <input type="checkbox" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} disabled={!!busy} /> Transparent background
            </label>
          )}
          {svgFormat && (
            <label className="check" title="Puts the names you gave your layers into the file as IDs, for people who style or script it. Layers you never renamed stay out. Off: smaller file.">
              <input type="checkbox" checked={keepNames} onChange={(e) => setKeepNames(e.target.checked)} disabled={!!busy} /> Keep layer names
            </label>
          )}
          {format === 'svg' && (
            <label className="check" title="Layers that never move are written with every shape at its final place (no transforms), and empty groups and unused parts are left out, so the file is simpler to edit by hand. Moving layers keep their transforms. Looks exactly the same.">
              <input type="checkbox" checked={cleanAnim} onChange={(e) => setCleanAnim(e.target.checked)} disabled={!!busy} /> Clean file
            </label>
          )}
          {format === 'svg-still' && (
            <label className="check" title="Puts every shape at its final place (no transforms), leaves out empty groups and unused parts, and writes shorter numbers, so the file is simpler to edit by hand or in other apps. Looks exactly the same: it is checked before saving. Turned shapes become paths.">
              <input type="checkbox" checked={cleanStill} onChange={(e) => setClean(e.target.checked)} disabled={!!busy} /> Clean file
            </label>
          )}
          {(svgFormat || format === 'lottie') && (
            <label className="check" title={`A layer named Arm#arm-l.limb exports as ID arm-l and class limb${format === 'lottie' ? ' (on its Lottie layer)' : ', with data-name Arm'}. Leave off if your names have dots or #s you want kept.`}>
              <input type="checkbox" checked={devNames && (!svgFormat || keepNames)} onChange={(e) => setDevNames(e.target.checked)} disabled={!!busy || (svgFormat && !keepNames)} /> Read #id and .class from names (for developers)
            </label>
          )}
          {format === 'svg-still' && cleanStill && <CleanNote project={sizeProject} time={time} transparent={transparent} names={names} />}
          {names === 'dev' && (
            <span className="muted export-dev-hint">Name a layer <code>Arm#arm-l.limb</code>: ID <code>arm-l</code>, class <code>limb</code>{format === 'lottie' ? '' : <>, name <code>Arm</code></>}. <code>#hero</code> alone works too.</span>
          )}
          <span className="muted export-summary">
            {format === 'png' || format === 'svg-still' ? `${still ? 'The picture' : `Frame at ${time.toFixed(2)}s`} · ${w} × ${h}` : format === 'lottie' ? `${frames} frames at ${project.fps} fps · ${w} × ${h}${clips.length && mode === 'all' ? ` · ${clips.length} clip markers` : ''}` : format === 'svg' ? (mode === 'one-svg' ? `${clips.length} clips · the first plays; switch with data-clip="name" on the <svg> · ${w} × ${h}` : `Pure CSS, no scripts · shown at ${w} × ${h}`) : layout ? `${frames} frames in ${layout.columns} × ${layout.rows} · sheet ${layout.width} × ${layout.height}` : `${frames} frames · ${w} × ${h}`}
          </span>
        </div>

        {format === 'svg' && (
          <SvgSizePanel
            project={sizeProject}
            allClips={mode === 'one-svg'}
            loop={loop}
            transparent={transparent}
            precision={precision}
            setPrecision={setPrecision}
            names={names}
            clean={cleanAnim}
            busy={!!busy}
          />
        )}

        {notes.length > 0 && (
          <ul className="export-notes" aria-label="Export check">
            {notes.map((nt) => <li key={nt}>{nt}</li>)}
          </ul>
        )}

        {busy && (
          <div className="export-progress" role="status">
            <div className="bar"><span style={{ width: `${Math.round((busy.done / Math.max(1, busy.total)) * 100)}%` }} /></div>
            <span>{busy.label} · {busy.done} / {busy.total}</span>
          </div>
        )}

        <div className="modal-actions">
          {busy ? (
            <button type="button" className="btn" onClick={() => { cancelRef.current = true; }}>Cancel</button>
          ) : (
            <>
              <button type="button" className="btn" onClick={() => setUi({ exportOpen: false })}>Close</button>
              <button type="button" className="btn primary" onClick={start}>Export {mode === 'each' ? '.zip' : FORMATS.find((f) => f.id === format)?.ext}</button>
            </>
          )}
        </div>
        </>)}
      </div>
    </div>
  );
}

/** Still SVG, clean: the size before and after, and what kept a transform. */
function CleanNote({ project, time, transparent, names }: { project: Project; time: number; transparent: boolean; names: SvgNames }) {
  const info = useMemo(() => {
    const o = { transparent, names };
    const plain = new Blob([staticSvg(project, time, o)]).size;
    const c = cleanSvg(project, time, o);
    return { plain, clean: new Blob([c.svg]).size, kept: describeClean(c.report) };
  }, [project, time, transparent, names]);
  return <span className="muted export-dev-hint">Clean: {fmtBytes(info.plain)} → {fmtBytes(info.clean)}. Turned shapes become paths.{info.kept ? ` ${info.kept}` : ''}</span>;
}

/** Clean animated SVG turned on on this device. */
const CLEAN_ANIM_KEY = 'menagori.export.cleanAnimated';
/** Clean still SVG turned off on this device. */
const NO_CLEAN_KEY = 'menagori.export.noClean';

/** Keep layer names (SVG export): remembered on this device. */
const KEEP_NAMES_KEY = 'menagori.export.keepNames';
/** Read #id and .class from names (SVG and Lottie export): remembered on this device. */
const DEV_NAMES_KEY = 'menagori.export.devNames';
function readFlag(key: string): boolean {
  try { return localStorage.getItem(key) === '1'; } catch { return false; }
}
const readKeepNames = () => readFlag(KEEP_NAMES_KEY);

const fmtBytes = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : b >= 1024 ? `${(b / 1024).toFixed(1)} KB` : `${b} B`);

async function gzipSize(text: string): Promise<number | null> {
  if (typeof CompressionStream === 'undefined') return null;
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return (await new Response(stream).arrayBuffer()).byteLength;
}

/**
 * Animated SVG: the file size (and gzipped, as most web servers send it), path precision, and
 * the Optimize button (safe changes only, one undo step) with what it did.
 */
function SvgSizePanel({ project, loop, transparent, precision, setPrecision, names, clean, busy, allClips }: { project: Project; loop: boolean; transparent: boolean; precision: 'auto' | 'high'; setPrecision: (p: 'auto' | 'high') => void; names: SvgNames; clean: boolean; busy: boolean; allClips?: boolean }) {
  const [size, setSize] = useState<{ raw: number; gz: number | null } | null>(null);
  const [done, setDone] = useState<{ lines: string[]; before: number } | null>(null);
  useEffect(() => {
    let alive = true;
    const id = window.setTimeout(async () => {
      // Pouch skins first, a slice at a time (the SVG below then reuses them): no freeze.
      await warmPouches(allClips && project.clips?.length ? project.clips.map((c) => clipProject(project, c)) : [project], () => alive);
      if (!alive) return;
      const text = allClips && project.clips?.length
        ? clipsSvg(project, project.clips.map((c) => ({ name: c.name, project: clipProject(project, c), loop: clipLoops(c) })), { transparent, precision, names, clean })
        : animatedSvg(project, { loop, transparent, precision, names, clean });
      const raw = new Blob([text]).size;
      const gz = await gzipSize(text);
      if (alive) setSize({ raw, gz });
    }, 120);
    return () => { alive = false; window.clearTimeout(id); };
  }, [project, loop, transparent, precision, names, clean, allClips]);

  const [check, setCheck] = useState<{ done: number; total: number; result?: CheckResult } | null>(null);
  const run = async () => {
    const before = size?.raw ?? 0;
    const prev = getState().project;
    const report = optimizeAnimation();
    setDone(report ? { lines: describeReport(report), before } : { lines: [], before });
    setCheck(null);
    if (!report) return;
    // Make sure it really looks the same.
    setCheck({ done: 0, total: 1 });
    const result = await runVisualCheck(prev, getState().project, (d, t) => setCheck({ done: d, total: t }));
    if (result) setCheck({ done: result.frames.length, total: result.frames.length, result });
  };

  return (
    <div className="svg-size" aria-label="File size">
      <div className="svg-size-row">
        <span className="svg-size-num" aria-live="polite">
          {size ? <>{fmtBytes(size.raw)}{size.gz != null && <span className="muted"> · {fmtBytes(size.gz)} gzipped</span>}</> : <span className="muted">Measuring…</span>}
        </span>
        <label className="field svg-precision" htmlFor="export-precision" title="Decimals in the shapes' outlines. Auto stays far below a pixel, even zoomed in 4×.">
          <span className="field-label">Precision</span>
          <select id="export-precision" value={precision} onChange={(e) => setPrecision(e.target.value as 'auto' | 'high')} disabled={busy}>
            <option value="auto">Auto</option>
            <option value="high">High</option>
          </select>
        </label>
        <button type="button" className="btn small" onClick={run} disabled={busy} title="Safe changes that leave the animation looking the same. One undo step.">Optimize</button>
      </div>
      <SizeDetails project={project} busy={busy} />
      {done && (
        done.lines.length ? (
          <div className="svg-size-report" role="status">
            <ul>{done.lines.map((l) => <li key={l}>{l}</li>)}</ul>
            {check && (check.result
              ? <CheckView result={check.result} />
              : <p className="muted check-line">Checking that it looks the same… {check.done} / {check.total} frames</p>)}
            <div className="svg-size-row">
              <span className="muted">{size && done.before ? `${fmtBytes(done.before)} → ${fmtBytes(size.raw)}` : ''}</span>
              <button type="button" className="btn small" onClick={() => { undo(); setDone(null); setCheck(null); }}>Undo</button>
            </div>
          </div>
        ) : <p className="muted svg-size-report" role="status">Nothing to change: it is already as lean as it gets without your say.</p>
      )}
    </div>
  );
}

/** Suggestions dismissed with Ignore (for as long as the app is open). */
const ignored = new Set<string>();

/**
 * Where the bytes go (the biggest layers) and suggestions that need your say, each with what it
 * saves. Measured a moment after the dialog opens or the project changes.
 */
function SizeDetails({ project, busy }: { project: Project; busy: boolean }) {
  const [costs, setCosts] = useState<{ id: string; name: string; bytes: number }[] | null>(null);
  const [suggestions, setSuggestions] = useState<(Suggestion & { saving: number | null })[] | null>(null);
  const [, bump] = useState(0);
  const [preview, setPreview] = useState<{ id: string; done: number; total: number; result?: CheckResult } | null>(null);
  const previewRun = useRef(0);
  const runPreview = async (sg: Suggestion) => {
    if (!sg.fix) return;
    const run = ++previewRun.current;
    const after: Project = structuredClone(project);
    sg.fix(after);
    setPreview({ id: sg.id, done: 0, total: 1 });
    const result = await runVisualCheck(project, after, (d, t) => { if (previewRun.current === run) setPreview({ id: sg.id, done: d, total: t }); }, () => previewRun.current !== run);
    if (result && previewRun.current === run) setPreview({ id: sg.id, done: result.frames.length, total: result.frames.length, result });
  };
  useEffect(() => {
    let alive = true;
    setCosts(null); setSuggestions(null); setPreview(null); previewRun.current++;
    const id = window.setTimeout(() => {
      const empty = svgBytes({ ...project, nodes: [] });
      const c = measurableLayers(project).map((l) => ({ ...l, bytes: layerBytes(project, l.id, empty) })).sort((a, b) => b.bytes - a.bytes);
      if (!alive) return;
      setCosts(c);
      window.setTimeout(() => {
        const list = listSuggestions(project).map((sg) => ({ ...sg, saving: suggestionSaving(project, sg) }));
        list.sort((a, b) => (b.saving ?? -1) - (a.saving ?? -1));
        if (alive) setSuggestions(list);
      }, 0);
    }, 250);
    return () => { alive = false; window.clearTimeout(id); };
  }, [project]);

  const total = costs?.reduce((a, c) => a + c.bytes, 0) ?? 0;
  const pick = (id: string) => { selectNode(id); setUi({ exportOpen: false }); };
  const shown = suggestions?.filter((sg) => !ignored.has(sg.id)) ?? [];
  return (
    <>
      {costs && costs.length > 1 && total > 0 && (
        <details className="size-breakdown">
          <summary>Where the bytes go</summary>
          <ul>
            {costs.slice(0, 6).map((c) => (
              <li key={c.id}>
                <button type="button" className="link-btn" onClick={() => pick(c.id)} title="Select this layer">{c.name}</button>
                <span className="size-bar" aria-hidden="true"><span style={{ width: `${Math.max(2, (c.bytes / costs[0].bytes) * 100)}%` }} /></span>
                <span className="muted">{fmtBytes(c.bytes)} · {Math.round((c.bytes / total) * 100)}%</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {suggestions === null ? <p className="muted svg-size-report">Looking for more savings…</p> : shown.length > 0 && (
        <div className="suggestions" aria-label="Suggestions">
          <h3>
            <span>Suggestions <span className="muted">· your call, each one undoable</span></span>
            {shown.filter((sg) => sg.fix).length > 1 && (
              <button type="button" className="btn small" disabled={busy} onClick={() => applySuggestions(shown.filter((sg) => sg.fix))}>Apply all ({shown.filter((sg) => sg.fix).length})</button>
            )}
          </h3>
          <ul>
            {shown.map((sg) => (
              <li key={sg.id}>
                <div className="sugg-text">
                  <strong>{sg.title}</strong> <span className="muted">· {sg.layer}{sg.saving != null && sg.saving > 0 ? ` · saves ${fmtBytes(sg.saving)}` : ''}</span>
                  <span className="sugg-detail">{sg.detail}</span>
                  {preview?.id === sg.id && (preview.result
                    ? <CheckView result={preview.result} />
                    : <span className="muted check-line">Comparing… {preview.done} / {preview.total} frames</span>)}
                </div>
                <div className="sugg-actions">
                  {sg.fix && <button type="button" className="btn small" disabled={busy || (preview?.id === sg.id && !preview.result)} onClick={() => void runPreview(sg)} title="Compare before and after, frame by frame">Preview</button>}
                  {sg.fix && <button type="button" className="btn small primary" disabled={busy} onClick={() => applySuggestion(sg)}>{sg.fixLabel ?? 'Apply'}</button>}
                  <button type="button" className="btn small" onClick={() => pick(sg.nodeId)}>Select</button>
                  <button type="button" className="btn small ghost" onClick={() => { ignored.add(sg.id); bump((x) => x + 1); }}>Ignore</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** Result of a "no visible change" check: the verdict, and the frame that changed most. */
function CheckView({ result }: { result: CheckResult }) {
  const v = verdictOf(result.frames);
  const w = result.worst;
  return (
    <div className={`check-view ${v}`} role="status">
      <span className="check-line">{v === 'same' ? '✓ ' : v === 'tiny' ? '≈ ' : '△ '}{describeCheck(result.frames)}</span>
      {w && v !== 'same' && (
        <div className="check-pics">
          <figure><img src={w.before} alt={`Before, at ${w.t.toFixed(2)} s`} /><figcaption>Before</figcaption></figure>
          <figure><img src={w.after} alt={`After, at ${w.t.toFixed(2)} s`} /><figcaption>After</figcaption></figure>
          <figure><img src={w.diff} alt="Changed pixels in red" /><figcaption>Changed (red)</figcaption></figure>
          <button type="button" className="btn small" onClick={() => { setTime(w.t); setUi({ exportOpen: false }); }}>Show at {w.t.toFixed(2)} s</button>
        </div>
      )}
    </div>
  );
}
