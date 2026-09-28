// Solana trades from pump.fun's UNIFIED server. About 370 of them arrive
// every second and almost none concern me, so the hot path never parses a
// message it does not need: the coin is in the subject, and the trader is
// peeked with one regex before any JSON is touched.
import { parseMaybeTwice, SOLANA_ADDRESS, toNumber, type Trade } from './trade.ts';

export const SOLANA_PROCESSED_SUBJECT = 'unifiedTradeEvent.processed.>';
export const SOLANA_LITE_SUBJECT = 'unifiedTradeEvent.lite.>';

// The payload is JSON inside a JSON string, so the quotes may be escaped.
const TRADER_RE = /userAddress\\?"\s*:\s*\\?"([1-9A-HJ-NP-Za-km-z]{32,44})/;

// 'unifiedTradeEvent.processed.<mint>' or 'unifiedTradeEvent.lite.<mint>'.
export function mintFromSubject(subject: string): string | null {
  const i = subject.indexOf('.', 'unifiedTradeEvent.'.length);
  if (i < 0) return null;
  const mint = subject.slice(i + 1);
  return mint.length > 0 ? mint : null;
}

export function peekSolanaTrader(raw: string): string | null {
  return TRADER_RE.exec(raw)?.[1] ?? null;
}

interface SolanaPayload {
  tx?: string;
  timestamp?: string;
  program?: string;
  mintAddress?: string;
  mint?: string;
  userAddress?: string;
  type?: string;
  amountUsd?: string | number;
  priceUsd?: string | number;
  baseAmount?: string | number;
  marketCapUsd?: string | number;
  marketCap?: string | number;
  protocolFeeUsd?: string | number;
  lpFeeUsd?: string | number;
  creatorFeeUsd?: string | number;
  creatorAddress?: string;
  coinMeta?: { name?: string; symbol?: string; creator?: string; createdTs?: number | string };
}

// A message that is not a well-formed trade becomes null. The caller counts
// those, because a feed that changed its shape looks exactly like a quiet one.
export function parseSolanaTrade(raw: string): Trade | null {
  let j: SolanaPayload;
  try {
    j = parseMaybeTwice(raw) as SolanaPayload;
  } catch {
    return null;
  }
  if (!j || typeof j !== 'object') return null;
  const side = j.type === 'buy' ? 'buy' : j.type === 'sell' ? 'sell' : null;
  const mint = j.mintAddress ?? j.mint;
  const trader = j.userAddress;
  const at = j.timestamp ? Date.parse(j.timestamp) : NaN;
  if (!side || !mint || !trader || !SOLANA_ADDRESS.test(trader) || !j.tx || !Number.isFinite(at)) return null;
  const amountUsd = toNumber(j.amountUsd);
  const priceUsd = toNumber(j.priceUsd);
  if (!Number.isFinite(amountUsd) || !Number.isFinite(priceUsd)) return null;
  const fee = [j.protocolFeeUsd, j.lpFeeUsd, j.creatorFeeUsd].map(toNumber).filter(Number.isFinite).reduce((a, b) => a + b, 0);
  return {
    chain: 'solana',
    tx: j.tx,
    at,
    trader,
    side,
    mint,
    amountUsd,
    priceUsd,
    tokens: toNumber(j.baseAmount),
    marketCapUsd: toNumber(j.marketCapUsd ?? j.marketCap),
    feeUsd: fee,
    program: j.program ?? 'unknown',
    symbol: j.coinMeta?.symbol ?? '',
    name: j.coinMeta?.name ?? '',
    creator: j.creatorAddress ?? j.coinMeta?.creator ?? '',
    coinCreatedAt: toNumber(j.coinMeta?.createdTs) || 0,
  };
}
