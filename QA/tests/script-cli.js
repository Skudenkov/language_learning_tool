import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { onTestFinished } from 'vitest';

const execute = promisify(execFile);

// Run the actual CLI, but keep operator files and generated rules outside the checkout.
export function workspace() {
  const dir = mkdtempSync(join(tmpdir(), 'operator-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const flags = process.env.QA_COVERAGE_DIR ? ['--import', resolve('QA/coverage-cli.mjs')] : [];
  return {
    dir,
    read: name => JSON.parse(readFileSync(join(dir, name), 'utf8')),
    save: (name, data) => writeFileSync(join(dir, name), JSON.stringify(data)),
    run: (script, args = [], env = {}) => execute(process.execPath,
      [...flags, resolve('scripts', script), ...args], { cwd: dir, env: { ...process.env, ...env } })
  };
}
