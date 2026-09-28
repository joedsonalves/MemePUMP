import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyActivity, parseBoard, PumpApi, type ActivityRow } from '../src/pumpapi.ts';

// A fake clock and sleep, so pacing is tested without waiting.
function fakeTime() {
  let t = 1_000_000;
  const slept: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      slept.push(ms);
      t += ms;
    },
    slept,
  };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

test('two calls in a row keep the minimum gap between them', async () => {
  const clock = fakeTime();
  const api = new PumpApi({ fetchImpl: async () => json({ transactions: [] }), minIntervalMs: 800, now: clock.now, sleep: clock.sleep });
  await api.getActivity('hsgMWGcMcRWTtuD1d2bf3QusRvncy6a8UkSJYEjAmTK');
  await api.getActivity('hsgMWGcMcRWTtuD1d2bf3QusRvncy6a8UkSJYEjAmTK');
  assert.deepEqual(clock.slept, [800]);
});

test('a 429 pauses the queue for Retry-After and then succeeds', async () => {
  const clock = fakeTime();
  let n = 0;
  const api = new PumpApi({
    fetchImpl: async () => (++n === 1 ? json({}, 429, { 'retry-after': '3' }) : json({ transactions: [{ tx_hash: 'x' }] })),
    minIntervalMs: 0,
    now: clock.now,
    sleep: clock.sleep,
  });
  const rows = await api.getActivity('hsgMWGcMcRWTtuD1d2bf3QusRvncy6a8UkSJYEjAmTK');
  assert.equal(rows.length, 1);
  assert.deepEqual(clock.slept, [3000]);
  assert.equal(api.throttled, 1);
});

test('a 429 that never ends becomes an error with the pause in it, not an empty answer', async () => {
  const clock = fakeTime();
  const api = new PumpApi({ fetchImpl: async () => json({}, 429, { 'retry-after': '180' }), minIntervalMs: 0, now: clock.now, sleep: clock.sleep });
  await assert.rejects(() => api.getActivity('hsgMWGcMcRWTtuD1d2bf3QusRvncy6a8UkSJYEjAmTK'), /429/);
});

test('the board keeps only real wallets and its numbers', () => {
  const rows = parseBoard([
    { rank: 1, walletAddress: '4y2T1ghykCTq4EddoXjptZamk4qAsqcZw6eKxS8jdvE1', username: 'hdegroot', pnlUsd: 86239.8, realizedPnlUsd: 0, unrealizedPnlUsd: 86239.8, positionsCount: 32 },
    { rank: 2, walletAddress: 'nope', username: 'broken' },
    { rank: 3, walletAddress: 'BvApEL9H3nnn2mezyUQQsSxvnwwBpkVFF3Yh61MZSruZ', username: 'midtermdevv', pnlUsd: '63184.8' },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]?.username, 'hdegroot');
  assert.equal(rows[1]?.pnlUsd, 63184.8);
});

test('the EVM address is the first 0x wallet in the multi-chain breakdown, lowercased', async () => {
  const api = new PumpApi({
    fetchImpl: async () =>
      json({ data: { multi_chain_breakdown: { solana: { wallet_address: 'BvApEL9H3nnn2mezyUQQsSxvnwwBpkVFF3Yh61MZSruZ' }, ethereum: { wallet_address: '0x7324AbCdEf0123456789aBcDeF0123456789AbCd' } } } }),
    minIntervalMs: 0,
  });
  assert.equal(await api.getEvmAddress('BvApEL9H3nnn2mezyUQQsSxvnwwBpkVFF3Yh61MZSruZ'), '0x7324abcdef0123456789abcdef0123456789abcd');
});

// The rows of midtermdevv on 2026-09-27, trimmed: a gift of scoobert and a real zipcoin buy.
const T = 1790545686;
const ROWS: ActivityRow[] = [
  { tx_hash: '8KvY', block_time: T, transaction_type: 'RECEIVE', type: 'TRANSFER', token_transferred: { mint: 'Fk1pV2iKFkudu1TYQxCVRTZUqxSJKqSjo4epre3dpump' } },
  { tx_hash: '0x82', block_time: T - 4339, transaction_type: 'BUY', type: 'SWAP', chain: 'ethereum', token_in: { mint: '0x4e67db19044549ff420860834c91b45bad298722' }, token_out: { mint: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' } },
];

test('the profile check calls a gift a gift and a swap a buy', () => {
  assert.equal(classifyActivity(ROWS, 'Fk1pV2iKFkudu1TYQxCVRTZUqxSJKqSjo4epre3dpump', T * 1000), 'receive');
  assert.equal(classifyActivity(ROWS, '0x4E67DB19044549FF420860834C91B45BAD298722', (T - 4339) * 1000), 'buy');
  assert.equal(classifyActivity(ROWS, '0x4e67db19044549ff420860834c91b45bad298722', T * 1000), 'none', 'a buy four thousand seconds away is not this signal');
});
