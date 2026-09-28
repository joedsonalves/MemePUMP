// One shape for a trade, whichever chain and feed it came from. Everything
// downstream — signals, prices, my own fills — speaks only this.

export interface Trade {
  // 'solana', or a CAIP-2 id such as 'eip155:1' for the EVM chains.
  chain: string;
  tx: string;
  // Block time in ms. The feed gives whole seconds.
  at: number;
  // Base58 on Solana; lowercase 0x on EVM, so a Set lookup never misses on case.
  trader: string;
  side: 'buy' | 'sell';
  // The coin: a base58 mint, or a lowercase 0x token address.
  mint: string;
  amountUsd: number;
  priceUsd: number;
  tokens: number;
  marketCapUsd: number;
  // What the trade paid in fees, in USD; 0 when the feed does not say.
  feeUsd: number;
  program: string;
  symbol: string;
  name: string;
  // Who created the coin and when, when the feed says. A creator buying its
  // own coin at launch is not a trader choosing a coin — see the vault trap
  // "Copying a creator's buy is buying their exit".
  creator?: string;
  coinCreatedAt?: number;
}

// pump.fun's own programs: the bonding curve and PumpSwap.
export const PUMP_PROGRAMS = new Set(['pump', 'pump_amm']);

export const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function toNumber(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NaN;
}

// The fee rate I saw on a trade, used to price paper fills honestly.
export function feeRate(t: Pick<Trade, 'feeUsd' | 'amountUsd'>): number {
  return t.amountUsd > 0 && t.feeUsd > 0 ? t.feeUsd / t.amountUsd : 0;
}

// Some payloads arrive as a JSON string that itself holds the JSON.
export function parseMaybeTwice(raw: string): unknown {
  let v: unknown = JSON.parse(raw);
  if (typeof v === 'string') v = JSON.parse(v);
  return v;
}
