// What every test shares: a throwaway folder and a database of its own, so
// no test ever writes into the running bot's data/.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.ts';

export function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'memepump-test-'));
}

export function tempStore(): Store {
  return new Store(path.join(tempDir(), 'test.db'));
}
