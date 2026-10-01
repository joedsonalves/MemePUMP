import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Executor } from '../src/executor.ts';
import { Market } from '../src/market.ts';
import { Settings } from '../src/settings.ts';
import type { BotBrowser } from '../src/browser/chrome.ts';
import type { PositionRow } from '../src/positions.ts';
import type { Trade } from '../src/feed/trade.ts';
import { tempStore } from './helpers.ts';

// Paper without the browser: the simulation must never depend on Chrome.
function setup() {
  const settings = new Settings(tempStore());
  settings.patch({ PAPER_USES_BROWSER: false, PAPER_IMPACT_PCT: 1, PAPER_ENTRY_DELAY_SEC: 0, PAPER_EXIT_DELAY_SEC: 0 });
  const market = new Market();
  const noBrowser = { info: { loggedIn: false }, ensure: async () => { throw new Error('no chrome in tests'); } } as unknown as BotBrowser;
  return { settings, market, exec: new Executor(noBrowser, settings, market, () => {}, { paperTickMs: 200 }) };
}

function tick(market: Market, mint: string, priceUsd: number) {
  const t: Trade = { chain: 'solana', tx: 't', at: Date.now(), trader: 'x', side: 'buy', mint, amountUsd: 1, priceUsd, tokens: 1, marketCapUsd: 0, feeUsd: 0, program: 'pump', symbol: '', name: '' };
  market.onTrade(t);
}

test('a paper buy takes the whole balance at the next feed price, plus impact and the target\'s fee rate', async () => {
  const { market, exec } = setup();
  const p = exec.buy({ mint: 'M', chain: 'solana', symbol: 'S', targetSol: 'T', signalPriceUsd: 0.000004, feeRate: 0.0125, stakeUsd: 100, balanceUsd: 100 });
  // The trade that arrives after the would-be click is the one that prices it.
  setTimeout(() => tick(market, 'M', 0.000005), 20);
  const r = await p;
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.costUsd, 100);
  assert.equal(r.source, 'paper');
  assert.ok(Math.abs(r.priceUsd - 0.00000505) < 1e-15, 'one percent of impact on the way in');
  assert.ok(Math.abs(r.feeUsd - 1.25) < 1e-9);
  assert.ok(Math.abs(r.tokens - (100 - 1.25) / 0.00000505) < 1e-3);
  assert.match(r.note, /navegador desligado/);
});

test('a paper buy puts in the stake, not the bank, and waits the live delay before it meets a price', async () => {
  const { settings, market, exec } = setup();
  settings.patch({ PAPER_ENTRY_DELAY_SEC: 0.3 });
  const t0 = Date.now();
  // A trade during the delay is not the one I would have met.
  setTimeout(() => tick(market, 'D', 0.000001), 50);
  setTimeout(() => tick(market, 'D', 0.000002), 400);
  const r = await exec.buy({ mint: 'D', chain: 'solana', symbol: 'S', targetSol: 'T', signalPriceUsd: 0.000001, feeRate: 0, stakeUsd: 25, balanceUsd: 100 });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.costUsd, 25);
  assert.ok(Date.now() - t0 >= 300);
  assert.ok(Math.abs(r.priceUsd - 0.00000202) < 1e-15, 'the trade after the delay, plus impact');
});

test('with no trade in time the paper buy falls back to the signal price and says so', async () => {
  const { exec } = setup();
  const r = await exec.buy({ mint: 'Q', chain: 'solana', symbol: 'S', targetSol: 'T', signalPriceUsd: 0.00001, feeRate: 0, stakeUsd: 50, balanceUsd: 50 });
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.ok(Math.abs(r.priceUsd - 0.0000101) < 1e-15);
    assert.match(r.note, /preço do sinal/);
  }
});

test('an empty paper bank is a refusal, not a zero-sized position', async () => {
  const { exec } = setup();
  const r = await exec.buy({ mint: 'M', chain: 'solana', symbol: 'S', targetSol: 'T', signalPriceUsd: 1, feeRate: 0, stakeUsd: 0, balanceUsd: 0 });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.reason, 'saldo de papel zerado');
});

test('a paper sell meets the next trade, minus impact and the fee', async () => {
  const { market, exec } = setup();
  const pos = { id: 1, mode: 'paper', mint: 'M', tokens: 1_000_000, fee_rate: 0.01, last_price_usd: 0.00011, target_sol: 'T' } as unknown as PositionRow;
  const p = exec.sell(pos);
  setTimeout(() => tick(market, 'M', 0.00012), 20);
  const r = await p;
  assert.equal(r.ok, true);
  if (r.ok) assert.ok(Math.abs(r.proceedsUsd - 1_000_000 * 0.00012 * 0.99 * 0.99) < 1e-9);
});

test('a live buy without a browser fails with the reason instead of pretending', async () => {
  const { settings, exec } = setup();
  settings.setMode('live', true);
  const r = await exec.buy({ mint: 'M', chain: 'solana', symbol: 'S', targetSol: 'T', signalPriceUsd: 1, feeRate: 0, stakeUsd: 100, balanceUsd: 100 });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /Chrome do bot indisponível/);
});
