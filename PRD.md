# MemePUMP — Product Requirements Document

**Status:** draft v1 · **Owner:** Joedson Alves · **Written:** 2026-09-27
**Venue:** pump.fun — Solana and the EVM chains pump.fun routes to ·
**Bankroll:** $100 base, $800 ceiling · **Execution:** the pump.fun web app in
a dedicated Chrome · **Surveillance:** pump.fun's own realtime feed

---

## 1. The problem

I already do this by hand. I watch the wallets at the top of pump.fun's
**Principais traders** board, and when one of them buys, I open the coin, put
everything in (**MAX → Comprar**) and sell the whole bag at +10% with the
quick-sell **100%** button. It works when I am fast. I am not fast enough, and
I cannot watch forty wallets at once.

Two things make the manual version fragile:

1. **Speed.** A top trader's buy moves the coin. Seconds matter.
2. **Transfers look like buys.** A wallet's open positions (**Aberto**) include
   tokens other people sent it. On 2026-09-27 my example target, midtermdevv,
   showed *scoobert* first in **Aberto → Recente**, and its activity says
   **Receber**: it never bought it. Copying from the positions list would have
   bought a gift.

## 2. What MemePUMP is

> A local copy-trader that pins the top N wallets of pump.fun's Principais
> traders board, reads every trade those wallets make from pump.fun's own
> realtime feed about two seconds after the block, buys what they buy with the
> whole bankroll through the pump.fun web app, and sells everything at +10%.

### Non-goals (v1)

| Not doing | Why |
|---|---|
| Signing transactions myself | The pump.fun app already holds my wallet and signs. The bot never sees a private key. |
| Several positions at once | 100% aggressive: the whole bankroll goes into one coin at a time. |
| Token scoring or safety models | The target is the filter. A thin floor stays: a minimum target size and one entry per coin per day. |
| Real withdrawals to Phantom | Simulated until the flow is proven. The arithmetic and the button exist now. |
| Paid data | Everything the bot reads is free. |

## 3. Who it is for

One user: me. Windows, local, a dashboard on `http://127.0.0.1:8800`, and a
Chrome window logged into my pump.fun account.

## 4. The core loop

```
pin top N ─► watch pump.fun's trade feed (Solana + EVM) ─► a target BUYS ≥ $50
   ─► gates: flat? coin not traded today? signal fresh? target active?
   ─► open the coin ─► Compra ─► MAX ─► Buy ─► my own buy shows up in the feed
   ─► price every trade of that coin ─► value ≥ cost × 1.10 ─► Venda rápida 100%
   ─► sweep to Phantom if the ceiling was reached ─► back to watching
```

Every step is visible on the dashboard, and every decision is recorded with
the numbers that produced it.

## 5. Requirements

### 5.1 Targets

| # | Requirement |
|---|---|
| T1 | **Rastrear top N** reads pump.fun's board: period 1D / 1W / 1M, sort combined / realized / unrealized, N from 1 to 100. Defaults: **40, 1D, combined** — what the site shows as *Lucro*. |
| T2 | The list is **pinned**: stored in the database, it survives closing the app and rebooting. It changes only when I track again or edit it. |
| T3 | Every tracked list is kept as a snapshot: when, which period, which sort, how many. |
| T4 | Each target can be paused or removed without tracking again. |
| T5 | Each target's EVM address is resolved once and stored. pump.fun gives a user one EVM address across ethereum, bsc, base, robinhood, hype, ink and arc, so one address covers every EVM buy. |
| T6 | Optional **AI triage** (off by default): hand the evidence on the top N to the Claude Code CLI signed in on this machine, with the model and the effort I choose, and keep the K most promising and active (default 20). |

### 5.2 Surveillance

| # | Requirement |
|---|---|
| S1 | Source: pump.fun's realtime NATS feed — the same one the site uses. Solana: `unifiedTradeEvent.processed.>`. EVM: `multichain.trade.>`. The connection settings are read from pump.fun's own page at startup and never stored in the repository. |
| S2 | Only **trade events** count. A transfer or a receive never becomes a signal; they are not trades, so they are not in the trade feed at all. |
| S3 | A signal is a target's **buy** of at least `MIN_TARGET_BUY_USD` (default **$50**). |
| S4 | Every signal is recorded, and every signal that is not copied carries its reason. |
| S5 | Optional profile verification (`VERIFY_ON_PROFILE`): before buying, confirm the buy in the target's activity (`BUY`/`SWAP`, never `RECEIVE`). Off by default, because the feed already types the trade. |
| S6 | Feed health is on screen: connected, messages per second, age of the last message, reconnects. |

### 5.3 Entry

| # | Requirement |
|---|---|
| E1 | Gates, in order: engine running; not paused; target active; no open position; coin not entered today (São Paulo day); signal younger than `MAX_SIGNAL_AGE_SEC` (default 30). |
| E2 | Navigation: `direct` (default) opens `pump.fun/coin/<mint>`. `profile` opens the target's profile → **Aberto** → **Recente** → the coin, exactly as I do by hand. |
| E3 | Trade: **Compra** tab → **MAX** → the main button, which must read `Buy …`. Anything else (`Add SOL`, `Insufficient …`, `Connect wallet to trade`) aborts, and that text is the reason. |
| E4 | Confirmation: my own buy appears in the feed (tokens, USD, price, transaction — authoritative), or the `Bought` toast. A failure toast aborts. |
| E5 | Latency is measured per step: signal → decision → page ready → MAX → click → confirmed. |

### 5.4 Exit

| # | Requirement |
|---|---|
| X1 | The open position is priced on every trade of its coin in the feed. |
| X2 | **Take profit:** market value ≥ cost × (1 + `TAKE_PROFIT_PCT`), default **10%** → **Venda rápida 100%**. Value against cost is how pump.fun shows P&L, so the dashboard and the site agree. |
| X3 | Stop loss (`STOP_LOSS_PCT`) and time stop (`MAX_HOLD_MIN`) exist. **0 means off**, and both default to off. |
| X4 | **Vender agora** on the dashboard always wins, over every rule. |
| X5 | Optional: exit when the copied target sells (`EXIT_ON_TARGET_SELL`, default off). |

### 5.5 Bankroll and sweeps

| # | Requirement |
|---|---|
| B1 | Base **$100** and ceiling **$800**, both editable; sweeps can be switched off. |
| B2 | When flat and balance ≥ ceiling: sweep (balance − base) to Phantom, leaving exactly the base. At base 100 and ceiling 600, a balance of 672 sweeps 572. |
| B3 | At the São Paulo day change, if the ceiling was not reached, sweep whatever is above the base. If a position is open at midnight, the sweep waits for it to close. |
| B4 | Sweeps are **simulated** in v1: recorded, shown, and a simulated Phantom balance grows. **Resgatar (simulado)** triggers one by hand. |
| B5 | The Phantom address is a setting, stored for when sweeps become real. |

### 5.6 Modes

| # | Requirement |
|---|---|
| M1 | **Paper is the default.** It runs every step identically — opening the coin in the browser and pressing MAX included — and stops right before the Buy / Sell click. Fills are simulated from the feed price. |
| M2 | **Live** is switched on from the dashboard, with a confirmation. |
| M3 | **Pause** stops new entries; an open position keeps its exits. |

### 5.7 Dashboard (pt-BR)

| Panel | Contents |
|---|---|
| Header | mode, feed status, browser status, pause, light/dark toggle (sun / moon) |
| Banca | balance, base, ceiling bar, day P&L, wins and losses, simulated Phantom balance, **Resgatar** |
| Posição | coin, cost, value, P&L %, TP line, age, **Vender agora** |
| Alvos | rank, name, P&L, EVM address, buys seen, last buy, pause / remove; **Rastrear top N** controls; triage |
| Sinais | live, each with its decision and reason |
| Operações | history of my buys and sells |
| Configurações | every money rule, editable live |
| Saúde | selector check, latency per step, feed rates |

### 5.8 Persistence

SQLite through `node:sqlite` in `data/memepump.db`: settings, target lists,
targets, signals, positions, trades, sweeps and an event log. A restart
resumes the pinned list, the settings and an open position.

## 6. Architecture

TypeScript run directly by Node 25 (type stripping, no build step), one
process, no framework on the dashboard.

| module | job |
|---|---|
| `config.ts` | paths and ports. Read once, no side effects |
| `store.ts` | sqlite schema and migrations |
| `settings.ts` | live settings, validated, **0 = off** |
| `clock.ts` | the São Paulo day |
| `feed/pumpfun-page.ts` | reads the NATS connection settings out of pump.fun's page |
| `feed/solana.ts`, `feed/evm.ts` | turn raw trade messages into one `Trade` shape |
| `feed/nats.ts` | the two NATS connections, reconnects, rates |
| `pumpapi.ts` | the REST endpoints: board, profile activity, balances — paced, 429-aware |
| `targets.ts` | pinning, snapshots, EVM resolution, pause |
| `signals.ts` | target buy → copy or skip, always with a reason |
| `positions.ts` | the position lifecycle and its exit rules |
| `bank.ts` | bankroll, ceiling, simulated sweeps, day rollover |
| `browser/chrome.ts` | launches my Chrome with a dedicated profile and attaches over CDP |
| `browser/tradepanel.ts` | every selector and every click on the coin page |
| `executor.ts` | paper and live execution through the trade panel |
| `triage.ts` | optional Claude CLI triage |
| `engine.ts` | wires the feed, the gates, the executor and the exits |
| `web/` | dashboard: `node:http`, Server-Sent Events, static HTML |

## 7. What was measured before the first line of code (2026-09-27)

| Fact | Number |
|---|---|
| Solana trade feed | ~370 trades/s, **~970 KiB/s** (the server offers no websocket compression) |
| Feed delay | p50 **1.7 s** after the block timestamp, p90 2.1 s (timestamps have 1 s resolution) |
| Programs in the Solana feed | pump_amm, pump, raydium v4 / cpmm / launchpad, orca whirlpool, meteora dbc / damm v2 / dlmm |
| The lite feed | drops **~16%** of trades (coalesced per coin) — unusable for following a wallet |
| EVM trade feed | ~29 trades/s; `trader_address` is the user even when a relayer sends the transaction |
| REST limits | board 60/min and portfolio summary 50/min (headers); profile activity took 37 req/s with no 429; balance summary answered 429 (`Retry-After: 180`) after ~17 fast calls |
| PumpPortal account streams | now paid (0.01 SOL per 10k messages) — not used |

## 8. Risks

| Risk | Mitigation |
|---|---|
| Bandwidth: the full Solana feed is ~80 GB a day | shown on the dashboard; `FEED_MODE=lite` exists with its measured blind spot |
| pump.fun changes its feed or its page | connection settings read from the page on every start; payloads checked and a mismatch logged loudly; selector health check |
| Page loads eat the edge | direct navigation by default, a warm tab, latency per step on screen |
| A bait transfer or a wash buy | only typed trades; a minimum size; one entry per coin per day |
| Rate limits hitting my own IP, which my browser shares | REST only for pinning, EVM resolution and optional verification; paced; `Retry-After` honoured |
| Google refusing a login in an automated browser | Chrome is launched as a normal process with its own profile and only *attached* over CDP; I log in once by hand |
| Losing money | paper by default; live needs a click and a confirmation; the manual sell wins |

## 9. Acceptance criteria (v1)

1. **Rastrear top 40** pins 40 wallets; closing and reopening the app shows the same 40.
2. With the feed connected, a target buy of $50 or more appears in **Sinais** within 3 s of its block time.
3. A target *receiving* a token never appears as a signal.
4. In paper mode a signal opens the coin in the bot's Chrome, presses MAX, and records a simulated position; the take-profit closes it at +10% of cost from feed prices.
5. A second signal for a coin already entered today is recorded as skipped, with that reason.
6. After a close with balance ≥ ceiling, a simulated sweep leaves exactly the base.
7. The theme toggle switches light and dark with a sun / moon icon and remembers the choice.
8. The test suite runs offline.

## 10. Phases

1. **Floor** — PRD, vault, config, store, settings.
2. **Surveillance** — feed, parsing, targets, signals.
3. **Execution** — Chrome over CDP, the trade panel, paper mode end to end.
4. **Dashboard.**
5. **Live** — after a paper run I trust.
6. **Triage and real sweeps.**
