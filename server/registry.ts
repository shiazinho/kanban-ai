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

/** Windows paths are case-insensitive: `C:\\Repo` and `c:\\repo` are one folder. */
export function pathKey(absPath: string): string {
  return process.platform === 'win32' ? absPath.toLowerCase() : absPath;
}

/** Returns null when the content is not a registry at all. */
function parseRegistry(raw: string): Registry | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const projects = (parsed as { projects?: unknown } | null)?.projects;
  if (!Array.isArray(projects)) return null;
  return {
    projects: projects.filter((p): p is Project => {
      const c = p as Partial<Project> | null;
      return typeof c?.id === 'string' && typeof c.path === 'string';
    }),
  };
}

export function readRegistry(): Registry {
  try {
    return parseRegistry(fs.readFileSync(REGISTRY_FILE, 'utf8')) ?? { projects: [] };
  } catch {
    return { projects: [] };
  }
}

/**
 * Read before a write. An unreadable registry looks empty to the app, so saving
 * over it would drop every linked project: keep a copy of the damaged file. A
 * read error other than "no file yet" aborts the write instead.
 */
async function readForUpdate(): Promise<Registry> {
  let raw: string;
  try {
    raw = await fsp.readFile(REGISTRY_FILE, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { projects: [] };
    throw err;
  }
  const registry = parseRegistry(raw);
  if (registry) return registry;

  const backup = `${REGISTRY_FILE}.corrupt-${Date.now()}`;
  await fsp.copyFile(REGISTRY_FILE, backup);
  console.warn(`[kanban] unreadable registry, copy kept at ${backup}`);
  return { projects: [] };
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
  const key = pathKey(absPath);
  return readRegistry().projects.find((p) => pathKey(p.path) === key) ?? null;
}

/** Upsert by path; keeps the original `linkedAt` on re-link. */
export function upsertProject(project: Project): Promise<Project> {
  return serial(async () => {
    const reg = await readForUpdate();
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
    const reg = await readForUpdate();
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
