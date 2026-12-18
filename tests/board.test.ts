import assert from 'node:assert/strict';
import { test } from 'node:test';
import { columnAccents, groupTasks, subtaskProgress } from '../web/src/Board.js';
import type { KanbanState } from '../web/src/api.js';

const state: KanbanState = {
  schema_version: 1,
  project: 'demo',
  run: { id: 'run-1', status: 'running' },
  columns: ['backlog', 'in-progress', 'done'],
  tasks: [
    {
      id: 't1',
      title: 'Add login endpoint',
      status: 'in-progress',
      subtasks: [
        { title: 'hash passwords', done: true },
        { title: 'rate limit', done: false },
        { title: 'sessions', done: true },
      ],
      files_touched: ['src/auth.js', 'src/db.js', 'src/session.js', 'src/routes.js'],
      notes: ['chose bcrypt', 'keep tokens short', 'rotate secrets'],
    },
    { id: 't2', title: 'Ship it', status: 'done' },
    { id: 't3', title: 'Stray task', status: 'blocked' },
    { id: 't4', title: 'Another stray', status: 'blocked' },
  ],
};

test('one group per schema column, in declared order', () => {
  assert.deepEqual(
    groupTasks(state).map((group) => group.label),
    ['backlog', 'in-progress', 'done', 'Uncategorized'],
  );
});

test('tasks land in the column matching their status', () => {
  const groups = groupTasks(state);
  const inProgress = groups.find((group) => group.name === 'in-progress');
  const done = groups.find((group) => group.name === 'done');
  assert.deepEqual(inProgress?.tasks.map((task) => task.id), ['t1']);
  assert.deepEqual(done?.tasks.map((task) => task.id), ['t2']);
  assert.deepEqual(groups.find((group) => group.name === 'backlog')?.tasks, []);
});

test('unknown statuses collect in a single trailing Uncategorized column', () => {
  const groups = groupTasks(state);
  const last = groups.at(-1)!;
  assert.equal(last.label, 'Uncategorized');
  assert.deepEqual(last.tasks.map((task) => task.id), ['t3', 't4']);
});

test('no Uncategorized column when every status is known', () => {
  const clean = { ...state, tasks: state.tasks.filter((task) => task.status !== 'blocked') };
  assert.equal(
    groupTasks(clean).some((group) => group.label === 'Uncategorized'),
    false,
  );
});

test('subtask progress counts done over total', () => {
  assert.deepEqual(subtaskProgress(state.tasks[0]!), { done: 2, total: 3 });
  assert.deepEqual(subtaskProgress(state.tasks[1]!), { done: 0, total: 0 });
});

test('standard column names get their canonical colours', () => {
  const accents = columnAccents(['backlog', 'in-progress', 'review', 'done']);
  assert.deepEqual(accents, ['#64748b', '#2563eb', '#d97706', '#059669']);
});

test('name matching ignores case and punctuation', () => {
  assert.deepEqual(columnAccents(['In Progress', 'BACKLOG', 'in_review']), [
    '#2563eb',
    '#64748b',
    columnAccents(['review'])[0],
  ]);
});

test('custom columns get distinct colours that avoid claimed ones', () => {
  const accents = columnAccents(['done', 'triage', 'experiment', 'archive']);
  assert.equal(new Set(accents).size, accents.length, 'colours must be unique per column');
  assert.equal(accents[0], '#059669', 'canonical colour is kept');
  assert.equal(accents.slice(1).includes('#059669'), false, 'custom columns must not reuse a claimed colour');
});

test('duplicate canonical names still produce distinct colours', () => {
  const accents = columnAccents(['done', 'done']);
  assert.notEqual(accents[0], accents[1]);
});

test('every rendered column group carries an accent, uncategorized included', () => {
  const groups = groupTasks(state);
  for (const group of groups) assert.match(group.accent, /^#[0-9a-f]{6}$/);
  assert.equal(groups.at(-1)!.label, 'Uncategorized');
  assert.equal(new Set(groups.map((group) => group.accent)).size, groups.length);
});
