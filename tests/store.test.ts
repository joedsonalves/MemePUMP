import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, Store } from '../src/store.ts';
import { tempDir } from './helpers.ts';

test('a new database gets every table at the latest schema version', () => {
  const s = new Store(path.join(tempDir(), 'a.db'));
  const tables = s.all<{ name: string }>("select name from sqlite_master where type = 'table'").map((r) => r.name);
  for (const t of ['settings', 'target_lists', 'targets', 'signals', 'positions', 'trades', 'bank', 'sweeps', 'events', 'meta']) {
    assert.ok(tables.includes(t), `missing table ${t}`);
  }
  assert.equal(s.schemaVersion, MIGRATIONS.length);
  s.close();
});

test('reopening the same file keeps the data and does not run the migrations again', () => {
  const file = path.join(tempDir(), 'b.db');
  const a = new Store(file);
  a.run("insert into events (at, level, kind, message) values (1, 'info', 'test', 'hello')");
  a.close();
  const b = new Store(file);
  assert.equal(b.schemaVersion, MIGRATIONS.length);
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

test('a version 1 database with data, like the running one, moves to the latest version and keeps its rows', () => {
  const file = path.join(tempDir(), 'v1.db');
  const raw = new DatabaseSync(file);
  raw.exec('create table meta (key text primary key, value text not null)');
  raw.exec(MIGRATIONS[0]!);
  raw.exec("insert into meta (key, value) values ('schema_version', '1')");
  raw.exec("insert into signals (received_at, chain, target_sol, trader, mint, tx, decision) values (1, 'solana', 'T', 'T', 'M', 'old-tx', 'copy')");
  raw.close();
  const s = new Store(file);
  assert.equal(s.schemaVersion, MIGRATIONS.length);
  const old = s.get<{ tx: string; creator: string | null }>('select tx, creator from signals');
  assert.equal(old?.tx, 'old-tx');
  assert.equal(old?.creator, null);
  s.run("insert into signals (received_at, chain, target_sol, trader, mint, tx, decision, creator, coin_created_at) values (2, 'solana', 'T', 'T', 'M', 'new-tx', 'skip', 'T', 5)");
  assert.equal(s.get<{ n: number }>('select count(*) as n from signals')?.n, 2);
  s.close();
});

test('positions from before the green seal read as copies, and the seal table starts empty', () => {
  const file = path.join(tempDir(), 'v3.db');
  const raw = new DatabaseSync(file);
  raw.exec('create table meta (key text primary key, value text not null)');
  for (const m of MIGRATIONS.slice(0, 3)) raw.exec(m);
  raw.exec("insert into meta (key, value) values ('schema_version', '3')");
  raw.exec("insert into positions (mode, chain, mint, status, day, opened_at) values ('paper', 'solana', 'M', 'closed', '2026-09-28', 1)");
  raw.close();
  const s = new Store(file);
  assert.equal(s.schemaVersion, MIGRATIONS.length);
  assert.equal(s.get<{ strategy: string }>('select strategy from positions')?.strategy, 'copy');
  assert.equal(s.get<{ n: number }>('select count(*) as n from verified_coins')?.n, 0);
  s.close();
});
