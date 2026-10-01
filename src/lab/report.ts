// The lab report: every buy signal of the last LAB_DAYS days, and every coin
// that got the green seal, replayed on 1-second bars with the settings of
// now — the exits, the stake, the delays, the impact and the fees — grouped
// by source (each wallet, the seal) with a verdict: a source is cleared to
// trade only when its replay grows the bank. With LAB_GATE on, the engine
// enters nothing else. On 2026-10-01 the first four days said no wallet
// was worth following at my speed; this keeps asking, every few hours.
import { dayKey } from '../clock.ts';
import { PUMP_PROGRAMS } from '../feed/trade.ts';
import type { Bar, PumpApi } from '../pumpapi.ts';
import type { SettingsValues } from '../settings.ts';
import { LAUNCH_WINDOW_MS } from '../signals.ts';
import type { Store } from '../store.ts';
import { costsFrom, replayEntry, ruleFrom, summarize, type Summary } from './replay.ts';

export const SOLANA_CAIP = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
// How much of each coin is replayed: a little before the signal, and the
// half hour after it, long enough for every exit I run.
const BEFORE_MS = 30_000;
const AFTER_MS = 30 * 60_000;
export const SEAL_SOURCE = 'seal';

export interface SourceResult {
  key: string;
  label: string;
  summary: Summary;
  byDay: { day: string; n: number; evPct: number }[];
  cleared: boolean;
  why: string;
}

export interface LabReport {
  at: number;
  days: number;
  rule: string;
  stakePct: number;
  // Signals I could replay, and those I could not (no bars, too recent).
  replayed: number;
  unreplayable: number;
  overall: Summary;
  sources: SourceResult[];
}

interface Event {
  source: string;
  label: string;
  chain: string;
  mint: string;
  at: number;
  feeRate: number;
}

type Lab = Pick<SettingsValues, 'LAB_DAYS' | 'LAB_MIN_TRADES' | 'LAB_MAX_PER_SOURCE' | 'STAKE_PCT' | 'TIMEZONE' | 'MIN_TARGET_BUY_USD' | 'SKIP_CREATOR_BUYS' | 'ALLOWED_CHAINS' | 'ALLOWED_PROGRAMS' | 'STOP_LOSS_PCT' | 'EXIT_MODE' | 'TAKE_PROFIT_PCT' | 'TRAIL_PCT' | 'MAX_HOLD_MIN' | 'PAPER_ENTRY_DELAY_SEC' | 'PAPER_EXIT_DELAY_SEC' | 'PAPER_IMPACT_PCT'>;

// The signals the engine would have looked at: the gates about the signal
// itself, not about the moment (in a position, already traded, paused).
export function labEvents(store: Store, s: Lab, now: number): Event[] {
  const from = now - s.LAB_DAYS * 86_400_000;
  const ready = now - AFTER_MS;
  const rows = store.all<{ mint: string; chain: string; at: number; usd: number; program: string; fee: number | null; creator: string | null; born: number | null; target: string; who: string | null }>(
    `select s.mint, s.chain, s.trade_at as at, s.amount_usd as usd, s.program, s.fee_rate as fee, s.creator, s.coin_created_at as born, s.target_sol as target,
            (select t.username from targets t where t.sol_address = s.target_sol and t.username is not null order by t.id desc limit 1) as who
       from signals s where s.trade_at >= ? and s.trade_at <= ? order by s.trade_at`,
    from,
    ready,
  );
  const out: Event[] = [];
  for (const r of rows) {
    if (s.MIN_TARGET_BUY_USD > 0 && r.usd < s.MIN_TARGET_BUY_USD) continue;
    if (s.SKIP_CREATOR_BUYS && ((r.creator && r.creator === r.target) || (r.born && Math.abs(r.at - r.born) <= LAUNCH_WINDOW_MS))) continue;
    if (s.ALLOWED_CHAINS === 'solana' && r.chain !== 'solana') continue;
    if (s.ALLOWED_PROGRAMS === 'pump' && !(r.chain === 'solana' && PUMP_PROGRAMS.has(r.program))) continue;
    out.push({ source: r.target, label: r.who ?? r.target.slice(0, 6), chain: r.chain === 'solana' ? SOLANA_CAIP : r.chain, mint: r.mint, at: r.at, feeRate: r.fee ?? 0 });
  }
  // The latest LAB_MAX_PER_SOURCE buys of each wallet are enough to judge it.
  // With the top 100 tracked, about 220 buys an hour arrive; replaying them
  // all would take more of pump.fun's 60 requests a minute than a run has.
  if (s.LAB_MAX_PER_SOURCE > 0) {
    const kept = new Map<string, number>();
    for (let i = out.length - 1; i >= 0; i--) {
      const n = (kept.get(out[i]!.source) ?? 0) + 1;
      kept.set(out[i]!.source, n);
      if (n > s.LAB_MAX_PER_SOURCE) out.splice(i, 1);
    }
  }
  const seals = store.all<{ mint: string; chain: string | null; at: number }>(
    "select mint, chain, first_seen_at as at from verified_coins where origin = 'fresh' and first_seen_at >= ? and first_seen_at <= ?",
    from,
    ready,
  );
  for (const v of seals) {
    if (!v.chain || v.chain === 'evm') continue;
    out.push({ source: SEAL_SOURCE, label: 'selo verde', chain: v.chain === 'solana' ? SOLANA_CAIP : v.chain, mint: v.mint, at: v.at, feeRate: 0 });
  }
  return out;
}

// The stretches of a coin still missing from the cache, merged.
function missing(store: Store, mint: string, times: number[]): [number, number][] {
  const have = store.all<{ from_t: number; to_t: number }>('select from_t, to_t from lab_fetched where mint = ?', mint);
  const want = times
    .map((t) => [t - BEFORE_MS, t + AFTER_MS] as [number, number])
    .filter(([a, b]) => !have.some((h) => h.from_t <= a && h.to_t >= b))
    .sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const w of want) {
    const last = merged[merged.length - 1];
    if (last && w[0] <= last[1]) last[1] = Math.max(last[1], w[1]);
    else merged.push([...w]);
  }
  return merged;
}

// A stretch that fails (pump.fun answers 503 when its candle lane is down)
// is not marked as fetched: its signals count as unreplayable this time and
// are fetched again on the next run. One bad coin never sinks the report.
export async function fetchBars(store: Store, api: Pick<PumpApi, 'getCandles'>, chain: string, mint: string, times: number[]): Promise<{ requests: number; failed: number }> {
  let requests = 0;
  let failed = 0;
  for (const [a, b] of missing(store, mint, times)) {
    let to = b;
    let ok = true;
    for (let guard = 0; guard < 8 && to > a; guard++) {
      let page;
      try {
        page = await api.getCandles(chain, mint, { res: '1s', to, count: 1000 });
      } catch {
        ok = false;
        break;
      }
      requests++;
      const { bars, hasOlder } = page;
      if (!bars.length) break;
      store.tx(() => {
        for (const x of bars) store.run('insert or replace into lab_bars (mint, t, o, h, l, c, v, n) values (?, ?, ?, ?, ?, ?, ?, ?)', mint, x.t, x.o, x.h, x.l, x.c, x.volumeUsd, x.trades);
      });
      if (!hasOlder || bars[0]!.t <= a) break;
      to = bars[0]!.t - 1000;
    }
    if (ok) store.run('insert into lab_fetched (mint, from_t, to_t) values (?, ?, ?)', mint, a, b);
    else failed++;
  }
  return { requests, failed };
}

export function barsOf(store: Store, mint: string, from: number, to: number): Bar[] {
  return store
    .all<{ t: number; o: number; h: number; l: number; c: number; v: number; n: number }>('select t, o, h, l, c, v, n from lab_bars where mint = ? and t >= ? and t <= ? order by t', mint, from, to)
    .map((r) => ({ t: r.t, o: r.o, h: r.h, l: r.l, c: r.c, volumeUsd: r.v, trades: r.n }));
}

export function verdict(sum: Summary, minTrades: number): { cleared: boolean; why: string } {
  if (sum.n < minTrades) return { cleared: false, why: `só ${sum.n} sinais replayáveis (mínimo ${minTrades})` };
  if (sum.evPct <= 0) return { cleared: false, why: `perde em média ${sum.evPct.toFixed(1)}% por operação` };
  if (sum.logGrowthPct <= 0) return { cleared: false, why: 'média positiva, mas as perdas encolhem a banca' };
  return { cleared: true, why: `cresce a banca ${sum.logGrowthPct.toFixed(2)}% por operação` };
}

export async function buildLabReport(deps: { store: Store; api: Pick<PumpApi, 'getCandles'>; settings: Lab; now: number; onProgress?: (done: number, total: number) => void }): Promise<LabReport> {
  const { store, api, settings: s, now } = deps;
  const events = labEvents(store, s, now);
  const byMint = new Map<string, Event[]>();
  for (const e of events) byMint.set(e.mint, [...(byMint.get(e.mint) ?? []), e]);
  let done = 0;
  for (const [mint, es] of byMint) {
    await fetchBars(store, api, es[0]!.chain, mint, es.map((e) => e.at));
    deps.onProgress?.(++done, byMint.size);
  }
  // Only a signal whose whole stretch is in the cache is replayed; a partial
  // one would be judged on bars that stop halfway.
  const covered = (mint: string, at: number) =>
    !!store.get('select 1 from lab_fetched where mint = ? and from_t <= ? and to_t >= ? limit 1', mint, at - BEFORE_MS, at + AFTER_MS);
  const rule = ruleFrom(s);
  const results = new Map<string, { label: string; rets: { day: string; r: number }[] }>();
  const all: number[] = [];
  let unreplayable = 0;
  for (const [mint, es] of byMint) {
    for (const e of es) {
      if (!covered(mint, e.at)) {
        unreplayable++;
        continue;
      }
      const bars = barsOf(store, mint, e.at - BEFORE_MS, e.at + AFTER_MS + 60_000);
      const r = replayEntry(bars, e.at, rule, costsFrom(s, e.feeRate));
      if (!r) {
        unreplayable++;
        continue;
      }
      all.push(r.ret);
      const g = results.get(e.source) ?? { label: e.label, rets: [] };
      g.rets.push({ day: dayKey(e.at, s.TIMEZONE), r: r.ret });
      results.set(e.source, g);
    }
  }
  // Signals to judge and none of them replayable is pump.fun failing, not a
  // verdict; the previous report stays in force.
  if (events.length && !all.length) throw new Error(`nenhum dos ${events.length} sinais pôde ser refeito (candles indisponíveis)`);
  const sources: SourceResult[] = [...results].map(([key, g]) => {
    const summary = summarize(g.rets.map((x) => x.r), s.STAKE_PCT);
    const days = [...new Set(g.rets.map((x) => x.day))].sort();
    const byDay = days.map((day) => {
      const d = summarize(g.rets.filter((x) => x.day === day).map((x) => x.r), s.STAKE_PCT);
      return { day, n: d.n, evPct: d.evPct };
    });
    return { key, label: g.label, summary, byDay, ...verdict(summary, s.LAB_MIN_TRADES) };
  });
  sources.sort((a, b) => Number(b.cleared) - Number(a.cleared) || b.summary.logGrowthPct - a.summary.logGrowthPct);
  const ruleText = s.EXIT_MODE === 'trailing' ? `trailing +${s.TAKE_PROFIT_PCT}%/${s.TRAIL_PCT}%, stop ${s.STOP_LOSS_PCT}%` : `stop win +${s.TAKE_PROFIT_PCT}%, stop ${s.STOP_LOSS_PCT}%`;
  const report: LabReport = { at: now, days: s.LAB_DAYS, rule: ruleText + (s.MAX_HOLD_MIN > 0 ? `, máx. ${s.MAX_HOLD_MIN} min` : ''), stakePct: s.STAKE_PCT, replayed: all.length, unreplayable, overall: summarize(all, s.STAKE_PCT), sources };
  store.run('insert into lab_reports (at, report) values (?, ?)', now, JSON.stringify(report));
  return report;
}

export function lastLabReport(store: Store): LabReport | null {
  const r = store.get<{ report: string }>('select report from lab_reports order by id desc limit 1');
  return r ? (JSON.parse(r.report) as LabReport) : null;
}

// Whether a source may trade: cleared in the latest report. No report yet
// means nothing has proven itself, so nothing is cleared.
export function isCleared(report: LabReport | null, source: string): boolean {
  return !!report?.sources.find((x) => x.key === source)?.cleared;
}
