import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bank } from '../src/bank.ts';
import { Settings } from '../src/settings.ts';
import { tempStore } from './helpers.ts';

// 2026-09-27 15:00 in São Paulo.
let clock = Date.UTC(2026, 8, 27, 18, 0, 0);
const now = () => clock;

function setup(patch: Record<string, unknown> = {}) {
  clock = Date.UTC(2026, 8, 27, 18, 0, 0);
  const store = tempStore();
  const settings = new Settings(store);
  if (Object.keys(patch).length) settings.patch(patch);
  const bank = new Bank(store, settings, now);
  bank.check(true); // the first look only records the day
  return { store, settings, bank };
}

test('my example: base 100, ceiling 600, a balance of 672 sweeps 572 and leaves exactly 100', () => {
  const { bank } = setup({ SWEEP_CEILING_USD: 600 });
  bank.setBalance(672);
  const s = bank.check(true);
  assert.equal(s?.reason, 'teto');
  assert.equal(s?.amount_usd, 572);
  assert.equal(s?.status, 'simulated');
  assert.equal(bank.state().balance_usd, 100);
  assert.equal(bank.state().phantom_usd, 572);
});

test('the paper bank starts at the base, $100', () => {
  const { bank } = setup();
  assert.equal(bank.state().balance_usd, 100);
});

test('below the ceiling nothing moves during the day', () => {
  const { bank } = setup();
  bank.setBalance(799.99);
  assert.equal(bank.check(true), null);
  assert.equal(bank.state().balance_usd, 799.99);
});

test('in a position nothing is swept; the ceiling is checked once I am flat', () => {
  const { bank } = setup();
  bank.setBalance(900);
  assert.equal(bank.check(false), null);
  assert.equal(bank.check(true)?.amount_usd, 800);
});

test('at the São Paulo day change the excess goes even below the ceiling', () => {
  const { bank } = setup();
  bank.setBalance(340);
  clock = Date.UTC(2026, 8, 28, 2, 59, 0); // 23:59 in São Paulo: same day
  assert.equal(bank.check(true), null);
  clock = Date.UTC(2026, 8, 28, 3, 0, 5); // 00:00:05 on the 28th
  const s = bank.check(true);
  assert.equal(s?.reason, 'virada do dia');
  assert.equal(s?.amount_usd, 240);
  assert.equal(bank.check(true), null, 'once per day');
});

test('a position open at midnight gets swept after it closes, the next day', () => {
  const { bank } = setup();
  bank.setBalance(250);
  clock = Date.UTC(2026, 8, 28, 3, 30, 0);
  assert.equal(bank.check(false), null);
  clock = Date.UTC(2026, 8, 28, 13, 0, 0);
  assert.equal(bank.check(true)?.reason, 'virada do dia');
});

test('switched off, nothing is ever swept', () => {
  const { bank } = setup({ SWEEPS_ENABLED: false });
  bank.setBalance(5000);
  assert.equal(bank.check(true), null);
  clock = Date.UTC(2026, 8, 29, 12, 0, 0);
  assert.equal(bank.check(true), null);
});

test('a ceiling of 0 is no ceiling, and the day change still works', () => {
  const { bank } = setup({ SWEEP_CEILING_USD: 0 });
  bank.setBalance(5000);
  assert.equal(bank.check(true), null);
  clock = Date.UTC(2026, 8, 28, 12, 0, 0);
  assert.equal(bank.check(true)?.amount_usd, 4900);
});

test('in live mode a due sweep is pending until I withdraw by hand and confirm', () => {
  const { bank, settings } = setup();
  settings.setMode('live', true);
  bank.setBalance(820);
  const s = bank.check(true);
  assert.equal(s?.status, 'pending');
  assert.equal(bank.state().balance_usd, 820, 'the real balance is untouched');
  assert.ok(bank.pending());
  assert.equal(bank.check(true), null, 'no second sweep while one is pending');
  bank.confirmPending();
  assert.equal(bank.pending(), undefined);
  assert.equal(bank.state().phantom_usd, 720);
});

test('the Resgatar button sweeps everything above the base, and nothing when there is nothing', () => {
  const { bank } = setup();
  assert.equal(bank.sweepNow(), null);
  bank.setBalance(180);
  assert.equal(bank.sweepNow()?.amount_usd, 80);
  assert.equal(bank.state().balance_usd, 100);
});
