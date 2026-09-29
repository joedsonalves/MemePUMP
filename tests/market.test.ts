import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Market } from '../src/market.ts';
import type { Trade } from '../src/feed/trade.ts';

function trade(over: Partial<Trade> = {}): Trade {
  return { chain: 'solana', tx: 'x', at: 1000, trader: 'someone', side: 'buy', mint: 'M', amountUsd: 10, priceUsd: 1, tokens: 10, marketCapUsd: 0, feeUsd: 0, program: 'pump', symbol: '', name: '', ...over };
}

test('the last price follows the newest block, even when the feed answers out of order', () => {
  const m = new Market(() => 5000);
  m.watch('M');
  m.onTrade(trade({ at: 2000, priceUsd: 2 }));
  m.onTrade(trade({ at: 1000, priceUsd: 1 }));
  assert.equal(m.lastTick('M')?.priceUsd, 2);
});

test('the next tick is the first trade seen after the moment asked for', async () => {
  let clock = 10_000;
  const m = new Market(() => clock);
  m.watch('M');
  const p = m.nextTick('M', 10_000, 1000);
  clock = 10_050;
  m.onTrade(trade({ at: 10, priceUsd: 3 }));
  assert.equal((await p)?.priceUsd, 3);
});

test('a fill that never came is not seen, even after the wait ended', async () => {
  const m = new Market();
  const w = m.waitFill('M', 'buy', 0, 10);
  assert.equal(await w.promise, null);
  assert.equal(w.seen(), false);
});

test('the fee rate is the latest one a trade stated, and goes with the last unwatch', () => {
  const m = new Market();
  m.watch('M');
  m.onTrade(trade({ amountUsd: 100, feeUsd: 1.25 }));
  m.onTrade(trade({ amountUsd: 50, feeUsd: 0 }));
  assert.equal(m.feeRate('M'), 0.0125, 'a trade without a fee does not erase the one I know');
  m.unwatch('M');
  assert.equal(m.feeRate('M'), undefined);
});

test('no trade in time means no tick, not a made-up price', async () => {
  const m = new Market();
  assert.equal(await m.nextTick('M', Date.now(), 20), undefined);
});

test('my own fill is claimed by the order waiting for it', async () => {
  const m = new Market();
  const w = m.waitFill('M', 'buy', 1000, 1000);
  assert.equal(m.onOwnTrade(trade({ side: 'sell' })), false, 'a sell does not answer a buy');
  assert.equal(m.onOwnTrade(trade({ at: 1500 })), true);
  assert.equal((await w.promise)?.at, 1500);
  assert.equal(w.seen(), true);
});

test('a fill nobody waits for is reported for reconciliation', () => {
  const m = new Market();
  assert.equal(m.onOwnTrade(trade()), false);
});

test('an order that gives up resolves to null and stops listening', async () => {
  const m = new Market();
  const w = m.waitFill('M', 'buy', 0, 10_000);
  w.cancel();
  assert.equal(await w.promise, null);
  assert.equal(w.seen(), false, 'giving up is not a fill');
  assert.equal(m.onOwnTrade(trade()), false);
});

test('unwatching the last interest forgets the price', () => {
  const m = new Market();
  m.watch('M');
  m.watch('M');
  m.onTrade(trade());
  m.unwatch('M');
  assert.equal(m.isWatched('M'), true);
  m.unwatch('M');
  assert.equal(m.isWatched('M'), false);
  assert.equal(m.lastTick('M'), undefined);
});
