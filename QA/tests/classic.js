import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';

// Classic browser scripts share both window properties and lexical const bindings.
export function classic(files, globals = {}) {
  const context = vm.createContext({ console, crypto: webcrypto, structuredClone, TextEncoder, URL,
    setTimeout, clearTimeout, setInterval, clearInterval, ...globals });
  context.window = context;
  for (const file of files) {
    const filename = 'js/' + file + '.js';
    vm.runInContext(readFileSync(filename, 'utf8'), context, { filename });
  }
  return new Proxy(context, {
    get(target, key) {
      if (key in target || typeof key !== 'string') return target[key];
      return vm.runInContext(key, context);
    }
  });
}

export function trainer(extra = [], globals = {}) {
  return classic(['shared/shared', 'shared/fsrs', 'shared/nl-markup', 'shared/catalog', 'shared/learning',
    'core/utils', 'core/state', 'core/settings', 'core/speech', 'core/phrases', 'core/reviews',
    'modes/irregular', 'modes/irregular-context', 'modes/vocabulary', 'modes/context', ...extra], globals);
}
