import { expect, it } from 'vitest';
import { initialReview } from '../../scripts/initial-review.mjs';
import { workspace } from './script-cli.js';

function snapshotInput() {
  return {
    control: { activeDatasetId: 'current', mode: 'maintenance', schemaVersion: 2 },
    datasets: { current: { meta: { state: 'ready' }, languages: {
      nl: { submissions: {
        alice: { a: { status: 'pending', proposed: { private: true } }, b: { status: 'approved' } },
        bob: { a: { status: 'pending' }, c: { status: 'pending' } },
        carol: { d: { status: 'changes' } }
      } },
      en: {}, fr: { submissions: { alice: { f: { status: 'rejected' } } } }
    } } }
  };
}

it('freezes only pending IDs per author, including empty languages, without replacing an earlier patch', async () => {
  const { run, read, save } = workspace();
  save('input.json', snapshotInput());
  const freeze = () => run('initial-review.mjs', ['input.json', 'patch.json']);
  await freeze();
  const patch = {
    'datasets/current/languages/nl/initialReview': { _frozen: true, alice: { a: true }, bob: { a: true, c: true } },
    'datasets/current/languages/en/initialReview': { _frozen: true },
    'datasets/current/languages/fr/initialReview': { _frozen: true }
  };
  expect(read('patch.json')).toEqual(patch);
  const changed = snapshotInput();
  changed.datasets.current.languages.nl.submissions = {};
  save('input.json', changed);
  await expect(freeze()).rejects.toThrow('EEXIST');
  expect(read('patch.json')).toEqual(patch);
});

it.each([
  ['live', tree => tree.control.mode = 'live'],
  ['old schema', tree => tree.control.schemaVersion = 1],
  ['missing dataset', tree => tree.control.activeDatasetId = 'absent'],
  ['staging', tree => tree.datasets.current.meta.state = 'staging']
])('refuses to freeze %s', (_, change) => {
  const tree = snapshotInput();
  change(tree);
  expect(() => initialReview(tree)).toThrow('Нужен активный набор');
});

it('refuses a second freeze even when only the last language already has a snapshot', () => {
  const tree = snapshotInput();
  tree.datasets.current.languages.fr.initialReview = { _frozen: true };
  expect(() => initialReview(tree)).toThrow('Снимок уже создан: fr');
  expect(tree.datasets.current.languages.nl.initialReview).toBeUndefined();
});

it('generates exactly 20 required slots, pairwise event uniqueness and matching reverse indexes', async () => {
  const { run, read } = workspace();
  await run('build-rules.mjs');
  const { rules } = read('database.rules.json');
  expect(rules).toMatchObject({ '.read': false, '.write': false });
  const dataset = rules.datasets.$ds;
  expect(dataset.languages.$lang.initialReview['.read']).toContain("== 'moderator'");
  expect(dataset.languages.$lang.initialReview['.write']).toBeUndefined();
  const learning = dataset.users.$uid.learning;
  expect(learning['.read']).toContain('auth.uid == $uid');
  const batch = learning.batches.$batch;
  expect(batch['.write']).toContain('!data.exists()');
  const slots = Array.from({ length: 20 }, (_, i) => 'a' + String(i).padStart(2, '0'));
  expect(Object.keys(batch.answers).filter(k => k.startsWith('a')).sort()).toEqual(slots);
  expect(batch.answers.$other['.validate']).toBe(false);
  for (const [i, slot] of slots.entries()) {
    expect(batch.answers['.validate']).toContain("'" + slot + "'");
    const answer = batch.answers[slot];
    expect(answer.effects.$target['.validate']).toContain("child('slot').val() == '" + slot + "'");
    expect(learning.eventIds.$event['.validate']).toContain('answers/' + slot + '/eventId');
    for (const other of slots.slice(0, i)) {
      expect(answer['.validate']).toContain("newData.child('eventId').val() != newData.parent().child('" + other + "/eventId').val()");
    }
  }
});
