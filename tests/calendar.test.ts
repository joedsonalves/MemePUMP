import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthPnl } from '../src/calendar.ts';
import { tempStore } from './helpers.ts';

const SP = 'America/Sao_Paulo';

function close(store: ReturnType<typeof tempStore>, closedAtUtc: number, pnl: number, mode = 'paper', cost = 100) {
  store.run(
    "insert into positions (mode, chain, mint, status, day, opened_at, closed_at, cost_usd, pnl_usd) values (?, 'solana', 'M', 'closed', '2026-09-28', ?, ?, ?, ?)",
    mode,
    closedAtUtc - 60_000,
    closedAtUtc,
    cost,
    pnl,
  );
}

test('each day adds up its own trades: P&L, wins, losses, best and worst', () => {
  const store = tempStore();
  close(store, Date.UTC(2026, 8, 28, 12), 26.88);
  close(store, Date.UTC(2026, 8, 28, 13), -230.34);
  close(store, Date.UTC(2026, 8, 28, 14), 15.33);
  close(store, Date.UTC(2026, 8, 29, 15), 9.5);
  const m = monthPnl(store, 2026, 9, SP, 'paper');
  assert.equal(m.days.length, 2);
  const d28 = m.days[0]!;
  assert.equal(d28.day, '2026-09-28');
  assert.deepEqual([d28.trades, d28.wins, d28.losses], [3, 2, 1]);
  assert.ok(Math.abs(d28.pnlUsd - (26.88 - 230.34 + 15.33)) < 1e-9);
  assert.equal(d28.bestUsd, 26.88);
  assert.equal(d28.worstUsd, -230.34);
  assert.deepEqual([m.totals.trades, m.totals.wins, m.totals.losses, m.totals.greenDays, m.totals.redDays], [4, 3, 1, 1, 1]);
  assert.equal(m.totals.bestDay?.day, '2026-09-29');
  assert.equal(m.totals.worstDay?.day, '2026-09-28');
});

test('a trade closed at 23:30 in São Paulo stays on that day, and month edges follow the time zone', () => {
  const store = tempStore();
  close(store, Date.UTC(2026, 9, 1, 2, 30), 5); // 23:30 on 30 September in São Paulo
  close(store, Date.UTC(2026, 9, 1, 3, 30), 7); // 00:30 on 1 October
  const sep = monthPnl(store, 2026, 9, SP, 'paper');
  const oct = monthPnl(store, 2026, 10, SP, 'paper');
  assert.deepEqual(sep.days.map((d) => [d.day, d.pnlUsd]), [['2026-09-30', 5]]);
  assert.deepEqual(oct.days.map((d) => [d.day, d.pnlUsd]), [['2026-10-01', 7]]);
});

test('paper and live never mix unless I ask for both', () => {
  const store = tempStore();
  close(store, Date.UTC(2026, 8, 28, 12), 50, 'paper');
  close(store, Date.UTC(2026, 8, 28, 13), -10, 'live');
  assert.equal(monthPnl(store, 2026, 9, SP, 'paper').totals.pnlUsd, 50);
  assert.equal(monthPnl(store, 2026, 9, SP, 'live').totals.pnlUsd, -10);
  assert.equal(monthPnl(store, 2026, 9, SP, 'all').totals.pnlUsd, 40);
});

test('an empty month is empty, not zero-filled, and the year list always has this year', () => {
  const store = tempStore();
  close(store, Date.UTC(2025, 11, 10, 12), 1);
  const m = monthPnl(store, 2026, 3, SP, 'paper');
  assert.deepEqual(m.days, []);
  assert.equal(m.totals.winRatePct, null);
  assert.equal(m.totals.bestDay, null);
  assert.ok(m.years.includes(2025) && m.years.includes(new Date().getFullYear()));
});
