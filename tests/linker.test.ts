import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { MERGE_FIXTURES } from './fixtures.js';
import { MARKER_BEGIN, MARKER_END, POINTER_BLOCK, mergeAgentsMd } from '../server/linker.js';

test('mergeAgentsMd creates the block when AGENTS.md is missing', () => {
  assert.equal(mergeAgentsMd(null), `${POINTER_BLOCK}\n`);
  assert.equal(mergeAgentsMd(''), `${POINTER_BLOCK}\n`);
});

test('mergeAgentsMd appends after existing content, separated by a blank line', () => {
  const merged = mergeAgentsMd('# My project\n\nSome conventions.\n');
  assert.equal(merged, `# My project\n\nSome conventions.\n\n${POINTER_BLOCK}\n`);
});

test('mergeAgentsMd replaces only the block and preserves surrounding text', () => {
  const stale = `before\n\n${MARKER_BEGIN}\nold text\n${MARKER_END}\n\nafter\n`;
  assert.equal(mergeAgentsMd(stale), `before\n\n${POINTER_BLOCK}\n\nafter\n`);
});

test('mergeAgentsMd is idempotent', () => {
  for (const fixture of MERGE_FIXTURES) {
    const once = mergeAgentsMd(fixture);
    assert.equal(mergeAgentsMd(once), once, `not idempotent for: ${JSON.stringify(fixture)}`);
  }
});

test('linkProject scaffolds the project and never touches state.json', async () => {
  const { linkProject, unlinkProject } = await import('../server/linker.js');
  const { stopAllWatchers } = await import('../server/watcher.js');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanban-link-'));
  const project = path.join(dir, 'my-project');
  await fs.mkdir(project, { recursive: true });
  await fs.writeFile(path.join(project, 'AGENTS.md'), '# Agents\n\nKeep it short.\n');
  await fs.writeFile(path.join(project, '.kanban-state-sentinel'), 'x');

  try {
    const first = await linkProject(project);

    assert.equal(first.name, 'my-project');
    assert.equal(first.path, path.resolve(project));
    assert.ok((await fs.stat(path.join(project, '.kanban'))).isDirectory());
    assert.match(await fs.readFile(path.join(project, 'KANBAN.md'), 'utf8'), /^# Kanban Status File/);
    assert.match(await fs.readFile(path.join(project, 'kanban.schema.json'), 'utf8'), /"schema_version": 1/);
    const agents = await fs.readFile(path.join(project, 'AGENTS.md'), 'utf8');
    assert.equal(agents, `# Agents\n\nKeep it short.\n\n${POINTER_BLOCK}\n`);
    await assert.rejects(fs.stat(path.join(project, '.kanban', 'state.json')), 'state.json must not be created');

    // Re-link: id, linkedAt and marker block stay stable.
    const second = await linkProject(project);
    assert.equal(second.id, first.id);
    assert.equal(second.linkedAt, first.linkedAt);
    assert.equal(await fs.readFile(path.join(project, 'AGENTS.md'), 'utf8'), agents);

    // App-owned template refresh still works on re-link.
    await fs.writeFile(path.join(project, 'KANBAN.md'), 'tampered');
    await linkProject(project);
    assert.match(await fs.readFile(path.join(project, 'KANBAN.md'), 'utf8'), /^# Kanban Status File/);

    await unlinkProject(second.id);
    assert.equal(await fs.readFile(path.join(project, 'KANBAN.md'), 'utf8').then((c) => c.length > 0), true);
  } finally {
    await stopAllWatchers();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('linkProject rejects missing paths and files', async () => {
  const { linkProject, LinkError } = await import('../server/linker.js');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kanban-bad-'));
  const file = path.join(dir, 'file.txt');
  await fs.writeFile(file, 'not a directory');

  try {
    await assert.rejects(linkProject(''), LinkError);
    await assert.rejects(linkProject(path.join(dir, 'nope')), /path does not exist/);
    await assert.rejects(linkProject(file), /not a directory/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
