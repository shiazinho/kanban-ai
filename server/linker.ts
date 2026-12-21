import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { KANBAN_MD_FILE, SCHEMA_FILE } from './paths.js';
import {
  displayName,
  findProjectByPath,
  projectId,
  removeProject,
  upsertProject,
  type Project,
} from './registry.js';
import { ensureStarted, stopWatcher } from './watcher.js';

export const MARKER_BEGIN = '<!-- kanban-app:begin -->';
export const MARKER_END = '<!-- kanban-app:end -->';

export const POINTER_BLOCK = [
  MARKER_BEGIN,
  'This project tracks progress on a kanban board.',
  'After each run, update `.kanban/state.json` per `KANBAN.md`.',
  MARKER_END,
].join('\n');

export class LinkError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'LinkError';
    this.status = status;
  }
}

/**
 * Pure AGENTS.md merge: only the marker block is ever created or rewritten,
 * everything outside the markers is preserved byte for byte.
 */
export function mergeAgentsMd(existing: string | null): string {
  if (existing === null) return `${POINTER_BLOCK}\n`;

  const begin = existing.indexOf(MARKER_BEGIN);
  const end = existing.indexOf(MARKER_END);
  if (begin !== -1 && end > begin) {
    return existing.slice(0, begin) + POINTER_BLOCK + existing.slice(end + MARKER_END.length);
  }

  if (existing.trim() === '') return `${POINTER_BLOCK}\n`;

  const separator = existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
  return `${existing}${separator}${POINTER_BLOCK}\n`;
}

/** Resolve a user-supplied path and reject anything that is not an existing directory. */
export async function resolveProjectPath(input: unknown): Promise<string> {
  if (typeof input !== 'string' || input.trim() === '') {
    throw new LinkError('"path" is required');
  }
  const abs = path.resolve(input.trim());
  let stat;
  try {
    stat = await fsp.stat(abs);
  } catch {
    throw new LinkError(`path does not exist: ${abs}`);
  }
  if (!stat.isDirectory()) throw new LinkError(`not a directory: ${abs}`);
  return abs;
}

async function writeAppOwnedTemplate(source: string, target: string): Promise<void> {
  const content = await fsp.readFile(source, 'utf8');
  const current = await fsp.readFile(target, 'utf8').catch(() => null);
  if (current === content) return; // idempotent: no write when nothing changed
  await fsp.writeFile(target, content, 'utf8');
}

export async function linkProject(input: unknown): Promise<Project> {
  const abs = await resolveProjectPath(input);

  // 1. .kanban/ is ours to create, state.json inside it is not.
  await fsp.mkdir(path.join(abs, '.kanban'), { recursive: true });

  // 2. App-owned templates: always refreshed on re-link.
  await writeAppOwnedTemplate(KANBAN_MD_FILE, path.join(abs, 'KANBAN.md'));
  await writeAppOwnedTemplate(SCHEMA_FILE, path.join(abs, 'kanban.schema.json'));

  // 3. Pointer block in AGENTS.md.
  const agentsPath = path.join(abs, 'AGENTS.md');
  const existing = fs.existsSync(agentsPath) ? await fsp.readFile(agentsPath, 'utf8') : null;
  const next = mergeAgentsMd(existing);
  if (next !== existing) await fsp.writeFile(agentsPath, next, 'utf8');

  // 4. Register + watch.
  const prior = findProjectByPath(abs);
  const project: Project = {
    // Same folder typed with another case on Windows keeps its original id.
    id: prior?.id ?? projectId(abs),
    name: displayName(abs),
    path: abs,
    linkedAt: prior?.linkedAt ?? new Date().toISOString(),
  };
  const saved = await upsertProject(project);
  ensureStarted(saved);
  return saved;
}

export async function unlinkProject(id: unknown): Promise<Project> {
  if (typeof id !== 'string' || id.trim() === '') throw new LinkError('"id" is required');
  const removed = await removeProject(id.trim());
  if (!removed) throw new LinkError(`unknown project: ${id}`, 404);
  await stopWatcher(removed.id);
  return removed;
}
