import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, FIELDS, Settings, SettingsError } from '../src/settings.ts';
import { tempStore } from './helpers.ts';

test('an empty database starts with my numbers: paper, $50 minimum, a quarter of the bank, $100 base, $800 ceiling', () => {
  const s = new Settings(tempStore());
  assert.equal(s.get('MODE'), 'paper');
  assert.equal(s.get('MIN_TARGET_BUY_USD'), 50);
  assert.equal(s.get('STAKE_PCT'), 25, 'not all-in since the 2026-10-01 backtest');
  assert.equal(s.get('BANK_BASE_USD'), 100);
  assert.equal(s.get('SWEEP_CEILING_USD'), 800);
  assert.equal(s.get('TRACK_SIZE'), 40);
  assert.equal(s.get('ENTRIES_PER_COIN_PER_DAY'), 1);
  // The exits that held up best in the 2026-10-01 backtest.
  assert.equal(s.get('EXIT_MODE'), 'trailing');
  assert.equal(s.get('TAKE_PROFIT_PCT'), 40);
  assert.equal(s.get('TRAIL_PCT'), 20);
  assert.equal(s.get('STOP_LOSS_PCT'), 20);
  assert.equal(s.get('SKIP_CREATOR_BUYS'), true);
});

test('a saved setting survives a restart', () => {
  const store = tempStore();
  new Settings(store).patch({ TAKE_PROFIT_PCT: 12.5, TRACK_SIZE: '60' });
  const again = new Settings(store);
  assert.equal(again.get('TAKE_PROFIT_PCT'), 12.5);
  assert.equal(again.get('TRACK_SIZE'), 60);
});

test('every rule marked "0 = off" accepts a zero', () => {
  const s = new Settings(tempStore());
  for (const f of FIELDS.filter((f) => f.zeroOff)) {
    s.patch({ [f.key]: 0 });
    assert.equal(s.get(f.key), 0, f.key);
  }
});

test('a patch with one bad field saves nothing', () => {
  const s = new Settings(tempStore());
  assert.throws(() => s.patch({ TAKE_PROFIT_PCT: 20, TRACK_SIZE: 500 }), SettingsError);
  assert.equal(s.get('TAKE_PROFIT_PCT'), DEFAULTS.TAKE_PROFIT_PCT);
});

test('the mode cannot be flipped by a plain patch, and live needs a confirmation', () => {
  const s = new Settings(tempStore());
  assert.throws(() => s.patch({ MODE: 'live' }), SettingsError);
  assert.throws(() => s.setMode('live', false), SettingsError);
  assert.equal(s.get('MODE'), 'paper');
  s.setMode('live', true);
  assert.equal(s.get('MODE'), 'live');
  s.setMode('paper', false);
  assert.equal(s.get('MODE'), 'paper', 'going back to paper never needs a confirmation');
});

test('addresses, zones and model names are checked', () => {
  const s = new Settings(tempStore());
  assert.throws(() => s.patch({ PHANTOM_ADDRESS: 'not-an-address' }), SettingsError);
  s.patch({ PHANTOM_ADDRESS: 'hsgMWGcMcRWTtuD1d2bf3QusRvncy6a8UkSJYEjAmTK' });
  assert.throws(() => s.patch({ MY_WALLET_EVM: '0x123' }), SettingsError);
  assert.throws(() => s.patch({ TIMEZONE: 'Nowhere/Land' }), SettingsError);
  assert.throws(() => s.patch({ TRIAGE_MODEL: 'rm -rf /' }), SettingsError);
  s.patch({ TRIAGE_MODEL: 'claude-sonnet-5', TRIAGE_EFFORT: 'high' });
  assert.equal(s.get('TRIAGE_MODEL'), 'claude-sonnet-5');
});

test('the entry starts as copytrade, and the green seal is one setting away', () => {
  const s = new Settings(tempStore());
  assert.equal(s.get('STRATEGY'), 'copy');
  assert.equal(s.get('VERIFIED_POLL_SEC'), 10);
  s.patch({ STRATEGY: 'verified' });
  assert.equal(s.get('STRATEGY'), 'verified');
  assert.throws(() => s.patch({ STRATEGY: 'both' }), SettingsError);
});

test('the seal list is read every 3 s at most, or not at all', () => {
  const s = new Settings(tempStore());
  assert.throws(() => s.patch({ VERIFIED_POLL_SEC: 2 }), /mínimo 3 s/);
  s.patch({ VERIFIED_POLL_SEC: 0 });
  assert.equal(s.get('VERIFIED_POLL_SEC'), 0);
  s.patch({ VERIFIED_POLL_SEC: 5 });
  assert.throws(() => s.patch({ VERIFIED_MAX_NEW_PER_READ: 2.5 }), /inteiro/);
});

test('listeners hear only what actually changed', () => {
  const s = new Settings(tempStore());
  const heard: unknown[] = [];
  s.onChange((c) => heard.push(c));
  s.patch({ TAKE_PROFIT_PCT: DEFAULTS.TAKE_PROFIT_PCT });
  s.patch({ TAKE_PROFIT_PCT: 15 });
  assert.deepEqual(heard, [{ TAKE_PROFIT_PCT: 15 }]);
});
