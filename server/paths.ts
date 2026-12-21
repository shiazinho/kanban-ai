import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * Repo root = nearest ancestor that ships the templates. Works from source
 * (`server/`) and from any compiled layout (`dist/server/`).
 */
function findRoot(start: string): string {
  let dir = start;
  for (;;) {
    if (fs.existsSync(path.join(dir, 'templates', 'kanban.schema.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(`cannot locate repo root (looked for templates/ upward from ${start})`);
    }
    dir = parent;
  }
}

export const ROOT = findRoot(HERE);
export const TEMPLATES_DIR = path.join(ROOT, 'templates');
export const SCHEMA_FILE = path.join(TEMPLATES_DIR, 'kanban.schema.json');
export const KANBAN_MD_FILE = path.join(TEMPLATES_DIR, 'KANBAN.md');
/** `KANBAN_DATA_DIR` keeps a separate registry (used by the tests). */
export const DATA_DIR = process.env.KANBAN_DATA_DIR
  ? path.resolve(process.env.KANBAN_DATA_DIR)
  : path.join(ROOT, 'data');
export const REGISTRY_FILE = path.join(DATA_DIR, 'projects.json');
export const WEB_DIST = path.join(ROOT, 'web', 'dist');
