// My positions. There is at most one open at a time (ADR 004), and its
// status only moves forward: opening → open → closing → closed, or
// opening → failed when the buy never happened.
import type { SettingsValues } from './settings.ts';
import type { Store } from './store.ts';

export type PositionStatus = 'opening' | 'open' | 'closing' | 'closed' | 'failed';
export type ExitReason = 'tp' | 'sl' | 'time' | 'manual' | 'target_sold';

export const EXIT_LABELS: Record<ExitReason, string> = {
  tp: 'take profit',
  sl: 'stop loss',
  time: 'tempo máximo',
  manual: 'venda manual',
  target_sold: 'alvo vendeu',
};

export interface PositionRow {
  id: number;
  signal_id: number | null;
  mode: 'paper' | 'live';
  chain: string;
  mint: string;
  symbol: string | null;
  name: string | null;
  target_sol: string | null;
  status: PositionStatus;
  day: string;
  opened_at: number;
  cost_usd: number | null;
  tokens: number | null;
  entry_price_usd: number | null;
  fee_rate: number | null;
  last_price_usd: number | null;
  last_price_at: number | null;
  peak_price_usd: number | null;
  closed_at: number | null;
  exit_reason: ExitReason | null;
  proceeds_usd: number | null;
  pnl_usd: number | null;
  error: string | null;
  latency: string | null;
}

export interface ExitCall {
  reason: ExitReason;
  valueUsd: number;
  pnlPct: number;
}

// Market value against what I spent: the way pump.fun shows P&L, so my
// numbers and the site's agree.
export function valueUsd(p: Pick<PositionRow, 'tokens'>, priceUsd: number): number {
  return (p.tokens ?? 0) * priceUsd;
}

export function pnlPct(p: Pick<PositionRow, 'tokens' | 'cost_usd'>, priceUsd: number): number {
  const cost = p.cost_usd ?? 0;
  return cost > 0 ? ((valueUsd(p, priceUsd) - cost) / cost) * 100 : 0;
}

// The automatic exits. Each rule is off at 0. The manual sell and the
// target-sold exit do not come through here: they are orders, not readings.
export function evaluateExit(
  p: Pick<PositionRow, 'tokens' | 'cost_usd' | 'opened_at'>,
  priceUsd: number,
  now: number,
  s: Pick<SettingsValues, 'TAKE_PROFIT_PCT' | 'STOP_LOSS_PCT' | 'MAX_HOLD_MIN'>,
): ExitCall | null {
  const cost = p.cost_usd ?? 0;
  if (!(cost > 0) || !(priceUsd > 0) || !((p.tokens ?? 0) > 0)) return null;
  const value = valueUsd(p, priceUsd);
  const pct = ((value - cost) / cost) * 100;
  if (s.TAKE_PROFIT_PCT > 0 && pct >= s.TAKE_PROFIT_PCT) return { reason: 'tp', valueUsd: value, pnlPct: pct };
  if (s.STOP_LOSS_PCT > 0 && pct <= -s.STOP_LOSS_PCT) return { reason: 'sl', valueUsd: value, pnlPct: pct };
  if (s.MAX_HOLD_MIN > 0 && now - p.opened_at >= s.MAX_HOLD_MIN * 60_000) return { reason: 'time', valueUsd: value, pnlPct: pct };
  return null;
}

export interface NewPosition {
  signal_id: number | null;
  mode: 'paper' | 'live';
  chain: string;
  mint: string;
  symbol: string;
  name: string;
  target_sol: string;
  day: string;
  opened_at: number;
}

export interface Fill {
  cost_usd: number;
  tokens: number;
  entry_price_usd: number;
  fee_rate: number;
  latency?: Record<string, number>;
}

export class Positions {
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  // The one position that is not finished, if any.
  current(): PositionRow | undefined {
    return this.store.get<PositionRow>("select * from positions where status in ('opening', 'open', 'closing') order by id desc limit 1");
  }

  get(id: number): PositionRow | undefined {
    return this.store.get<PositionRow>('select * from positions where id = ?', id);
  }

  create(p: NewPosition): PositionRow {
    const { lastId } = this.store.run(
      "insert into positions (signal_id, mode, chain, mint, symbol, name, target_sol, status, day, opened_at) values (?, ?, ?, ?, ?, ?, ?, 'opening', ?, ?)",
      p.signal_id,
      p.mode,
      p.chain,
      p.mint,
      p.symbol || null,
      p.name || null,
      p.target_sol,
      p.day,
      p.opened_at,
    );
    return this.get(lastId)!;
  }

  fill(id: number, f: Fill, at: number): PositionRow {
    this.store.run(
      "update positions set status = 'open', cost_usd = ?, tokens = ?, entry_price_usd = ?, fee_rate = ?, last_price_usd = ?, last_price_at = ?, peak_price_usd = ?, latency = ? where id = ?",
      f.cost_usd,
      f.tokens,
      f.entry_price_usd,
      f.fee_rate,
      f.entry_price_usd,
      at,
      f.entry_price_usd,
      f.latency ? JSON.stringify(f.latency) : null,
      id,
    );
    return this.get(id)!;
  }

  fail(id: number, error: string, latency?: Record<string, number>): void {
    this.store.run("update positions set status = 'failed', error = ?, latency = coalesce(?, latency) where id = ?", error, latency ? JSON.stringify(latency) : null, id);
  }

  markClosing(id: number, reason: ExitReason): boolean {
    // Only an open position can start closing; this is what lets the manual
    // sell and the take profit race safely — the second one finds it closing.
    return this.store.run("update positions set status = 'closing', exit_reason = ? where id = ? and status = 'open'", reason, id).changes === 1;
  }

  // A sell that did not go through puts the position back to open, with the
  // reason on screen.
  reopen(id: number, error: string): void {
    this.store.run("update positions set status = 'open', exit_reason = null, error = ? where id = ? and status = 'closing'", error, id);
  }

  close(id: number, proceedsUsd: number, at: number): PositionRow {
    const p = this.get(id)!;
    const pnl = proceedsUsd - (p.cost_usd ?? 0);
    this.store.run("update positions set status = 'closed', proceeds_usd = ?, pnl_usd = ?, closed_at = ?, error = null where id = ?", proceedsUsd, pnl, at, id);
    return this.get(id)!;
  }

  updatePrice(id: number, priceUsd: number, at: number): void {
    this.store.run('update positions set last_price_usd = ?, last_price_at = ?, peak_price_usd = max(coalesce(peak_price_usd, 0), ?) where id = ?', priceUsd, at, priceUsd, id);
  }

  setLatency(id: number, latency: Record<string, number>): void {
    this.store.run('update positions set latency = ? where id = ?', JSON.stringify(latency), id);
  }

  recordTrade(t: { position_id: number; side: 'buy' | 'sell'; mode: string; at: number; usd: number; tokens: number; price_usd: number; fee_usd: number; tx: string | null; source: string }): void {
    this.store.run(
      'insert into trades (position_id, side, mode, at, usd, tokens, price_usd, fee_usd, tx, source) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      t.position_id,
      t.side,
      t.mode,
      t.at,
      t.usd,
      t.tokens,
      t.price_usd,
      t.fee_usd,
      t.tx,
      t.source,
    );
  }

  history(limit = 50): PositionRow[] {
    return this.store.all<PositionRow>('select * from positions order by id desc limit ?', limit);
  }

  dayStats(day: string): { wins: number; losses: number; pnlUsd: number; trades: number } {
    const r = this.store.get<{ wins: number; losses: number; pnl: number; n: number }>(
      "select sum(case when pnl_usd > 0 then 1 else 0 end) as wins, sum(case when pnl_usd <= 0 then 1 else 0 end) as losses, coalesce(sum(pnl_usd), 0) as pnl, count(*) as n from positions where day = ? and status = 'closed'",
      day,
    );
    return { wins: r?.wins ?? 0, losses: r?.losses ?? 0, pnlUsd: r?.pnl ?? 0, trades: r?.n ?? 0 };
  }
}
