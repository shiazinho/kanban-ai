export type StateStatus = 'valid' | 'invalid' | 'missing';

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

export type Project = {
  id: string;
  name: string;
  path: string;
  linkedAt: string;
  state: StateStatus;
  lastRunAt: string | null;
};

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

export type Candidate = {
  name: string;
  path: string;
  looksLikeProject: boolean;
  signals: string[];
  hasKanban: boolean;
  registered: boolean;
};

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = (body as { error?: string }).error ?? `HTTP ${res.status}`;
    throw new Error(message);
  }
  return body as T;
}

const post = (payload: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
});

export const api = {
  projects: () => request<{ projects: Project[] }>('/api/projects'),
  link: (path: string) => request<{ project: Project }>('/api/projects/link', post({ path })),
  unlink: (id: string) => request<{ ok: boolean }>('/api/projects/unlink', post({ id })),
  discover: (root: string) =>
    request<{ root: string; candidates: Candidate[] }>('/api/discover', post({ root })),
};
