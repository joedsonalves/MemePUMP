import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildInstruction, feedStats, parseTriageOutput, ruleVerdict, runTriage, summarizeClosed, TriageError, type WalletEvidence } from '../src/triage.ts';
import type { PortfolioPosition } from '../src/pumpapi.ts';
import { tempStore } from './helpers.ts';

const A = 'BvApEL9H3nnn2mezyUQQsSxvnwwBpkVFF3Yh61MZSruZ';
const B = '4y2T1ghykCTq4EddoXjptZamk4qAsqcZw6eKxS8jdvE1';
const FAKE = 'So1ana1nventedWa11etThatWasNeverOnTheBoard11';
const NOW = Date.UTC(2026, 8, 28, 11, 0, 0);

const envelope = (structured: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify(structured), structured_output: structured, total_cost_usd: 0.42, ...extra });

function closed(minutesAgo: number, realized: number, bought = 100, transfers = false): PortfolioPosition {
  return { coinMint: `M${minutesAgo}`, chainId: 1399811149, isExited: true, amountBoughtUsd: bought, realizedPnlUsd: realized, pnlUsd: realized, pnlPercentage: realized, hasTransfers: transfers, updatedAt: new Date(NOW - minutesAgo * 60_000).toISOString() };
}

function evidence(over: Partial<WalletEvidence> = {}): WalletEvidence {
  return {
    address: A,
    username: 'x',
    rank: 1,
    board: { pnlUsd: 1000, realizedPnlUsd: 800, unrealizedPnlUsd: 200, positionsCount: 5 },
    last24h: summarizeClosed([closed(30, 10)], NOW),
    created: { coins: 0, newestDaysAgo: null },
    feed: { buys: 0, buysAboveMin: 0, launchBuys: 0, medianCoinAgeSec: null, lastBuyMinAgo: null },
    missing: [],
    ...over,
  };
}

test('wins, losses, streaks and median size come from the closed positions, in time order', () => {
  // Oldest first: W W L W W W — best streak 3, current streak 3.
  const s = summarizeClosed([closed(60, 5), closed(50, 8), closed(40, -3), closed(30, 1), closed(20, 2, 300), closed(10, 4, 50, true)], NOW);
  assert.deepEqual({ closed: s.closed, wins: s.wins, losses: s.losses, best: s.bestStreak, current: s.currentStreak, transfers: s.withTransfers, last: s.lastCloseMinAgo }, { closed: 6, wins: 5, losses: 1, best: 3, current: 3, transfers: 1, last: 10 });
  assert.equal(s.realizedUsd, 17);
  assert.equal(s.medianBuyUsd, 100);
  assert.ok(Math.abs((s.winRatePct ?? 0) - 83.33) < 0.01);
});

test('a break-even close is not a win, and an empty day has no win rate rather than 0%', () => {
  const s = summarizeClosed([closed(20, 0), closed(10, 5)], NOW);
  assert.deepEqual([s.wins, s.losses, s.currentStreak], [1, 1, 1]);
  assert.equal(summarizeClosed([], NOW).winRatePct, null);
});

test('Gladey is dropped by rule however good its numbers are: 45 wins, 2 losses, 17 in a row', () => {
  const gladey = evidence({ username: 'Gladey', created: { coins: 12482, newestDaysAgo: 5 }, last24h: { ...evidence().last24h, closed: 47, wins: 45, losses: 2, winRatePct: 95.7, bestStreak: 17, currentStreak: 13 } });
  assert.equal(ruleVerdict(gladey, 20), 'lançador: criou 12482 moedas');
  assert.equal(ruleVerdict(evidence({ created: { coins: 19, newestDaysAgo: 200 } }), 20), null, 'below the limit');
  assert.equal(ruleVerdict(gladey, 0), null, '0 turns the rule off');
});

test('a launch buy caught by my feed drops the wallet even when its created-coins count hides it', () => {
  const decoy = evidence({ created: { coins: 0, newestDaysAgo: null }, feed: { buys: 4, buysAboveMin: 4, launchBuys: 4, medianCoinAgeSec: 0, lastBuyMinAgo: 3 } });
  assert.equal(ruleVerdict(decoy, 20), 'comprou no lançamento de moedas (4x no meu feed)');
});

test('the feed stats count launch buys and the coin age at the buy', () => {
  const store = tempStore();
  const add = (tx: string, at: number, born: number | null, usd: number) =>
    store.run("insert into signals (received_at, trade_at, chain, target_sol, trader, mint, tx, decision, amount_usd, coin_created_at) values (?, ?, 'solana', ?, ?, 'M', ?, 'skip', ?, ?)", at, at, A, A, tx, usd, born);
  add('t1', NOW - 60_000, NOW - 60_000, 361); // launch second
  add('t2', NOW - 50_000, NOW - 96_000, 120); // 46 s after birth
  add('t3', NOW - 40_000, NOW - 100_000, 20); // 60 s, below the minimum
  add('t4', NOW - 30_000, null, 80); // birth unknown
  const f = feedStats(store, A, 50, NOW - 86_400_000, NOW);
  assert.deepEqual(f, { buys: 4, buysAboveMin: 3, launchBuys: 1, medianCoinAgeSec: 46, lastBuyMinAgo: 1 });
});

test('the instruction carries my numbers, my latency and the exit mode', () => {
  const tp = buildInstruction(20, { minBuyUsd: 50, takeProfitPct: 10, stopLossPct: 25, exitMode: 'tp', trailPct: 10 });
  assert.match(tp, /US\$ 50/);
  assert.match(tp, /4 a 5 segundos/);
  assert.match(tp, /take profit de \+10%/);
  assert.match(tp, /−25%/);
  assert.match(tp, /até 20 endereços/);
  assert.match(tp, /teto, não uma cota/, 'the model is told never to pad the list');
  const tr = buildInstruction(20, { minBuyUsd: 50, takeProfitPct: 10, stopLossPct: 25, exitMode: 'trailing', trailPct: 10 });
  assert.match(tr, /trailing em \+10%.*10% do aporte/);
});

test('an address the model invented is dropped, and duplicates count once', () => {
  const out = parseTriageOutput(
    envelope({ selected: [{ address: FAKE, reason: 'x' }, { address: A, score: 91, reason: 'compra toda hora' }, { address: A, reason: 'de novo' }, { address: B, reason: 'ok' }] }),
    new Set([A, B]),
    20,
  );
  assert.deepEqual(out.selected.map((s) => s.address), [A, B]);
  assert.equal(out.selected[0]?.score, 91);
  assert.equal(out.costUsd, 0.42);
});

test('never more than K, in the order the model ranked them', () => {
  const out = parseTriageOutput(envelope({ selected: [{ address: B, reason: '1' }, { address: A, reason: '2' }] }), new Set([A, B]), 1);
  assert.deepEqual(out.selected.map((s) => s.address), [B]);
});

test('an error envelope, garbage, or an empty pick is an error with a message', () => {
  assert.throws(() => parseTriageOutput(envelope({}, { is_error: true, subtype: 'error_max_turns' }), new Set([A]), 5), TriageError);
  assert.throws(() => parseTriageOutput('not json', new Set([A]), 5), TriageError);
  assert.throws(() => parseTriageOutput(envelope({ selected: [{ address: FAKE, reason: 'x' }] }), new Set([A]), 5), /nenhuma carteira/);
});

test('the evidence goes on stdin and the model, effort and schema on the command line', async () => {
  let seenArgs: string[] = [];
  let seenStdin = '';
  const r = await runTriage({
    evidence: [evidence()],
    keep: 20,
    model: 'claude-opus-5-5',
    effort: 'max',
    exit: { minBuyUsd: 50, takeProfitPct: 10, stopLossPct: 25, exitMode: 'tp', trailPct: 10 },
    cwd: '.',
    runner: async (args, stdin) => {
      seenArgs = args;
      seenStdin = stdin;
      return envelope({ selected: [{ address: A, reason: 'r' }] });
    },
  });
  assert.equal(r.model, 'claude-opus-5-5');
  assert.deepEqual(seenArgs.slice(seenArgs.indexOf('--model'), seenArgs.indexOf('--model') + 4), ['--model', 'claude-opus-5-5', '--effort', 'max']);
  assert.equal(seenArgs[seenArgs.indexOf('--tools') + 1], '', 'no tools for the model');
  assert.ok(!seenArgs.join(' ').includes(A), 'wallet data never goes on the command line');
  assert.ok(seenStdin.includes(A) && seenStdin.includes('last24h'));
});
