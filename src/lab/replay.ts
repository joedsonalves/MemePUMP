// The lab's replay: one entry on 1-second bars, with the delays, fees and
// impact a live trade has, and the same exit rules the engine runs. It is
// conservative on purpose, because a replay that flatters the strategy is
// worse than none:
//  - the entry fills at the close of the second the delay ends in, plus impact;
//  - inside a bar the low comes before the high, so a stop is checked against
//    the peak known before the bar, and hit first;
//  - an exit is decided on a bar and fills the exit delay later, at that
//    second's close minus impact — which is how a 10% stop fills at −15%.
// Built on 2026-10-01, when replaying the first four days showed that copying
// the leaderboard loses at any speed ("The first four days, replayed").
import type { Bar } from '../pumpapi.ts';
import type { SettingsValues } from '../settings.ts';

export interface ExitRule {
  stopPct: number;
  mode: 'tp' | 'trailing';
  takeProfitPct: number;
  trailPct: number;
  maxHoldSec: number;
}

export interface Costs {
  entryDelaySec: number;
  exitDelaySec: number;
  impactPct: number;
  feeRate: number;
}

export interface Replayed {
  // Net return on the money put in, after fees and impact.
  ret: number;
  reason: 'sl' | 'tp' | 'trail' | 'time' | 'horizon';
  heldMs: number;
}

// The exit rule and costs as the settings say them now.
export function ruleFrom(s: Pick<SettingsValues, 'STOP_LOSS_PCT' | 'EXIT_MODE' | 'TAKE_PROFIT_PCT' | 'TRAIL_PCT' | 'MAX_HOLD_MIN'>): ExitRule {
  return { stopPct: s.STOP_LOSS_PCT, mode: s.EXIT_MODE, takeProfitPct: s.TAKE_PROFIT_PCT, trailPct: s.TRAIL_PCT, maxHoldSec: s.MAX_HOLD_MIN * 60 };
}

// The feed reaches me about 1.7 s after the block; a paper or live fill comes
// after the execution delay on top of that.
export const FEED_DELAY_SEC = 1.7;

export function costsFrom(s: Pick<SettingsValues, 'PAPER_ENTRY_DELAY_SEC' | 'PAPER_EXIT_DELAY_SEC' | 'PAPER_IMPACT_PCT'>, feeRate: number): Costs {
  return { entryDelaySec: FEED_DELAY_SEC + s.PAPER_ENTRY_DELAY_SEC, exitDelaySec: FEED_DELAY_SEC + s.PAPER_EXIT_DELAY_SEC, impactPct: s.PAPER_IMPACT_PCT, feeRate: feeRate > 0 ? feeRate : 0.0125 };
}

// Index of the last bar opening at or before t, or -1.
export function barAt(bars: Bar[], t: number): number {
  let lo = 0;
  let hi = bars.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid]!.t <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

// null when the bars cannot answer honestly: no trade near the entry, or no
// price at the exit.
export function replayEntry(bars: Bar[], eventAt: number, rule: ExitRule, costs: Costs, horizonSec = 1800): Replayed | null {
  const tEntry = eventAt + costs.entryDelaySec * 1000;
  const iE = barAt(bars, tEntry);
  if (iE < 0 || tEntry - bars[iE]!.t > 60_000) return null;
  const impact = costs.impactPct / 100;
  const pIn = bars[iE]!.c * (1 + impact);
  const tokens = (1 - costs.feeRate) / pIn; // per dollar in
  const value = (p: number) => tokens * p;
  let peak = bars[iE]!.c;
  const end = tEntry + horizonSec * 1000;
  const exitAt = (t: number, reason: Replayed['reason']): Replayed | null => {
    const j = barAt(bars, t + costs.exitDelaySec * 1000);
    if (j < 0) return null;
    return { ret: tokens * bars[j]!.c * (1 - impact) * (1 - costs.feeRate) - 1, reason, heldMs: t - tEntry };
  };
  for (let i = iE + 1; i < bars.length && bars[i]!.t <= end; i++) {
    const b = bars[i]!;
    if (rule.stopPct > 0 && value(b.l) <= 1 - rule.stopPct / 100) return exitAt(b.t, 'sl');
    if (rule.mode === 'trailing' && rule.trailPct > 0) {
      const armed = rule.takeProfitPct > 0 ? value(peak) >= 1 + rule.takeProfitPct / 100 : true;
      if (armed && value(b.l) <= value(peak) - rule.trailPct / 100) return exitAt(b.t, 'trail');
    }
    if (rule.mode === 'tp' && rule.takeProfitPct > 0 && value(b.h) >= 1 + rule.takeProfitPct / 100) return exitAt(b.t, 'tp');
    if (rule.maxHoldSec > 0 && b.t - tEntry >= rule.maxHoldSec * 1000) return exitAt(b.t, 'time');
    peak = Math.max(peak, b.h);
  }
  const last = bars[bars.length - 1]!;
  return exitAt(Math.min(end, last.t), 'horizon');
}

export interface Summary {
  n: number;
  // Average net return per trade, in percent.
  evPct: number;
  medianPct: number;
  winPct: number;
  // What the bank does per trade at this stake, compounded: the number that
  // decides whether a strategy grows money, because a high average with
  // ruinous losses still shrinks it.
  logGrowthPct: number;
}

export function summarize(rets: number[], stakePct: number): Summary {
  const a = rets.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return { n: 0, evPct: 0, medianPct: 0, winPct: 0, logGrowthPct: 0 };
  const f = stakePct / 100;
  return {
    n: a.length,
    evPct: (a.reduce((x, y) => x + y, 0) / a.length) * 100,
    medianPct: a[Math.floor(a.length / 2)]! * 100,
    winPct: (a.filter((x) => x > 0).length / a.length) * 100,
    logGrowthPct: (a.reduce((x, y) => x + Math.log(Math.max(1e-9, 1 + f * y)), 0) / a.length) * 100,
  };
}
