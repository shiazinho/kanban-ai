import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';

// Isolated registry: must be set before the server modules are loaded.
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'kanban-registry-'));
process.env.KANBAN_DATA_DIR = path.join(tmp, 'data');

const { REGISTRY_FILE, DATA_DIR } = await import('../server/paths.js');
const { findProjectByPath, pathKey, readRegistry, upsertProject } = await import(
  '../server/registry.js'
);
const { linkProject } = await import('../server/linker.js');
const { stopAllWatchers } = await import('../server/watcher.js');

const project = (id: string) => ({
  id,
  name: id,
  path: path.join(tmp, id),
  linkedAt: '2026-01-01T00:00:00.000Z',
});

const backups = async (): Promise<string[]> =>
  (await fs.readdir(DATA_DIR)).filter((name) => name.includes('.corrupt-'));

beforeEach(async () => {
  await fs.rm(DATA_DIR, { recursive: true, force: true });
  await fs.mkdir(DATA_DIR, { recursive: true });
});

after(async () => {
  await stopAllWatchers();
  await fs.rm(tmp, { recursive: true, force: true });
});

test('registry: a missing file is an empty registry, without a backup', async () => {
  assert.deepEqual(readRegistry(), { projects: [] });
  await upsertProject(project('a'));
  assert.deepEqual(readRegistry().projects.map((p) => p.id), ['a']);
  assert.deepEqual(await backups(), []);
});

test('registry: a corrupt file is backed up before being replaced', async () => {
  for (const [index, damaged] of ['{"projects": [{"id": "old"', 'null', '{"projects": 1}'].entries()) {
    await fs.rm(DATA_DIR, { recursive: true, force: true });
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(REGISTRY_FILE, damaged);

    assert.deepEqual(readRegistry(), { projects: [] });
    await upsertProject(project(`new-${index}`));

    const [backup, ...others] = await backups();
    assert.ok(backup, `expected a backup of ${damaged}`);
    assert.deepEqual(others, []);
    assert.equal(await fs.readFile(path.join(DATA_DIR, backup), 'utf8'), damaged);
    assert.deepEqual(readRegistry().projects.map((p) => p.id), [`new-${index}`]);
  }
});

test('registry: concurrent writes keep every project', async () => {
  await Promise.all(['a', 'b', 'c', 'd'].map((id) => upsertProject(project(id))));
  assert.deepEqual(
    readRegistry()
      .projects.map((p) => p.id)
      .sort(),
    ['a', 'b', 'c', 'd'],
  );
});

test(
  'registry: on Windows the same folder in another case is not linked twice',
  { skip: process.platform !== 'win32' },
  async () => {
    const dir = path.join(tmp, 'MyProject');
    await fs.mkdir(dir, { recursive: true });

    const first = await linkProject(dir);
    const second = await linkProject(dir.toUpperCase());

    assert.equal(second.id, first.id);
    assert.equal(readRegistry().projects.length, 1);
    assert.equal(findProjectByPath(dir.toLowerCase())?.id, first.id);
    assert.equal(pathKey(dir), pathKey(dir.toUpperCase()));
  },
);
