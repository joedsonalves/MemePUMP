import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExit, pnlPct, Positions } from '../src/positions.ts';
import { DEFAULTS } from '../src/settings.ts';
import { tempStore } from './helpers.ts';

const T0 = Date.UTC(2026, 8, 27, 22, 0, 0);
// $100 bought 20M tokens at $0.000005.
const P = { tokens: 20_000_000, cost_usd: 100, opened_at: T0 };

test('+10% of value over cost fires the take profit, not a tick earlier', () => {
  assert.equal(evaluateExit(P, 0.00000549, T0 + 1000, DEFAULTS), null);
  const call = evaluateExit(P, 0.0000055, T0 + 1000, DEFAULTS);
  assert.equal(call?.reason, 'tp');
  assert.ok(Math.abs((call?.pnlPct ?? 0) - 10) < 1e-9);
});

test('with the defaults nothing sells at a loss: the stop and the time limit are off', () => {
  assert.equal(evaluateExit(P, 0.000001, T0 + 10 * 86_400_000, DEFAULTS), null);
});

test('a stop loss, when I turn it on', () => {
  const s = { ...DEFAULTS, STOP_LOSS_PCT: 20 };
  assert.equal(evaluateExit(P, 0.0000041, T0, s), null);
  assert.equal(evaluateExit(P, 0.000004, T0, s)?.reason, 'sl');
});

test('a time stop, when I turn it on', () => {
  const s = { ...DEFAULTS, MAX_HOLD_MIN: 30 };
  assert.equal(evaluateExit(P, 0.000005, T0 + 29 * 60_000, s), null);
  assert.equal(evaluateExit(P, 0.000005, T0 + 30 * 60_000, s)?.reason, 'time');
});

test('a take profit of 0 means no take profit at all', () => {
  assert.equal(evaluateExit(P, 0.001, T0, { ...DEFAULTS, TAKE_PROFIT_PCT: 0 }), null);
});

test('no price or no tokens is never an exit signal', () => {
  assert.equal(evaluateExit(P, 0, T0, DEFAULTS), null);
  assert.equal(evaluateExit({ ...P, tokens: 0 }, 0.01, T0, DEFAULTS), null);
});

test('the lifecycle: opening → open → closing → closed, with the P&L', () => {
  const pos = new Positions(tempStore());
  const p = pos.create({ signal_id: 1, mode: 'paper', chain: 'solana', mint: 'M', symbol: 'S', name: 'N', target_sol: 'T', day: '2026-09-27', opened_at: T0 });
  assert.equal(pos.current()?.status, 'opening');
  pos.fill(p.id, { cost_usd: 100, tokens: 20_000_000, entry_price_usd: 0.000005, fee_rate: 0.0125 }, T0 + 3000);
  assert.equal(pos.current()?.status, 'open');
  assert.ok(Math.abs(pnlPct(pos.current()!, 0.0000055) - 10) < 1e-9);
  assert.equal(pos.markClosing(p.id, 'tp'), true);
  assert.equal(pos.markClosing(p.id, 'manual'), false, 'the second exit finds it already closing');
  const closed = pos.close(p.id, 109.2, T0 + 60_000);
  assert.equal(closed.status, 'closed');
  assert.ok(Math.abs((closed.pnl_usd ?? 0) - 9.2) < 1e-9);
  assert.equal(pos.current(), undefined);
  assert.deepEqual(pos.dayStats('2026-09-27'), { wins: 1, losses: 0, pnlUsd: closed.pnl_usd, trades: 1 });
});

test('a sell that failed puts the position back to open with the reason', () => {
  const pos = new Positions(tempStore());
  const p = pos.create({ signal_id: null, mode: 'live', chain: 'solana', mint: 'M', symbol: '', name: '', target_sol: 'T', day: '2026-09-27', opened_at: T0 });
  pos.fill(p.id, { cost_usd: 100, tokens: 1, entry_price_usd: 100, fee_rate: 0 }, T0);
  pos.markClosing(p.id, 'tp');
  pos.reopen(p.id, 'Transaction failed to send');
  assert.equal(pos.current()?.status, 'open');
  assert.equal(pos.current()?.error, 'Transaction failed to send');
});
