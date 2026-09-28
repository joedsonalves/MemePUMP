// The bankroll and the sweeps to Phantom. My rule: keep the base in the
// pump.fun wallet and send everything above it to Phantom — when the balance
// reaches the ceiling, or at the day change if it never did.
//
// Paper: the sweep is simulated end to end — the balance drops to the base
// and a simulated Phantom balance grows.
// Live: nothing withdraws money automatically yet, so a due sweep becomes
// "pending": entries stop until I withdraw by hand on pump.fun and confirm,
// because MAX would otherwise put the money I meant to keep back at risk.
import { dayKey } from './clock.ts';
import type { Settings } from './settings.ts';
import type { Store } from './store.ts';

export interface BankState {
  balance_usd: number;
  phantom_usd: number;
  updated_at: number;
}

export type SweepReason = 'teto' | 'virada do dia' | 'manual';
export type SweepStatus = 'simulated' | 'pending' | 'done' | 'ignored';

export interface SweepRow {
  id: number;
  at: number;
  day: string;
  amount_usd: number;
  reason: SweepReason;
  balance_before: number;
  balance_after: number;
  mode: 'paper' | 'live';
  status: SweepStatus;
}

const DAY_META = 'sweep_day';

export class Bank {
  private readonly store: Store;
  private readonly settings: Settings;
  private readonly now: () => number;

  constructor(store: Store, settings: Settings, now: () => number = Date.now) {
    this.store = store;
    this.settings = settings;
    this.now = now;
    if (!this.store.get('select 1 from bank where id = 1')) {
      this.store.run('insert into bank (id, balance_usd, phantom_usd, updated_at) values (1, ?, 0, ?)', settings.get('BANK_BASE_USD'), this.now());
    }
  }

  state(): BankState {
    return this.store.get<BankState>('select balance_usd, phantom_usd, updated_at from bank where id = 1')!;
  }

  // Live mode reads the real balance from the pump.fun page and stores it here.
  setBalance(usd: number): void {
    this.store.run('update bank set balance_usd = ?, updated_at = ? where id = 1', usd, this.now());
  }

  // Paper: the entry takes the cash out, the exit puts the proceeds back.
  debit(usd: number): void {
    this.store.run('update bank set balance_usd = max(0, balance_usd - ?), updated_at = ? where id = 1', usd, this.now());
  }

  credit(usd: number): void {
    this.store.run('update bank set balance_usd = balance_usd + ?, updated_at = ? where id = 1', usd, this.now());
  }

  pending(): SweepRow | undefined {
    return this.store.get<SweepRow>("select * from sweeps where status = 'pending' order by id desc limit 1");
  }

  history(limit = 30): SweepRow[] {
    return this.store.all<SweepRow>('select * from sweeps order by id desc limit ?', limit);
  }

  // Called when I am flat (no position). Returns the sweep it made, if any.
  // The day-change sweep waits for a flat moment: the stored day only moves
  // forward when I am flat, so a position open at midnight is swept after it
  // closes.
  check(flat: boolean): SweepRow | null {
    const s = this.settings.all();
    const today = dayKey(this.now(), s.TIMEZONE);
    const lastDay = this.store.getMeta(DAY_META);
    if (!flat) return null;
    if (lastDay === undefined) {
      this.store.setMeta(DAY_META, today);
      if (!s.SWEEPS_ENABLED) return null;
    } else if (!s.SWEEPS_ENABLED) {
      this.store.setMeta(DAY_META, today);
      return null;
    }
    if (this.pending()) return null;
    const { balance_usd } = this.state();
    const excess = balance_usd - s.BANK_BASE_USD;
    let made: SweepRow | null = null;
    if (s.SWEEP_CEILING_USD > 0 && balance_usd >= s.SWEEP_CEILING_USD && excess > 0) {
      made = this.sweep(excess, 'teto');
    } else if (lastDay !== undefined && lastDay < today && s.SWEEP_ON_DAY_CHANGE && excess > 0) {
      made = this.sweep(excess, 'virada do dia');
    }
    this.store.setMeta(DAY_META, today);
    return made;
  }

  // The "Resgatar" button: everything above the base, now.
  sweepNow(): SweepRow | null {
    if (this.pending()) return null;
    const excess = this.state().balance_usd - this.settings.get('BANK_BASE_USD');
    return excess > 0 ? this.sweep(excess, 'manual') : null;
  }

  // I withdrew it by hand on pump.fun.
  confirmPending(): SweepRow | null {
    const p = this.pending();
    if (!p) return null;
    this.store.run("update sweeps set status = 'done' where id = ?", p.id);
    this.store.run('update bank set phantom_usd = phantom_usd + ?, updated_at = ? where id = 1', p.amount_usd, this.now());
    return this.store.get<SweepRow>('select * from sweeps where id = ?', p.id) ?? null;
  }

  ignorePending(): void {
    this.store.run("update sweeps set status = 'ignored' where status = 'pending'");
  }

  // Starts the paper simulation over from the base.
  resetPaper(): void {
    this.store.run('update bank set balance_usd = ?, phantom_usd = 0, updated_at = ? where id = 1', this.settings.get('BANK_BASE_USD'), this.now());
  }

  private sweep(amount: number, reason: SweepReason): SweepRow {
    const mode = this.settings.get('MODE');
    const before = this.state().balance_usd;
    const at = this.now();
    const day = dayKey(at, this.settings.get('TIMEZONE'));
    return this.store.tx(() => {
      let after = before;
      let status: SweepStatus = 'pending';
      if (mode === 'paper') {
        after = before - amount;
        status = 'simulated';
        this.store.run('update bank set balance_usd = ?, phantom_usd = phantom_usd + ?, updated_at = ? where id = 1', after, amount, at);
      }
      const { lastId } = this.store.run(
        'insert into sweeps (at, day, amount_usd, reason, balance_before, balance_after, mode, status) values (?, ?, ?, ?, ?, ?, ?, ?)',
        at,
        day,
        amount,
        reason,
        before,
        after,
        mode,
        status,
      );
      return this.store.get<SweepRow>('select * from sweeps where id = ?', lastId)!;
    });
  }
}
