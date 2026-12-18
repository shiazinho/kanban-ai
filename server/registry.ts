import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, REGISTRY_FILE } from './paths.js';

export type Project = {
  id: string;
  name: string;
  path: string;
  linkedAt: string;
};

type Registry = { projects: Project[] };

/** Deterministic so re-linking the same folder keeps the same id. */
export function projectId(absPath: string): string {
  return crypto.createHash('sha1').update(absPath).digest('hex').slice(0, 12);
}

export function readRegistry(): Registry {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8'));
    const projects = (parsed as { projects?: unknown }).projects;
    if (!Array.isArray(projects)) return { projects: [] };
    return {
      projects: projects.filter((p): p is Project => {
        const c = p as Partial<Project>;
        return typeof c?.id === 'string' && typeof c.path === 'string';
      }),
    };
  } catch {
    return { projects: [] };
  }
}

// Registry mutations are serialized: concurrent link requests must not clobber
// each other's `projects.json` write.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

async function writeRegistry(reg: Registry): Promise<void> {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${REGISTRY_FILE}.tmp`;
  await fsp.writeFile(tmp, `${JSON.stringify(reg, null, 2)}\n`, 'utf8');
  await fsp.rename(tmp, REGISTRY_FILE);
}

export function getProject(id: string): Project | null {
  return readRegistry().projects.find((p) => p.id === id) ?? null;
}

export function findProjectByPath(absPath: string): Project | null {
  return readRegistry().projects.find((p) => p.path === absPath) ?? null;
}

/** Upsert by path; keeps the original `linkedAt` on re-link. */
export function upsertProject(project: Project): Promise<Project> {
  return serial(async () => {
    const reg = readRegistry();
    const idx = reg.projects.findIndex((p) => p.id === project.id);
    const saved: Project =
      idx === -1
        ? project
        : { ...project, linkedAt: reg.projects[idx].linkedAt || project.linkedAt };
    if (idx === -1) reg.projects.push(saved);
    else reg.projects[idx] = saved;
    await writeRegistry(reg);
    return saved;
  });
}

export function removeProject(id: string): Promise<Project | null> {
  return serial(async () => {
    const reg = readRegistry();
    const idx = reg.projects.findIndex((p) => p.id === id);
    if (idx === -1) return null;
    const [removed] = reg.projects.splice(idx, 1);
    await writeRegistry(reg);
    return removed;
  });
}

export function displayName(absPath: string): string {
  return path.basename(absPath) || absPath;
}
