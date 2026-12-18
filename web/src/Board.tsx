import type { CSSProperties } from 'react';
import type { KanbanState, Task } from './api';

function Subtasks({ task }: { task: Task }) {
  const subtasks = task.subtasks ?? [];
  if (subtasks.length === 0) return null;
  const { done, total } = subtaskProgress(task);
  const pct = Math.round((done / total) * 100);
  return (
    <div className="subtasks">
      <div className="subtasks-head">
        <span className="subtle">subtasks</span>
        <span className="mono">
          {done}/{total}
        </span>
      </div>
      <div className="progress" role="progressbar" aria-valuenow={done} aria-valuemax={total}>
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <ul className="subtask-list">
        {subtasks.map((subtask, index) => (
          <li key={`${subtask.title}-${index}`} className={subtask.done ? 'done' : undefined}>
            <span className="check">{subtask.done ? '✓' : '·'}</span>
            {subtask.title}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Card({ task }: { task: Task }) {
  const files = task.files_touched ?? [];
  const notes = task.notes ?? [];
  const shownFiles = files.slice(0, 3);

  return (
    <article className="card">
      <h3 className="card-title">{task.title}</h3>
      {task.description && <p className="card-desc">{task.description}</p>}

      <Subtasks task={task} />

      {files.length > 0 && (
        <ul className="files">
          {shownFiles.map((file) => (
            <li key={file} className="file mono" title={file}>
              {file}
            </li>
          ))}
          {files.length > shownFiles.length && (
            <li className="file mono subtle">+{files.length - shownFiles.length} more</li>
          )}
        </ul>
      )}

      {notes.length > 0 && (
        <ul className="notes">
          {notes.slice(0, 2).map((note, index) => (
            <li key={`${task.id}-note-${index}`}>{note}</li>
          ))}
          {notes.length > 2 && <li className="subtle">+{notes.length - 2} more note(s)</li>}
        </ul>
      )}
    </article>
  );
}

export type ColumnGroup = { name: string; label: string; tasks: Task[]; accent: string };

const UNCATEGORIZED = '__uncategorized';

/** Fallback rotation for columns whose name has no canonical colour. */
const PALETTE = ['#2563eb', '#d97706', '#7c3aed', '#059669', '#0891b2', '#e11d48', '#4f46e5', '#0f766e'];

/** Well-known column names keep the same colour across projects. */
const NAMED_ACCENTS: Record<string, string> = {
  backlog: '#64748b',
  todo: '#64748b',
  queued: '#64748b',
  'in progress': '#2563eb',
  doing: '#2563eb',
  wip: '#2563eb',
  active: '#2563eb',
  review: '#d97706',
  'in review': '#d97706',
  qa: '#d97706',
  done: '#059669',
  completed: '#059669',
  shipped: '#059669',
  blocked: '#e11d48',
  failed: '#e11d48',
};

const UNCATEGORIZED_ACCENT = '#be123c';

const normalize = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * One colour per column: canonical colours win, everything else is filled from
 * the palette in column order, skipping colours a sibling already claimed.
 */
export function columnAccents(names: string[]): string[] {
  const claimed = new Set<string>();
  const canonical = names.map((name) => {
    const accent = NAMED_ACCENTS[normalize(name)];
    if (accent && !claimed.has(accent)) {
      claimed.add(accent);
      return accent;
    }
    return null;
  });

  const pool = PALETTE.filter((accent) => !claimed.has(accent));
  const spare = pool.length > 0 ? pool : PALETTE;
  let cursor = 0;

  return canonical.map((accent) => accent ?? spare[cursor++ % spare.length]!);
}

/** Board shape: one group per schema column, plus a trailing bucket for unknown statuses. */
export function groupTasks(state: KanbanState): ColumnGroup[] {
  const known = new Set(state.columns);
  const accents = columnAccents(state.columns);

  const groups: ColumnGroup[] = state.columns.map((name, index) => ({
    name,
    label: name,
    tasks: state.tasks.filter((task) => task.status === name),
    accent: accents[index]!,
  }));

  const uncategorized = state.tasks.filter((task) => !known.has(task.status));
  if (uncategorized.length > 0) {
    groups.push({
      name: UNCATEGORIZED,
      label: 'Uncategorized',
      tasks: uncategorized,
      accent: UNCATEGORIZED_ACCENT,
    });
  }
  return groups;
}

export function subtaskProgress(task: Task): { done: number; total: number } {
  const subtasks = task.subtasks ?? [];
  return { done: subtasks.filter((subtask) => subtask.done).length, total: subtasks.length };
}

export default function Board({ state }: { state: KanbanState }) {
  return (
    <div className="board">
      {groupTasks(state).map((group) => (
        <section
          className="column"
          key={group.name}
          style={{ '--column-accent': group.accent } as CSSProperties}
        >
          <header className="column-head">
            <span className="column-name">{group.label}</span>
            <span className="count">{group.tasks.length}</span>
          </header>
          <div className="column-body">
            {group.tasks.map((task) => (
              <Card key={task.id} task={task} />
            ))}
            {group.tasks.length === 0 && <p className="column-empty">empty</p>}
          </div>
        </section>
      ))}
    </div>
  );
}
