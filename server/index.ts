import express, { type NextFunction, type Request, type Response } from 'express';
import { once } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { Server } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { linkProject, unlinkProject, LinkError, resolveProjectPath } from './linker.js';
import { WEB_DIST } from './paths.js';
import { getProject, pathKey, readRegistry } from './registry.js';
import { localOnly } from './security.js';
import {
  ensureStarted,
  statePath,
  subscribe,
  type StateEvent,
  type StateStatus,
} from './watcher.js';

const PORT = Number(process.env.PORT ?? 4000);
/** Local tool, no auth: loopback only unless explicitly overridden. */
const HOST = process.env.HOST ?? '127.0.0.1';

/** Express 4 does not catch rejected promises from async handlers. */
const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };

// ---------------------------------------------------------------------------
// SSE fan-out (one set of streams per project)
// ---------------------------------------------------------------------------

const streams = new Map<string, Set<Response>>();

function closeStreams(projectId: string): void {
  for (const res of streams.get(projectId) ?? []) res.end();
  streams.delete(projectId);
}

function sendEvent(res: Response, event: StateEvent): void {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export function createApp(host: string = HOST): express.Express {
  const app = express();
  app.use(localOnly(host));
  app.use(express.json({ limit: '64kb' }));

  app.get(
    '/api/projects',
    wrap(async (_req, res) => {
      const projects = readRegistry().projects;
      const list = await Promise.all(
        projects.map(async (project) => {
          const runtime = ensureStarted(project);
          await runtime.ready;
          const snapshot = runtime.snapshot;
          const status: StateStatus = snapshot?.status ?? 'missing';
          const run = snapshot?.state?.run;
          return {
            ...project,
            state: status,
            lastRunAt: run?.started_at ?? run?.finished_at ?? null,
          };
        }),
      );
      res.json({ projects: list });
    }),
  );

  app.get(
    '/api/projects/:id/state',
    wrap(async (req, res) => {
      const project = getProject(req.params.id);
      if (!project) {
        res.status(404).json({ ok: false, error: 'unknown project' });
        return;
      }
      const runtime = ensureStarted(project);
      await runtime.ready;
      const snapshot = runtime.snapshot;
      const file = statePath(project);

      if (snapshot?.ok && snapshot.state) {
        res.json({ ok: true, state: snapshot.state, path: file, at: snapshot.at });
        return;
      }
      res.json({
        ok: false,
        status: snapshot?.status ?? 'missing',
        error: snapshot?.error ?? `no state file at ${file}`,
        errors: snapshot?.errors ?? [],
        path: file,
        at: snapshot?.at ?? new Date().toISOString(),
      });
    }),
  );

  app.get(
    '/api/projects/:id/events',
    wrap(async (req, res) => {
      const project = getProject(req.params.id);
      if (!project) {
        res.status(404).json({ ok: false, error: 'unknown project' });
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(': connected\n\n');

      // Subscribe and register the cleanup before awaiting: an event published
      // meanwhile is not lost, and a client that leaves early leaks nothing.
      const runtime = ensureStarted(project);
      let sent = false;
      const unsubscribe = subscribe(project.id, (event) => {
        sent = true;
        if (!res.writableEnded) sendEvent(res, event);
      });
      const heartbeat = setInterval(() => {
        if (!res.writableEnded) res.write(': ping\n\n');
      }, 25_000);

      let set = streams.get(project.id);
      if (!set) {
        set = new Set();
        streams.set(project.id, set);
      }
      set.add(res);

      req.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
        set.delete(res);
        if (set.size === 0 && streams.get(project.id) === set) streams.delete(project.id);
        res.end();
      });

      await runtime.ready;
      if (!sent && !res.writableEnded && runtime.snapshot) sendEvent(res, runtime.snapshot);
    }),
  );

  app.post(
    '/api/projects/link',
    wrap(async (req, res) => {
      const project = await linkProject((req.body as { path?: unknown })?.path);
      res.json({ project });
    }),
  );

  app.post(
    '/api/projects/unlink',
    wrap(async (req, res) => {
      const project = await unlinkProject((req.body as { id?: unknown })?.id);
      closeStreams(project.id);
      res.json({ ok: true, id: project.id });
    }),
  );

  app.post(
    '/api/discover',
    wrap(async (req, res) => {
      const root = await resolveProjectPath((req.body as { root?: unknown })?.root);
      const entries = await fsp.readdir(root, { withFileTypes: true });
      const registered = new Set(readRegistry().projects.map((p) => pathKey(p.path)));

      const candidates = entries
        .filter(
          (entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules',
        )
        .slice(0, 500)
        .map((entry) => {
          const dir = path.join(root, entry.name);
          const has = (name: string): boolean => fs.existsSync(path.join(dir, name));
          const signals = ['package.json', '.git', 'AGENTS.md'].filter(has);
          return {
            name: entry.name,
            path: dir,
            looksLikeProject: signals.length > 0,
            signals,
            hasKanban: has('.kanban'),
            registered: registered.has(pathKey(dir)),
          };
        })
        .sort(
          (a, b) =>
            Number(b.looksLikeProject) - Number(a.looksLikeProject) || a.name.localeCompare(b.name),
        );

      res.json({ root, candidates });
    }),
  );

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = err instanceof LinkError ? err.status : ((err as { status?: number })?.status ?? 500);
    const message = err instanceof Error ? err.message : 'internal error';
    if (status >= 500) console.error('[kanban]', err);
    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(status).json({ ok: false, error: message });
  });

  // Static web build (dev uses the Vite server + proxy instead).
  if (fs.existsSync(WEB_DIST)) {
    app.use(express.static(WEB_DIST));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(WEB_DIST, 'index.html'));
    });
  }

  return app;
}

export async function start(port: number = PORT): Promise<Server> {
  // Warm up watchers for everything already registered before serving traffic.
  const registered = readRegistry().projects;
  await Promise.all(registered.map((project) => ensureStarted(project).ready));

  const server = createApp().listen(port, HOST);
  await once(server, 'listening'); // rejects on 'error', e.g. port already in use
  console.log(`[kanban] server on http://${HOST}:${port} (${registered.length} project(s) linked)`);
  if (!fs.existsSync(WEB_DIST)) {
    console.log('[kanban] no web build yet — run `npm run dev` and open http://localhost:5173');
  }
  return server;
}

const entry = process.argv[1];
const isDirectRun = entry !== undefined && pathToFileURL(path.resolve(entry)).href === import.meta.url;

if (isDirectRun) {
  try {
    await start();
  } catch (err) {
    const { code, message } = err as NodeJS.ErrnoException;
    console.error(
      code === 'EADDRINUSE'
        ? `[kanban] port ${PORT} is already in use — stop the other process or set PORT`
        : `[kanban] could not start: ${message}`,
    );
    process.exit(1);
  }

  // Ensure SSE streams and watchers do not outlive the process on Ctrl-C.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      for (const id of [...streams.keys()]) closeStreams(id);
      process.exit(0);
    });
  }
}
