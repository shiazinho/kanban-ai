import { useCallback, useEffect, useMemo, useState } from 'react';
import Board from './Board';
import LinkDialog from './LinkDialog';
import { api, type KanbanState, type Project, type StateEvent } from './api';
import { formatAgo, formatClock } from './format';

type DialogMode = 'link' | 'discover' | null;

const RECONNECT_MS = 3_000;

export default function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<StateEvent | null>(null);
  const [lastGood, setLastGood] = useState<KanbanState | null>(null);
  const [dialog, setDialog] = useState<DialogMode>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [live, setLive] = useState(true);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    try {
      const { projects: next } = await api.projects();
      setProjects(next);
      setSelectedId((current) =>
        current && next.some((project) => project.id === current) ? current : (next[0]?.id ?? null),
      );
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Sidebar dots + "time since" labels tick on a 10s timer.
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      void refresh();
    }, 10_000);
    return () => clearInterval(timer);
  }, [refresh]);

  // One SSE subscription per selected project.
  useEffect(() => {
    setSnapshot(null);
    setLastGood(null);
    setLive(true);
    if (!selectedId) return;

    let source: EventSource;
    let retry: number | undefined;

    const connect = (): void => {
      source = new EventSource(`/api/projects/${selectedId}/events`);
      source.onopen = () => setLive(true);
      source.onmessage = (event: MessageEvent<string>) => {
        const next = JSON.parse(event.data) as StateEvent;
        setSnapshot(next);
        setNow(Date.now());
        if (next.ok && next.state) setLastGood(next.state);
      };
      source.onerror = () => {
        setLive(false);
        // The browser retries dropped connections by itself, but gives up for
        // good on an HTTP error (e.g. the dev proxy while the API restarts).
        if (source.readyState === EventSource.CLOSED) {
          window.clearTimeout(retry);
          retry = window.setTimeout(connect, RECONNECT_MS);
        }
      };
    };

    connect();
    return () => {
      window.clearTimeout(retry);
      source.close();
    };
  }, [selectedId]);

  const selected = useMemo(
    () => projects.find((project) => project.id === selectedId) ?? null,
    [projects, selectedId],
  );

  const status = snapshot?.status ?? selected?.state ?? 'missing';
  const state = lastGood;
  const invalid = snapshot?.status === 'invalid' ? snapshot : null;
  const filePath = snapshot?.path ?? (selected ? `${selected.path}/.kanban/state.json` : '');

  const unlink = async (project: Project) => {
    if (!window.confirm(`Unlink "${project.name}"? Project files are left untouched.`)) return;
    setNotice(null);
    try {
      await api.unlink(project.id);
      await refresh();
    } catch (err) {
      setNotice((err as Error).message);
    }
  };

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">▦</span>
          <span>kanban</span>
        </div>

        <div className="sidebar-actions">
          <button className="btn btn-primary btn-small" onClick={() => setDialog('link')}>
            Link project
          </button>
          <button className="btn btn-small" onClick={() => setDialog('discover')}>
            Discover
          </button>
        </div>

        {offline && (
          <p className="form-error sidebar-notice" role="status">
            Cannot reach the kanban server. Retrying…
          </p>
        )}
        {notice && <p className="form-error sidebar-notice">{notice}</p>}

        <ul className="projects">
          {projects.map((project) => (
            <li key={project.id}>
              <button
                className={`project${project.id === selectedId ? ' active' : ''}`}
                onClick={() => setSelectedId(project.id)}
                title={project.path}
              >
                <span className={`dot ${project.state}`} aria-hidden />
                <span className="project-text">
                  <span className="project-name">{project.name}</span>
                  <span className="project-meta">
                    {project.state === 'valid' && project.lastRunAt
                      ? `run ${formatAgo(project.lastRunAt, now)}`
                      : project.state}
                  </span>
                </span>
              </button>
              <button
                className="icon-btn"
                onClick={() => void unlink(project)}
                aria-label={`Unlink ${project.name}`}
                title="Unlink (keeps project files)"
              >
                ×
              </button>
            </li>
          ))}
          {projects.length === 0 && <li className="sidebar-empty">No projects linked yet.</li>}
        </ul>
      </aside>

      <main className="main">
        {!selected ? (
          <div className="placeholder">
            <h1>No project selected</h1>
            <p className="hint">Link a project folder to watch its `.kanban/state.json`.</p>
            <button className="btn btn-primary" onClick={() => setDialog('link')}>
              Link project
            </button>
          </div>
        ) : (
          <>
            <header className="topbar">
              <div className="topbar-main">
                <h1>{selected.name}</h1>
                {state?.run && (
                  <span className={`badge ${state.run.status}`}>{state.run.status}</span>
                )}
              </div>
              <div className="topbar-meta">
                {state?.run ? (
                  <>
                    <span className="mono">{state.run.id}</span>
                    {state.run.agent && <span className="subtle">{state.run.agent}</span>}
                    <span className="subtle">started {formatClock(state.run.started_at)}</span>
                  </>
                ) : (
                  <span className="mono subtle">{selected.path}</span>
                )}
                <span className="subtle">·</span>
                <span className="subtle">updated {formatAgo(snapshot?.at, now)}</span>
              </div>
            </header>

            {!live && (
              <div className="banner banner-info" role="status">
                <strong>Live updates paused</strong>
                <p className="subtle">Reconnecting… the board below may be out of date.</p>
              </div>
            )}

            {invalid && (
              <div className="banner banner-error" role="alert">
                <strong>Invalid state file</strong>
                <span className="mono banner-path">{invalid.path}</span>
                <ul>
                  {(invalid.errors ?? [invalid.error ?? 'validation failed']).map((message, index) => (
                    <li key={index}>{message}</li>
                  ))}
                </ul>
                <p className="subtle">
                  {state ? 'Showing the last valid state.' : 'Fix the file and it will reload automatically.'}
                </p>
              </div>
            )}

            {status === 'missing' && (
              <div className="banner banner-info">
                <strong>Waiting for first AI run…</strong>
                <span className="mono banner-path">{filePath}</span>
                <p className="subtle">
                  The board updates by itself as soon as the agent writes that file.
                </p>
              </div>
            )}

            {state ? (
              <Board state={state} />
            ) : (
              status !== 'missing' && (
                <div className="placeholder">
                  <p className="hint">No board yet — waiting for a valid `.kanban/state.json`.</p>
                </div>
              )
            )}
          </>
        )}
      </main>

      {dialog && (
        <LinkDialog
          mode={dialog}
          onClose={() => setDialog(null)}
          onLinked={(project) => {
            setDialog(null);
            setSelectedId(project.id);
            void refresh();
          }}
        />
      )}
    </div>
  );
}
