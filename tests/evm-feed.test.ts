import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEvmTrade, peekEvmTraders, tokenFromSubject } from '../src/feed/evm.ts';

const TOKEN = '0xB58a973b74c4f53dD3De6fE7C3Ed1Fe38a28cF95';
const USER = '0xB2Ec42DC203Ab5332DCFfe3F737fF5df8339AD93';
const RELAYER = '0xadA5bb90d0de0bD1b6F3938708F49295A8D1F7CB';

// Shaped like a real multichain message from 2026-09-27, bought through the relay.
function message(tradeOver: Record<string, unknown> = {}, over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    token_address: TOKEN,
    chain_family: 'EVM',
    chain_id: 'eip155:4663',
    block_timestamp: '2026-09-27T23:22:41Z',
    identity: { tx_hash: '0x51b2c9beb977ee71d7c2e84fda97e68381fbd60b44a22d828b7a29d6f60f6da5', source: 'relay_route' },
    trade: {
      type: 'BUY',
      protocol: 'UNISWAP_V4',
      base_address: TOKEN,
      trader_address: USER,
      base_amount: '51668.655930439378443538',
      amount_usd: '4.870245',
      price_usd: '0.000091845597889716307222810',
      market_cap_usd: '91845.5978897163',
      fees: { tx_fee_usd: '0.02687645884169091' },
      evm: { tx_sender: RELAYER, via_relay: true },
      ...tradeOver,
    },
    ...over,
  });
}

test('a relayed EVM buy is attributed to the user, never to the relayer', () => {
  const t = parseEvmTrade(message());
  assert.ok(t);
  assert.equal(t.trader, USER.toLowerCase());
  assert.notEqual(t.trader, RELAYER.toLowerCase());
  assert.equal(t.side, 'buy');
  assert.equal(t.mint, TOKEN.toLowerCase());
  assert.equal(t.chain, 'eip155:4663');
  assert.equal(t.program, 'uniswap_v4');
  assert.equal(t.at, Date.UTC(2026, 8, 27, 23, 22, 41));
});

test('user_address wins over trader_address when both are present', () => {
  const other = '0x1111111111111111111111111111111111111111';
  assert.equal(parseEvmTrade(message({ user_address: other }))?.trader, other);
});

test('an EVM creator address, when the feed has one, comes through lowercased', () => {
  assert.equal(parseEvmTrade(message({ creator_address: USER }))?.creator, USER.toLowerCase());
  assert.equal(parseEvmTrade(message())?.creator, '');
});

test('the peek finds the traders in lowercase without parsing', () => {
  assert.deepEqual(peekEvmTraders(message()), [USER.toLowerCase()]);
});

test('the subject gives the chain and the token', () => {
  assert.deepEqual(tokenFromSubject(`multichain.trade.eip155:1.${TOKEN}`), { chain: 'eip155:1', token: TOKEN.toLowerCase() });
  assert.equal(tokenFromSubject('multichain.trade.eip155:1'), null);
  assert.equal(tokenFromSubject('something.else.eip155:1.0xabc'), null);
});

test('a Base buy without amount_usd is valued from the token amount and price, not dropped', () => {
  // Seen live on eip155:8453: user_address, base_amount and price_usd, but no amount_usd.
  const raw = message({ amount_usd: undefined, user_address: USER, trader_address: undefined, base_amount: '2000', price_usd: '0.025' }, { chain_id: 'eip155:8453' });
  const t = parseEvmTrade(raw);
  assert.ok(t, 'a real buy must not vanish because one field is missing');
  assert.equal(t.chain, 'eip155:8453');
  assert.equal(t.amountUsd, 50);
});

test('a message that is not a clean buy or sell is null', () => {
  assert.equal(parseEvmTrade(message({ type: 'TRANSFER' })), null);
  assert.equal(parseEvmTrade(message({ trader_address: 'nobody' })), null);
  assert.equal(parseEvmTrade(message({}, { identity: {} })), null);
  assert.equal(parseEvmTrade(message({ amount_usd: 'lots', price_usd: 'free' })), null);
  // Seen live: a creation event with a creator but no trader, worth ~$0.
  assert.equal(parseEvmTrade(message({ trader_address: undefined, creator_address: USER, amount_usd: '0.0000000000002' })), null);
  assert.equal(parseEvmTrade('{'), null);
});
