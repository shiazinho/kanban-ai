# kanban-ai

A local, read-only Kanban board for AI coding runs. Each AI run writes
`.kanban/state.json` into its project root; this app watches those files and
renders a live board over Server-Sent Events. No database, no auth, no
drag-and-drop, and it never writes a project's state file.

## Quick start

```bash
npm install          # also links the local `kanban` bin so `npx kanban` works
npm run dev          # API on :4000 + Vite on :5173
```

Open http://localhost:5173, click **Link project**, and paste the path of a
folder you want tracked. Then let an agent run in it (or drop a
`.kanban/state.json` in by hand) and watch the board update within ~1s.

```bash
npx kanban link ./my-project     # scaffold + register (same code as the HTTP API)
npx kanban unlink <project-id>   # deregister; project files stay untouched
npx kanban list                  # linked projects
```

Production-ish run (single port, serves the built web app):

```bash
npm run build   # typecheck + Vite build into web/dist
npm start       # http://127.0.0.1:4000
```

## The contract in one paragraph

Linking a project scaffolds four things and never touches the AI's own file:
`KANBAN.md` (short instructions the agent reads, kept brief because it enters
the model's context every run), `kanban.schema.json` (the JSON Schema the agent
writes against *and* the exact file this app validates with — one schema, two
consumers), `.kanban/` (the directory the agent writes `state.json` into), and a
delimited pointer block in `AGENTS.md` telling the agent where to look. The
agent owns `.kanban/state.json`; the app owns everything else it writes and
refreshes it on every re-link. The board is a pure projection of that file.

## Repository layout

```
server/
  index.ts     Express app (createApp/start), SSE fan-out, API routes
  watcher.ts   chokidar watcher per project, debounce + validate + publish
  linker.ts    link/unlink, AGENTS.md marker-block merge
  schema.ts    loads templates/kanban.schema.json, compiles with ajv
  registry.ts  data/projects.json read/write (serialized, atomic)
  paths.ts     repo-relative paths (templates, data, web/dist)
  cli.ts       `kanban link|unlink|list`
templates/
  KANBAN.md, kanban.schema.json
web/
  index.html, src/{main,App,Board,LinkDialog,api,format}.tsx|ts, src/styles.css
data/projects.json    { projects: [{ id, name, path, linkedAt }] }
bin/kanban.js         launcher for the CLI (registers tsx, imports server/cli.ts)
scripts/self-link.mjs postinstall helper (see notes)
tests/                node:test suites (unit + end-to-end over real HTTP/SSE)
```

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/projects/link` | `{ path }` → scaffold + register, returns the project |
| `POST` | `/api/projects/unlink` | `{ id }` → deregister (files untouched) |
| `GET` | `/api/projects` | registry + per-project `state` (`valid`/`invalid`/`missing`) and `lastRunAt` |
| `GET` | `/api/projects/:id/state` | current validated state, or `{ ok: false, error, errors, path }` |
| `GET` | `/api/projects/:id/events` | SSE; pushes `{ type:"state", ok, state?, error?, errors?, path, at }` |
| `POST` | `/api/discover` | `{ root }` → one-level scan for candidate folders |

## Design decisions

- **Server runs TypeScript directly via `tsx`** — no compile step, no `dist/`
  to keep in sync. `tsconfig.json` is used for typechecking only.
  `npm run build` produces the web bundle; `npm start` serves both.
- **Deterministic project ids** — `sha1(absolutePath).slice(0, 12)`. Re-linking
  the same folder keeps the same id and the original `linkedAt`, so links are
  idempotent. Registry writes go through a serialized queue and `tmp` + rename.
- **Scaffolding is idempotent at the byte level** — app-owned templates are only
  rewritten when their content differs, so a re-link leaves mtimes (and any
  editor state) untouched. `AGENTS.md` is edited only between `<!-- kanban-app:begin -->`
  and `<!-- kanban-app:end -->`; text outside the markers is preserved exactly,
  and a missing `AGENTS.md` is created containing just the block.
- **Non-atomic writes are the normal case**, so the watcher debounces 150ms and
  retries once after 250ms when the JSON does not parse. Schema violations are
  reported immediately (a partial file cannot produce valid-but-wrong JSON).
- **The board never blanks out**: on a validation error the client keeps the last
  good state on screen and shows a red banner listing ajv errors (e.g.
  `tasks[0].status: must be string`) plus the file path. Missing file shows
  "Waiting for first AI run…".
- **Path safety**: link/discover only accept paths that exist and are
  directories; the app only ever reads `.kanban/state.json` of registered
  projects — no arbitrary file serving. The API binds `127.0.0.1` by default
  (`HOST`/`PORT` override it), since there is no auth. Requests whose `Host` is not
  a loopback name, or whose `Origin` is another site, get a 403: this stops a web
  page from reaching the API through DNS rebinding.
- **Registry recovery**: an unreadable `projects.json` is copied to
  `projects.json.corrupt-<timestamp>` before the next write replaces it.
  `KANBAN_DATA_DIR` points the app at another registry folder.
- **SSE** pushes the current snapshot on connect, then one event per change, with
  a 25s heartbeat comment so proxies don't idle the stream out.
- **Extra files beyond the requested layout**: `server/registry.ts`,
  `server/paths.ts`, `bin/kanban.js`, `scripts/self-link.mjs`, `tests/`. The
  registry and path helpers were split out to keep `linker.ts` about linking;
  the launcher exists because npm does not link a package's own bin into
  `node_modules/.bin` (so `npx kanban` would otherwise resolve a foreign
  registry package) — the postinstall script creates that symlink, and
  `npm run kanban -- link <path>` works regardless.
- **Columns are colour-coded** by step: canonical names (`backlog`, `in-progress`,
  `review`, `done`, `blocked`, …) keep a fixed colour across projects, custom
  columns draw from a palette in column order without repeating a colour, and
  the `Uncategorized` bucket is always rose. The colour lives in one
  `--column-accent` variable per column, so the header bar, count badge, column
  wash, card edge and subtask progress all follow the same step.
- **Frontend** is plain React + CSS, ~170 lines of TSX for the board, one
  `EventSource` per selected project. Sidebar status and "time since" refresh on
  a 10s timer; the board itself is event-driven.

## Tests

```bash
npm test    # node:test — AGENTS.md merge/idempotency, link/unlink, schema
            # errors, board grouping, and a full HTTP+SSE round trip
```
