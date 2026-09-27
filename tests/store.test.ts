import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Store } from '../src/store.ts';
import { tempDir } from './helpers.ts';

test('a new database gets every table at the latest schema version', () => {
  const s = new Store(path.join(tempDir(), 'a.db'));
  const tables = s.all<{ name: string }>("select name from sqlite_master where type = 'table'").map((r) => r.name);
  for (const t of ['settings', 'target_lists', 'targets', 'signals', 'positions', 'trades', 'bank', 'sweeps', 'events', 'meta']) {
    assert.ok(tables.includes(t), `missing table ${t}`);
  }
  assert.equal(s.schemaVersion, 1);
  s.close();
});

test('reopening the same file keeps the data and does not run the migrations again', () => {
  const file = path.join(tempDir(), 'b.db');
  const a = new Store(file);
  a.run("insert into events (at, level, kind, message) values (1, 'info', 'test', 'hello')");
  a.close();
  const b = new Store(file);
  assert.equal(b.schemaVersion, 1);
  assert.equal(b.get<{ n: number }>('select count(*) as n from events')?.n, 1);
  b.close();
});

test('a failed transaction leaves nothing behind', () => {
  const s = new Store(path.join(tempDir(), 'c.db'));
  assert.throws(() =>
    s.tx(() => {
      s.run("insert into events (at, level, kind, message) values (1, 'info', 'test', 'half')");
      throw new Error('boom');
    }),
  );
  assert.equal(s.get<{ n: number }>('select count(*) as n from events')?.n, 0);
  s.close();
});
