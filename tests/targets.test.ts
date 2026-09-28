import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Store } from '../src/store.ts';
import { resolveEvmAddresses, Targets } from '../src/targets.ts';
import { ApiError, type BoardEntry, type PumpApi } from '../src/pumpapi.ts';
import { tempDir, tempStore } from './helpers.ts';

// Forty made-up but well-formed Solana addresses.
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function wallet(i: number): string {
  let s = '';
  let n = i + 1;
  for (let k = 0; k < 44; k++) {
    s += B58[(n * 7 + k * 13) % 58];
    n = (n * 31 + 17) % 9973;
  }
  return s;
}
function board(n: number, offset = 0): BoardEntry[] {
  return Array.from({ length: n }, (_, i) => ({
    rank: i + 1,
    walletAddress: wallet(i + offset),
    username: `trader${i + offset}`,
    pnlUsd: 1000 * (n - i),
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    positionsCount: 3,
  }));
}

test('the pinned top 40 survives closing the app: a new process sees the same 40', () => {
  const file = path.join(tempDir(), 'pin.db');
  const a = new Store(file);
  new Targets(a).pin(board(40), { source: 'board', period: 'daily', sort: 'combined' });
  a.close();
  const b = new Store(file);
  const again = new Targets(b).list();
  assert.equal(again.length, 40);
  assert.equal(again[0]?.username, 'trader0');
  assert.equal(again[39]?.rank, 40);
  b.close();
});

test('tracking again replaces the active list and keeps the old one as history', () => {
  const t = new Targets(tempStore());
  const first = t.pin(board(40), { source: 'board', period: 'daily', sort: 'combined' });
  const second = t.pin(board(20, 100), { source: 'board', period: 'weekly', sort: 'realized' });
  assert.equal(t.activeList()?.id, second.id);
  assert.equal(t.list().length, 20);
  assert.equal(t.lists().length, 2);
  assert.ok(t.lists().some((l) => l.id === first.id && l.active === 0));
});

test('an EVM address already resolved is carried into the next list', () => {
  const t = new Targets(tempStore());
  t.pin(board(3), { source: 'board' });
  const first = t.list()[0]!;
  t.setEvm(first.id, '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01');
  t.pin(board(3), { source: 'board' });
  const carried = t.list()[0]!;
  assert.notEqual(carried.id, first.id);
  assert.equal(carried.evm_address, '0xabcdef0123456789abcdef0123456789abcdef01');
  assert.equal(t.needingEvm().length, 2);
});

test('removed targets leave the index; paused ones stay so their signals are still recorded', () => {
  const t = new Targets(tempStore());
  t.pin(board(3), { source: 'board' });
  const [a, b] = t.list();
  t.remove(a!.id);
  t.setPaused(b!.id, true);
  const idx = t.index();
  assert.equal(idx.sol.has(a!.sol_address), false);
  assert.equal(idx.sol.get(b!.sol_address)?.paused, 1);
  assert.equal(t.list().length, 2);
});

test('a wallet added by hand joins the active list, and a bad address is refused', () => {
  const t = new Targets(tempStore());
  t.pin(board(2), { source: 'board' });
  t.addManual('BvApEL9H3nnn2mezyUQQsSxvnwwBpkVFF3Yh61MZSruZ', 'midtermdevv');
  assert.equal(t.list().length, 3);
  assert.throws(() => t.addManual('not-a-wallet'));
});

test('EVM resolution stops at a 429 and resumes later where it stopped', async () => {
  const t = new Targets(tempStore());
  t.pin(board(4), { source: 'board' });
  let calls = 0;
  const api = {
    getEvmAddress: async () => {
      calls++;
      if (calls === 3) throw new ApiError('limitado', 429);
      return '0x' + String(calls).repeat(40).slice(0, 40);
    },
  } as unknown as PumpApi;
  const first = await resolveEvmAddresses(t, api);
  assert.equal(first.resolved, 2);
  assert.match(first.stoppedBy ?? '', /limitado/);
  assert.equal(t.needingEvm().length, 2);
  const second = await resolveEvmAddresses(t, api);
  assert.equal(second.resolved, 2);
  assert.equal(t.needingEvm().length, 0);
  assert.equal(t.index().evm.size, 4);
});
