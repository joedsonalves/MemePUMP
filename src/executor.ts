// Execution: one buy or one sell at a time, through the pump.fun web app.
//
// Paper prices every fill from the feed: the first trade after the time a
// live trade would take (PAPER_ENTRY_DELAY_SEC / PAPER_EXIT_DELAY_SEC),
// moved by my simulated impact, with the fee rate of the coin's trades.
// Until 2026-10-01 paper waited for the bot's Chrome instead, and a panel
// that never loaded (a sell button cannot exist for a coin the real wallet
// does not hold) priced fills 20 s late: the 10% stop filled at −15%. The
// page is still walked on a paper buy, on the side, as a check of the panel.
//
// Live clicks, and a fill is only a fill when my own trade shows up in the
// feed (or pump.fun says Bought/Sold). Every step is timed.
import type { BotBrowser } from './browser/chrome.ts';
import * as panel from './browser/tradepanel.ts';
import type { Market } from './market.ts';
import type { PositionRow } from './positions.ts';
import type { Settings } from './settings.ts';

export interface BuyRequest {
  mint: string;
  chain: string;
  symbol: string;
  targetSol: string;
  // The latest price I have: the fallback of a paper fill.
  signalPriceUsd: number;
  feeRate: number;
  // The dollars this entry puts in (STAKE_PCT of the bank), and the bank
  // itself, so a stake of everything goes in with MAX.
  stakeUsd: number;
  balanceUsd: number;
}

export interface Fill {
  ok: true;
  costUsd: number;
  tokens: number;
  priceUsd: number;
  feeUsd: number;
  tx: string | null;
  source: 'feed' | 'toast' | 'paper';
  latency: Record<string, number>;
  note: string;
}

export interface Failure {
  ok: false;
  reason: string;
  latency: Record<string, number>;
}

export type BuyResult = Fill | Failure;

export interface Proceeds {
  ok: true;
  proceedsUsd: number;
  priceUsd: number;
  tokens: number;
  tx: string | null;
  source: 'feed' | 'toast' | 'paper';
  latency: Record<string, number>;
  note: string;
}

export type SellResult = Proceeds | Failure;

type Log = (level: 'info' | 'warn' | 'error', message: string) => void;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Timer {
  private readonly t0 = Date.now();
  private last = this.t0;
  readonly marks: Record<string, number> = {};
  mark(name: string): void {
    const now = Date.now();
    this.marks[name] = now - this.last;
    this.last = now;
  }
  done(): Record<string, number> {
    this.marks.total = Date.now() - this.t0;
    return this.marks;
  }
}

export class Executor {
  private readonly browser: BotBrowser;
  private readonly settings: Settings;
  private readonly market: Market;
  private readonly log: Log;
  // How long a paper fill waits for the next trade before using the
  // signal's price. Tests shorten it; the bot waits five seconds.
  private readonly paperTickMs: number;
  private chain: Promise<unknown> = Promise.resolve();
  private rehearsing = false;
  private rehearsalProblem = '';
  busy = false;

  constructor(browser: BotBrowser, settings: Settings, market: Market, log: Log, opts: { paperTickMs?: number } = {}) {
    this.browser = browser;
    this.settings = settings;
    this.market = market;
    this.log = log;
    this.paperTickMs = opts.paperTickMs ?? 5000;
  }

  // The browser does one thing at a time; so do I.
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(async () => {
      this.busy = true;
      try {
        return await fn();
      } finally {
        this.busy = false;
      }
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  buy(req: BuyRequest): Promise<BuyResult> {
    return this.exclusive(() => (this.settings.get('MODE') === 'live' ? this.buyLive(req) : this.buyPaper(req)));
  }

  sell(pos: PositionRow): Promise<SellResult> {
    return this.exclusive(() => (pos.mode === 'live' ? this.sellLive(pos) : this.sellPaper(pos)));
  }

  // Paper walks the page when it can, and never lets the page decide
  // whether the simulation happens: a missing browser is a note, not a stop.
  private async rehearse(mint: string, side: 'buy' | 'sell', targetSol: string, timer: Timer): Promise<string> {
    if (!this.settings.get('PAPER_USES_BROWSER')) return 'navegador desligado no papel';
    try {
      const page = await this.browser.ensure(this.settings.get('CHROME_PATH'));
      timer.mark('browser');
      const r = await panel.openCoin(page, mint, { navMode: this.settings.get('NAV_MODE'), targetSol });
      timer.mark('page');
      await panel.selectSide(page, side);
      if (side === 'buy' && this.browser.info.loggedIn) {
        const label = await panel.pressMax(page);
        timer.mark('max');
        return `página via ${r.via}; botão diria "${label}"`;
      }
      return `página via ${r.via}; ${this.browser.info.loggedIn ? 'venda rápida localizada' : 'sem login: MAX não existe'}`;
    } catch (e) {
      timer.mark('browser_error');
      return `navegador: ${(e as Error).message.split('\n')[0]}`;
    }
  }

  // The page walk of a paper buy, on the side: it checks that the panel
  // still works, and a problem is said once, but it never moves the fill.
  private rehearseAside(mint: string, targetSol: string): string {
    if (!this.settings.get('PAPER_USES_BROWSER')) return 'navegador desligado no papel';
    if (this.rehearsing) return 'navegador ocupado; ensaio pulado';
    this.rehearsing = true;
    void this.rehearse(mint, 'buy', targetSol, new Timer())
      .then((note) => {
        const problem = note.startsWith('navegador:') ? note : '';
        if (problem && problem !== this.rehearsalProblem) this.log('warn', `Ensaio do painel no papel: ${problem}`);
        this.rehearsalProblem = problem;
      })
      .finally(() => {
        this.rehearsing = false;
      });
    return 'painel ensaiado em paralelo';
  }

  private async buyPaper(req: BuyRequest): Promise<BuyResult> {
    const timer = new Timer();
    const cost = Math.min(req.stakeUsd, req.balanceUsd);
    if (!(cost > 0)) return { ok: false, reason: 'saldo de papel zerado', latency: timer.done() };
    this.market.watch(req.mint);
    try {
      const note = this.rehearseAside(req.mint, req.targetSol);
      const delay = this.settings.get('PAPER_ENTRY_DELAY_SEC') * 1000;
      if (delay > 0) await sleep(delay);
      timer.mark('exec');
      const tick = (await this.market.nextTick(req.mint, Date.now(), this.paperTickMs)) ?? this.market.lastTick(req.mint);
      timer.mark('price');
      const base = tick?.priceUsd ?? req.signalPriceUsd;
      if (!(base > 0)) return { ok: false, reason: 'sem preço para simular a compra', latency: timer.done() };
      const price = base * (1 + this.settings.get('PAPER_IMPACT_PCT') / 100);
      const fee = cost * req.feeRate;
      const tokens = (cost - fee) / price;
      return { ok: true, costUsd: cost, tokens, priceUsd: price, feeUsd: fee, tx: null, source: 'paper', latency: timer.done(), note: tick ? note : `${note}; preço do sinal (nenhuma negociação a tempo)` };
    } finally {
      this.market.unwatch(req.mint);
    }
  }

  private async buyLive(req: BuyRequest): Promise<BuyResult> {
    const timer = new Timer();
    let page;
    try {
      page = await this.browser.ensure(this.settings.get('CHROME_PATH'));
    } catch (e) {
      return { ok: false, reason: `Chrome do bot indisponível: ${(e as Error).message}`, latency: timer.done() };
    }
    timer.mark('browser');
    if (!this.browser.info.loggedIn) {
      await this.browser.refreshLogin().catch(() => {});
      if (!this.browser.info.loggedIn) return { ok: false, reason: 'Chrome do bot não está logado no pump.fun', latency: timer.done() };
    }
    try {
      const r = await panel.openCoin(page, req.mint, { navMode: this.settings.get('NAV_MODE'), targetSol: req.targetSol });
      timer.mark('page');
      await panel.selectSide(page, 'buy');
      // Everything goes in with MAX; a share of the bank is typed in.
      const label = req.stakeUsd >= req.balanceUsd * 0.995 ? await panel.pressMax(page) : await panel.setAmountUsd(page, req.stakeUsd);
      const amount = await panel.amountUsd(page);
      timer.mark('max');
      if (!panel.LABEL.buyReady.test(label)) return { ok: false, reason: `botão diz "${label || 'nada'}"`, latency: timer.done() };
      const timeoutMs = this.settings.get('CONFIRM_TIMEOUT_SEC') * 1000;
      const fill = this.market.waitFill(req.mint, 'buy', Date.now() - 5000, timeoutMs + 15_000);
      const before = await panel.toastTexts(page);
      await panel.clickBuy(page);
      timer.mark('click');
      const out = await panel.waitOutcome(page, 'buy', before, timeoutMs, fill.seen);
      timer.mark('confirm');
      if (!out.ok) {
        fill.cancel();
        return { ok: false, reason: out.message, latency: timer.done() };
      }
      // A toast without the feed yet: I give the feed a little longer for
      // the exact numbers before estimating from the box and the last price.
      const own = out.via === 'feed' ? await fill.promise : await Promise.race([fill.promise, new Promise<null>((res) => setTimeout(() => res(null), 10_000))]);
      if (own) {
        return { ok: true, costUsd: own.amountUsd + own.feeUsd, tokens: own.tokens, priceUsd: own.priceUsd, feeUsd: own.feeUsd, tx: own.tx, source: 'feed', latency: timer.done(), note: `via ${r.via}; ${out.message}` };
      }
      fill.cancel();
      const last = this.market.lastTick(req.mint)?.priceUsd ?? req.signalPriceUsd;
      const cost = Number.isFinite(amount) ? amount : 0;
      return { ok: true, costUsd: cost, tokens: last > 0 ? cost / last : 0, priceUsd: last, feeUsd: 0, tx: null, source: 'toast', latency: timer.done(), note: `estimado pelo aviso "${out.message}"; o feed corrige quando chegar` };
    } catch (e) {
      return { ok: false, reason: e instanceof panel.PanelError ? e.message : `erro no navegador: ${(e as Error).message.split('\n')[0]}`, latency: timer.done() };
    }
  }

  // No page walk on a paper sell: the quick-sell buttons only exist for a
  // coin the real wallet holds, so the walk could only wait for nothing.
  private async sellPaper(pos: PositionRow): Promise<SellResult> {
    const timer = new Timer();
    this.market.watch(pos.mint);
    try {
      const note = 'papel: venda precificada pelo feed';
      const delay = this.settings.get('PAPER_EXIT_DELAY_SEC') * 1000;
      if (delay > 0) await sleep(delay);
      timer.mark('exec');
      const tick = (await this.market.nextTick(pos.mint, Date.now(), this.paperTickMs)) ?? this.market.lastTick(pos.mint);
      timer.mark('price');
      const base = tick?.priceUsd ?? pos.last_price_usd ?? 0;
      const price = base * (1 - this.settings.get('PAPER_IMPACT_PCT') / 100);
      const tokens = pos.tokens ?? 0;
      const proceeds = tokens * price * (1 - (pos.fee_rate ?? 0));
      return { ok: true, proceedsUsd: proceeds, priceUsd: price, tokens, tx: null, source: 'paper', latency: timer.done(), note };
    } finally {
      this.market.unwatch(pos.mint);
    }
  }

  private async sellLive(pos: PositionRow): Promise<SellResult> {
    const timer = new Timer();
    try {
      const page = await this.browser.ensure(this.settings.get('CHROME_PATH'));
      timer.mark('browser');
      if (!page.url().toLowerCase().includes(`/coin/${pos.mint.toLowerCase()}`)) {
        await panel.openCoin(page, pos.mint, { navMode: 'direct' });
        timer.mark('page');
      }
      await panel.selectSide(page, 'sell');
      const timeoutMs = this.settings.get('CONFIRM_TIMEOUT_SEC') * 1000;
      const fill = this.market.waitFill(pos.mint, 'sell', Date.now() - 5000, timeoutMs + 15_000);
      const before = await panel.toastTexts(page);
      await panel.quickSell(page, 100);
      timer.mark('click');
      const out = await panel.waitOutcome(page, 'sell', before, timeoutMs, fill.seen);
      timer.mark('confirm');
      if (!out.ok) {
        fill.cancel();
        return { ok: false, reason: out.message, latency: timer.done() };
      }
      const own = out.via === 'feed' ? await fill.promise : await Promise.race([fill.promise, new Promise<null>((res) => setTimeout(() => res(null), 10_000))]);
      if (own) return { ok: true, proceedsUsd: own.amountUsd - own.feeUsd, priceUsd: own.priceUsd, tokens: own.tokens, tx: own.tx, source: 'feed', latency: timer.done(), note: out.message };
      fill.cancel();
      const last = this.market.lastTick(pos.mint)?.priceUsd ?? pos.last_price_usd ?? 0;
      const tokens = pos.tokens ?? 0;
      return { ok: true, proceedsUsd: tokens * last, priceUsd: last, tokens, tx: null, source: 'toast', latency: timer.done(), note: `estimado pelo aviso "${out.message}"` };
    } catch (e) {
      return { ok: false, reason: e instanceof panel.PanelError ? e.message : `erro no navegador: ${(e as Error).message.split('\n')[0]}`, latency: timer.done() };
    }
  }
}
