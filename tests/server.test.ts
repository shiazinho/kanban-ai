import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { once } from 'node:events';
import { createApp } from '../server/index.js';
import { REGISTRY_FILE } from '../server/paths.js';
import { stopAllWatchers } from '../server/watcher.js';
import type { StateEvent } from '../server/watcher.js';

type EventStream = {
  next: (index: number, timeoutMs?: number) => Promise<StateEvent>;
  count: () => number;
  close: () => void;
};

async function openStream(url: string): Promise<EventStream> {
  const res = await fetch(url);
  assert.equal(res.status, 200, 'SSE endpoint should return 200');
  assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const queue: StateEvent[] = [];
  const waiters: (() => void)[] = [];
  let buffer = '';

  void (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        waiters.splice(0).forEach((wake) => wake());
        return;
      }
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n\n')) !== -1) {
        const chunk = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const line = chunk.split('\n').find((l) => l.startsWith('data: '));
        if (line) {
          queue.push(JSON.parse(line.slice(6)) as StateEvent);
          waiters.splice(0).forEach((wake) => wake());
        }
      }
    }
  })();

  return {
    count: () => queue.length,
    next: async (index, timeoutMs = 3000) => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        if (queue.length > index) return queue[index]!;
        if (Date.now() > deadline) throw new Error(`no SSE event #${index} within ${timeoutMs}ms`);
        await new Promise<void>((resolve) => {
          waiters.push(resolve);
          setTimeout(resolve, 50);
        });
      }
    },
    close: () => {
      void reader.cancel();
    },
  };
}

const validState = {
  schema_version: 1,
  project: 'my-project',
  run: { id: '2026-06-01T10:00:00Z', agent: 'claude-code', status: 'running', started_at: '2026-06-01T10:00:00Z' },
  columns: ['backlog', 'in-progress', 'done'],
  tasks: [
    { id: 't-login', title: 'Add login endpoint', status: 'in-progress', subtasks: [{ title: 'hash', done: true }] },
    { id: 't-ui', title: 'Polish board UI', status: 'done' },
  ],
};

test('server: link, stream, validate, unlink', { timeout: 30_000 }, async () => {
  const registryBackup = await fs.readFile(REGISTRY_FILE, 'utf8').catch(() => null);
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'kanban-server-'));
  const projectDir = path.join(tmp, 'my-project');
  await fs.mkdir(projectDir, { recursive: true });
  await fs.writeFile(path.join(projectDir, 'AGENTS.md'), '# Agents\n');

  const server = createApp().listen(0);
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stateFile = path.join(projectDir, '.kanban', 'state.json');
  const writeState = async (payload: unknown): Promise<void> => {
    await fs.writeFile(`${stateFile}.tmp`, typeof payload === 'string' ? payload : JSON.stringify(payload));
    await fs.rename(`${stateFile}.tmp`, stateFile);
  };

  let stream: EventStream | null = null;
  try {
    // --- link through the HTTP endpoint, exactly like the UI does ------------
    const linked = await fetch(`${base}/api/projects/link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: projectDir }),
    });
    assert.equal(linked.status, 200);
    const { project } = (await linked.json()) as { project: { id: string; name: string } };
    assert.equal(project.name, 'my-project');

    // --- no state file yet: "waiting for first AI run" ----------------------
    const list = (await (await fetch(`${base}/api/projects`)).json()) as {
      projects: { id: string; state: string; lastRunAt: string | null }[];
    };
    const linkedInRegistry = list.projects.find((entry) => entry.id === project.id);
    assert.ok(linkedInRegistry, 'linked project should appear in the registry listing');
    assert.equal(linkedInRegistry.state, 'missing');

    const missing = (await (await fetch(`${base}/api/projects/${project.id}/state`)).json()) as {
      ok: boolean;
      status: string;
    };
    assert.equal(missing.ok, false);
    assert.equal(missing.status, 'missing');

    // --- SSE stream ---------------------------------------------------------
    stream = await openStream(`${base}/api/projects/${project.id}/events`);
    const initial = await stream.next(0);
    assert.equal(initial.ok, false);
    assert.equal(initial.status, 'missing');

    // --- valid file appears: pushed within ~1s -----------------------------
    const writtenAt = Date.now();
    await writeState(validState);
    const valid = await stream.next(1, 2000);
    assert.equal(valid.ok, true, valid.error);
    assert.equal(valid.status, 'valid');
    assert.equal(valid.state?.tasks.length, 2);
    assert.ok(Date.now() - writtenAt < 1500, 'state event should arrive within ~1.5s');

    // --- debounce: two rapid writes produce a single event ------------------
    const beforeBurst = stream.count();
    await writeState({ ...validState, run: { ...validState.run, id: 'burst-1' } });
    await writeState({ ...validState, run: { ...validState.run, id: 'burst-2' } });
    const burst = await stream.next(beforeBurst, 2000);
    assert.equal(burst.state?.run.id, 'burst-2');
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(stream.count(), beforeBurst + 1, 'rapid writes must be debounced into one event');

    // --- partial write: retried, then surfaced as invalid -------------------
    const brokenIndex = stream.count();
    await writeState('{"schema_version": 1, "project": "my-pro');
    const broken = await stream.next(brokenIndex, 3000);
    assert.equal(broken.ok, false);
    assert.equal(broken.status, 'invalid');
    assert.match(broken.errors?.[0] ?? '', /invalid JSON/);

    // --- schema violation names the failing field ---------------------------
    const invalidIndex = stream.count();
    await writeState({ ...validState, tasks: [{ id: 't1', title: 'x', status: 42 }] });
    const invalid = await stream.next(invalidIndex, 3000);
    assert.equal(invalid.status, 'invalid');
    assert.match(invalid.errors?.[0] ?? '', /tasks\[0\]\.status/);

    // --- recovery -----------------------------------------------------------
    const recoveredIndex = stream.count();
    await writeState(validState);
    const recovered = await stream.next(recoveredIndex, 3000);
    assert.equal(recovered.ok, true);

    const afterRecovery = (await (await fetch(`${base}/api/projects`)).json()) as {
      projects: { id: string; state: string; lastRunAt: string | null }[];
    };
    const recoveredEntry = afterRecovery.projects.find((entry) => entry.id === project.id);
    assert.equal(recoveredEntry?.state, 'valid');
    assert.equal(recoveredEntry?.lastRunAt, '2026-06-01T10:00:00Z');

    // --- discover -----------------------------------------------------------
    const discovered = (await (
      await fetch(`${base}/api/discover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ root: tmp }),
      })
    ).json()) as { candidates: { name: string; hasKanban: boolean; registered: boolean }[] };
    assert.equal(discovered.candidates.length, 1);
    assert.equal(discovered.candidates[0]!.hasKanban, true);
    assert.equal(discovered.candidates[0]!.registered, true);

    // --- path safety --------------------------------------------------------
    const notADirectory = path.join(tmp, 'plain-file.txt');
    await fs.writeFile(notADirectory, 'x');
    for (const bad of ['', notADirectory, path.join(tmp, 'does-not-exist')]) {
      const res = await fetch(`${base}/api/projects/link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: bad }),
      });
      assert.equal(res.status, 400, `expected 400 for path ${bad}`);
    }
    const unknown = await fetch(`${base}/api/projects/deadbeef/state`);
    assert.equal(unknown.status, 404);

    // --- unlink keeps files, drops the registry entry -----------------------
    const unlinked = await fetch(`${base}/api/projects/unlink`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: project.id }),
    });
    assert.equal(unlinked.status, 200);
    assert.equal(await fs.readFile(stateFile, 'utf8').then((raw) => raw.length > 0), true);
    const afterUnlink = (await (await fetch(`${base}/api/projects`)).json()) as {
      projects: { id: string }[];
    };
    assert.equal(afterUnlink.projects.some((entry) => entry.id === project.id), false);
  } finally {
    stream?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await stopAllWatchers();
    if (registryBackup === null) await fs.rm(REGISTRY_FILE, { force: true });
    else await fs.writeFile(REGISTRY_FILE, registryBackup);
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
