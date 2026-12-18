#!/usr/bin/env node
// Thin launcher: registers the TypeScript loader, then runs the same CLI module
// the HTTP server uses (server/cli.ts -> server/linker.ts). No duplicated logic,
// no build step.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

let register;
try {
  ({ register } = require('tsx/esm/api'));
} catch {
  process.stderr.write('error: tsx is missing — run `npm install` in the kanban-ai folder\n');
  process.exit(1);
}

register();
await import('../server/cli.ts');
