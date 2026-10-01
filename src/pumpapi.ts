// pump.fun's REST endpoints — the side channel. The feed does the watching;
// REST is only for the board when I ask for it, each target's EVM address
// once, the optional check of a signal on the target's profile, and the list
// of coins with the green seal every few seconds.
//
// Every call goes through one queue with a minimum gap between requests, and
// a 429 stops the whole queue for as long as Retry-After says. The throttle is
// per IP and the Chrome that trades for me shares that IP, so bursting here
// could slow down my own trades.
import { FRONTEND_API, PROFILE_API, USER_AGENT } from './config.ts';
import { EVM_ADDRESS, SOLANA_ADDRESS, toNumber } from './feed/trade.ts';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface BoardEntry {
  rank: number;
  walletAddress: string;
  username: string;
  pnlUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  positionsCount: number;
}

export interface ActivityToken {
  mint?: string;
  amount?: string;
  metadata?: { symbol?: string; name?: string };
}

export interface ActivityRow {
  tx_hash: string;
  block_time: number;
  transaction_type: string;
  type: string;
  chain?: string;
  sol_value?: number;
  token_in?: ActivityToken;
  token_out?: ActivityToken;
  token_transferred?: ActivityToken;
}

export type ProfileVerdict = 'buy' | 'receive' | 'none';

// One coin in a wallet's portfolio, as pump.fun's own P&L engine sees it.
// Unlike the activity tab, this reads the V2 instructions right (checked on
// 2026-09-28 against the chain), so it is what the triage trusts.
export interface PortfolioPosition {
  coinMint: string;
  chainId: number;
  isExited: boolean;
  amountBoughtUsd: number;
  realizedPnlUsd: number;
  pnlUsd: number;
  pnlPercentage: number;
  hasTransfers: boolean;
  updatedAt: string;
  coin?: { name?: string; symbol?: string; protocol?: string };
}

export interface CreatedCoins {
  count: number;
  newestAt: number | null;
}

// A coin as pump.fun's registry describes it, reduced to what an entry on
// the green seal needs.
export interface CoinInfo {
  mint: string;
  // 'solana', or the CAIP-2 id of an EVM chain, as trades carry it.
  chain: string;
  symbol: string;
  name: string;
  // 'pump' for a coin launched on pump.fun (graduated or not); otherwise
  // where it came from, such as 'non_launchpad' or 'meteora_dbc'.
  program: string;
  createdAt: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  priceUsd: number | null;
  banned: boolean;
}

// One OHLCV bar of pump.fun's candles, in USD price (or market cap when
// asked), oldest first.
export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  volumeUsd: number;
  trades: number;
}

export type BarWidth = '1s' | '15s' | '30s' | '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

interface ApiOptions {
  fetchImpl?: FetchLike;
  minIntervalMs?: number;
  maxRetryAfterMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const HEADERS = { 'user-agent': USER_AGENT, accept: 'application/json', origin: 'https://pump.fun', referer: 'https://pump.fun/' };

export class PumpApi {
  private readonly fetchImpl: FetchLike;
  private readonly minIntervalMs: number;
  private readonly maxRetryAfterMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private chain: Promise<unknown> = Promise.resolve();
  private lastAt = 0;
  private blockedUntil = 0;
  calls = 0;
  throttled = 0;

  constructor(opts: ApiOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    // frontend-api-v3 allows 60 requests a minute; a triage of a hundred
    // wallets makes a few hundred, so the whole queue stays just under that.
    this.minIntervalMs = opts.minIntervalMs ?? 1050;
    this.maxRetryAfterMs = opts.maxRetryAfterMs ?? 180_000;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  get pausedFor(): number {
    return Math.max(0, this.blockedUntil - this.now());
  }

  // One request at a time, in order. A caller that queues behind a 429 simply
  // waits; nothing is dropped.
  request<T>(url: string, retries = 2): Promise<T> {
    const run = this.chain.then(() => this.send<T>(url, retries));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async send<T>(url: string, retries: number): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const wait = Math.max(this.blockedUntil - this.now(), this.lastAt + this.minIntervalMs - this.now(), 0);
      if (wait > 0) await this.sleep(wait);
      this.lastAt = this.now();
      this.calls++;
      const res = await this.fetchImpl(url, { headers: HEADERS });
      if (res.status === 429) {
        this.throttled++;
        const after = Number(res.headers.get('retry-after'));
        const ms = Math.min(this.maxRetryAfterMs, Number.isFinite(after) && after > 0 ? after * 1000 : 30_000);
        this.blockedUntil = this.now() + ms;
        if (attempt < retries) continue;
        throw new ApiError(`pump.fun limitou as consultas (429); pausei por ${Math.round(ms / 1000)}s`, 429);
      }
      if (!res.ok) throw new ApiError(`pump.fun respondeu ${res.status} em ${new URL(url).pathname}`, res.status);
      return (await res.json()) as T;
    }
  }

  async getBoard(period: string, sort: string, limit: number): Promise<BoardEntry[]> {
    const url = `${FRONTEND_API}/pnl-leaderboard?period=${encodeURIComponent(period)}&sort=${encodeURIComponent(sort)}&limit=${Math.min(100, Math.max(1, Math.floor(limit)))}`;
    const j = await this.request<{ entries?: unknown[] }>(url);
    if (!Array.isArray(j.entries)) throw new ApiError('o ranking veio sem a lista de carteiras', 0);
    return parseBoard(j.entries);
  }

  // pump.fun gives a user one EVM address for every EVM chain.
  async getEvmAddress(solAddress: string): Promise<string | null> {
    const j = await this.request<{ data?: { multi_chain_breakdown?: Record<string, { wallet_address?: string }> } }>(
      `${PROFILE_API}/balance/summary/${solAddress}?multi_chain=true`,
    );
    for (const v of Object.values(j.data?.multi_chain_breakdown ?? {})) {
      if (v?.wallet_address && EVM_ADDRESS.test(v.wallet_address)) return v.wallet_address.toLowerCase();
    }
    return null;
  }

  async getActivity(solAddress: string): Promise<ActivityRow[]> {
    const j = await this.request<{ transactions?: ActivityRow[] }>(`${PROFILE_API}/transactions/${solAddress}?dustFilter=true&includeEvm=true`);
    return Array.isArray(j.transactions) ? j.transactions : [];
  }

  // Closed positions, newest first, until they are older than `sinceMs`.
  async getClosedSince(wallet: string, sinceMs: number, maxPages = 5): Promise<PortfolioPosition[]> {
    const out: PortfolioPosition[] = [];
    for (let page = 0; page < maxPages; page++) {
      const j = await this.request<{ positions?: PortfolioPosition[] }>(
        `${FRONTEND_API}/user-portfolio/${wallet}?filter=closed&page=${page}&pageSize=100&sortBy=RECENCY`,
      );
      const ps = Array.isArray(j.positions) ? j.positions : [];
      out.push(...ps);
      const oldest = ps.length ? Date.parse(ps[ps.length - 1]!.updatedAt) : 0;
      if (ps.length < 100 || oldest < sinceMs) break;
    }
    return out.filter((p) => Date.parse(p.updatedAt) >= sinceMs);
  }

  // How many coins a wallet created, and when the newest one was born. A
  // launcher shows up here — Gladey had created 12,482 on 2026-09-28.
  async getCreatedCoins(wallet: string): Promise<CreatedCoins> {
    const j = await this.request<{ count?: number; coins?: { created_timestamp?: number }[] }>(
      `${FRONTEND_API}/coins-v2/user-created-coins/${wallet}?limit=1&offset=0`,
    );
    const newest = j.coins?.[0]?.created_timestamp;
    return { count: Number(j.count) || 0, newestAt: typeof newest === 'number' ? newest : null };
  }

  // The coins with the green seal. pump.fun's site draws the seal for a coin
  // exactly when its mint is on this list, which its admins curate; the list
  // has no dates, only mints. See the vault note "pump.fun endpoints".
  async getTopTokenMints(): Promise<string[]> {
    const j = await this.request<unknown>(`${FRONTEND_API}/coins/top-tokens/mints`);
    if (!Array.isArray(j)) throw new ApiError('a lista de moedas verificadas não veio como lista', 0);
    return parseTopTokens(j);
  }

  // null when pump.fun's registry does not know the coin: it answered 404
  // for HOOKED, a coin with the seal launched elsewhere.
  async getCoin(mint: string): Promise<CoinInfo | null> {
    try {
      return parseCoin(await this.request<Record<string, unknown>>(`${FRONTEND_API}/coins-v2/${encodeURIComponent(mint)}?includeLiveStreamInfo=false`));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }

  // A coin's bars, ending at the bucket that holds `to`. pump.fun keeps
  // 1-second bars for 7 days and serves older seconds as minutes; a second
  // without trades has no bar. This is what the lab replays signals on.
  async getCandles(chainId: string, address: string, opts: { res: BarWidth; to?: number; count?: number; measure?: 'price_usd' | 'market_cap_usd' }): Promise<{ bars: Bar[]; hasOlder: boolean }> {
    const q = new URLSearchParams({ res: opts.res, count: String(Math.min(1000, Math.max(1, opts.count ?? 1000))) });
    if (opts.to) q.set('to', String(Math.floor(opts.to)));
    if (opts.measure) q.set('measure', opts.measure);
    const j = await this.request<{ candles?: unknown[]; hasOlder?: boolean }>(`${FRONTEND_API}/candles/${encodeURIComponent(chainId)}/${encodeURIComponent(address)}?${q}`);
    return { bars: parseBars(j.candles ?? []), hasOlder: j.hasOlder === true };
  }

  // The optional second opinion on a signal: did the target's own activity
  // record this as a BUY, or did the coin just arrive in its wallet?
  async verifyOnProfile(solAddress: string, mint: string, tradeAt: number, budgetMs = 8000): Promise<ProfileVerdict> {
    const deadline = this.now() + budgetMs;
    for (;;) {
      const verdict = classifyActivity(await this.getActivity(solAddress), mint, tradeAt);
      if (verdict !== 'none' || this.now() + 1500 > deadline) return verdict;
      // The profile indexes a little after the feed; I give it a moment.
      await this.sleep(1500);
    }
  }
}

export function parseBoard(entries: unknown[]): BoardEntry[] {
  const out: BoardEntry[] = [];
  for (const e of entries as Record<string, unknown>[]) {
    const wallet = typeof e?.walletAddress === 'string' ? e.walletAddress : '';
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) continue;
    out.push({
      rank: Number(e.rank) || out.length + 1,
      walletAddress: wallet,
      username: typeof e.username === 'string' ? e.username : '',
      pnlUsd: Number(e.pnlUsd) || 0,
      realizedPnlUsd: Number(e.realizedPnlUsd) || 0,
      unrealizedPnlUsd: Number(e.unrealizedPnlUsd) || 0,
      positionsCount: Number(e.positionsCount) || 0,
    });
  }
  return out;
}

// The decimals come as strings; a bar with a price that is not a positive
// number is dropped rather than replayed as zero.
export function parseBars(list: unknown[]): Bar[] {
  const out: Bar[] = [];
  for (const x of list as Record<string, unknown>[]) {
    const t = toNumber(x?.openTimeMs);
    const o = toNumber(x?.open);
    const h = toNumber(x?.high);
    const l = toNumber(x?.low);
    const c = toNumber(x?.close);
    if (![t, o, h, l, c].every((v) => Number.isFinite(v)) || !(c > 0) || !(l > 0)) continue;
    out.push({ t, o, h, l, c, volumeUsd: toNumber(x.volumeUsd) || 0, trades: toNumber(x.trades) || 0 });
  }
  return out.sort((a, b) => a.t - b.t);
}

// Mints only, in the list's own order. EVM addresses are lowercased the way
// trades carry them, so the same coin is never two entries.
export function parseTopTokens(list: unknown[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of list) {
    if (typeof v !== 'string') continue;
    const m = EVM_ADDRESS.test(v) ? v.toLowerCase() : SOLANA_ADDRESS.test(v) ? v : '';
    if (!m || seen.has(m)) continue;
    seen.add(m);
    out.push(m);
  }
  return out;
}

// The registry gives the market cap and the supply in base units; the price
// is one over the other. Circulating supply first, because that is what the
// market cap of the older tokens is computed on.
export function parseCoin(j: Record<string, unknown>): CoinInfo | null {
  const raw = typeof j?.mint === 'string' ? j.mint : '';
  const mint = EVM_ADDRESS.test(raw) ? raw.toLowerCase() : SOLANA_ADDRESS.test(raw) ? raw : '';
  if (!mint) return null;
  const chainId = typeof j.chain_id === 'string' ? j.chain_id : '';
  const chain = chainId.startsWith('solana') || (!chainId && !mint.startsWith('0x')) ? 'solana' : chainId || 'evm';
  const cap = toNumber(j.usd_market_cap ?? j.market_cap_usd);
  const decimals = toNumber(j.base_decimals);
  const supply = toNumber(j.circulating_supply_str ?? j.total_supply_str ?? j.total_supply);
  const units = Number.isFinite(supply) && supply > 0 && Number.isFinite(decimals) ? supply / 10 ** decimals : NaN;
  const liquidity = toNumber(j.canonical_pool_liquidity_usd);
  const created = toNumber(j.created_timestamp);
  return {
    mint,
    chain,
    symbol: typeof j.symbol === 'string' ? j.symbol : '',
    name: typeof j.name === 'string' ? j.name : '',
    program: typeof j.program === 'string' ? j.program : '',
    createdAt: Number.isFinite(created) && created > 0 ? created : null,
    marketCapUsd: Number.isFinite(cap) && cap > 0 ? cap : null,
    liquidityUsd: Number.isFinite(liquidity) && liquidity > 0 ? liquidity : null,
    priceUsd: Number.isFinite(cap) && cap > 0 && units > 0 ? cap / units : null,
    banned: j.is_banned === true,
  };
}

// A BUY swap whose incoming token is the coin, around the time of the trade.
// A RECEIVE of the coin is reported as such, so the reason on screen says
// exactly what the profile showed.
export function classifyActivity(rows: ActivityRow[], mint: string, tradeAt: number): ProfileVerdict {
  const want = mint.toLowerCase();
  const near = (r: ActivityRow) => Math.abs(r.block_time * 1000 - tradeAt) <= 120_000;
  if (rows.some((r) => r.transaction_type === 'BUY' && r.type === 'SWAP' && r.token_in?.mint?.toLowerCase() === want && near(r))) return 'buy';
  if (rows.some((r) => r.transaction_type === 'RECEIVE' && r.token_transferred?.mint?.toLowerCase() === want && near(r))) return 'receive';
  return 'none';
}
