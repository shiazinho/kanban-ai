# Kanban Status File

This project is tracked on a kanban board. After **every run**, update
`.kanban/state.json` in the project root so the board reflects current progress.

## Rules
1. Write to `.kanban/state.json`. Nothing else.
2. **Stable IDs**: a task's `id` never changes across runs. Reuse existing IDs.
3. **Preserve, don't replace**: carry forward every task from the previous
   `state.json`, including ones you did not touch. Only change what changed.
4. **Atomic writes**: write to `.kanban/state.json.tmp`, then rename to
   `.kanban/state.json`. Never write the target file directly.
5. Output **valid JSON** matching `kanban.schema.json` (no comments, no trailing
   commas). If you can validate against the schema, do so before finishing.
6. Use the existing `columns` array. Do not invent new columns.

## Shape (example — a valid, minimal file)
```json
{
  "schema_version": 1,
  "project": "my-app",
  "run": {
    "id": "2026-06-01T10:00:00Z",
    "agent": "claude-code",
    "status": "completed"
  },
  "columns": ["backlog", "in-progress", "review", "done"],
  "tasks": [
    {
      "id": "t-login",
      "title": "Add login endpoint",
      "status": "in-progress",
      "subtasks": [{ "title": "hash passwords", "done": true }],
      "files_touched": ["src/auth.js"],
      "notes": ["chose bcrypt for speed"],
      "updated_at": "2026-06-01T10:05:00Z"
    }
  ]
}
```

## Do not
- Do not invent columns or rename task IDs.
- Do not drop `run.id` or `schema_version`.
- Do not write prose into the JSON.
