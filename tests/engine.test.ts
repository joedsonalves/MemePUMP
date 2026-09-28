import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bank } from '../src/bank.ts';
import { Engine } from '../src/engine.ts';
import { Executor } from '../src/executor.ts';
import { Logger } from '../src/log.ts';
import { Market } from '../src/market.ts';
import { Positions } from '../src/positions.ts';
import { Settings } from '../src/settings.ts';
import { Targets } from '../src/targets.ts';
import { recentSignals } from '../src/signals.ts';
import type { BotBrowser } from '../src/browser/chrome.ts';
import type { NatsConfigSource } from '../src/feed/pumpfun-page.ts';
import type { PumpApi } from '../src/pumpapi.ts';
import { tempStore } from './helpers.ts';

const A = 'BvApEL9H3nnn2mezyUQQsSxvnwwBpkVFF3Yh61MZSruZ';
const B = '4y2T1ghykCTq4EddoXjptZamk4qAsqcZw6eKxS8jdvE1';
const STRANGER = 'DmaL2sHsbyNX3JcMhBrHJnVUocWHzWpErdeEH1YWsYS6';
const MINT = 'Fk1pV2iKFkudu1TYQxCVRTZUqxSJKqSjo4epre3dpump';

let txn = 0;
// A `processed` message exactly as the wire carries it: JSON inside a JSON string.
function wire(user: string, side: 'buy' | 'sell', amountUsd: number, priceUsd: number, mint = MINT): [string, string] {
  const payload = {
    tx: `tx${++txn}`,
    timestamp: new Date(Date.now() - 1000).toISOString().replace(/\.\d{3}Z$/, '+00:00'),
    program: 'pump',
    mintAddress: mint,
    userAddress: user,
    type: side,
    amountUsd: String(amountUsd),
    priceUsd: String(priceUsd),
    baseAmount: String(amountUsd / priceUsd),
    marketCapUsd: '5000',
    protocolFeeUsd: String(amountUsd * 0.0095),
    creatorFeeUsd: String(amountUsd * 0.003),
    coinMeta: { symbol: 'scoobert', name: 'scoobert' },
  };
  return [`unifiedTradeEvent.processed.${mint}`, JSON.stringify(JSON.stringify(payload))];
}

async function until(cond: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}

function setup(patch: Record<string, unknown> = {}) {
  const store = tempStore();
  const settings = new Settings(store);
  settings.patch({ PAPER_USES_BROWSER: false, PAPER_IMPACT_PCT: 0, ...patch });
  const log = new Logger(null);
  log.quiet = true;
  log.attachStore(store);
  const market = new Market();
  const browser = { info: { loggedIn: false, address: null }, currentPage: () => null, ensure: async () => { throw new Error('no chrome'); } } as unknown as BotBrowser;
  const executor = new Executor(browser, settings, market, () => {}, { paperTickMs: 300 });
  const targets = new Targets(store);
  targets.pin(
    [A, B].map((w, i) => ({ rank: i + 1, walletAddress: w, username: i ? 'hdegroot' : 'midtermdevv', pnlUsd: 1, realizedPnlUsd: 1, unrealizedPnlUsd: 0, positionsCount: 1 })),
    { source: 'board', period: 'daily', sort: 'combined' },
  );
  const positions = new Positions(store);
  const bank = new Bank(store, settings);
  const engine = new Engine({ store, settings, targets, positions, bank, api: {} as PumpApi, market, executor, browser, configs: {} as NatsConfigSource, log });
  return { store, settings, engine, positions, bank };
}

test('paper, end to end: a target buy is copied, +10% sells it, and the coin is not bought twice that day', async () => {
  const { engine, positions, bank, store } = setup();
  // A stranger's trade is ignored without being parsed into anything.
  engine.ingestSolana(...wire(STRANGER, 'buy', 500, 0.000005));
  assert.equal(recentSignals(store).length, 0);

  // midtermdevv buys $120: the whole $100 paper bank goes in at the next trade.
  engine.ingestSolana(...wire(A, 'buy', 120, 0.000005));
  await until(() => positions.current()?.status === 'opening');
  setTimeout(() => engine.ingestSolana(...wire(STRANGER, 'buy', 3, 0.000005)), 30);
  await until(() => positions.current()?.status === 'open');
  const open = positions.current()!;
  assert.equal(open.cost_usd, 100);
  assert.equal(bank.state().balance_usd, 0, 'MAX: everything is in the coin');

  // +9% does nothing; +10.5% fires the take profit, priced by the next trade.
  engine.ingestSolana(...wire(STRANGER, 'buy', 3, 0.00000545));
  assert.equal(positions.current()?.status, 'open');
  engine.ingestSolana(...wire(STRANGER, 'buy', 3, 0.0000056));
  await until(() => positions.current()?.status === 'closing');
  setTimeout(() => engine.ingestSolana(...wire(STRANGER, 'buy', 3, 0.0000056)), 30);
  await until(() => positions.current() === undefined);
  const closed = positions.get(open.id)!;
  assert.equal(closed.status, 'closed');
  assert.equal(closed.exit_reason, 'tp');
  assert.ok((closed.pnl_usd ?? 0) > 7 && (closed.pnl_usd ?? 0) < 10, `pnl ${closed.pnl_usd}`);
  assert.ok(Math.abs(bank.state().balance_usd - (closed.proceeds_usd ?? 0)) < 1e-9);

  // hdegroot buys the same coin later that day: skipped, with the reason.
  engine.ingestSolana(...wire(B, 'buy', 300, 0.0000057));
  const last = recentSignals(store)[0]!;
  assert.equal(last.decision, 'skip');
  assert.equal(last.reason, 'já operada hoje');
});

test('a target buy below $50 is recorded and skipped; while in a position another coin is skipped too', async () => {
  const { engine, store, positions } = setup();
  engine.ingestSolana(...wire(A, 'buy', 49, 0.000005));
  assert.match(recentSignals(store)[0]!.reason ?? '', /abaixo do mínimo/);
  engine.ingestSolana(...wire(A, 'buy', 80, 0.000005));
  await until(() => !!positions.current());
  engine.ingestSolana(...wire(B, 'buy', 900, 0.001, 'Ax5dAamJPeuaLpFUzs9FdcpoUhHDcxyjPzxCJQidjups'));
  assert.equal(recentSignals(store)[0]!.reason, 'em posição');
});

test('my button sells at once, and a closed position above the ceiling sweeps down to the base', async () => {
  const { engine, positions, bank } = setup({ SWEEP_CEILING_USD: 105, BANK_BASE_USD: 100 });
  engine.ingestSolana(...wire(A, 'buy', 60, 0.000005));
  setTimeout(() => engine.ingestSolana(...wire(STRANGER, 'buy', 3, 0.000005)), 30);
  await until(() => positions.current()?.status === 'open');
  // The price is up 8%: no take profit yet, but I sell by hand.
  engine.ingestSolana(...wire(STRANGER, 'buy', 3, 0.0000054));
  assert.equal(engine.sellNow().ok, true);
  setTimeout(() => engine.ingestSolana(...wire(STRANGER, 'buy', 3, 0.0000054)), 30);
  await until(() => positions.current() === undefined);
  const closed = positions.history(1)[0]!;
  assert.equal(closed.exit_reason, 'manual');
  assert.equal(bank.state().balance_usd, 100, 'the sweep left exactly the base');
  assert.ok(bank.state().phantom_usd > 0);
});

test('trailing, end to end: +12% arms without selling, and a fall of 10% of the stake from the peak sells', async () => {
  const { engine, positions } = setup({ EXIT_MODE: 'trailing', TAKE_PROFIT_PCT: 10, TRAIL_PCT: 10 });
  engine.ingestSolana(...wire(A, 'buy', 120, 0.000005));
  setTimeout(() => engine.ingestSolana(...wire(STRANGER, 'buy', 3, 0.000005)), 30);
  await until(() => positions.current()?.status === 'open');
  const p = positions.current()!;
  const value = (price: number) => (p.tokens ?? 0) * price;
  // +12.6% of value over the $100 cost: armed, not sold.
  engine.ingestSolana(...wire(STRANGER, 'buy', 3, 0.0000057));
  assert.equal(positions.current()?.status, 'open');
  assert.equal(engine.positionView()?.trail?.armed, true);
  // A run to a peak worth ~$197.
  engine.ingestSolana(...wire(STRANGER, 'buy', 3, 0.00001));
  const stopAt = value(0.00001) - 10;
  assert.ok(Math.abs((engine.positionView()?.trail?.stop_value ?? 0) - stopAt) < 1e-6, 'the stop sits $10 under the peak');
  // $1 short of the stop: still open.
  engine.ingestSolana(...wire(STRANGER, 'buy', 3, (stopAt + 1) / (p.tokens ?? 1)));
  assert.equal(positions.current()?.status, 'open');
  // At the stop: the trailing sells.
  engine.ingestSolana(...wire(STRANGER, 'buy', 3, stopAt / (p.tokens ?? 1)));
  await until(() => positions.current()?.status === 'closing');
  setTimeout(() => engine.ingestSolana(...wire(STRANGER, 'buy', 3, stopAt / (p.tokens ?? 1))), 30);
  await until(() => positions.current() === undefined);
  const closed = positions.get(p.id)!;
  assert.equal(closed.exit_reason, 'trail');
  assert.ok((closed.pnl_usd ?? 0) > 80, `a trailing exit near the peak keeps most of the run (pnl ${closed.pnl_usd})`);
  assert.ok((closed.peak_price_usd ?? 0) >= 0.00001, 'the peak was written to the position');
});

test('the 25% stop sells a copy that collapses, which the first morning did not have', async () => {
  const { engine, positions } = setup();
  engine.ingestSolana(...wire(A, 'buy', 120, 0.000005));
  setTimeout(() => engine.ingestSolana(...wire(STRANGER, 'buy', 3, 0.000005)), 30);
  await until(() => positions.current()?.status === 'open');
  engine.ingestSolana(...wire(STRANGER, 'sell', 3, 0.0000038));
  assert.equal(positions.current()?.status, 'open', '−24% holds');
  engine.ingestSolana(...wire(STRANGER, 'sell', 3, 0.0000037));
  await until(() => positions.current()?.status === 'closing');
  setTimeout(() => engine.ingestSolana(...wire(STRANGER, 'sell', 3, 0.0000037)), 30);
  await until(() => positions.current() === undefined);
  assert.equal(positions.history(1)[0]?.exit_reason, 'sl');
});

test('pausing stops entries and records why', () => {
  const { engine, store } = setup();
  engine.setPaused(true);
  engine.ingestSolana(...wire(A, 'buy', 500, 0.000005));
  assert.equal(recentSignals(store)[0]!.reason, 'bot pausado');
});
