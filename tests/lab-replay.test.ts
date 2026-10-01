import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barAt, replayEntry, summarize, type Costs, type ExitRule } from '../src/lab/replay.ts';
import type { Bar } from '../src/pumpapi.ts';

const T = 1_790_000_000_000;
// One bar per second from a list of closes; high and low hug the close
// unless given.
function bars(closes: (number | [number, number, number])[]): Bar[] {
  return closes.map((x, i) => {
    const [c, h, l] = Array.isArray(x) ? x : [x, x, x];
    return { t: T + i * 1000, o: c, h, l, c, volumeUsd: 100, trades: 3 };
  });
}
const free: Costs = { entryDelaySec: 0, exitDelaySec: 0, impactPct: 0, feeRate: 0 };
const tp10: ExitRule = { stopPct: 25, mode: 'tp', takeProfitPct: 10, trailPct: 0, maxHoldSec: 0 };

test('the bar at a moment is the last one that opened before it', () => {
  const b = bars([1, 2, 3]);
  assert.equal(barAt(b, T - 1), -1);
  assert.equal(barAt(b, T + 1500), 1);
  assert.equal(barAt(b, T + 99_000), 2);
});

test('without costs, +10% sells at the take profit and returns 10%', () => {
  const r = replayEntry(bars([1, 1.05, 1.1, 1.3]), T, tp10, free);
  assert.equal(r?.reason, 'tp');
  assert.ok(Math.abs((r?.ret ?? 0) - 0.1) < 1e-9);
});

test('the exit delay is paid: a stop decided at −25% fills at the price two seconds later', () => {
  const r = replayEntry(bars([1, 0.9, 0.75, 0.7, 0.6]), T, tp10, { ...free, exitDelaySec: 2 });
  assert.equal(r?.reason, 'sl');
  assert.ok(Math.abs((r?.ret ?? 0) - -0.4) < 1e-9, 'decided at 0.75, filled at 0.6');
});

test('inside one bar the low counts before the high: a wick down stops me even if the bar closes up', () => {
  const r = replayEntry(bars([1, [1.2, 1.3, 0.7]]), T, tp10, free);
  assert.equal(r?.reason, 'sl');
});

test('the trailing is the engine\'s: armed at +take profit, it sells a fixed share of the stake under the peak', () => {
  const rule: ExitRule = { stopPct: 20, mode: 'trailing', takeProfitPct: 40, trailPct: 20, maxHoldSec: 0 };
  // +30% does not arm it; a fall back to −10% is not a trailing exit.
  assert.equal(replayEntry(bars([1, 1.3, 0.9, 1.0]), T, rule, free)?.reason, 'horizon');
  // A run to 2.0 arms it; it sells at 1.8 (the peak minus 20% of the stake).
  const r = replayEntry(bars([1, 1.5, 2.0, 1.9, 1.8, 1.0]), T, rule, free);
  assert.equal(r?.reason, 'trail');
  assert.ok(Math.abs((r?.ret ?? 0) - 0.8) < 1e-9);
});

test('fees and impact come off both ends, and the entry waits for its delay', () => {
  // Entry 1 s late at 2.0 (+1% impact), exit at the horizon at 2.0 (−1%), 1.25% fee each way.
  const r = replayEntry(bars([1, 2, 2, 2]), T, { ...tp10, takeProfitPct: 0, stopPct: 0 }, { entryDelaySec: 1, exitDelaySec: 0, impactPct: 1, feeRate: 0.0125 }, 2);
  const expected = (0.99 / 1.01) * (1 - 0.0125) ** 2 - 1;
  assert.ok(Math.abs((r?.ret ?? 0) - expected) < 1e-12);
});

test('no trade within a minute of the entry is no answer, not a made-up fill', () => {
  assert.equal(replayEntry(bars([1, 1]), T + 120_000, tp10, free), null);
});

test('the bank\'s growth, not the average, decides: a +5% average with a −90% trade shrinks an all-in bank', () => {
  const rets = [0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, -0.9, -0.9, -0.3];
  const allIn = summarize(rets, 100);
  const quarter = summarize(rets, 25);
  assert.ok(allIn.evPct > 0, 'the average is positive');
  assert.ok(allIn.logGrowthPct < 0, 'all-in still shrinks the bank');
  assert.ok(quarter.logGrowthPct > 0, 'a quarter per trade grows it');
});
