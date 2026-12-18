/** Inputs for the AGENTS.md merge idempotency test. */
export const MERGE_FIXTURES: (string | null)[] = [
  null,
  '',
  '# Title\n',
  '# Title\n\nNo trailing newline',
  '# Title\n\n\n',
  'pre <!-- kanban-app:begin --> inline <!-- kanban-app:end --> post\n',
];
