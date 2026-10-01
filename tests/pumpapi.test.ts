import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyActivity, parseBoard, parseCoin, parseTopTokens, PumpApi, type ActivityRow } from '../src/pumpapi.ts';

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

test('closed positions are paged newest first and cut at the start of the window', async () => {
  const since = Date.UTC(2026, 8, 27, 11);
  const pos = (h: number) => ({ coinMint: `M${h}`, chainId: 1399811149, isExited: true, amountBoughtUsd: 100, realizedPnlUsd: 5, pnlUsd: 5, pnlPercentage: 5, hasTransfers: false, updatedAt: new Date(Date.UTC(2026, 8, 28, 0) - h * 3600_000).toISOString() });
  const pages = [Array.from({ length: 100 }, (_, i) => pos(i * 0.1)), Array.from({ length: 100 }, (_, i) => pos(10 + i * 0.1))];
  const urls: string[] = [];
  const api = new PumpApi({ fetchImpl: async (u) => { urls.push(u); const page = Number(new URL(u).searchParams.get('page')); return json({ positions: pages[page] ?? [] }); }, minIntervalMs: 0 });
  const got = await api.getClosedSince('BvApEL9H3nnn2mezyUQQsSxvnwwBpkVFF3Yh61MZSruZ', since);
  assert.equal(urls.length, 2, 'the second page was needed, a third was not');
  assert.ok(got.every((p) => Date.parse(p.updatedAt) >= since));
  assert.equal(got.length, 100 + 31, 'everything from midnight back to 11:00 the day before');
});

test('the created-coins count is the total, not the page', async () => {
  const api = new PumpApi({ fetchImpl: async () => json({ limit: 1, offset: 0, count: 12482, coins: [{ created_timestamp: 1790160877000 }] }), minIntervalMs: 0 });
  assert.deepEqual(await api.getCreatedCoins('GeUnv1jmtviRbR7Gu1JnXSGkUMUgFVBHuEVQVpTaUX1W'), { count: 12482, newestAt: 1790160877000 });
});

test('the seal list keeps mints only, in order, with EVM lowercased and no repeats', () => {
  assert.deepEqual(
    parseTopTokens([
      'So11111111111111111111111111111111111111112',
      '0xcb585250f852C6c6bf90434AB21A00f02833a4af',
      42,
      'not a mint',
      '0xcb585250f852c6c6bf90434ab21a00f02833a4af',
      'C1mBfBoDkwWfd6uTFZp62ARHLjeVp3bDpCDMfMZtPngE',
    ]),
    ['So11111111111111111111111111111111111111112', '0xcb585250f852c6c6bf90434ab21a00f02833a4af', 'C1mBfBoDkwWfd6uTFZp62ARHLjeVp3bDpCDMfMZtPngE'],
  );
});

test('a coin from the registry: the chain as trades say it, and the price from market cap over supply', () => {
  // Coinlator at 22:30 on 2026-09-28, trimmed.
  const c = parseCoin({ mint: '7dbey6My9ksrNqcRbfwEkMBT98L1PYqke3FhQcv9pump', name: 'Coinlator', symbol: 'Coinlator', created_timestamp: 1790633008000, program: 'pump', base_decimals: 6, chain_id: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', total_supply_str: '1000000000000000', circulating_supply_str: '1000000000000000', usd_market_cap: 4067.306397909376, canonical_pool_liquidity_usd: 6150.42, is_banned: false })!;
  assert.equal(c.chain, 'solana');
  assert.equal(c.program, 'pump');
  assert.equal(c.createdAt, 1790633008000);
  assert.ok(Math.abs((c.priceUsd ?? 0) - 4.067306397909376e-6) < 1e-15);
  assert.equal(c.liquidityUsd, 6150.42);
  const evm = parseCoin({ mint: '0xcb585250f852C6c6bf90434AB21A00f02833a4af', symbol: 'XRP', chain_id: 'eip155:8453', usd_market_cap: 1 })!;
  assert.equal(evm.mint, '0xcb585250f852c6c6bf90434ab21a00f02833a4af');
  assert.equal(evm.chain, 'eip155:8453');
  assert.equal(evm.priceUsd, null, 'no supply, no price');
  assert.equal(parseCoin({ mint: 'nope' }), null);
});

test('candles come back as numbers, oldest first, and a bar without a price is dropped', async () => {
  let url = '';
  const api = new PumpApi({
    fetchImpl: async (u) => {
      url = u;
      return json({
        candles: [
          { openTimeMs: 1790633299000, open: '0.0000645', high: '0.0000666', low: '0.0000643', close: '0.0000658', volumeUsd: '601.2', trades: 16, final: true },
          { openTimeMs: 1790633298000, open: '0.0000665', high: '0.0000684', low: '0.0000646', close: '0.0000648', volumeUsd: '742.3', trades: 14, final: true },
          { openTimeMs: 1790633300000, open: null, high: '1', low: '0', close: '0', volumeUsd: '0', trades: 0 },
        ],
        hasOlder: true,
      });
    },
    minIntervalMs: 0,
  });
  const r = await api.getCandles('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', '7dbey6My9ksrNqcRbfwEkMBT98L1PYqke3FhQcv9pump', { res: '1s', to: 1790633300000, count: 3 });
  assert.match(url, /\/candles\/solana%3A5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp\/7dbey6.*res=1s&count=3&to=1790633300000/);
  assert.equal(r.hasOlder, true);
  assert.deepEqual(r.bars.map((b) => b.t), [1790633298000, 1790633299000]);
  assert.equal(r.bars[1]!.c, 0.0000658);
  assert.equal(r.bars[0]!.trades, 14);
});

test('a coin the registry does not know is null, not an error', async () => {
  const api = new PumpApi({ fetchImpl: async () => json({ statusCode: 404 }, 404), minIntervalMs: 0 });
  assert.equal(await api.getCoin('C1mBfBoDkwWfd6uTFZp62ARHLjeVp3bDpCDMfMZtPngE'), null);
  const broken = new PumpApi({ fetchImpl: async () => json({}, 500), minIntervalMs: 0 });
  await assert.rejects(() => broken.getCoin('C1mBfBoDkwWfd6uTFZp62ARHLjeVp3bDpCDMfMZtPngE'), /500/);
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
