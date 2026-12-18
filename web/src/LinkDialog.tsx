import { useState } from 'react';
import { api, type Candidate, type Project } from './api';

type Props = {
  mode: 'link' | 'discover';
  onClose: () => void;
  onLinked: (project: Project) => void;
};

export default function LinkDialog({ mode, onClose, onLinked }: Props) {
  const [path, setPath] = useState('');
  const [root, setRoot] = useState('');
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const link = (target: string) =>
    run(async () => {
      const { project } = await api.link(target);
      onLinked(project);
    });

  const scan = (target: string) =>
    run(async () => {
      const result = await api.discover(target);
      setCandidates(result.candidates);
      setRoot(result.root);
    });

  return (
    <div className="overlay" role="dialog" aria-modal="true" onMouseDown={onClose}>
      <div className="dialog" onMouseDown={(event) => event.stopPropagation()}>
        <header className="dialog-head">
          <h2>{mode === 'link' ? 'Link a project' : 'Discover projects'}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>

        {mode === 'link' ? (
          <form
            className="dialog-body"
            onSubmit={(event) => {
              event.preventDefault();
              void link(path);
            }}
          >
            <label className="field">
              <span>Project folder</span>
              <input
                autoFocus
                value={path}
                onChange={(event) => setPath(event.target.value)}
                placeholder="/home/me/code/my-app"
                spellCheck={false}
              />
            </label>
            <p className="hint">
              Writes <code>.kanban/</code>, <code>KANBAN.md</code>, <code>kanban.schema.json</code> and the
              pointer block in <code>AGENTS.md</code>. Existing files are never deleted.
            </p>
            {error && <p className="form-error">{error}</p>}
            <div className="dialog-actions">
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy || path.trim() === ''}>
                {busy ? 'Linking…' : 'Initialize'}
              </button>
            </div>
          </form>
        ) : (
          <div className="dialog-body">
            <form
              className="discover-form"
              onSubmit={(event) => {
                event.preventDefault();
                void scan(root);
              }}
            >
              <label className="field">
                <span>Folder to scan (one level deep)</span>
                <input
                  autoFocus
                  value={root}
                  onChange={(event) => setRoot(event.target.value)}
                  placeholder="/home/me/code"
                  spellCheck={false}
                />
              </label>
              <button type="submit" className="btn" disabled={busy || root.trim() === ''}>
                {busy ? 'Scanning…' : 'Scan'}
              </button>
            </form>

            {error && <p className="form-error">{error}</p>}

            {candidates && (
              <ul className="candidates">
                {candidates.length === 0 && <li className="hint">No subfolders found.</li>}
                {candidates
                  .filter((candidate) => candidate.looksLikeProject || candidate.hasKanban)
                  .map((candidate) => (
                    <li key={candidate.path}>
                      <div className="candidate-info">
                        <span className="candidate-name">{candidate.name}</span>
                        <span className="subtle mono">{candidate.path}</span>
                      </div>
                      {candidate.registered ? (
                        <span className="pill">linked</span>
                      ) : (
                        <button className="btn btn-small" disabled={busy} onClick={() => void link(candidate.path)}>
                          Initialize
                        </button>
                      )}
                    </li>
                  ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
