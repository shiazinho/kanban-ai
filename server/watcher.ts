import fsp from 'node:fs/promises';
import path from 'node:path';
import chokidar, { type FSWatcher } from 'chokidar';
import type { Project } from './registry.js';
import { validateState, type KanbanState } from './schema.js';

export type StateStatus = 'valid' | 'invalid' | 'missing';

export type StateEvent = {
  type: 'state';
  ok: boolean;
  status: StateStatus;
  state?: KanbanState;
  error?: string;
  errors?: string[];
  path: string;
  at: string;
};

export type ReadResult = {
  status: StateStatus;
  state?: KanbanState;
  errors?: string[];
};

/** Agents write in bursts (tmp + rename, several keys at once): coalesce. */
const DEBOUNCE_MS = 150;
/** Partial / non-atomic writes get one retry before we surface an error. */
const RETRY_MS = 250;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function statePath(project: Project): string {
  return path.join(project.path, '.kanban', 'state.json');
}

export async function readState(project: Project): Promise<ReadResult> {
  const file = statePath(project);
  let errors: string[] = [];

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await fsp.readFile(file, 'utf8');
      let data: unknown;
      try {
        data = JSON.parse(raw);
      } catch (err) {
        errors = [`invalid JSON: ${(err as Error).message}`];
        if (attempt === 0) {
          await sleep(RETRY_MS);
          continue;
        }
        return { status: 'invalid', errors };
      }
      const result = validateState(data);
      return result.ok
        ? { status: 'valid', state: result.state }
        : { status: 'invalid', errors: result.errors };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { status: 'missing' };
      errors = [`cannot read file: ${(err as Error).message}`];
      if (attempt === 0) {
        await sleep(RETRY_MS);
        continue;
      }
    }
  }

  return { status: 'invalid', errors };
}

export type Listener = (event: StateEvent) => void;

export type Runtime = {
  project: Project;
  snapshot: StateEvent | null;
  ready: Promise<void>;
  watcher: FSWatcher | null;
  timer: NodeJS.Timeout | null;
  listeners: Set<Listener>;
};

const runtimes = new Map<string, Runtime>();

export function getRuntime(id: string): Runtime | null {
  return runtimes.get(id) ?? null;
}

export function runningIds(): string[] {
  return [...runtimes.keys()];
}

async function publish(rt: Runtime): Promise<void> {
  const result = await readState(rt.project);
  const file = statePath(rt.project);
  const at = new Date().toISOString();

  let event: StateEvent;
  if (result.status === 'valid' && result.state) {
    event = { type: 'state', ok: true, status: 'valid', state: result.state, path: file, at };
  } else if (result.status === 'missing') {
    event = {
      type: 'state',
      ok: false,
      status: 'missing',
      error: `no state file at ${file}`,
      path: file,
      at,
    };
  } else {
    const errors = result.errors ?? ['unknown validation error'];
    event = {
      type: 'state',
      ok: false,
      status: 'invalid',
      error: errors.join('; '),
      errors,
      path: file,
      at,
    };
  }

  rt.snapshot = event;
  for (const listener of rt.listeners) {
    try {
      listener(event);
    } catch {
      /* a dead SSE client must not break the watcher */
    }
  }
}

function schedule(rt: Runtime): void {
  if (rt.timer) clearTimeout(rt.timer);
  rt.timer = setTimeout(() => {
    rt.timer = null;
    void publish(rt);
  }, DEBOUNCE_MS);
}

/** Start (or re-point) the watcher for a project. Idempotent. */
export function ensureStarted(project: Project): Runtime {
  const existing = runtimes.get(project.id);
  if (existing) {
    existing.project = project;
    return existing;
  }

  const rt: Runtime = {
    project,
    snapshot: null,
    ready: Promise.resolve(),
    watcher: null,
    timer: null,
    listeners: new Set(),
  };
  runtimes.set(project.id, rt);

  rt.ready = (async () => {
    const dir = path.join(project.path, '.kanban');
    const watcher = chokidar.watch(dir, { ignoreInitial: true, depth: 0, persistent: true });
    const onFsEvent = (changed: string): void => {
      // state.json is AI-owned; the sibling .tmp file matters too.
      const base = path.basename(changed);
      if (base === 'state.json' || base === '.kanban' || base === '') schedule(rt);
    };
    watcher
      .on('add', onFsEvent)
      .on('change', onFsEvent)
      .on('unlink', onFsEvent)
      .on('addDir', onFsEvent)
      .on('unlinkDir', onFsEvent)
      .on('error', () => {
        /* permission errors on the watched dir: ignore, snapshot stays put */
      });
    rt.watcher = watcher;

    await publish(rt);
  })();

  return rt;
}

export function subscribe(id: string, listener: Listener): () => void {
  const rt = runtimes.get(id);
  if (!rt) return () => undefined;
  rt.listeners.add(listener);
  return () => {
    rt.listeners.delete(listener);
  };
}

export async function stopWatcher(id: string): Promise<void> {
  const rt = runtimes.get(id);
  if (!rt) return;
  if (rt.timer) clearTimeout(rt.timer);
  rt.timer = null;
  rt.listeners.clear();
  runtimes.delete(id);
  await rt.watcher?.close();
}

export async function stopAllWatchers(): Promise<void> {
  for (const id of runningIds()) await stopWatcher(id);
}
