import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, type SettingsValues } from '../src/settings.ts';
import { classifyRead, decideSeal, SealWatcher, type SealCoin, type SealGateContext } from '../src/verified.ts';
import { tempStore } from './helpers.ts';

const SOL = 'So11111111111111111111111111111111111111112';
const HOOKED = 'C1mBfBoDkwWfd6uTFZp62ARHLjeVp3bDpCDMfMZtPngE';
const GOON = 'Fk1pV2iKFkudu1TYQxCVRTZUqxSJKqSjo4epre3dpump';
const XRP = '0xcb585250f852C6c6bf90434AB21A00f02833a4af';
const NEW = ['Ax5dAamJPeuaLpFUzs9FdcpoUhHDcxyjPzxCJQidjups', '7dbey6My9ksrNqcRbfwEkMBT98L1PYqke3FhQcv9pump', 'BvApEL9H3nnn2mezyUQQsSxvnwwBpkVFF3Yh61MZSruZ', '4y2T1ghykCTq4EddoXjptZamk4qAsqcZw6eKxS8jdvE1', 'DmaL2sHsbyNX3JcMhBrHJnVUocWHzWpErdeEH1YWsYS6'];

test('a newcomer is fresh only between close reads and when it does not come with a crowd', () => {
  const base = { known: 543, added: 1, lastOkAt: 1_000_000, now: 1_010_000, freshSec: 120, maxNew: 3 };
  assert.equal(classifyRead({ ...base, known: 0 }), 'baseline', 'the first read is the list as I found it');
  assert.equal(classifyRead(base), 'fresh');
  assert.equal(classifyRead({ ...base, now: 1_000_000 + 121_000 }), 'late', 'two minutes without a read');
  assert.equal(classifyRead({ ...base, lastOkAt: 0 }), 'late', 'no read on record');
  assert.equal(classifyRead({ ...base, added: 4 }), 'flood');
  assert.equal(classifyRead({ ...base, now: 1_000_000 + 999_000, freshSec: 0 }), 'fresh', '0 turns the gap rule off');
  assert.equal(classifyRead({ ...base, added: 400, maxNew: 0 }), 'fresh', '0 turns the crowd rule off');
});

test('the watcher keeps the first list as it found it, then reports each newcomer once', async () => {
  const store = tempStore();
  let t = 1_000_000;
  let list = [SOL, HOOKED, XRP];
  const w = new SealWatcher(store, { getTopTokenMints: async () => list }, () => t);
  const first = await w.read(DEFAULTS);
  assert.equal(first.origin, 'baseline');
  assert.equal(first.added.length, 3);
  assert.equal(w.recent().length, 0, 'the list I found is not news');

  t += 10_000;
  list = [SOL, HOOKED, XRP.toLowerCase(), GOON];
  const second = await w.read(DEFAULTS);
  assert.deepEqual(second, { origin: 'fresh', added: [GOON], size: 4 }, 'the same EVM coin in another case is not new');
  assert.equal(w.get(GOON)?.list_index, 3);
  assert.equal(w.get(GOON)?.first_seen_at, t);

  t += 10_000;
  assert.deepEqual((await w.read(DEFAULTS)).added, [], 'seen once, never new again');
  list = [SOL, HOOKED];
  assert.deepEqual((await w.read(DEFAULTS)).added, [], 'a coin leaving the list is not an event');
  list = [SOL, HOOKED, XRP, GOON];
  assert.deepEqual((await w.read(DEFAULTS)).added, [], 'nor is it coming back');
});

test('after a long gap the newcomers are late, a crowd is a flood, and a restart remembers everything', async () => {
  const store = tempStore();
  let t = 1_000_000;
  let list = [SOL];
  const w = new SealWatcher(store, { getTopTokenMints: async () => list }, () => t);
  await w.read(DEFAULTS);
  t += 600_000;
  list = [SOL, NEW[0]!];
  assert.equal((await w.read(DEFAULTS)).origin, 'late');
  t += 10_000;
  list = [SOL, ...NEW];
  const crowd = await w.read(DEFAULTS);
  assert.equal(crowd.origin, 'flood');
  assert.equal(crowd.added.length, 4, 'four at once, over the limit of three');

  // The bot restarts 30 s later: the known list and the last read come from the database.
  t += 30_000;
  const again = new SealWatcher(store, { getTopTokenMints: async () => [SOL, ...NEW, GOON] }, () => t);
  const r = await again.read(DEFAULTS);
  assert.deepEqual(r, { origin: 'fresh', added: [GOON], size: 7 });
  assert.equal(again.recent().length, 6);
  assert.equal(again.summary().newcomers, 6);
});

test('a failed read changes nothing and says why', async () => {
  const store = tempStore();
  let t = 1_000_000;
  const w = new SealWatcher(store, { getTopTokenMints: async () => { throw new Error('pump.fun respondeu 503'); } }, () => t);
  await assert.rejects(() => w.read(DEFAULTS), /503/);
  assert.equal(w.lastError, 'pump.fun respondeu 503');
  assert.equal(w.lastOkAt, 0);
  assert.equal(w.summary().known, 0);
});

const coin = (over: Partial<SealCoin> = {}): SealCoin => ({ chain: 'solana', program: 'pump', createdAt: 1_000_000 - 3_600_000, marketCapUsd: 250_000, banned: false, ...over });
const ctx = (s: Partial<SettingsValues> = {}, over: Partial<SealGateContext> = {}): SealGateContext => ({
  settings: { ...DEFAULTS, STRATEGY: 'verified', ...s },
  now: 1_000_000,
  enginePaused: false,
  inPosition: false,
  sweepPending: false,
  entriesToday: 0,
  ...over,
});

test('the seal gates, in order', () => {
  assert.deepEqual(decideSeal(coin(), ctx()), { buy: true });
  assert.equal(decideSeal(coin(), ctx({ STRATEGY: 'copy' })).reason, 'entrada em copytrade: só registro');
  assert.equal(decideSeal(coin({ banned: true }), ctx()).reason, 'moeda banida no pump.fun');
  assert.equal(decideSeal(coin({ chain: 'eip155:8453' }), ctx({ ALLOWED_CHAINS: 'solana' })).reason, 'rede fora do filtro (eip155:8453)');
  assert.equal(decideSeal(coin({ program: 'non_launchpad' }), ctx({ ALLOWED_PROGRAMS: 'pump' })).reason, 'moeda fora do pump.fun (non_launchpad)');
  assert.deepEqual(decideSeal(coin({ program: 'non_launchpad' }), ctx()), { buy: true }, 'any coin with the seal by default');
  assert.equal(decideSeal(coin({ createdAt: 1_000_000 - 30 * 3_600_000 }), ctx({ VERIFIED_MAX_COIN_AGE_H: 24 })).reason, 'moeda com 30,0 h (limite 24 h)');
  assert.equal(decideSeal(coin({ createdAt: null }), ctx({ VERIFIED_MAX_COIN_AGE_H: 24 })).reason, 'idade da moeda desconhecida', 'a filter I cannot check stops the entry');
  assert.match(decideSeal(coin({ marketCapUsd: 2_400_000 }), ctx({ VERIFIED_MAX_MC_USD: 1_000_000 })).reason ?? '', /acima do limite/);
  assert.equal(decideSeal(coin(), ctx({}, { enginePaused: true })).reason, 'bot pausado');
  assert.equal(decideSeal(coin(), ctx({}, { sweepPending: true })).reason, 'resgate pendente');
  assert.equal(decideSeal(coin(), ctx({}, { inPosition: true })).reason, 'em posição');
  assert.equal(decideSeal(coin(), ctx({}, { entriesToday: 1 })).reason, 'já operada hoje');
  assert.equal(decideSeal(coin(), ctx({}, { lab: { gate: true, cleared: false } })).reason, 'laboratório: selo verde sem lucro comprovado');
});
