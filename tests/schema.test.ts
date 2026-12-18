import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateState, type KanbanState } from '../server/schema.js';

const valid: KanbanState = {
  schema_version: 1,
  project: 'my-app',
  run: { id: '2026-06-01T10:00:00Z', status: 'completed', agent: 'claude-code' },
  columns: ['backlog', 'in-progress', 'done'],
  tasks: [
    {
      id: 't-login',
      title: 'Add login endpoint',
      status: 'in-progress',
      subtasks: [{ title: 'hash passwords', done: true }],
      files_touched: ['src/auth.js'],
      notes: ['chose bcrypt'],
      updated_at: '2026-06-01T10:05:00Z',
    },
  ],
};

test('accepts a valid state file', () => {
  const result = validateState(valid);
  assert.equal(result.ok, true);
});

test('rejects an unknown run status and names the field', () => {
  const result = validateState({ ...valid, run: { ...valid.run, status: 'weird' } });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('run.status')), result.errors.join(' | '));
});

test('rejects a missing required root field', () => {
  const { columns: _columns, ...rest } = valid;
  const result = validateState(rest);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('missing required field "columns"')), result.errors.join(' | '));
});

test('rejects unknown root properties', () => {
  const result = validateState({ ...valid, surprise: 1 });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('unexpected field "surprise"')), result.errors.join(' | '));
});

test('rejects a malformed task and points at its index', () => {
  const result = validateState({ ...valid, tasks: [{ id: 't1', title: 'ok', status: 42 }] });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('tasks[0].status')), result.errors.join(' | '));
});

test('rejects non ISO-8601 timestamps', () => {
  const result = validateState({ ...valid, run: { ...valid.run, started_at: 'yesterday' } });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('run.started_at')), result.errors.join(' | '));
});
