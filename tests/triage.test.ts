import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildInstruction, parseTriageOutput, runTriage, summarizeActivity, TriageError, type WalletEvidence } from '../src/triage.ts';
import type { ActivityRow } from '../src/pumpapi.ts';

const A = 'BvApEL9H3nnn2mezyUQQsSxvnwwBpkVFF3Yh61MZSruZ';
const B = '4y2T1ghykCTq4EddoXjptZamk4qAsqcZw6eKxS8jdvE1';
const FAKE = 'So1ana1nventedWa11etThatWasNeverOnTheBoard11';

const envelope = (structured: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify(structured), structured_output: structured, total_cost_usd: 0.42, ...extra });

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

test('the result string is used when structured_output is missing', () => {
  const raw = JSON.stringify({ is_error: false, result: JSON.stringify({ selected: [{ address: A, reason: 'r' }] }) });
  assert.equal(parseTriageOutput(raw, new Set([A]), 5).selected.length, 1);
});

test('an error envelope, garbage, or an empty pick is an error with a message', () => {
  assert.throws(() => parseTriageOutput(envelope({}, { is_error: true, subtype: 'error_max_turns' }), new Set([A]), 5), TriageError);
  assert.throws(() => parseTriageOutput('not json', new Set([A]), 5), TriageError);
  assert.throws(() => parseTriageOutput(envelope({ selected: [{ address: FAKE, reason: 'x' }] }), new Set([A]), 5), /nenhuma carteira/);
});

test('the evidence goes on stdin and the model, effort and schema on the command line', async () => {
  let seenArgs: string[] = [];
  let seenStdin = '';
  const evidence = [{ address: A } as WalletEvidence];
  const r = await runTriage({
    evidence,
    keep: 20,
    model: 'claude-opus-5-5',
    effort: 'max',
    minBuyUsd: 50,
    takeProfitPct: 10,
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
  assert.ok(seenArgs.includes('--json-schema'));
  assert.ok(!seenArgs.join(' ').includes(A), 'wallet data never goes on the command line');
  assert.ok(seenStdin.includes(A));
});

test('the instruction carries my numbers', () => {
  const s = buildInstruction(20, 50, 10);
  assert.match(s, /US\$ 50/);
  assert.match(s, /\+10%/);
  assert.match(s, /até 20 endereços/);
});

test('an activity page is summarized into what matters for copying: buys, gifts, recency', () => {
  const now = 1_790_550_000_000;
  const rows: ActivityRow[] = [
    { tx_hash: '1', block_time: now / 1000 - 60, transaction_type: 'BUY', type: 'SWAP', sol_value: 2, token_in: { mint: 'CoinA' }, token_out: { mint: 'So11111111111111111111111111111111111111112' } },
    { tx_hash: '2', block_time: now / 1000 - 600, transaction_type: 'SELL', type: 'SWAP', token_in: { mint: 'So11111111111111111111111111111111111111112' }, token_out: { mint: 'CoinB' } },
    { tx_hash: '3', block_time: now / 1000 - 900, transaction_type: 'RECEIVE', type: 'TRANSFER', token_transferred: { mint: 'Gift' } },
    { tx_hash: '4', block_time: now / 1000 - 1200, transaction_type: 'BUY', type: 'SWAP', chain: 'ethereum', sol_value: 4, token_in: { mint: '0xabc' }, token_out: { mint: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' } },
  ];
  const s = summarizeActivity(rows, now);
  assert.deepEqual({ buys: s.buys, sells: s.sells, receives: s.receives, evm: s.evmTrades, coins: s.distinctCoins }, { buys: 2, sells: 1, receives: 1, evm: 1, coins: 3 });
  assert.equal(s.avgBuySol, 3);
  assert.equal(s.lastTradeMinAgo, 1);
  assert.equal(s.spanMin, 19);
});
