// Instrument a disposable copy: even file:// and vm scripts run with counters.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, relative, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import instrument from 'istanbul-lib-instrument';
import coverage from 'istanbul-lib-coverage';
import report from 'istanbul-lib-report';
import reports from 'istanbul-reports';

const root = process.cwd();
// Keep a focused run separate so it never replaces the full browser report.
const scriptsOnly = process.argv.includes('--scripts');
const work = mkdtempSync(resolve('QA/.coverage-'));
const snapshots = join(work, 'snapshots');
const map = coverage.createCoverageMap({});
const read = file => readFileSync(file, 'utf8');

function measure(code, file) {
  const meter = instrument.createInstrumenter({ esModules: true });
  const result = meter.instrumentSync(code, resolve(file));
  // Count files even when no test loads them.
  map.addFileCoverage(meter.lastFileCoverage());
  return result;
}

try {
  mkdirSync(snapshots);
  for (const path of ['QA/tests', 'QA/fixtures', 'QA/server.py', 'QA/playwright.config.js', 'QA/vitest.config.js', 'QA/coverage-setup.js', 'QA/coverage-cli.mjs',
    'package.json', 'css', 'js', 'scripts']) {
    cpSync(path, join(work, path), { recursive: true });
  }
  for (const dir of scriptsOnly ? ['scripts'] : ['js', 'scripts']) {
    for (const name of readdirSync(dir, { recursive: true })) {
      if (!/\.m?js$/.test(name)) continue;
      const file = join(dir, name);
      writeFileSync(join(work, file), measure(read(file), file));
    }
  }
  for (const file of readdirSync(root).filter(name => name.endsWith('.html'))) {
    if (scriptsOnly) {
      cpSync(file, join(work, file));
      continue;
    }
    const source = read(file);
    const html = source.replace(/<script>([\s\S]*?)<\/script>/g, (_, code, offset) => {
      const padding = '\n'.repeat(source.slice(0, offset).split('\n').length - 1);
      return '<script>' + measure(padding + code, file) + '</script>';
    });
    writeFileSync(join(work, file), html);
  }
  for (const task of scriptsOnly ? ['test'] : ['test', 'test:e2e']) {
    const run = spawnSync('npm', ['run', task], {
      cwd: work, stdio: 'inherit', env: { ...process.env, QA_COVERAGE_DIR: snapshots }
    });
    if (run.error) throw run.error;
    if (run.status !== 0) process.exitCode = 1;
  }
  for (const snapshot of readdirSync(snapshots)) {
    const data = JSON.parse(read(join(snapshots, snapshot)));
    for (const [path, counters] of Object.entries(data)) {
      if (!counters.path) data[path] = { ...map.fileCoverageFor(path).data, ...counters };
    }
    map.merge(data);
  }
  const context = report.createContext({ dir: resolve(scriptsOnly ? 'QA/coverage/scripts-only' : 'QA/coverage'), coverageMap: map });
  for (const type of ['text', 'html', 'json-summary', 'json']) reports.create(type).execute(context);
  console.log('Отчёт:', relative(root, join(context.dir, 'index.html')));
} finally {
  rmSync(work, { recursive: true, force: true });
}
