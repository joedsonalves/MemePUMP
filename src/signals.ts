// A target's buy becomes a signal, and a signal is either copied or skipped
// with a reason. The gates run in a fixed order so the reason on screen is
// always the first thing that stopped it. The reasons are in Portuguese
// because I read them on the dashboard.
import { PUMP_PROGRAMS, feeRate, type Trade } from './feed/trade.ts';
import type { SettingsValues } from './settings.ts';
import type { Store } from './store.ts';
import type { TargetRow } from './targets.ts';

export interface GateContext {
  settings: SettingsValues;
  now: number;
  target: Pick<TargetRow, 'paused'>;
  enginePaused: boolean;
  inPosition: boolean;
  // Live mode only: a sweep is due and I have not withdrawn it yet.
  sweepPending: boolean;
  // How many times I already entered this coin today (São Paulo day).
  entriesToday: number;
  // Whether the lab cleared this target, and whether that matters (LAB_GATE).
  lab?: { gate: boolean; cleared: boolean };
}

export type Decision = { copy: true; reason?: undefined } | { copy: false; reason: string };

const usd = (n: number) => `US$ ${n.toFixed(2)}`;

// The feed stamps trades in whole seconds and coins in milliseconds, so "the
// same moment" is two seconds either way. A sniper that waits even a few
// seconds after the launch is outside it.
export const LAUNCH_WINDOW_MS = 2000;

export function decide(trade: Trade, ctx: GateContext): Decision {
  const s = ctx.settings;
  if (trade.side !== 'buy') return { copy: false, reason: 'não é compra' };
  // On the green seal I copy nobody, but the targets' buys are still worth
  // keeping: they are what I compare the two entries with.
  if (s.STRATEGY !== 'copy') return { copy: false, reason: 'entrada em selo verde: não copio alvos' };
  if (ctx.target.paused) return { copy: false, reason: 'alvo pausado' };
  // A creator buying its own coin at launch is not a trader choosing a coin;
  // on 2026-09-28 that buy was followed by the creator's dump within seconds.
  // Comparing the creator is not enough: pump.fun's CreateV2 lets the
  // launcher name any address as the coin's creator, and Gladey names a
  // throwaway one each time. So a buy in the same moment the coin was born is
  // treated as the launch buy it is, whoever the feed calls the creator.
  if (s.SKIP_CREATOR_BUYS) {
    if (trade.creator && trade.creator.toLowerCase() === trade.trader.toLowerCase()) {
      return { copy: false, reason: 'alvo é o criador da moeda (compra do dev)' };
    }
    const born = trade.coinCreatedAt ?? 0;
    if (born > 0 && Math.abs(trade.at - born) <= LAUNCH_WINDOW_MS) {
      return { copy: false, reason: 'compra no lançamento da moeda (mesmo segundo da criação)' };
    }
  }
  if (s.MIN_TARGET_BUY_USD > 0 && trade.amountUsd < s.MIN_TARGET_BUY_USD) {
    return { copy: false, reason: `abaixo do mínimo (${usd(trade.amountUsd)} < ${usd(s.MIN_TARGET_BUY_USD)})` };
  }
  if (s.ALLOWED_CHAINS === 'solana' && trade.chain !== 'solana') return { copy: false, reason: `rede fora do filtro (${trade.chain})` };
  if (s.ALLOWED_PROGRAMS === 'pump' && !(trade.chain === 'solana' && PUMP_PROGRAMS.has(trade.program))) {
    return { copy: false, reason: `moeda fora do pump.fun (${trade.program})` };
  }
  const ageSec = (ctx.now - trade.at) / 1000;
  if (s.MAX_SIGNAL_AGE_SEC > 0 && ageSec > s.MAX_SIGNAL_AGE_SEC) return { copy: false, reason: `sinal velho (${Math.round(ageSec)}s)` };
  if (ctx.lab?.gate && !ctx.lab.cleared) return { copy: false, reason: 'laboratório: carteira sem lucro comprovado' };
  if (ctx.enginePaused) return { copy: false, reason: 'bot pausado' };
  if (ctx.sweepPending) return { copy: false, reason: 'resgate pendente' };
  if (ctx.inPosition) return { copy: false, reason: 'em posição' };
  if (s.ENTRIES_PER_COIN_PER_DAY > 0 && ctx.entriesToday >= s.ENTRIES_PER_COIN_PER_DAY) return { copy: false, reason: 'já operada hoje' };
  return { copy: true };
}

export interface SignalRow {
  id: number;
  received_at: number;
  trade_at: number | null;
  chain: string;
  target_id: number | null;
  target_sol: string;
  trader: string;
  mint: string;
  symbol: string | null;
  name: string | null;
  amount_usd: number | null;
  price_usd: number | null;
  market_cap_usd: number | null;
  fee_rate: number | null;
  program: string | null;
  tx: string;
  decision: 'copy' | 'skip';
  reason: string | null;
  position_id: number | null;
  creator: string | null;
  coin_created_at: number | null;
}

// The same trade can reach me twice (a reconnect replays nothing, but two
// targets can share a transaction). The unique index makes the second one a
// no-op, and null tells the caller not to act on it again.
export function recordSignal(store: Store, trade: Trade, target: Pick<TargetRow, 'id' | 'sol_address'>, d: Decision, now: number): SignalRow | null {
  const r = store.run(
    `insert or ignore into signals (received_at, trade_at, chain, target_id, target_sol, trader, mint, symbol, name, amount_usd, price_usd, market_cap_usd, fee_rate, program, tx, decision, reason, creator, coin_created_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    now,
    trade.at,
    trade.chain,
    target.id,
    target.sol_address,
    trade.trader,
    trade.mint,
    trade.symbol || null,
    trade.name || null,
    trade.amountUsd,
    trade.priceUsd,
    Number.isFinite(trade.marketCapUsd) ? trade.marketCapUsd : null,
    feeRate(trade),
    trade.program,
    trade.tx,
    d.copy ? 'copy' : 'skip',
    d.copy ? null : d.reason,
    trade.creator || null,
    trade.coinCreatedAt || null,
  );
  if (r.changes === 0) return null;
  return store.get<SignalRow>('select * from signals where id = ?', r.lastId) ?? null;
}

// A later gate — the optional profile check, a failed buy — can turn a copy
// into a skip; the reason is kept on the same row.
export function markSignal(store: Store, id: number, decision: 'copy' | 'skip', reason: string | null, positionId: number | null = null): void {
  store.run('update signals set decision = ?, reason = ?, position_id = coalesce(?, position_id) where id = ?', decision, reason, positionId, id);
}

export function recentSignals(store: Store, limit = 100): SignalRow[] {
  return store.all<SignalRow>('select * from signals order by id desc limit ?', limit);
}

// Entries that count against "one per coin per day": a failed buy never
// entered, so it does not count.
export function entriesToday(store: Store, mint: string, day: string): number {
  return store.get<{ n: number }>("select count(*) as n from positions where mint = ? and day = ? and status != 'failed'", mint, day)?.n ?? 0;
}
