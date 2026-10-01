// The engine: the feed comes in, a target's buy — or, on the other entry, a
// coin getting pump.fun's green seal — passes the gates or is skipped with
// its reason, the executor enters, every trade of the coin prices the
// position, and an exit rule or my own button takes it out. Then the bank
// checks the ceiling and the day, and it all starts again.
import { EventEmitter } from 'node:events';
import { dayKey } from './clock.ts';
import { TRIAGE_DIR } from './config.ts';
import type { Bank } from './bank.ts';
import type { BotBrowser } from './browser/chrome.ts';
import { healthCheck, topbarBalanceUsd, type Check } from './browser/tradepanel.ts';
import { EVM_SUBJECT, parseEvmTrade, peekEvmTraders, tokenFromSubject } from './feed/evm.ts';
import { FeedConnection, type FeedStats } from './feed/nats.ts';
import type { NatsConfigSource } from './feed/pumpfun-page.ts';
import { mintFromSubject, parseSolanaTrade, peekSolanaTrader, SOLANA_LITE_SUBJECT, SOLANA_PROCESSED_SUBJECT } from './feed/solana.ts';
import { feeRate, type Trade } from './feed/trade.ts';
import type { Logger } from './log.ts';
import type { Market } from './market.ts';
import type { Executor } from './executor.ts';
import { EXIT_LABELS, evaluateExit, pnlPct, trailState, valueUsd, type ExitReason, type PositionRow, type Positions } from './positions.ts';
import type { CoinInfo, PumpApi } from './pumpapi.ts';
import type { Settings } from './settings.ts';
import { decide, entriesToday, markSignal, recordSignal, type SignalRow } from './signals.ts';
import type { Store } from './store.ts';
import { resolveEvmAddresses, type TargetIndex, type TargetRow, type Targets } from './targets.ts';
import { gatherEvidence, ruleVerdict, runTriage, saveTriageRun, verdicts, type Runner, type TriagePick, type TriageResult, type WalletEvidence } from './triage.ts';
import { chainOfMint, decideSeal, SealWatcher, type SealCoin } from './verified.ts';
import { buildLabReport, isCleared, lastLabReport, SEAL_SOURCE, type LabReport } from './lab/report.ts';

export interface EngineDeps {
  store: Store;
  settings: Settings;
  targets: Targets;
  positions: Positions;
  bank: Bank;
  api: PumpApi;
  market: Market;
  executor: Executor;
  browser: BotBrowser;
  configs: NatsConfigSource;
  log: Logger;
  now?: () => number;
  // Tests hand in a fake claude; the bot uses the real one.
  triageRunner?: Runner;
}

export interface LabState {
  running: boolean;
  step: string;
  last: LabReport | null;
  error: string;
}

export interface TriageState {
  running: boolean;
  step: string;
  last: (TriageResult & { at: number }) | null;
  error: string;
}

// One entry, whichever reason to buy is behind it: a target's buy or a coin
// that got the green seal. Everything after the decision is the same.
interface Entry {
  strategy: 'copy' | 'verified';
  mint: string;
  chain: string;
  symbol: string;
  name: string;
  targetSol: string | null;
  signalId: number | null;
  // The target's own trade, which prices a copy from its first moment.
  seed?: Trade;
  // The latest price I have and its block time: the fallback of a paper fill.
  priceUsd: number;
  priceAt: number;
  feeRate: number;
  day: string;
  // When the reason to buy reached me.
  receivedAt: number;
  latency: Record<string, number>;
  // A copy's optional second opinion; a reason returned stops the buy.
  check?: () => Promise<string | null>;
  onFailed: (reason: string, positionId: number) => void;
  onFilled: (positionId: number) => void;
}

const fmtUsd = (n: number) => `US$ ${n.toFixed(2)}`;

export class Engine extends EventEmitter {
  private readonly d: EngineDeps;
  private readonly now: () => number;
  paused = false;
  private idx: TargetIndex = { sol: new Map(), evm: new Map() };
  private open: PositionRow | null = null;
  private livePrice: { priceUsd: number; at: number } | null = null;
  // The highest price since the fill, updated on every trade, not only when
  // the price is written to the database: the trailing follows this.
  private peakPrice: number | null = null;
  private pricePersistedAt = 0;
  private sellRetryAt = 0;
  private sellAfterFill = false;
  private solFeed: FeedConnection | null = null;
  private evmFeed: FeedConnection | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastSeenMint = '';
  private resolvingEvm = false;
  private lastEvmRound = 0;
  private lastBalanceAt = 0;
  private lastPriceEmit = 0;
  private myEvmResolved = false;
  // The green seal: the list watcher, when I last read it, and whether a
  // sealed coin is on its way in (so a second one waits its turn).
  readonly seal: SealWatcher;
  private sealReading = false;
  private lastSealRead = 0;
  private sealEntering = false;
  private sealErrorSaid = '';
  health: { at: number; checks: Check[] } | null = null;
  triage: TriageState = { running: false, step: '', last: null, error: '' };
  // The latest lab report decides which sources may trade (LAB_GATE).
  lab: LabState = { running: false, step: '', last: null, error: '' };
  private lastLabTry = 0;
  counters = { solMsgs: 0, evmMsgs: 0, parsed: 0, unparsed: 0, targetTrades: 0 };

  constructor(deps: EngineDeps) {
    super();
    this.d = deps;
    this.now = deps.now ?? Date.now;
    this.seal = new SealWatcher(deps.store, deps.api, this.now);
    this.lab.last = lastLabReport(deps.store);
    this.refreshIndex();
    this.restore();
  }

  // ── lifecycle ────────────────────────────────────────────────────────

  start(): void {
    const log = (level: 'info' | 'warn' | 'error', m: string) => this.d.log.write(level, m);
    const s = this.d.settings;
    this.solFeed = new FeedConnection('feed solana', 'UNIFIED', s.get('FEED_MODE') === 'lite' ? SOLANA_LITE_SUBJECT : SOLANA_PROCESSED_SUBJECT, this.d.configs, (subj, raw) => this.ingestSolana(subj, raw), log);
    this.evmFeed = new FeedConnection('feed evm', 'MULTICHAIN', EVM_SUBJECT, this.d.configs, (subj, raw) => this.ingestEvm(subj, raw), log);
    this.solFeed.start();
    if (s.get('EVM_FEED_ENABLED')) this.evmFeed.start();
    s.onChange((c) => {
      if (c.FEED_MODE) this.solFeed?.setSubject(c.FEED_MODE === 'lite' ? SOLANA_LITE_SUBJECT : SOLANA_PROCESSED_SUBJECT);
      if (c.EVM_FEED_ENABLED === true) this.evmFeed?.start();
      if (c.EVM_FEED_ENABLED === false) void this.evmFeed?.stop();
      if (c.MY_WALLET_SOL !== undefined) this.myEvmResolved = false;
      if (c.VERIFIED_POLL_SEC !== undefined) this.lastSealRead = 0;
      if (c.STRATEGY) {
        this.d.log.info(`Entrada agora: ${c.STRATEGY === 'verified' ? 'selo verde — compro as moedas que ganham o selo; não copio alvos' : 'copytrade — copio as compras dos alvos'}`, 'strategy');
        if (c.STRATEGY === 'verified' && !s.get('VERIFIED_POLL_SEC')) this.d.log.warn('A leitura da lista do selo verde está desligada (0 s): nenhuma moeda vai entrar', 'strategy');
      }
      this.emit('state');
    });
    this.timer = setInterval(() => void this.tick().catch((e) => this.d.log.error(`tick: ${(e as Error).message}`)), 1000);
    this.d.log.info(
      `MemePUMP em modo ${s.get('MODE') === 'live' ? 'REAL' : 'PAPEL'}; entrada ${s.get('STRATEGY') === 'verified' ? 'selo verde' : `copytrade com ${this.idx.sol.size} alvos`}; banca ${fmtUsd(this.d.bank.state().balance_usd)}`,
      'start',
    );
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await Promise.all([this.solFeed?.stop(), this.evmFeed?.stop()]);
  }

  // A restart finds the position as it was. One that was mid-buy or mid-sell
  // cannot be trusted blindly, so I say so on the dashboard.
  private restore(): void {
    const p = this.d.positions.current();
    if (!p) return;
    if (p.status === 'opening') {
      this.d.positions.fail(p.id, 'compra interrompida por um reinício — confira no pump.fun se entrou');
      this.d.log.warn(`Posição ${p.symbol ?? p.mint} estava abrindo no reinício; marquei como falha. Confira no pump.fun.`, 'restore');
      return;
    }
    if (p.status === 'closing') {
      this.d.store.run("update positions set status = 'open', error = ? where id = ?", 'venda interrompida por um reinício — confira no pump.fun', p.id);
      this.d.log.warn(`Posição ${p.symbol ?? p.mint} estava vendendo no reinício; voltou para aberta. Confira no pump.fun.`, 'restore');
    }
    this.open = this.d.positions.get(p.id) ?? null;
    if (this.open) {
      this.d.market.watch(this.open.mint);
      if (this.open.last_price_usd) this.livePrice = { priceUsd: this.open.last_price_usd, at: this.open.last_price_at ?? 0 };
      this.peakPrice = this.open.peak_price_usd ?? this.open.last_price_usd ?? null;
    }
  }

  refreshIndex(): void {
    this.idx = this.d.targets.index();
  }

  private myWallets(): { sol: string; evm: string } {
    return { sol: this.d.settings.get('MY_WALLET_SOL'), evm: this.d.settings.get('MY_WALLET_EVM').toLowerCase() };
  }

  // ── the hot path: ~500 messages a second, almost all dropped unparsed ──

  ingestSolana(subject: string, raw: string): void {
    this.counters.solMsgs++;
    const mint = mintFromSubject(subject);
    if (mint && this.counters.solMsgs % 500 === 0) this.lastSeenMint = mint;
    const trader = peekSolanaTrader(raw);
    const target = trader ? this.idx.sol.get(trader) : undefined;
    const me = !!trader && trader === this.myWallets().sol;
    const watched = !!mint && this.d.market.isWatched(mint);
    if (!target && !me && !watched) return;
    const t = parseSolanaTrade(raw);
    if (!t) {
      this.counters.unparsed++;
      return;
    }
    this.counters.parsed++;
    this.route(t, target && t.trader === target.sol_address ? target : undefined, me && t.trader === this.myWallets().sol);
  }

  ingestEvm(subject: string, raw: string): void {
    this.counters.evmMsgs++;
    const token = tokenFromSubject(subject)?.token;
    const traders = peekEvmTraders(raw);
    const my = this.myWallets().evm;
    const target = traders.map((a) => this.idx.evm.get(a)).find(Boolean);
    const me = !!my && traders.includes(my);
    const watched = !!token && this.d.market.isWatched(token);
    if (!target && !me && !watched) return;
    const t = parseEvmTrade(raw);
    if (!t) {
      this.counters.unparsed++;
      return;
    }
    this.counters.parsed++;
    this.route(t, target && t.trader === target.evm_address ? target : undefined, !!my && t.trader === my);
  }

  private route(t: Trade, target: TargetRow | undefined, me: boolean): void {
    if (this.d.market.isWatched(t.mint)) {
      this.d.market.onTrade(t);
      this.onPrice(t);
    }
    if (me) this.onOwnTrade(t);
    if (target) this.onTargetTrade(t, target);
  }

  // ── signals and entries ──────────────────────────────────────────────

  private onTargetTrade(t: Trade, target: TargetRow): void {
    this.counters.targetTrades++;
    if (t.side === 'sell') {
      const p = this.open;
      if (p && p.status === 'open' && p.mint === t.mint && p.target_sol === target.sol_address && this.d.settings.get('EXIT_ON_TARGET_SELL')) {
        this.d.log.info(`${target.username ?? 'alvo'} vendeu ${p.symbol ?? ''}; saio junto`, 'exit');
        void this.exit(p, 'target_sold');
      }
      return;
    }
    const s = this.d.settings.all();
    const now = this.now();
    const day = dayKey(now, s.TIMEZONE);
    const d = decide(t, {
      settings: s,
      now,
      target,
      enginePaused: this.paused,
      inPosition: !!this.open,
      sweepPending: !!this.d.bank.pending(),
      entriesToday: entriesToday(this.d.store, t.mint, day),
      lab: { gate: s.LAB_GATE, cleared: isCleared(this.lab.last, target.sol_address) },
    });
    const sig = recordSignal(this.d.store, t, target, d, now);
    if (!sig) return;
    this.d.targets.recordBuy(target.id, t.at);
    this.emit('signal', sig);
    if (d.copy) {
      this.d.log.info(`Sinal: ${target.username ?? target.sol_address.slice(0, 6)} comprou ${fmtUsd(t.amountUsd)} de ${t.symbol || t.mint.slice(0, 6)} — copiando`, 'signal');
      void this.enter(t, target, sig, day);
    }
  }

  private enter(t: Trade, target: TargetRow, sig: SignalRow, day: string): Promise<void> {
    return this.enterCoin({
      strategy: 'copy',
      mint: t.mint,
      chain: t.chain,
      symbol: t.symbol,
      name: t.name,
      targetSol: target.sol_address,
      signalId: sig.id,
      seed: t,
      priceUsd: t.priceUsd,
      priceAt: t.at,
      feeRate: feeRate(t),
      day,
      receivedAt: sig.received_at,
      latency: { block_to_signal: Math.max(0, sig.received_at - t.at) },
      check: this.d.settings.get('VERIFY_ON_PROFILE')
        ? async () => {
            const verdict = await this.d.api.verifyOnProfile(target.sol_address, t.mint, t.at);
            if (verdict === 'buy') return null;
            return verdict === 'receive' ? 'o perfil do alvo mostra RECEBIMENTO, não compra' : 'a compra não apareceu no perfil do alvo';
          }
        : undefined,
      onFailed: (reason, positionId) => markSignal(this.d.store, sig.id, 'skip', `compra não feita: ${reason}`, positionId),
      onFilled: (positionId) => markSignal(this.d.store, sig.id, 'copy', null, positionId),
    });
  }

  private async enterCoin(e: Entry): Promise<void> {
    const s = this.d.settings.all();
    const startedAt = this.now();
    // The coin is priced from this moment; a copy starts from the target's own trade.
    this.d.market.watch(e.mint);
    if (e.seed) this.d.market.onTrade(e.seed);
    const pos = this.d.positions.create({ signal_id: e.signalId, mode: s.MODE, chain: e.chain, mint: e.mint, symbol: e.symbol, name: e.name, target_sol: e.targetSol, strategy: e.strategy, day: e.day, opened_at: startedAt });
    this.open = pos;
    this.livePrice = { priceUsd: e.priceUsd, at: e.priceAt };
    this.peakPrice = null;
    this.emit('position', pos);
    const latency: Record<string, number> = { ...e.latency };
    const label = e.symbol || e.mint.slice(0, 6);
    const fail = (reason: string, extra: Record<string, number> = {}) => {
      this.d.positions.fail(pos.id, reason, { ...latency, ...extra });
      e.onFailed(reason, pos.id);
      this.d.market.unwatch(e.mint);
      this.open = null;
      this.livePrice = null;
      this.peakPrice = null;
      this.sellAfterFill = false;
      this.d.log.warn(`Não entrei em ${label}: ${reason}`, 'entry_failed');
      this.emit('position', this.d.positions.get(pos.id));
    };
    try {
      if (e.check) {
        const v0 = this.now();
        const stop = await e.check();
        latency.profile_check = this.now() - v0;
        if (stop) return fail(stop);
      }
      const r = await this.d.executor.buy({
        mint: e.mint,
        chain: e.chain,
        symbol: e.symbol,
        targetSol: e.targetSol ?? '',
        signalPriceUsd: e.priceUsd,
        feeRate: e.feeRate,
        stakeUsd: this.stakeUsd(),
        balanceUsd: this.d.bank.state().balance_usd,
      });
      if (!r.ok) return fail(r.reason, r.latency);
      const all = { ...latency, ...r.latency, signal_to_fill: this.now() - e.receivedAt };
      if (pos.mode === 'paper') this.d.bank.debit(r.costUsd);
      // Prices are ordered by block time, which the feed gives in whole
      // seconds. Stamping the fill with my own clock made every later trade
      // look older than it, and the take profit never saw a new price.
      const lastTick = this.d.market.lastTick(e.mint);
      const blockAt = lastTick?.at ?? e.priceAt;
      const marketPrice = lastTick?.priceUsd ?? r.priceUsd;
      this.open = this.d.positions.fill(pos.id, { cost_usd: r.costUsd, tokens: r.tokens, entry_price_usd: r.priceUsd, fee_rate: e.feeRate, latency: all, market_price_usd: marketPrice }, blockAt);
      this.d.positions.recordTrade({ position_id: pos.id, side: 'buy', mode: pos.mode, at: this.now(), usd: r.costUsd, tokens: r.tokens, price_usd: r.priceUsd, fee_usd: r.feeUsd, tx: r.tx, source: r.source });
      e.onFilled(pos.id);
      this.livePrice = { priceUsd: marketPrice, at: blockAt };
      this.peakPrice = marketPrice;
      this.d.log.info(
        `Comprei ${label} (${pos.mode === 'paper' ? 'papel' : 'real'}${e.strategy === 'verified' ? ', selo verde' : ''}): ${fmtUsd(r.costUsd)} a ${r.priceUsd.toPrecision(4)} — ${r.note}; ${e.strategy === 'verified' ? 'selo' : 'sinal'}→compra ${all.signal_to_fill} ms`,
        'entry',
        all,
      );
      this.emit('position', this.open);
      if (this.sellAfterFill) {
        this.sellAfterFill = false;
        void this.exit(this.open, 'manual');
      }
    } catch (err) {
      fail(`erro inesperado: ${(err as Error).message}`);
    }
  }

  // The dollars one entry puts in: STAKE_PCT of the bank, never more than it.
  private stakeUsd(): number {
    const balance = this.d.bank.state().balance_usd;
    return Math.min(balance, (balance * this.d.settings.get('STAKE_PCT')) / 100);
  }

  // ── the green seal ───────────────────────────────────────────────────

  // One read of the seal list. The first read is the list as I found it; a
  // late or crowded arrival is recorded and never bought; each fresh one
  // goes to the gates.
  async readSeal(): Promise<void> {
    if (this.sealReading) return;
    this.sealReading = true;
    try {
      const r = await this.seal.read(this.d.settings.all());
      this.sealErrorSaid = '';
      if (r.origin === 'baseline' && r.added.length) {
        this.d.log.info(`Selo verde: guardei as ${r.added.length} moedas que já tinham o selo; daqui para a frente só contam as que entrarem na lista`, 'seal');
      } else if (r.origin === 'late' && r.added.length) {
        for (const mint of r.added) this.seal.mark(mint, 'skip', 'entrou na lista enquanto eu não lia: pode estar lá há horas');
        this.d.log.warn(`Selo verde: ${r.added.length} moeda(s) entraram na lista enquanto eu não lia; registrei sem comprar`, 'seal');
      } else if (r.origin === 'flood') {
        for (const mint of r.added) this.seal.mark(mint, 'skip', `chegou junto com outras ${r.added.length - 1}: é a lista sendo reorganizada`);
        this.d.log.warn(`Selo verde: ${r.added.length} moedas novas de uma vez — é a lista sendo reorganizada; registrei sem comprar`, 'seal');
      } else {
        for (const mint of r.added) void this.onSeal(mint);
      }
      if (r.added.length) this.emit('seal');
    } catch (e) {
      const m = (e as Error).message;
      if (m !== this.sealErrorSaid) {
        this.sealErrorSaid = m;
        this.d.log.warn(`Selo verde: não consegui ler a lista (${m})`, 'seal');
      }
      this.emit('seal');
    } finally {
      this.sealReading = false;
    }
  }

  // A coin that just got the seal. It is watched from this moment, described
  // from pump.fun's registry, put through the gates, and bought only after
  // the feed shows it trading: without trades there is no price for the
  // trailing and the stops to follow.
  private async onSeal(mint: string): Promise<void> {
    this.d.market.watch(mint);
    try {
      let info: CoinInfo | null = null;
      try {
        info = await this.d.api.getCoin(mint);
      } catch (e) {
        this.d.log.warn(`Selo verde: não li os dados de ${mint.slice(0, 6)} (${(e as Error).message})`, 'seal');
      }
      this.seal.describe(mint, info);
      const label = info?.symbol || mint.slice(0, 6);
      const coin: SealCoin = info ?? { chain: chainOfMint(mint), program: '', createdAt: null, marketCapUsd: null, banned: false };
      const day = dayKey(this.now(), this.d.settings.get('TIMEZONE'));
      const gate = () =>
        decideSeal(coin, {
          settings: this.d.settings.all(),
          now: this.now(),
          enginePaused: this.paused,
          inPosition: !!this.open || this.sealEntering,
          sweepPending: !!this.d.bank.pending(),
          entriesToday: entriesToday(this.d.store, mint, day),
          lab: { gate: this.d.settings.get('LAB_GATE'), cleared: isCleared(this.lab.last, SEAL_SOURCE) },
        });
      const first = gate();
      if (!first.buy) return this.sealSkip(mint, label, first.reason);
      this.sealEntering = true;
      try {
        const waitSec = this.d.settings.get('VERIFIED_PRICE_WAIT_SEC');
        this.d.log.info(`Selo verde: ${label} ganhou o selo${info?.marketCapUsd ? ` (market cap ${fmtUsd(info.marketCapUsd)})` : ''}; esperando o feed dar preço`, 'seal');
        const tick = this.d.market.lastTick(mint) ?? (await this.d.market.nextTick(mint, 0, waitSec * 1000));
        if (!tick) return this.sealSkip(mint, label, `sem negociação no feed em ${waitSec} s: sem preço ao vivo, não entro`);
        // The wait can outlast a pause, a sweep or a click of mine.
        this.sealEntering = false;
        const again = gate();
        if (!again.buy) return this.sealSkip(mint, label, again.reason);
        this.sealEntering = true;
        const seenAt = this.seal.get(mint)?.first_seen_at ?? this.now();
        this.seal.mark(mint, 'buy', null);
        this.emit('seal');
        await this.enterCoin({
          strategy: 'verified',
          mint,
          chain: coin.chain,
          symbol: info?.symbol ?? '',
          name: info?.name ?? '',
          targetSol: null,
          signalId: null,
          priceUsd: tick.priceUsd,
          priceAt: tick.at,
          feeRate: this.d.market.feeRate(mint) ?? 0,
          day,
          receivedAt: seenAt,
          latency: { seal_wait: this.now() - seenAt },
          onFailed: (reason, positionId) => {
            this.seal.mark(mint, 'skip', `compra não feita: ${reason}`, positionId);
            this.emit('seal');
          },
          onFilled: (positionId) => {
            this.seal.mark(mint, 'buy', null, positionId);
            this.emit('seal');
          },
        });
      } finally {
        this.sealEntering = false;
      }
    } catch (e) {
      this.sealSkip(mint, mint.slice(0, 6), `erro inesperado: ${(e as Error).message}`);
    } finally {
      this.d.market.unwatch(mint);
    }
  }

  private sealSkip(mint: string, label: string, reason: string): void {
    this.seal.mark(mint, 'skip', reason);
    this.d.log.info(`Selo verde: ${label} — não comprei: ${reason}`, 'seal');
    this.emit('seal');
  }

  // ── prices and exits ─────────────────────────────────────────────────

  private onPrice(t: Trade): void {
    const p = this.open;
    if (!p || p.mint !== t.mint || !(t.priceUsd > 0)) return;
    if (!this.livePrice || t.at >= this.livePrice.at) this.livePrice = { priceUsd: t.priceUsd, at: t.at };
    // The peak only starts at the fill; a trade seen while buying is not mine to follow.
    if (p.status === 'open' || p.status === 'closing') this.peakPrice = Math.max(this.peakPrice ?? t.priceUsd, t.priceUsd);
    const now = this.now();
    if (now - this.lastPriceEmit > 250) {
      this.lastPriceEmit = now;
      this.emit('price', this.positionView());
    }
    if (p.status !== 'open' || now < this.sellRetryAt) return;
    const call = evaluateExit(p, this.livePrice.priceUsd, now, this.d.settings.all(), this.peakPrice ?? this.livePrice.priceUsd);
    if (call) {
      this.d.log.info(`${EXIT_LABELS[call.reason]} em ${p.symbol ?? p.mint.slice(0, 6)}: ${call.pnlPct.toFixed(2)}%`, 'exit');
      void this.exit(p, call.reason);
    }
  }

  // My button. It wins over every rule: an open position closes now, one
  // still opening closes the moment it fills.
  sellNow(): { ok: boolean; message: string } {
    const p = this.open;
    if (!p) return { ok: false, message: 'Não há posição aberta' };
    if (p.status === 'opening') {
      this.sellAfterFill = true;
      return { ok: true, message: 'A compra ainda está em andamento; vendo assim que entrar' };
    }
    if (p.status === 'closing') return { ok: true, message: 'Já está vendendo' };
    this.d.log.info(`Venda manual de ${p.symbol ?? p.mint.slice(0, 6)}`, 'exit');
    void this.exit(p, 'manual');
    return { ok: true, message: 'Vendendo 100%' };
  }

  private async exit(p: PositionRow, reason: ExitReason): Promise<void> {
    if (!this.d.positions.markClosing(p.id, reason)) return;
    this.open = this.d.positions.get(p.id) ?? null;
    this.emit('position', this.open);
    try {
      if (this.livePrice) this.d.positions.updatePrice(p.id, this.livePrice.priceUsd, this.livePrice.at, this.peakPrice ?? this.livePrice.priceUsd);
      const r = await this.d.executor.sell(this.d.positions.get(p.id)!);
      if (!r.ok) {
        this.d.positions.reopen(p.id, `venda falhou: ${r.reason}`);
        this.open = this.d.positions.get(p.id) ?? null;
        this.sellRetryAt = this.now() + 5000;
        this.d.log.warn(`Venda de ${p.symbol ?? p.mint.slice(0, 6)} falhou: ${r.reason}. Tento de novo em 5 s se a regra continuar valendo.`, 'exit_failed');
        this.emit('position', this.open);
        return;
      }
      if (p.mode === 'paper') this.d.bank.credit(r.proceedsUsd);
      const closed = this.d.positions.close(p.id, r.proceedsUsd, this.now());
      this.d.positions.recordTrade({ position_id: p.id, side: 'sell', mode: p.mode, at: this.now(), usd: r.proceedsUsd, tokens: r.tokens, price_usd: r.priceUsd, fee_usd: 0, tx: r.tx, source: r.source });
      this.d.market.unwatch(p.mint);
      this.open = null;
      this.livePrice = null;
      this.peakPrice = null;
      const pnl = closed.pnl_usd ?? 0;
      this.d.log.info(`Vendi ${p.symbol ?? p.mint.slice(0, 6)} (${EXIT_LABELS[reason]}): ${fmtUsd(r.proceedsUsd)}, resultado ${pnl >= 0 ? '+' : ''}${fmtUsd(pnl)} — ${r.note}`, 'close', { reason, ...r.latency });
      this.emit('position', closed);
      this.lastBalanceAt = 0;
      this.checkSweep();
    } catch (e) {
      this.d.positions.reopen(p.id, `venda falhou: ${(e as Error).message}`);
      this.open = this.d.positions.get(p.id) ?? null;
      this.sellRetryAt = this.now() + 5000;
      this.emit('position', this.open);
    }
  }

  // A trade of mine that no order was waiting for: either the feed caught up
  // after a toast, or I traded by hand in the bot's Chrome.
  private onOwnTrade(t: Trade): void {
    if (this.d.market.onOwnTrade(t)) return;
    const p = this.open;
    if (t.side === 'buy' && p && p.mint === t.mint && p.status === 'open') {
      const src = this.d.store.get<{ source: string }>("select source from trades where position_id = ? and side = 'buy' order by id desc limit 1", p.id);
      if (src?.source === 'toast') {
        this.d.store.run('update positions set tokens = ?, cost_usd = ?, entry_price_usd = ? where id = ?', t.tokens, t.amountUsd + t.feeUsd, t.priceUsd, p.id);
        this.open = this.d.positions.get(p.id) ?? null;
        this.d.log.info(`O feed confirmou a compra de ${p.symbol ?? ''}: corrigi tokens e custo`, 'reconcile');
        this.emit('position', this.open);
      }
      return;
    }
    if (t.side === 'sell' && p && p.mint === t.mint && p.status === 'open' && p.mode === 'live') {
      // I sold on the site myself: the position is closed at what the feed says.
      const closed = this.d.positions.close(p.id, t.amountUsd - t.feeUsd, this.now());
      this.d.store.run("update positions set exit_reason = 'manual' where id = ?", p.id);
      this.d.market.unwatch(p.mint);
      this.open = null;
      this.livePrice = null;
      this.peakPrice = null;
      this.d.log.info(`Vi uma venda minha de ${p.symbol ?? ''} feita fora do painel; fechei a posição`, 'reconcile');
      this.emit('position', closed);
      return;
    }
    this.d.log.warn(`Vi uma negociação minha que o bot não fez: ${t.side} ${fmtUsd(t.amountUsd)} de ${t.symbol || t.mint.slice(0, 6)}`, 'reconcile');
  }

  // ── the one-second tick ──────────────────────────────────────────────

  private async tick(): Promise<void> {
    const now = this.now();
    const p = this.open;
    // The time stop needs no trade to fire.
    if (p && p.status === 'open' && this.livePrice && now >= this.sellRetryAt) {
      const call = evaluateExit(p, this.livePrice.priceUsd, now, this.d.settings.all(), this.peakPrice ?? this.livePrice.priceUsd);
      if (call?.reason === 'time') void this.exit(p, 'time');
    }
    if (p && this.livePrice && now - this.pricePersistedAt > 2000) {
      this.pricePersistedAt = now;
      this.d.positions.updatePrice(p.id, this.livePrice.priceUsd, this.livePrice.at, this.peakPrice ?? this.livePrice.priceUsd);
    }
    if (!p) this.checkSweep();
    // The seal list is read on both entries: on copytrade I only record who
    // got the seal, which is what lets me compare the two.
    const sealEvery = this.d.settings.get('VERIFIED_POLL_SEC') * 1000;
    if (sealEvery > 0 && !this.sealReading && now - this.lastSealRead >= sealEvery) {
      this.lastSealRead = now;
      void this.readSeal();
    }
    // The lab runs by itself every LAB_EVERY_H; a failure waits ten minutes.
    const labEvery = this.d.settings.get('LAB_EVERY_H') * 3_600_000;
    if (labEvery > 0 && !this.lab.running && now - (this.lab.last?.at ?? 0) >= labEvery && now - this.lastLabTry >= 10 * 60_000) {
      this.lastLabTry = now;
      void this.runLab();
    }
    await this.syncWallets();
    if (!p && this.d.settings.get('MODE') === 'live' && now - this.lastBalanceAt > 30_000) await this.readLiveBalance();
    if (now - this.lastEvmRound > 60_000 && !this.resolvingEvm) {
      this.lastEvmRound = now;
      void this.resolveEvm();
    }
    if (now % 2000 < 1000) this.emit('feed', this.feedStats());
  }

  private checkSweep(): void {
    const made = this.d.bank.check(!this.open);
    if (made) {
      const verb = made.status === 'pending' ? 'Resgate pendente (retire no pump.fun e confirme)' : 'Resgate simulado';
      this.d.log.info(`${verb}: ${fmtUsd(made.amount_usd)} para a Phantom (${made.reason}); ficam ${fmtUsd(made.balance_after)}`, 'sweep', made);
      this.emit('bank');
    }
  }

  private async readLiveBalance(): Promise<void> {
    this.lastBalanceAt = this.now();
    const page = this.d.browser.currentPage();
    if (!page || this.d.executor.busy) return;
    const usd = await topbarBalanceUsd(page).catch(() => null);
    if (usd !== null) {
      this.d.bank.setBalance(usd);
      this.emit('bank');
    }
  }

  // My own wallet comes from the bot's Chrome login; its EVM twin from pump.fun.
  private async syncWallets(): Promise<void> {
    const s = this.d.settings;
    const logged = this.d.browser.info.address;
    if (!s.get('MY_WALLET_SOL') && logged) {
      s.patch({ MY_WALLET_SOL: logged });
      this.d.log.info(`Minha carteira detectada pelo login: ${logged}`, 'wallet');
    }
    const sol = s.get('MY_WALLET_SOL');
    if (sol && !s.get('MY_WALLET_EVM') && !this.myEvmResolved) {
      this.myEvmResolved = true;
      const evm = await this.d.api.getEvmAddress(sol).catch(() => null);
      if (evm) s.patch({ MY_WALLET_EVM: evm });
    }
  }

  private async resolveEvm(): Promise<void> {
    if (!this.d.targets.needingEvm().length) return;
    this.resolvingEvm = true;
    try {
      const r = await resolveEvmAddresses(this.d.targets, this.d.api, () => this.refreshIndex());
      this.refreshIndex();
      if (r.resolved) this.emit('targets');
      if (r.stoppedBy) this.d.log.warn(`Endereços EVM: ${r.stoppedBy}`);
    } finally {
      this.resolvingEvm = false;
    }
  }

  // ── commands from the dashboard ──────────────────────────────────────

  async track(size: number, period: string, sort: string): Promise<{ count: number; capped: boolean }> {
    // pump.fun's board ends at 100; asking for 120 gets 100, and I say so.
    const capped = size > 100;
    const board = await this.d.api.getBoard(period, sort, Math.min(100, size));
    if (!board.length) throw new Error('O ranking veio vazio');
    const list = this.d.targets.pin(board, { source: 'board', period, sort, note: `top ${board.length} ${period}/${sort}` });
    this.refreshIndex();
    this.d.log.info(`Rastreei o top ${board.length} (${period}, ${sort}); lista #${list.id} fixada`, 'track');
    this.emit('targets');
    this.lastEvmRound = 0;
    if (this.d.settings.get('TRIAGE_ENABLED')) void this.runTriage();
    return { count: board.length, capped };
  }

  // Two stages: rules drop the launchers, then Claude reads the rest. Every
  // run is saved with the verdict of each wallet, failed runs included, so
  // the dashboard can show why each one was kept or dropped.
  async runTriage(): Promise<void> {
    if (this.triage.running) return;
    const s = this.d.settings.all();
    const list = this.d.targets.list();
    if (!list.length) {
      this.triage.error = 'Rastreie o ranking antes da triagem';
      this.emit('triage');
      return;
    }
    const sourceList = this.d.targets.activeList();
    const started = this.now();
    this.triage = { running: true, step: `lendo ${list.length} carteiras: 24 h de posições fechadas e moedas criadas`, last: this.triage.last, error: '' };
    this.emit('triage');
    let evidence: WalletEvidence[] = [];
    const save = (picks: TriagePick[], extra: { resultListId: number | null; costUsd: number | null; summary: string; error: string }) =>
      saveTriageRun(
        this.d.store,
        { at: started, model: s.TRIAGE_MODEL, effort: s.TRIAGE_EFFORT, keep: s.TRIAGE_KEEP, sourceListId: sourceList?.id ?? null, ...extra },
        verdicts(evidence, s.TRIAGE_MAX_CREATED_COINS, picks),
      );
    try {
      evidence = await gatherEvidence(list, this.d.api, this.d.store, s.MIN_TARGET_BUY_USD, this.now, (n) => {
        this.triage.step = `lendo as carteiras: ${n}/${list.length}`;
        this.emit('triage');
      });
      // The rules first: a launcher never reaches the model.
      const candidates = evidence.filter((e) => !ruleVerdict(e, s.TRIAGE_MAX_CREATED_COINS));
      const dropped = evidence.length - candidates.length;
      if (!candidates.length) throw new Error(`as ${evidence.length} carteiras foram descartadas pelas regras`);
      this.triage.step = `${dropped} descartadas por regra; ${s.TRIAGE_MODEL} (effort ${s.TRIAGE_EFFORT}) avaliando ${candidates.length}`;
      this.emit('triage');
      const r = await runTriage({
        evidence: candidates,
        keep: s.TRIAGE_KEEP,
        model: s.TRIAGE_MODEL,
        effort: s.TRIAGE_EFFORT,
        exit: { minBuyUsd: s.MIN_TARGET_BUY_USD, takeProfitPct: s.TAKE_PROFIT_PCT, stopLossPct: s.STOP_LOSS_PCT, exitMode: s.EXIT_MODE, trailPct: s.TRAIL_PCT },
        cwd: TRIAGE_DIR,
        runner: this.d.triageRunner,
      });
      const byAddr = new Map(list.map((t) => [t.sol_address, t]));
      const entries = r.selected.map((p, i) => {
        const t = byAddr.get(p.address)!;
        return { rank: i + 1, walletAddress: p.address, username: t.username ?? '', pnlUsd: t.pnl_usd ?? 0, realizedPnlUsd: t.realized_pnl_usd ?? 0, unrealizedPnlUsd: t.unrealized_pnl_usd ?? 0, positionsCount: t.positions_count ?? 0 };
      });
      const notes = new Map(r.selected.map((p) => [p.address, `${p.score ?? '?'} — ${p.reason}`]));
      const pinned = this.d.targets.pin(
        entries,
        { source: 'triage', period: sourceList?.period ?? undefined, sort: sourceList?.sort ?? undefined, note: `triagem ${s.TRIAGE_MODEL}/${s.TRIAGE_EFFORT}: ${r.selected.length} de ${list.length}, ${dropped} por regra` },
        notes,
      );
      this.refreshIndex();
      save(r.selected, { resultListId: pinned.id, costUsd: r.costUsd, summary: r.summary, error: '' });
      this.triage = { running: false, step: '', last: { ...r, at: this.now() }, error: '' };
      this.d.log.info(`Triagem: fiquei com ${r.selected.length} de ${list.length}; ${dropped} descartadas por regra (${s.TRIAGE_MODEL}, ${s.TRIAGE_EFFORT}${r.costUsd !== null ? `, US$ ${r.costUsd.toFixed(2)}` : ''})`, 'triage');
      this.emit('targets');
    } catch (e) {
      const message = (e as Error).message;
      if (evidence.length) save([], { resultListId: null, costUsd: null, summary: '', error: message });
      this.triage = { running: false, step: '', last: this.triage.last, error: message };
      this.d.log.warn(`Triagem falhou: ${message} — a lista de alvos não mudou`, 'triage');
    }
    this.emit('triage');
  }

  // Replays the last days of every source and keeps the report: the lab gate
  // reads the latest one.
  async runLab(): Promise<void> {
    if (this.lab.running) return;
    this.lab = { ...this.lab, running: true, step: 'lendo os sinais dos últimos dias', error: '' };
    this.emit('lab');
    try {
      const report = await buildLabReport({
        store: this.d.store,
        api: this.d.api,
        settings: this.d.settings.all(),
        now: this.now(),
        onProgress: (done, total) => {
          this.lab.step = `baixando candles de 1 s: ${done}/${total} moedas`;
          this.emit('lab');
        },
      });
      this.lab = { running: false, step: '', last: report, error: '' };
      const cleared = report.sources.filter((x) => x.cleared).map((x) => x.label);
      this.d.log.info(
        `Laboratório: ${report.replayed} sinais refeitos em ${report.days} dias, média ${report.overall.evPct.toFixed(1)}% por operação; ${cleared.length ? `aprovadas: ${cleared.join(', ')}` : 'nenhuma fonte aprovada'}`,
        'lab',
      );
    } catch (e) {
      this.lab = { ...this.lab, running: false, step: '', error: (e as Error).message };
      this.d.log.warn(`Laboratório falhou: ${(e as Error).message}`, 'lab');
    }
    this.emit('lab');
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.d.log.info(paused ? 'Pausado: nenhuma entrada nova (as saídas continuam)' : 'Retomado', 'pause');
    this.emit('state');
  }

  async openBrowser(): Promise<void> {
    await this.d.browser.ensure(this.d.settings.get('CHROME_PATH'));
    await this.d.browser.refreshLogin();
    this.emit('state');
  }

  async runHealthCheck(): Promise<Check[]> {
    const page = await this.d.browser.ensure(this.d.settings.get('CHROME_PATH'));
    await this.d.browser.refreshLogin().catch(() => {});
    const mint = this.open?.mint ?? this.lastSeenMint ?? '';
    if (!mint) throw new Error('Ainda não vi nenhuma moeda no feed para testar');
    const checks = await healthCheck(page, mint, this.d.browser.info);
    this.health = { at: this.now(), checks };
    this.emit('state');
    return checks;
  }

  // ── what the dashboard reads ─────────────────────────────────────────

  feedStats(): { solana: FeedStats | null; evm: FeedStats | null; counters: Engine['counters']; api: { calls: number; throttled: number; pausedFor: number } } {
    return {
      solana: this.solFeed?.snapshot() ?? null,
      evm: this.evmFeed?.snapshot() ?? null,
      counters: this.counters,
      api: { calls: this.d.api.calls, throttled: this.d.api.throttled, pausedFor: this.d.api.pausedFor },
    };
  }

  sealView() {
    const s = this.d.settings.all();
    return {
      strategy: s.STRATEGY,
      pollSec: s.VERIFIED_POLL_SEC,
      size: this.seal.size,
      lastOkAt: this.seal.lastOkAt || null,
      lastReadAt: this.seal.lastReadAt || null,
      lastError: this.seal.lastError,
      reads: this.seal.reads,
      entering: this.sealEntering,
      ...this.seal.summary(),
      recent: this.seal.recent(40),
    };
  }

  positionView():
    | (PositionRow & {
        price_now: number | null;
        value_now: number | null;
        pnl_pct_now: number | null;
        tp_price: number | null;
        exit_mode: 'tp' | 'trailing';
        stop_value: number | null;
        trail: { armed: boolean; arm_value: number; peak_value: number; stop_value: number } | null;
      })
    | null {
    const p = this.open;
    if (!p) return null;
    const s = this.d.settings.all();
    const price = this.livePrice?.priceUsd ?? p.last_price_usd;
    const tp = s.TAKE_PROFIT_PCT;
    const ready = !!price && !!p.tokens && !!p.cost_usd;
    const t = ready && s.EXIT_MODE === 'trailing' ? trailState(p, price!, this.peakPrice ?? price!, s) : null;
    return {
      ...p,
      price_now: price ?? null,
      value_now: ready ? valueUsd(p, price!) : null,
      pnl_pct_now: ready ? pnlPct(p, price!) : null,
      tp_price: tp > 0 && p.cost_usd && p.tokens ? (p.cost_usd * (1 + tp / 100)) / p.tokens : null,
      exit_mode: s.EXIT_MODE,
      // The value at which the stop loss sells, so the card can show it.
      stop_value: s.STOP_LOSS_PCT > 0 && p.cost_usd ? p.cost_usd * (1 - s.STOP_LOSS_PCT / 100) : null,
      trail: t ? { armed: t.armed, arm_value: t.armValueUsd, peak_value: t.peakValueUsd, stop_value: t.stopValueUsd } : null,
    };
  }
}
