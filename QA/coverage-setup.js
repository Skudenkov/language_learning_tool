import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { afterAll, vi } from 'vitest';

// Browser libraries run in separate VM globals in the unit tests and migration.
const createContext = vm.createContext;
globalThis.__coverage__ = {};
const spy = vi.spyOn(vm, 'createContext').mockImplementation((sandbox = {}, ...args) => {
  sandbox.__coverage__ = globalThis.__coverage__;
  return createContext(sandbox, ...args);
});
afterAll(() => {
  spy.mockRestore();
  writeFileSync(process.env.QA_COVERAGE_DIR + '/' + randomUUID() + '.json', JSON.stringify(globalThis.__coverage__));
});
