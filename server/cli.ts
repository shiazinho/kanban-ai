#!/usr/bin/env node
import { linkProject, unlinkProject, LinkError } from './linker.js';
import { readRegistry } from './registry.js';
import { stopAllWatchers } from './watcher.js';

const USAGE = `Usage:
  kanban link <path>     scaffold .kanban/, KANBAN.md, kanban.schema.json + AGENTS.md block
  kanban unlink <id>     remove a project from the registry (files are kept)
  kanban list            show linked projects
`;

async function main(argv: string[]): Promise<number> {
  const [command, arg] = argv;

  switch (command) {
    case 'link': {
      if (!arg) {
        process.stderr.write(USAGE);
        return 1;
      }
      const project = await linkProject(arg);
      console.log(`linked ${project.name} [${project.id}]`);
      console.log(`  path: ${project.path}`);
      console.log('  wrote .kanban/, KANBAN.md, kanban.schema.json, AGENTS.md pointer block');
      return 0;
    }
    case 'unlink': {
      if (!arg) {
        process.stderr.write(USAGE);
        return 1;
      }
      const project = await unlinkProject(arg);
      console.log(`unlinked ${project.name} [${project.id}] — project files left untouched`);
      return 0;
    }
    case 'list': {
      const { projects } = readRegistry();
      if (projects.length === 0) {
        console.log('no projects linked');
        return 0;
      }
      for (const project of projects) console.log(`${project.id}  ${project.name}  ${project.path}`);
      return 0;
    }
    default:
      process.stderr.write(USAGE);
      return command === undefined ? 0 : 1;
  }
}

main(process.argv.slice(2))
  .then(async (code) => {
    await stopAllWatchers();
    process.exitCode = code;
  })
  .catch(async (err: unknown) => {
    await stopAllWatchers();
    const message = err instanceof LinkError ? err.message : (err as Error)?.message ?? String(err);
    process.stderr.write(`error: ${message}\n`);
    process.exitCode = 1;
  });
