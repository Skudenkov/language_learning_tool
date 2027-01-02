import { once } from 'node:events';
import { readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { expect, it, onTestFinished } from 'vitest';
import { workspace } from './script-cli.js';

// Exercise the CLI's HTTP contract, not Firebase rules (tested in QA/migration.mjs).
async function database(tree) {
  const writes = [];
  let revision = 0;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = decodeURIComponent(url.pathname.slice(1, -5));
    const keys = path.split('/');
    const reject = code => res.writeHead(code).end();
    if (url.search !== '?ns=demo-learning-default-rtdb' || !url.pathname.endsWith('.json')) return reject(400);
    if (req.headers.authorization !== 'Bearer owner') return reject(403);
    if (req.method === 'PUT') {
      if (req.headers['if-match'] !== '"' + revision + '"') return reject(412);
      req.setEncoding('utf8');
      let body = '';
      for await (const chunk of req) body += chunk;
      const parent = keys.slice(0, -1).reduce((node, key) => node[key] ||= {}, tree);
      parent[keys.at(-1)] = JSON.parse(body);
      writes.push(path);
      revision++;
    } else if (req.method !== 'GET' || req.headers['x-firebase-etag'] !== 'true') return reject(400);
    res.setHeader('ETag', '"' + revision + '"');
    res.end(JSON.stringify(keys.reduce((node, key) => node?.[key], tree) ?? null));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => server.close());
  return { writes, env: { FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:' + server.address().port } };
}

async function inspected(extra = {}) {
  const files = workspace();
  const source = { En_vocab_trainer: { cat: { word: 'cat', ru: 'кот', ...extra } } };
  files.save('input.json', source);
  const cli = (cmd, ...args) => files.run('migrate-multi-user.mjs',
    [cmd, cmd === 'inspect' ? '--out' : '--run', '.', ...args]);
  await cli('inspect', '--input', 'input.json');
  const [decision] = files.read('decisions.template.json');
  files.save('choices.json', [{ ...decision, action: 'publish', ownerUid: 'alice', reason: 'checked', moderatorConfirmed: true }]);
  return { ...files, cli, source };
}

it('rejects ambiguous environments and unconfirmed production settings before connecting', async () => {
  const { run } = await inspected();
  const stage = (...args) => run('migrate-multi-user.mjs', ['stage', '--run', '.', '--project', 'demo-learning', ...args], {
    FIREBASE_DATABASE_EMULATOR_HOST: '', FIREBASE_ACCESS_TOKEN: 'synthetic', FIREBASE_DATABASE_URL: 'https://example.invalid'
  });
  await expect(stage('--emulator', '--production')).rejects.toThrow('Укажите проект и окружение');
  await expect(stage('--emulator')).rejects.toThrow('Нужен локальный эмулятор');
  await expect(stage('--production', '--confirm-project', 'other')).rejects.toThrow('Проверьте проект, БД и окружение');
});

it('splits a catalog above 512 KiB at child boundaries and resumes without replacing saved children', async () => {
  const { cli, run, read, source } = await inspected({ example: 'A cat. '.repeat(40000), exampleRu: 'Кот. '.repeat(32000) });
  const db = { ...source };
  const { env, writes } = await database(db);
  await cli('plan', '--decisions', 'choices.json');
  await cli('verify', '--latest', 'input.json');
  const { datasetId } = read('manifest.json');
  const catalog = 'datasets/' + datasetId + '/languages/en/catalog';
  const stage = () => run('migrate-multi-user.mjs', ['stage', '--run', '.', '--emulator', '--project', 'demo-learning'], env);
  await stage();
  expect(writes).toContain(catalog + '/lexemes');
  expect(writes).not.toContain(catalog + '/sentences');
  expect(db.datasets[datasetId]).toEqual(read('dataset.json'));
  delete db.datasets[datasetId].languages.en.catalog.lexemes;
  const count = writes.length;
  await stage();
  expect(writes.slice(count)).toEqual([catalog + '/lexemes']);
  expect(db.datasets[datasetId]).toEqual(read('dataset.json'));
});

it('invalidates verification on drift, conflicts and replanning; never overwrites the original snapshot', async () => {
  const { cli, save, read, source } = await inspected();
  save('latest.json', {});
  await expect(cli('inspect', '--input', 'latest.json')).rejects.toThrow('Каталог занят');
  expect(read('source.json')).toEqual(source);
  const plan = () => cli('plan', '--decisions', 'choices.json');
  const verify = () => cli('verify', '--latest', 'latest.json');
  await plan();
  await expect(verify()).rejects.toThrow('Изменились источники');
  expect(read('verified.json')).toEqual({ paths: ['En_vocab_trainer/cat'] });
  save('latest.json', source);
  await verify();
  expect(read('verified.json').runId).toBe(read('manifest.json').runId);
  save('dataset.json', {});
  await expect(verify()).rejects.toThrow('План не совпадает');
  expect(read('verified.json').hash).toBeUndefined();
  await plan();
  await verify();
  save('choices.json', read('decisions.template.json'));
  await expect(plan()).rejects.toThrow('См. conflicts.json');
  expect(read('conflicts.json')[0].path).toBe('En_vocab_trainer/cat');
  expect(read('verified.json')).toEqual({});
});

it('stages idempotently, blocks drift and premature activation, backs up live data before rollback', async () => {
  const { cli, run, read, dir, source } = await inspected();
  const previous = { mode: 'maintenance', activeDatasetId: 'old', schemaVersion: 2 };
  const db = { ...source, control: previous, datasets: { old: { meta: { state: 'ready' } } } };
  const { env, writes } = await database(db);
  const operate = cmd => run('migrate-multi-user.mjs', [cmd, '--run', '.', '--emulator', '--project', 'demo-learning'], env);
  await cli('plan', '--decisions', 'choices.json');
  await expect(operate('stage')).rejects.toThrow('Сначала verify');
  await cli('verify', '--latest', 'input.json');
  const { datasetId } = read('manifest.json');
  await operate('stage');
  const staged = db.datasets[datasetId];
  expect(staged).toEqual(read('dataset.json'));
  const count = writes.length;
  await operate('stage');
  expect(writes).toHaveLength(count);
  await expect(operate('activate')).rejects.toThrow('Нужны ready');
  staged.meta.createdAt++;
  await expect(operate('check-stage')).rejects.toThrow('Сверка staging');
  staged.meta.createdAt--;
  await operate('check-stage');
  expect(staged.meta.state).toBe('ready');
  db.En_vocab_trainer.cat.ru = 'изменение';
  await expect(operate('activate')).rejects.toThrow('Изменились источники');
  expect(read('live-drift.json').paths).toEqual(['En_vocab_trainer/cat']);
  expect(db.control).toEqual(previous);
  db.En_vocab_trainer.cat.ru = 'кот';
  await operate('activate');
  expect(db.control).toMatchObject({ activeDatasetId: datasetId, mode: 'live', schemaVersion: 2, minClientVersion: 3 });
  const active = db.control;
  await operate('activate');
  await expect(operate('stage')).rejects.toThrow('Нельзя изменять активный набор');
  expect(writes.filter(path => path === 'control')).toHaveLength(1);
  staged.users.alice.learning.head.rev = 7;
  await operate('rollback');
  expect(db.control).toEqual(previous);
  const backup = readdirSync(dir).find(name => name.startsWith('rollback-'));
  expect(read(backup)).toEqual({ snapshot: staged, control: active, mapping: read('mapping.json') });
  await expect(operate('rollback')).rejects.toThrow('Набор не активен');
}, 15000);
