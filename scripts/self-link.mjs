// npm does not link a package's own bin into node_modules/.bin, so `npx kanban`
// inside this repo would otherwise resolve an unrelated registry package named
// "kanban". Create the local shim after install. Best effort: if it fails,
// `npm run kanban -- link <path>` still works.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const binDir = path.join(root, 'node_modules', '.bin');
const target = path.join(root, 'bin', 'kanban.js');

try {
  if (!fs.existsSync(binDir)) process.exit(0);

  if (process.platform === 'win32') {
    const cmd = path.join(binDir, 'kanban.cmd');
    if (!fs.existsSync(cmd)) fs.writeFileSync(cmd, '@node "%~dp0\\..\\..\\bin\\kanban.js" %*\r\n');
  } else {
    const link = path.join(binDir, 'kanban');
    if (!fs.existsSync(link)) fs.symlinkSync(path.relative(binDir, target), link);
    fs.chmodSync(target, 0o755);
  }
} catch {
  // non-fatal
}
