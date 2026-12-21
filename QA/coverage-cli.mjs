// The migration CLI runs outside Vitest's VM, in its own Node process.
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

process.on('exit', () => {
  writeFileSync(process.env.QA_COVERAGE_DIR + '/' + randomUUID() + '.json', JSON.stringify(globalThis.__coverage__ || {}));
});
