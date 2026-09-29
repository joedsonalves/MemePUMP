// What the feed tells me about the coins I care about: their last trade
// price, the next trade after a given moment, and my own fills. One ruler
// prices both ends of every trade — the same feed that triggers the exit
// priced the entry, in paper and in live.
import { feeRate, type Trade } from './feed/trade.ts';

export interface Tick {
  priceUsd: number;
  at: number;
  seenAt: number;
}

interface PriceWaiter {
  mint: string;
  after: number;
  resolve: (t: Tick | undefined) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface FillWaiter {
  mint: string;
  side: 'buy' | 'sell';
  since: number;
  resolve: (t: Trade | null) => void;
  timer: ReturnType<typeof setTimeout>;
  done: boolean;
  filled: boolean;
}

export interface FillWait {
  promise: Promise<Trade | null>;
  seen: () => boolean;
  cancel: () => void;
}

export class Market {
  private readonly last = new Map<string, Tick>();
  // The fee rate of the coin's latest trade that stated one. A copy takes
  // it from the target's trade; a coin on the green seal has no such trade.
  private readonly fees = new Map<string, number>();
  private readonly watched = new Map<string, number>();
  private priceWaiters: PriceWaiter[] = [];
  private fillWaiters: FillWaiter[] = [];
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  // The feed's hot path asks this before parsing a message for its price.
  watch(mint: string): void {
    this.watched.set(mint, (this.watched.get(mint) ?? 0) + 1);
  }

  unwatch(mint: string): void {
    const n = (this.watched.get(mint) ?? 0) - 1;
    if (n > 0) this.watched.set(mint, n);
    else {
      this.watched.delete(mint);
      this.last.delete(mint);
      this.fees.delete(mint);
    }
  }

  isWatched(mint: string): boolean {
    return this.watched.has(mint);
  }

  watchedMints(): string[] {
    return [...this.watched.keys()];
  }

  lastTick(mint: string): Tick | undefined {
    return this.last.get(mint);
  }

  feeRate(mint: string): number | undefined {
    return this.fees.get(mint);
  }

  // Every trade of a watched coin, whoever made it.
  onTrade(t: Trade): void {
    if (!(t.priceUsd > 0)) return;
    const rate = feeRate(t);
    if (rate > 0) this.fees.set(t.mint, rate);
    const tick: Tick = { priceUsd: t.priceUsd, at: t.at, seenAt: this.now() };
    const prev = this.last.get(t.mint);
    // The feed can answer slightly out of order; an older block never
    // replaces a newer price.
    if (!prev || tick.at >= prev.at) this.last.set(t.mint, tick);
    const keep: PriceWaiter[] = [];
    for (const w of this.priceWaiters) {
      if (w.mint === t.mint && tick.seenAt >= w.after) {
        clearTimeout(w.timer);
        w.resolve(tick);
      } else keep.push(w);
    }
    this.priceWaiters = keep;
  }

  // The first trade of the coin that reaches me after `after` — what a real
  // order sent at that moment would have met.
  nextTick(mint: string, after: number, timeoutMs: number): Promise<Tick | undefined> {
    return new Promise((resolve) => {
      const w: PriceWaiter = {
        mint,
        after,
        resolve,
        timer: setTimeout(() => {
          this.priceWaiters = this.priceWaiters.filter((x) => x !== w);
          resolve(undefined);
        }, timeoutMs),
      };
      this.priceWaiters.push(w);
    });
  }

  // My own trades. Registered before the click, so a fill that lands fast
  // is never missed.
  waitFill(mint: string, side: 'buy' | 'sell', since: number, timeoutMs: number): FillWait {
    let w!: FillWaiter;
    const promise = new Promise<Trade | null>((resolve) => {
      w = {
        mint,
        side,
        since,
        resolve,
        done: false,
        filled: false,
        timer: setTimeout(() => {
          w.done = true;
          this.fillWaiters = this.fillWaiters.filter((x) => x !== w);
          resolve(null);
        }, timeoutMs),
      };
      this.fillWaiters.push(w);
    });
    return {
      promise,
      // True only when my fill actually arrived — not on a timeout or a cancel.
      seen: () => w.filled,
      cancel: () => {
        if (w.done) return;
        w.done = true;
        clearTimeout(w.timer);
        this.fillWaiters = this.fillWaiters.filter((x) => x !== w);
        w.resolve(null);
      },
    };
  }

  // Returns true when a waiting order claimed the trade; false means nobody
  // was waiting for it, which the engine treats as a trade to reconcile.
  onOwnTrade(t: Trade): boolean {
    const w = this.fillWaiters.find((x) => !x.done && x.mint === t.mint && x.side === t.side && t.at >= x.since - 2000);
    if (!w) return false;
    w.done = true;
    w.filled = true;
    clearTimeout(w.timer);
    this.fillWaiters = this.fillWaiters.filter((x) => x !== w);
    w.resolve(t);
    return true;
  }
}
