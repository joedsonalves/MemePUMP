import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExit, pnlPct, Positions, trailState } from '../src/positions.ts';
import { DEFAULTS } from '../src/settings.ts';
import { tempStore } from './helpers.ts';

// The rules these tests are about, stated: the defaults move with the evidence.
const RULES = { ...DEFAULTS, EXIT_MODE: 'tp' as const, TAKE_PROFIT_PCT: 10, TRAIL_PCT: 10, STOP_LOSS_PCT: 25, MAX_HOLD_MIN: 0 };
const T0 = Date.UTC(2026, 8, 27, 22, 0, 0);
// $100 bought 20M tokens at $0.000005.
const P = { tokens: 20_000_000, cost_usd: 100, opened_at: T0 };

test('+10% of value over cost fires the take profit, not a tick earlier', () => {
  assert.equal(evaluateExit(P, 0.00000549, T0 + 1000, RULES), null);
  const call = evaluateExit(P, 0.0000055, T0 + 1000, RULES);
  assert.equal(call?.reason, 'tp');
  assert.ok(Math.abs((call?.pnlPct ?? 0) - 10) < 1e-9);
});

test('with a 25% stop a 25% fall sells, and nothing sooner; the time limit is off', () => {
  assert.equal(evaluateExit(P, 0.00000376, T0 + 10 * 86_400_000, RULES), null, '−24.8% holds');
  assert.equal(evaluateExit(P, 0.00000375, T0, RULES)?.reason, 'sl', '−25% sells');
});

// My own example: $100 in. Round numbers so the dollars read as dollars.
const STAKE = { tokens: 100, cost_usd: 100, opened_at: T0 };
const TRAIL = { ...RULES, EXIT_MODE: 'trailing' as const };

test('trailing: reaching $110 does not sell, it arms', () => {
  assert.equal(evaluateExit(STAKE, 1.1, T0, TRAIL, 1.1), null);
  assert.equal(trailState(STAKE, 1.1, 1.1, TRAIL).armed, true);
});

test('trailing: from a $1,000 peak it sells at $990 — the distance is 10% of the $100 stake', () => {
  assert.equal(evaluateExit(STAKE, 9.91, T0, TRAIL, 10), null, '$991 holds');
  assert.equal(evaluateExit(STAKE, 9.9, T0, TRAIL, 10)?.reason, 'trail', '$990 sells');
  const t = trailState(STAKE, 9.95, 10, TRAIL);
  assert.equal(t.peakValueUsd, 1000);
  assert.ok(Math.abs(t.stopValueUsd - 990) < 1e-9);
  assert.ok(Math.abs(t.armValueUsd - 110) < 1e-9);
});

test('trailing: armed at $110 and back to $100 sells at the stake, not below', () => {
  assert.equal(evaluateExit(STAKE, 1.0, T0, TRAIL, 1.1)?.reason, 'trail');
});

test('trailing: never armed, a dip is not a trailing exit — only the stop loss can act', () => {
  assert.equal(evaluateExit(STAKE, 1.0, T0, TRAIL, 1.09), null);
  assert.equal(evaluateExit(STAKE, 0.8, T0, TRAIL, 1.09), null, '−20% is inside the 25% stop');
  assert.equal(evaluateExit(STAKE, 0.75, T0, TRAIL, 1.09)?.reason, 'sl');
});

test('trailing: a take profit of 0 arms it from the entry, and a distance of 0 turns it off', () => {
  assert.equal(evaluateExit(STAKE, 0.9, T0, { ...TRAIL, TAKE_PROFIT_PCT: 0 }, 1.0)?.reason, 'trail');
  assert.equal(evaluateExit(STAKE, 1.0, T0, { ...TRAIL, TRAIL_PCT: 0 }, 10), null);
});

test('stop win and trailing never mix: in stop win mode the peak is irrelevant', () => {
  assert.equal(evaluateExit(STAKE, 1.1, T0, RULES, 1.1)?.reason, 'tp');
  assert.equal(evaluateExit(STAKE, 1.05, T0, RULES, 10), null);
});

test('a stop loss, when I turn it on', () => {
  const s = { ...RULES, STOP_LOSS_PCT: 20 };
  assert.equal(evaluateExit(P, 0.0000041, T0, s), null);
  assert.equal(evaluateExit(P, 0.000004, T0, s)?.reason, 'sl');
});

test('a time stop, when I turn it on', () => {
  const s = { ...RULES, MAX_HOLD_MIN: 30 };
  assert.equal(evaluateExit(P, 0.000005, T0 + 29 * 60_000, s), null);
  assert.equal(evaluateExit(P, 0.000005, T0 + 30 * 60_000, s)?.reason, 'time');
});

test('a take profit of 0 means no take profit at all', () => {
  assert.equal(evaluateExit(P, 0.001, T0, { ...RULES, TAKE_PROFIT_PCT: 0 }), null);
});

test('no price or no tokens is never an exit signal', () => {
  assert.equal(evaluateExit(P, 0, T0, RULES), null);
  assert.equal(evaluateExit({ ...P, tokens: 0 }, 0.01, T0, RULES), null);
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

test('the history names the wallet I copied, even after its list was replaced', () => {
  const store = tempStore();
  store.run("insert into target_lists (id, created_at, source, active) values (1, 1, 'board', 0), (2, 2, 'board', 1)");
  store.run("insert into targets (list_id, sol_address, username) values (1, 'GLADEY', 'Gladey')");
  const pos = new Positions(store);
  pos.create({ signal_id: null, mode: 'paper', chain: 'solana', mint: 'M', symbol: 'SCAR', name: '', target_sol: 'GLADEY', day: '2026-09-28', opened_at: T0 });
  assert.equal(pos.history(1)[0]?.target_name, 'Gladey');
  assert.equal(pos.history(1)[0]?.strategy, 'copy', 'a copy unless said otherwise');
});

test('a position from the green seal has no target and says where it came from', () => {
  const pos = new Positions(tempStore());
  const p = pos.create({ signal_id: null, mode: 'paper', chain: 'solana', mint: 'M', symbol: 'goon', name: '', target_sol: null, strategy: 'verified', day: '2026-09-28', opened_at: T0 });
  assert.equal(p.strategy, 'verified');
  assert.equal(p.target_sol, null);
  assert.equal(pos.history(1)[0]?.target_name, null);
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
