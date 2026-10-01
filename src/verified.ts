// The green seal. pump.fun draws a green check next to a coin exactly when
// its mint is on the top-tokens list, which its admins curate and the site
// reads every minute. In the "selo verde" entry I copy nobody: I buy a coin
// the moment it joins that list, with the same all-in, trailing and stops as
// a copy (ADR 009).
//
// The list has no dates. All I know about a coin getting the seal is when I
// first saw it there, so every read is compared with every mint I have ever
// seen, and a newcomer only counts as just verified when the read before it
// was recent and it did not arrive with a crowd.
import { EVM_ADDRESS, PUMP_PROGRAMS } from './feed/trade.ts';
import type { CoinInfo, PumpApi } from './pumpapi.ts';
import type { SettingsValues } from './settings.ts';
import type { Store } from './store.ts';

// baseline: on the list the first time I read it. fresh: a newcomer between
// two close reads. late: found after a gap, so it may have been there for
// hours. flood: one of too many newcomers at once, a reshuffle of the list.
export type SealOrigin = 'baseline' | 'fresh' | 'late' | 'flood';

export interface VerifiedCoinRow {
  mint: string;
  chain: string | null;
  first_seen_at: number;
  list_index: number | null;
  origin: SealOrigin;
  symbol: string | null;
  name: string | null;
  program: string | null;
  coin_created_at: number | null;
  market_cap_usd: number | null;
  liquidity_usd: number | null;
  price_usd: number | null;
  decision: 'buy' | 'skip' | null;
  reason: string | null;
  position_id: number | null;
}

const LAST_READ_META = 'verified_last_ok_at';

export function normalizeMint(m: string): string {
  return EVM_ADDRESS.test(m) ? m.toLowerCase() : m;
}

export function chainOfMint(m: string): string {
  return m.startsWith('0x') ? 'evm' : 'solana';
}

export function classifyRead(r: { known: number; added: number; lastOkAt: number; now: number; freshSec: number; maxNew: number }): SealOrigin {
  if (r.known === 0) return 'baseline';
  if (r.freshSec > 0 && (r.lastOkAt <= 0 || r.now - r.lastOkAt > r.freshSec * 1000)) return 'late';
  if (r.maxNew > 0 && r.added > r.maxNew) return 'flood';
  return 'fresh';
}

export interface SealGateContext {
  settings: SettingsValues;
  now: number;
  enginePaused: boolean;
  inPosition: boolean;
  sweepPending: boolean;
  entriesToday: number;
  lab?: { gate: boolean; cleared: boolean };
}

export type SealDecision = { buy: true; reason?: undefined } | { buy: false; reason: string };

// What I know about the coin; every field can be missing when pump.fun's
// registry does not have it.
export type SealCoin = Pick<CoinInfo, 'chain' | 'program' | 'createdAt' | 'marketCapUsd' | 'banned'>;

const usd = (n: number) => `US$ ${Math.round(n).toLocaleString('pt-BR')}`;
const hours = (ms: number) => `${(ms / 3_600_000).toFixed(1).replace('.', ',')} h`;

// The gates of a sealed coin, in a fixed order like the copy gates, so the
// reason on screen is the first thing that stopped it. A filter that is on
// and cannot be checked stops the entry: I do not buy blind.
export function decideSeal(coin: SealCoin, ctx: SealGateContext): SealDecision {
  const s = ctx.settings;
  if (s.STRATEGY !== 'verified') return { buy: false, reason: 'entrada em copytrade: só registro' };
  if (coin.banned) return { buy: false, reason: 'moeda banida no pump.fun' };
  if (s.ALLOWED_CHAINS === 'solana' && coin.chain !== 'solana') return { buy: false, reason: `rede fora do filtro (${coin.chain})` };
  if (s.ALLOWED_PROGRAMS === 'pump' && !(coin.chain === 'solana' && PUMP_PROGRAMS.has(coin.program))) {
    return { buy: false, reason: `moeda fora do pump.fun (${coin.program || 'origem desconhecida'})` };
  }
  if (s.VERIFIED_MAX_COIN_AGE_H > 0) {
    if (!coin.createdAt) return { buy: false, reason: 'idade da moeda desconhecida' };
    const age = ctx.now - coin.createdAt;
    if (age > s.VERIFIED_MAX_COIN_AGE_H * 3_600_000) return { buy: false, reason: `moeda com ${hours(age)} (limite ${s.VERIFIED_MAX_COIN_AGE_H} h)` };
  }
  if (s.VERIFIED_MAX_MC_USD > 0) {
    if (!coin.marketCapUsd) return { buy: false, reason: 'market cap desconhecido' };
    if (coin.marketCapUsd > s.VERIFIED_MAX_MC_USD) return { buy: false, reason: `market cap ${usd(coin.marketCapUsd)} acima do limite de ${usd(s.VERIFIED_MAX_MC_USD)}` };
  }
  if (ctx.lab?.gate && !ctx.lab.cleared) return { buy: false, reason: 'laboratório: selo verde sem lucro comprovado' };
  if (ctx.enginePaused) return { buy: false, reason: 'bot pausado' };
  if (ctx.sweepPending) return { buy: false, reason: 'resgate pendente' };
  if (ctx.inPosition) return { buy: false, reason: 'em posição' };
  if (s.ENTRIES_PER_COIN_PER_DAY > 0 && ctx.entriesToday >= s.ENTRIES_PER_COIN_PER_DAY) return { buy: false, reason: 'já operada hoje' };
  return { buy: true };
}

export interface SealRead {
  origin: SealOrigin;
  // The newcomers of this read, in the list's order.
  added: string[];
  size: number;
}

export class SealWatcher {
  private readonly store: Store;
  private readonly api: Pick<PumpApi, 'getTopTokenMints'>;
  private readonly now: () => number;
  private readonly known = new Set<string>();
  size = 0;
  lastOkAt = 0;
  lastReadAt = 0;
  lastError = '';
  reads = 0;

  constructor(store: Store, api: Pick<PumpApi, 'getTopTokenMints'>, now: () => number = Date.now) {
    this.store = store;
    this.api = api;
    this.now = now;
    for (const r of store.all<{ mint: string }>('select mint from verified_coins')) this.known.add(r.mint);
    this.lastOkAt = Number(store.getMeta(LAST_READ_META) ?? 0) || 0;
  }

  // One read of the list. Every mint I never saw is saved with how I read
  // its arrival; a failed read changes nothing, so the gap it leaves makes
  // the next newcomers late instead of fresh.
  async read(s: Pick<SettingsValues, 'VERIFIED_FRESH_SEC' | 'VERIFIED_MAX_NEW_PER_READ'>): Promise<SealRead> {
    this.reads++;
    this.lastReadAt = this.now();
    let list: string[];
    try {
      list = (await this.api.getTopTokenMints()).map(normalizeMint);
    } catch (e) {
      this.lastError = (e as Error).message;
      throw e;
    }
    const now = this.now();
    const added: { mint: string; index: number }[] = [];
    const seen = new Set<string>();
    list.forEach((mint, index) => {
      if (!this.known.has(mint) && !seen.has(mint)) added.push({ mint, index });
      seen.add(mint);
    });
    const origin = classifyRead({ known: this.known.size, added: added.length, lastOkAt: this.lastOkAt, now, freshSec: s.VERIFIED_FRESH_SEC, maxNew: s.VERIFIED_MAX_NEW_PER_READ });
    if (added.length) {
      this.store.tx(() => {
        for (const a of added) {
          this.store.run('insert or ignore into verified_coins (mint, chain, first_seen_at, list_index, origin) values (?, ?, ?, ?, ?)', a.mint, chainOfMint(a.mint), now, a.index, origin);
        }
      });
      for (const a of added) this.known.add(a.mint);
    }
    this.size = list.length;
    this.lastOkAt = now;
    this.lastError = '';
    this.store.setMeta(LAST_READ_META, String(now));
    return { origin, added: added.map((a) => a.mint), size: list.length };
  }

  get(mint: string): VerifiedCoinRow | undefined {
    return this.store.get<VerifiedCoinRow>('select * from verified_coins where mint = ?', mint);
  }

  // The coin as the registry described it when it got the seal.
  describe(mint: string, coin: CoinInfo | null): void {
    if (!coin) return;
    this.store.run(
      'update verified_coins set chain = ?, symbol = ?, name = ?, program = ?, coin_created_at = ?, market_cap_usd = ?, liquidity_usd = ?, price_usd = ? where mint = ?',
      coin.chain,
      coin.symbol || null,
      coin.name || null,
      coin.program || null,
      coin.createdAt,
      coin.marketCapUsd,
      coin.liquidityUsd,
      coin.priceUsd,
      mint,
    );
  }

  mark(mint: string, decision: 'buy' | 'skip', reason: string | null, positionId: number | null = null): void {
    this.store.run('update verified_coins set decision = ?, reason = ?, position_id = coalesce(?, position_id) where mint = ?', decision, reason, positionId, mint);
  }

  // What the dashboard lists: every coin that got the seal after the first
  // read, newest first.
  recent(limit = 40): VerifiedCoinRow[] {
    return this.store.all<VerifiedCoinRow>("select * from verified_coins where origin != 'baseline' order by first_seen_at desc, rowid desc limit ?", limit);
  }

  summary(): { known: number; since: number | null; newcomers: number; bought: number } {
    const r = this.store.get<{ known: number; since: number | null; newcomers: number; bought: number }>(
      "select count(*) as known, min(first_seen_at) as since, sum(origin != 'baseline') as newcomers, sum(decision = 'buy') as bought from verified_coins",
    );
    return { known: r?.known ?? 0, since: r?.since ?? null, newcomers: r?.newcomers ?? 0, bought: r?.bought ?? 0 };
  }
}
