// The project library: every project autosaves in the browser (IndexedDB) with its name, the
// time it was last changed and a small picture, so several projects can be kept and reopened.

import { withCurrentFormat } from '../core/projectFile';
import { projectMode } from '../core/projectMode';
import type { Project } from '../core/types';
import { idbAll, idbDelete, idbGet, idbPut } from './imageStore';

export interface ProjectMeta {
  id: string;
  name: string;
  updated: number;
  /** Small SVG picture of the project. */
  thumb: string;
  width: number;
  height: number;
  duration: number;
  /** Still picture or animation (missing in metas saved before there were stills: unknown). */
  mode?: 'still' | 'animated';
}

export async function saveToLibrary(id: string, project: Project, thumb: string): Promise<void> {
  await idbPut('projects', id, project);
  const meta: ProjectMeta = { id, name: project.name, updated: Date.now(), thumb, width: project.width, height: project.height, duration: project.duration, mode: projectMode(project) };
  await idbPut('projectMeta', id, meta);
}

export const loadFromLibrary = async (id: string) => withCurrentFormat(await idbGet<Project>('projects', id));

export async function listLibrary(): Promise<ProjectMeta[]> {
  const all = await idbAll<ProjectMeta>('projectMeta');
  return all.sort((a, b) => b.updated - a.updated);
}

export async function removeFromLibrary(id: string): Promise<void> {
  await idbDelete('projects', id);
  await idbDelete('projectMeta', id);
}
