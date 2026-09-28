import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mintFromSubject, parseSolanaTrade, peekSolanaTrader } from '../src/feed/solana.ts';
import { feeRate } from '../src/feed/trade.ts';

const TRADER = 'DmaL2sHsbyNX3JcMhBrHJnVUocWHzWpErdeEH1YWsYS6';
const MINT = 'GhRJXatdMGdDcGmfxZPKWyUW4FNvMM4fSHRquyvgpump';

// Shaped like a real `processed` message from 2026-09-27: JSON encoded twice.
function processed(over: Record<string, unknown> = {}): string {
  const inner = {
    slotIndexId: '00045114319800007900000201',
    tx: '5VS5RafL254BZG3MhcsZkMRcTVJgCxVNaDzTRcuaapFpw7UN1ehnFU8HiMYPZn3JcpYWUjerRGNHcgr8jh5dyGVP',
    timestamp: '2026-09-27T23:22:30+00:00',
    program: 'pump_amm',
    isBondingCurve: false,
    mintAddress: MINT,
    userAddress: TRADER,
    type: 'buy',
    marketCapUsd: '51621.857572170016795610470000',
    baseAmount: '23091.879956',
    quoteAmount: '0.009777776',
    protocolFeeUsd: '0.0110848546',
    lpFeeUsd: '0.0002384364',
    creatorFeeUsd: '0.0035758146',
    priceUsd: '0.0000516218575721700167956105',
    amountSol: '0.009777776',
    amountUsd: '1.1919108944',
    coinMeta: { name: 'paidAgents', symbol: 'AGENTS' },
    ...over,
  };
  return JSON.stringify(JSON.stringify(inner));
}

test('a double-encoded processed message becomes a trade', () => {
  const t = parseSolanaTrade(processed());
  assert.ok(t);
  assert.equal(t.chain, 'solana');
  assert.equal(t.side, 'buy');
  assert.equal(t.trader, TRADER);
  assert.equal(t.mint, MINT);
  assert.equal(t.program, 'pump_amm');
  assert.equal(t.symbol, 'AGENTS');
  assert.equal(t.at, Date.UTC(2026, 8, 27, 23, 22, 30));
  assert.ok(Math.abs(t.amountUsd - 1.1919108944) < 1e-9);
  assert.ok(Math.abs(t.feeUsd - 0.0149) < 1e-4, 'the three fees add up');
  assert.ok(feeRate(t) > 0.012 && feeRate(t) < 0.013, 'about 1.25%, pump.fun\'s rate');
});

test('the coin\'s creator and birth come through, so a launch buy can be told apart', () => {
  // Gladey's SCAR on 2026-09-28: the trader is the creator, buying at creation.
  const t = parseSolanaTrade(processed({ creatorAddress: TRADER, coinMeta: { name: 'SCAR', symbol: 'SCAR', creator: TRADER, createdTs: 1790569226000 } }));
  assert.equal(t?.creator, TRADER);
  assert.equal(t?.coinCreatedAt, 1790569226000);
  const other = parseSolanaTrade(processed({ creatorAddress: undefined, coinMeta: { symbol: 'X', creator: 'CJGcUVCsvR6sKhFF7zbr8XzPHWqLK8giURJxiw7VYfFp' } }));
  assert.equal(other?.creator, 'CJGcUVCsvR6sKhFF7zbr8XzPHWqLK8giURJxiw7VYfFp', 'coinMeta.creator is the fallback');
  assert.equal(other?.coinCreatedAt, 0, 'an unknown birth is 0, never a guess');
});

test('the trader is peeked without parsing, straight from the escaped payload', () => {
  assert.equal(peekSolanaTrader(processed()), TRADER);
  assert.equal(peekSolanaTrader('{"nothing":"here"}'), null);
});

test('the coin comes from the subject', () => {
  assert.equal(mintFromSubject(`unifiedTradeEvent.processed.${MINT}`), MINT);
  assert.equal(mintFromSubject(`unifiedTradeEvent.lite.${MINT}`), MINT);
  assert.equal(mintFromSubject('unifiedTradeEvent'), null);
});

test('a lite message, with its shorter field names, parses too', () => {
  const lite = JSON.stringify(
    JSON.stringify({ mint: MINT, tx: 'abc', userAddress: TRADER, type: 'sell', baseAmount: '10', amountUsd: '59.7', priceUsd: '0.0000068', marketCap: '6843.7', timestamp: '2026-09-27T23:23:36+00:00' }),
  );
  const t = parseSolanaTrade(lite);
  assert.equal(t?.side, 'sell');
  assert.equal(t?.mint, MINT);
  assert.equal(t?.marketCapUsd, 6843.7);
  assert.equal(t?.feeUsd, 0);
});

test('anything that is not a trade is null — a transfer can never become a buy', () => {
  assert.equal(parseSolanaTrade(processed({ type: 'transfer' })), null);
  assert.equal(parseSolanaTrade(processed({ type: undefined })), null);
  assert.equal(parseSolanaTrade(processed({ userAddress: 'short' })), null);
  assert.equal(parseSolanaTrade(processed({ amountUsd: 'NaN' })), null);
  assert.equal(parseSolanaTrade(processed({ timestamp: 'yesterday' })), null);
  assert.equal(parseSolanaTrade('not json'), null);
});
