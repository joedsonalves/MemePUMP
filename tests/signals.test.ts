import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, entriesToday, recordSignal, type GateContext } from '../src/signals.ts';
import { DEFAULTS } from '../src/settings.ts';
import type { Trade } from '../src/feed/trade.ts';
import { tempStore } from './helpers.ts';

const NOW = Date.UTC(2026, 8, 27, 23, 0, 10);

function buy(over: Partial<Trade> = {}): Trade {
  return {
    chain: 'solana',
    tx: 'tx1',
    at: NOW - 2000,
    trader: 'BvApEL9H3nnn2mezyUQQsSxvnwwBpkVFF3Yh61MZSruZ',
    side: 'buy',
    mint: 'Fk1pV2iKFkudu1TYQxCVRTZUqxSJKqSjo4epre3dpump',
    amountUsd: 120,
    priceUsd: 0.0000049,
    tokens: 24_000_000,
    marketCapUsd: 4870,
    feeUsd: 1.5,
    program: 'pump',
    symbol: 'scoobert',
    name: 'scoobert',
    ...over,
  };
}

function ctx(over: Partial<GateContext> = {}, settings: Partial<typeof DEFAULTS> = {}): GateContext {
  return { settings: { ...DEFAULTS, ...settings }, now: NOW, target: { paused: 0 }, enginePaused: false, inPosition: false, sweepPending: false, entriesToday: 0, ...over };
}

test('a fresh $120 buy by an active target, while flat, is copied', () => {
  assert.deepEqual(decide(buy(), ctx()), { copy: true });
});

test('a sell is never a signal to buy', () => {
  assert.equal(decide(buy({ side: 'sell' }), ctx()).reason, 'não é compra');
});

test('with the lab gate on, a target the lab has not cleared is kept but not copied', () => {
  assert.equal(decide(buy(), ctx({ lab: { gate: true, cleared: false } })).reason, 'laboratório: carteira sem lucro comprovado');
  assert.deepEqual(decide(buy(), ctx({ lab: { gate: true, cleared: true } })), { copy: true });
  assert.deepEqual(decide(buy(), ctx({ lab: { gate: false, cleared: false } })), { copy: true }, 'the gate off lets it through');
});

test('on the green seal a target buy is kept but never copied', () => {
  assert.equal(decide(buy(), ctx({}, { STRATEGY: 'verified' })).reason, 'entrada em selo verde: não copio alvos');
});

test('below my $50 minimum is skipped, and 0 turns the minimum off', () => {
  assert.match(decide(buy({ amountUsd: 49.99 }), ctx()).reason ?? '', /abaixo do mínimo/);
  assert.deepEqual(decide(buy({ amountUsd: 0.5 }), ctx({}, { MIN_TARGET_BUY_USD: 0 })), { copy: true });
});

test('one entry per coin per day, and 0 lifts the limit', () => {
  assert.equal(decide(buy(), ctx({ entriesToday: 1 })).reason, 'já operada hoje');
  assert.deepEqual(decide(buy(), ctx({ entriesToday: 5 }, { ENTRIES_PER_COIN_PER_DAY: 0 })), { copy: true });
});

test('in a position, a new signal waits for nothing: it is skipped', () => {
  assert.equal(decide(buy(), ctx({ inPosition: true })).reason, 'em posição');
});

test('an old signal is skipped, and 0 accepts any age', () => {
  assert.match(decide(buy({ at: NOW - 45_000 }), ctx()).reason ?? '', /sinal velho \(45s\)/);
  assert.deepEqual(decide(buy({ at: NOW - 45_000 }), ctx({}, { MAX_SIGNAL_AGE_SEC: 0 })), { copy: true });
});

test('the chain and coin filters', () => {
  const evm = buy({ chain: 'eip155:1', program: 'uniswap_v4' });
  assert.deepEqual(decide(evm, ctx()), { copy: true }, 'cross-chain is allowed by default');
  assert.match(decide(evm, ctx({}, { ALLOWED_CHAINS: 'solana' })).reason ?? '', /rede fora do filtro/);
  assert.match(decide(buy({ program: 'raydium_cpmm' }), ctx({}, { ALLOWED_PROGRAMS: 'pump' })).reason ?? '', /fora do pump.fun/);
  assert.deepEqual(decide(buy({ program: 'pump_amm' }), ctx({}, { ALLOWED_PROGRAMS: 'pump' })), { copy: true });
});

test('a creator buying its own coin is skipped — Gladey\'s launches — and the switch turns that off', () => {
  const launch = buy({ creator: 'BvApEL9H3nnn2mezyUQQsSxvnwwBpkVFF3Yh61MZSruZ', amountUsd: 361.32 });
  assert.equal(decide(launch, ctx()).reason, 'alvo é o criador da moeda (compra do dev)');
  assert.deepEqual(decide(launch, ctx({}, { SKIP_CREATOR_BUYS: false })), { copy: true });
  assert.deepEqual(decide(buy({ creator: '3ARGYCEy3Jab4yjKo4skeH8JSfKDU95hAStLWMMeF3fc' }), ctx()), { copy: true }, 'someone else\'s coin is fine');
  assert.deepEqual(decide(buy({ creator: '' }), ctx()), { copy: true }, 'an unknown creator is not a reason to skip');
  const evmLaunch = buy({ chain: 'eip155:1', trader: '0xabc0000000000000000000000000000000000001', creator: '0xabc0000000000000000000000000000000000001' });
  assert.match(decide(evmLaunch, ctx()).reason ?? '', /criador/);
});

test('a buy in the second the coin was born is a launch buy, even behind a throwaway creator', () => {
  // Gladey's Chip, 10:43:38: signed by Gladey with CreateV2 + Buy, while the
  // feed names another address as the creator.
  const born = NOW - 2000;
  const chip = buy({ at: born + 400, coinCreatedAt: born, creator: '5vmMZ5ThrowawayCreatorAddressThatIsNotTheTrdr' });
  assert.equal(decide(chip, ctx()).reason, 'compra no lançamento da moeda (mesmo segundo da criação)');
  assert.equal(decide(buy({ at: born, coinCreatedAt: born + 900 }), ctx()).reason, 'compra no lançamento da moeda (mesmo segundo da criação)', 'the trade stamp can sit just before the ms birth');
  // xanse's Heist: bought 46 s after the launch — a sniper, not the launch.
  assert.deepEqual(decide(buy({ at: NOW - 1000, coinCreatedAt: NOW - 47_000 }), ctx()), { copy: true });
  assert.deepEqual(decide(buy({ coinCreatedAt: 0 }), ctx()), { copy: true }, 'an unknown birth is not a reason');
  assert.deepEqual(decide(chip, ctx({}, { SKIP_CREATOR_BUYS: false })), { copy: true }, 'the switch turns it off');
});

test('the first gate that fails is the reason shown', () => {
  const d = decide(buy({ amountUsd: 10 }), ctx({ target: { paused: 1 }, inPosition: true, enginePaused: true }));
  assert.equal(d.reason, 'alvo pausado');
  assert.equal(decide(buy(), ctx({ enginePaused: true, inPosition: true })).reason, 'bot pausado');
  assert.equal(decide(buy(), ctx({ sweepPending: true, inPosition: true })).reason, 'resgate pendente');
});

test('the same trade recorded twice is stored once, and the second call says so', () => {
  const store = tempStore();
  const target = { id: 7, sol_address: 'BvApEL9H3nnn2mezyUQQsSxvnwwBpkVFF3Yh61MZSruZ' };
  const first = recordSignal(store, buy(), target, { copy: true }, NOW);
  const second = recordSignal(store, buy(), target, { copy: true }, NOW + 5);
  assert.ok(first);
  assert.equal(first.decision, 'copy');
  assert.ok(Math.abs((first.fee_rate ?? 0) - 1.5 / 120) < 1e-12);
  assert.equal(second, null);
});

test('a failed buy does not count as today\'s entry', () => {
  const store = tempStore();
  const insert = (status: string) =>
    store.run("insert into positions (mode, chain, mint, status, day, opened_at) values ('paper', 'solana', 'M', ?, '2026-09-27', 1)", status);
  insert('failed');
  assert.equal(entriesToday(store, 'M', '2026-09-27'), 0);
  insert('closed');
  assert.equal(entriesToday(store, 'M', '2026-09-27'), 1);
  assert.equal(entriesToday(store, 'M', '2026-09-28'), 0, 'tomorrow the coin can be copied again');
});
