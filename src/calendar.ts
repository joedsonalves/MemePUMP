// The P&L calendar: every closed position lands on the day it closed, in my
// trading time zone (a trade closed at 23:30 in São Paulo belongs to that
// day, although UTC has already turned). Paper and live are kept apart
// unless I ask for both, so simulated money never inflates the real month.
import { dayKey } from './clock.ts';
import type { Store } from './store.ts';

export type CalendarMode = 'paper' | 'live' | 'all';

export interface DayPnl {
  day: string;
  trades: number;
  wins: number;
  losses: number;
  pnlUsd: number;
  costUsd: number;
  bestUsd: number;
  worstUsd: number;
}

export interface MonthPnl {
  year: number;
  month: number;
  mode: CalendarMode;
  days: DayPnl[];
  totals: {
    pnlUsd: number;
    trades: number;
    wins: number;
    losses: number;
    winRatePct: number | null;
    greenDays: number;
    redDays: number;
    bestDay: { day: string; pnlUsd: number } | null;
    worstDay: { day: string; pnlUsd: number } | null;
  };
  years: number[];
}

export function monthPnl(store: Store, year: number, month: number, timeZone: string, mode: CalendarMode): MonthPnl {
  // A day of margin on each side, then the day key decides: time zones move
  // the edges of a month by a few hours.
  const from = Date.UTC(year, month - 1, 1) - 86_400_000;
  const to = Date.UTC(year, month, 1) + 86_400_000;
  const prefix = `${year}-${String(month).padStart(2, '0')}-`;
  const rows = store.all<{ closed_at: number; pnl_usd: number | null; cost_usd: number | null }>(
    `select closed_at, pnl_usd, cost_usd from positions where status = 'closed' and closed_at >= ? and closed_at < ?${mode === 'all' ? '' : ' and mode = ?'}`,
    ...(mode === 'all' ? [from, to] : [from, to, mode]),
  );
  const byDay = new Map<string, DayPnl>();
  for (const r of rows) {
    const day = dayKey(r.closed_at, timeZone);
    if (!day.startsWith(prefix)) continue;
    const pnl = r.pnl_usd ?? 0;
    let d = byDay.get(day);
    if (!d) {
      d = { day, trades: 0, wins: 0, losses: 0, pnlUsd: 0, costUsd: 0, bestUsd: pnl, worstUsd: pnl };
      byDay.set(day, d);
    }
    d.trades++;
    if (pnl > 0) d.wins++;
    else d.losses++;
    d.pnlUsd += pnl;
    d.costUsd += r.cost_usd ?? 0;
    d.bestUsd = Math.max(d.bestUsd, pnl);
    d.worstUsd = Math.min(d.worstUsd, pnl);
  }
  const days = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
  const trades = days.reduce((a, d) => a + d.trades, 0);
  const wins = days.reduce((a, d) => a + d.wins, 0);
  const pick = (better: (a: DayPnl, b: DayPnl) => boolean) =>
    days.length ? days.reduce((a, d) => (better(d, a) ? d : a)) : null;
  const best = pick((a, b) => a.pnlUsd > b.pnlUsd);
  const worst = pick((a, b) => a.pnlUsd < b.pnlUsd);
  const span = store.get<{ lo: number | null; hi: number | null }>("select min(closed_at) as lo, max(closed_at) as hi from positions where status = 'closed'");
  const years: number[] = [];
  const nowYear = Number(dayKey(Date.now(), timeZone).slice(0, 4));
  const lo = span?.lo ? Number(dayKey(span.lo, timeZone).slice(0, 4)) : nowYear;
  const hi = Math.max(nowYear, span?.hi ? Number(dayKey(span.hi, timeZone).slice(0, 4)) : nowYear);
  for (let y = Math.min(lo, nowYear); y <= hi; y++) years.push(y);
  return {
    year,
    month,
    mode,
    days,
    totals: {
      pnlUsd: days.reduce((a, d) => a + d.pnlUsd, 0),
      trades,
      wins,
      losses: trades - wins,
      winRatePct: trades ? (wins / trades) * 100 : null,
      greenDays: days.filter((d) => d.pnlUsd > 0).length,
      redDays: days.filter((d) => d.pnlUsd < 0).length,
      bestDay: best ? { day: best.day, pnlUsd: best.pnlUsd } : null,
      worstDay: worst ? { day: worst.day, pnlUsd: worst.pnlUsd } : null,
    },
    years,
  };
}
