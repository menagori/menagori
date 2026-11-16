// FoxPack: the scene editor. Scenes are built from Keyfox projects (assets with named clips)
// and rendered to video with WebGL. This is the starting shell: it shares Keyfox's core and
// project library, and lists what can be used as assets.

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { listLibrary, loadFromLibrary } from '../state/library';
import type { ProjectMeta } from '../state/library';
import type { Project } from '../core/types';
import './foxpack.css';

function Asset({ meta }: { meta: ProjectMeta }) {
  const [p, setP] = useState<Project | null>(null);
  useEffect(() => { void loadFromLibrary(meta.id).then((x) => setP(x ?? null)); }, [meta.id]);
  return (
    <li className="fp-asset">
      <div className="fp-thumb" dangerouslySetInnerHTML={{ __html: meta.thumb }} />
      <div>
        <strong>{meta.name}</strong>
        <span className="fp-muted">{meta.width} × {meta.height} · {meta.duration} s</span>
        {p?.clips?.length ? <span className="fp-clips">{p.clips.map((c) => <span key={c.id}>{c.name}</span>)}</span> : <span className="fp-muted">no clips: plays as a whole</span>}
      </div>
    </li>
  );
}

function FoxPack() {
  const [list, setList] = useState<ProjectMeta[] | null>(null);
  useEffect(() => { void listLibrary().then(setList).catch(() => setList([])); }, []);
  return (
    <div className="fp-app">
      <header className="fp-top">
        <span className="fp-logo">FoxPack</span>
        <span className="fp-muted">Scenes from Keyfox assets, rendered to video</span>
        <a className="fp-link" href="../">Open Keyfox</a>
      </header>
      <main className="fp-main">
        <h2>Assets in your library</h2>
        <p className="fp-muted">Every Keyfox project can be used as an asset; its named clips (idle, walk…) are what a scene can play.</p>
        {list === null ? <p className="fp-muted">Loading…</p> : list.length ? <ul className="fp-assets">{list.map((m) => <Asset key={m.id} meta={m} />)}</ul> : <p className="fp-muted">Nothing yet: make something in Keyfox first.</p>}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><FoxPack /></StrictMode>);
