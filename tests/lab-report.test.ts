import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLabReport, isCleared, lastLabReport, labEvents, SEAL_SOURCE, verdict } from '../src/lab/report.ts';
import type { Bar, BarWidth } from '../src/pumpapi.ts';
import { DEFAULTS } from '../src/settings.ts';
import { tempStore } from './helpers.ts';

const NOW = Date.UTC(2026, 9, 1, 12);
const GOOD = 'BvApEL9H3nnn2mezyUQQsSxvnwwBpkVFF3Yh61MZSruZ';
const BAD = '4y2T1ghykCTq4EddoXjptZamk4qAsqcZw6eKxS8jdvE1';
const S = { ...DEFAULTS, LAB_MIN_TRADES: 3, PAPER_IMPACT_PCT: 0 };

// A coin that runs to 3x after the signal (GOOD's) or dies (BAD's): one bar a
// second for half an hour.
function path(kind: 'up' | 'down', t0: number): Bar[] {
  const out: Bar[] = [];
  for (let i = -30; i <= 1800; i++) {
    const x = i <= 0 ? 1 : kind === 'up' ? Math.min(3, 1 + i / 100) : Math.max(0.1, 1 - i / 200);
    out.push({ t: t0 + i * 1000, o: x, h: x, l: x, c: x, volumeUsd: 50, trades: 2 });
  }
  return out;
}

function setup() {
  const store = tempStore();
  store.run("insert into target_lists (id, created_at, source, active) values (1, 1, 'board', 1)");
  store.run("insert into targets (list_id, sol_address, username) values (1, ?, 'good'), (1, ?, 'bad')", GOOD, BAD);
  const coins = new Map<string, Bar[]>();
  let n = 0;
  const add = (who: string, kind: 'up' | 'down', hoursAgo: number, usd = 200) => {
    const mint = `Mint${String(++n).padStart(4, '0')}pumpXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX`.slice(0, 44);
    const at = NOW - hoursAgo * 3_600_000;
    coins.set(mint, path(kind, at));
    store.run(
      "insert into signals (received_at, trade_at, chain, target_sol, trader, mint, amount_usd, program, tx, decision, fee_rate) values (?, ?, 'solana', ?, ?, ?, ?, 'pump', ?, 'skip', 0.0125)",
      at + 1700,
      at,
      who,
      who,
      mint,
      usd,
      `tx${n}`,
    );
    return mint;
  };
  let calls = 0;
  const api = {
    getCandles: async (_chain: string, mint: string, o: { res: BarWidth; to?: number; count?: number }) => {
      calls++;
      const bars = (coins.get(mint) ?? []).filter((b) => b.t <= (o.to ?? Infinity));
      return { bars: bars.slice(-(o.count ?? 1000)), hasOlder: bars.length > (o.count ?? 1000) };
    },
  };
  return { store, add, api, calls: () => calls };
}

test('only the signals the engine would have looked at are replayed, and only once they are half an hour old', () => {
  const { store, add } = setup();
  add(GOOD, 'up', 5);
  add(GOOD, 'up', 5, 20); // below the $50 minimum
  add(GOOD, 'up', 0.2); // too recent to replay
  add(GOOD, 'up', 24 * 4); // older than the 3 days
  assert.equal(labEvents(store, S, NOW).length, 1);
});

test('only the latest buys of each wallet are replayed, up to the cap', () => {
  const { store, add } = setup();
  for (let h = 1; h <= 6; h++) add(GOOD, 'up', h);
  add(BAD, 'down', 2);
  const ev = labEvents(store, { ...S, LAB_MAX_PER_SOURCE: 4 }, NOW);
  assert.equal(ev.filter((e) => e.source === GOOD).length, 4);
  assert.ok(ev.filter((e) => e.source === GOOD).every((e) => e.at >= NOW - 4 * 3_600_000), 'the four most recent');
  assert.equal(ev.filter((e) => e.source === BAD).length, 1);
});

test('a wallet whose buys run is cleared, one whose buys die is not, and the reasons say why', async () => {
  const { store, add, api } = setup();
  for (let h = 1; h <= 4; h++) {
    add(GOOD, 'up', h);
    add(BAD, 'down', h + 0.5);
  }
  const r = await buildLabReport({ store, api, settings: S, now: NOW });
  assert.equal(r.replayed, 8);
  const good = r.sources.find((x) => x.key === GOOD)!;
  const bad = r.sources.find((x) => x.key === BAD)!;
  assert.equal(good.cleared, true, good.why);
  assert.ok(good.summary.evPct > 50);
  assert.equal(bad.cleared, false);
  assert.match(bad.why, /perde em média/);
  assert.equal(isCleared(lastLabReport(store), GOOD), true);
  assert.equal(isCleared(lastLabReport(store), BAD), false);
  assert.equal(isCleared(null, GOOD), false, 'no report, nothing cleared');
});

test('bars are fetched once: a second report reads them from the database', async () => {
  const { store, add, api, calls } = setup();
  for (let h = 1; h <= 3; h++) add(GOOD, 'up', h);
  await buildLabReport({ store, api, settings: S, now: NOW });
  const first = calls();
  assert.ok(first >= 3);
  await buildLabReport({ store, api, settings: S, now: NOW + 60_000 });
  assert.equal(calls(), first);
});

test('a coin pump.fun fails to serve is skipped and retried later; it never sinks the report', async () => {
  const { store, add, api } = setup();
  for (let h = 1; h <= 3; h++) add(GOOD, 'up', h);
  const broken = add(BAD, 'down', 2);
  const flaky = {
    getCandles: async (chain: string, mint: string, o: { res: BarWidth; to?: number; count?: number }) => {
      if (mint === broken) throw new Error('pump.fun respondeu 503');
      return api.getCandles(chain, mint, o);
    },
  };
  const r = await buildLabReport({ store, api: flaky, settings: S, now: NOW });
  assert.equal(r.replayed, 3);
  assert.equal(r.unreplayable, 1);
  // Next run, pump.fun answers: the coin is fetched and judged.
  const again = await buildLabReport({ store, api, settings: S, now: NOW + 60_000 });
  assert.equal(again.replayed, 4);
  assert.equal(again.unreplayable, 0);
});

test('when pump.fun serves nothing at all, the run fails instead of writing an empty verdict', async () => {
  const { store, add } = setup();
  add(GOOD, 'up', 2);
  await assert.rejects(() => buildLabReport({ store, api: { getCandles: async () => { throw new Error('503'); } }, settings: S, now: NOW }), /nenhum dos 1 sinais/);
  assert.equal(lastLabReport(store), null);
});

test('a coin that got the green seal is replayed as the seal source', async () => {
  const { store, api } = setup();
  const at = NOW - 2 * 3_600_000;
  store.run("insert into verified_coins (mint, chain, first_seen_at, origin) values ('SealMint1111111111111111111111111111111pump', 'solana', ?, 'fresh')", at);
  const report = await buildLabReport({ store, api: { getCandles: async () => ({ bars: path('up', at), hasOlder: false }) }, settings: { ...S, LAB_MIN_TRADES: 1 }, now: NOW });
  assert.equal(report.sources[0]?.key, SEAL_SOURCE);
  assert.equal(report.sources[0]?.cleared, true);
});

test('few trades prove little, and a positive average that shrinks the bank is not a pass', () => {
  assert.match(verdict({ n: 5, evPct: 30, medianPct: 10, winPct: 80, logGrowthPct: 5 }, 20).why, /só 5 sinais/);
  assert.equal(verdict({ n: 40, evPct: 3, medianPct: -10, winPct: 30, logGrowthPct: -1 }, 20).cleared, false);
});
