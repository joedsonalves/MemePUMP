// EVM trades from pump.fun's MULTICHAIN server: Ethereum, Base, BSC,
// Robinhood and the rest. pump.fun buys on these chains through a relay, so
// the transaction's sender is often the relayer; the user is in
// `user_address` or `trader_address`. Everything is lowercased so a Set
// lookup never misses on checksum case.
import { EVM_ADDRESS, parseMaybeTwice, toNumber, type Trade } from './trade.ts';

export const EVM_SUBJECT = 'multichain.trade.>';

const TRADER_RE = /"(?:user_address|trader_address)"\s*:\s*"(0x[0-9a-fA-F]{40})"/g;

// 'multichain.trade.eip155:1.0xAbC…' → { chain: 'eip155:1', token: '0xabc…' }
export function tokenFromSubject(subject: string): { chain: string; token: string } | null {
  const parts = subject.split('.');
  if (parts.length < 4 || parts[0] !== 'multichain' || parts[1] !== 'trade') return null;
  const token = parts[3]!.toLowerCase();
  return EVM_ADDRESS.test(token) ? { chain: parts[2]!, token } : null;
}

export function peekEvmTraders(raw: string): string[] {
  const out: string[] = [];
  for (const m of raw.matchAll(TRADER_RE)) out.push(m[1]!.toLowerCase());
  return out;
}

interface EvmPayload {
  token_address?: string;
  chain_id?: string;
  block_timestamp?: string;
  identity?: { tx_hash?: string };
  trade?: {
    type?: string;
    protocol?: string;
    base_address?: string;
    user_address?: string;
    trader_address?: string;
    creator_address?: string;
    base_amount?: string | number;
    amount_usd?: string | number;
    price_usd?: string | number;
    market_cap_usd?: string | number;
    fees?: { tx_fee_usd?: string | number };
  };
  symbol?: string;
  name?: string;
}

export function parseEvmTrade(raw: string): Trade | null {
  let j: EvmPayload;
  try {
    j = parseMaybeTwice(raw) as EvmPayload;
  } catch {
    return null;
  }
  const t = j?.trade;
  if (!t) return null;
  const side = t.type === 'BUY' ? 'buy' : t.type === 'SELL' ? 'sell' : null;
  const trader = (t.user_address ?? t.trader_address ?? '').toLowerCase();
  const mint = (j.token_address ?? t.base_address ?? '').toLowerCase();
  const tx = j.identity?.tx_hash;
  const at = j.block_timestamp ? Date.parse(j.block_timestamp) : NaN;
  if (!side || !EVM_ADDRESS.test(trader) || !EVM_ADDRESS.test(mint) || !tx || !j.chain_id || !Number.isFinite(at)) return null;
  const priceUsd = toNumber(t.price_usd);
  const tokens = toNumber(t.base_amount);
  // Base trades came without amount_usd on 2026-09-27; the token amount
  // (already in whole tokens) times its USD price is the same number.
  let amountUsd = toNumber(t.amount_usd);
  if (!Number.isFinite(amountUsd)) amountUsd = tokens * priceUsd;
  if (!Number.isFinite(amountUsd) || !Number.isFinite(priceUsd)) return null;
  const gas = toNumber(t.fees?.tx_fee_usd);
  return {
    chain: j.chain_id,
    tx,
    at,
    trader,
    side,
    mint,
    amountUsd,
    priceUsd,
    tokens,
    marketCapUsd: toNumber(t.market_cap_usd),
    // On EVM the feed reports gas, not the pool's fee.
    feeUsd: Number.isFinite(gas) ? gas : 0,
    program: (t.protocol ?? 'evm').toLowerCase(),
    symbol: j.symbol ?? '',
    name: j.name ?? '',
    creator: (t.creator_address ?? '').toLowerCase(),
  };
}
