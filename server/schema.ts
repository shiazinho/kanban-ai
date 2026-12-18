import fs from 'node:fs';
import Ajv, { type ErrorObject } from 'ajv';
import addFormats from 'ajv-formats';
import { SCHEMA_FILE } from './paths.js';

export type Subtask = { title: string; done: boolean };

export type Task = {
  id: string;
  title: string;
  status: string;
  description?: string;
  subtasks?: Subtask[];
  files_touched?: string[];
  notes?: string[];
  updated_at?: string;
};

export type Run = {
  id: string;
  status: 'running' | 'completed' | 'failed';
  agent?: string;
  commit?: string;
  started_at?: string;
  finished_at?: string;
};

export type KanbanState = {
  schema_version: number;
  project: string;
  run: Run;
  columns: string[];
  tasks: Task[];
};

export type ValidationResult =
  | { ok: true; state: KanbanState }
  | { ok: false; errors: string[] };

/**
 * The schema shipped in `templates/` (and copied into linked projects) is the
 * one and only ingest validator. `schema_version` at the schema root is app
 * metadata, not a JSON Schema keyword, hence `strict: false`.
 */
const ajv = new Ajv({ allErrors: true, strict: false, allowUnionTypes: true });
addFormats(ajv);

const schema = JSON.parse(fs.readFileSync(SCHEMA_FILE, 'utf8')) as object;
const validate = ajv.compile<KanbanState>(schema);

export const schemaErrorsLabel = 'kanban.schema.json';

/** `/tasks/0/status` -> `tasks[0].status` */
function toField(instancePath: string): string {
  if (!instancePath) return '(root)';
  return instancePath.replace(/\/(\d+)/g, '[$1]').replace(/\//g, '.').replace(/^\./, '');
}

export function describeError(err: ErrorObject): string {
  const where = toField(err.instancePath);
  if (err.keyword === 'required') {
    const missing = (err.params as { missingProperty?: string }).missingProperty ?? '?';
    return `${where}: missing required field "${missing}"`;
  }
  if (err.keyword === 'additionalProperties') {
    const extra = (err.params as { additionalProperty?: string }).additionalProperty ?? '?';
    return `${where}: unexpected field "${extra}"`;
  }
  return `${where}: ${err.message ?? 'is invalid'}`;
}

export function validateState(data: unknown): ValidationResult {
  if (validate(data)) return { ok: true, state: data as KanbanState };
  return { ok: false, errors: (validate.errors ?? []).map(describeError) };
}
