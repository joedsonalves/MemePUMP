---
tags: [measurement, feed, nats]
date: 2026-09-27
---

# The realtime feed, measured

**Question:** can a plain Node process watch every trade of forty (or a
hundred) wallets, second by second, for free?

**Answer:** yes — through the same feed pump.fun's own pages use.

## What it is

pump.fun's front end talks to four NATS servers over WebSocket, from a Web
Worker called `nats-decoder` (which is why hooking `window.WebSocket` on the
page sees nothing). The connection settings — server, user and password for
each instance — are **in the HTML of every pump.fun page**, as the props of
`NatsProvider`:

| instance | server | used for |
|---|---|---|
| ADVANCED | `wss://prod-advanced.nats.realtime.pump.fun` | advanced screens |
| CORE | `wss://prod-v2.nats.realtime.pump.fun` | legacy |
| **UNIFIED** | `wss://unified-prod.nats.realtime.pump.fun` | **Solana trades** |
| **MULTICHAIN** | `wss://multichain-prod.nats.realtime.pump.fun` | **EVM trades** |

The credentials are a read-only subscriber login that every visitor's
browser receives. The bot reads them from the page on each start and never
writes them down ([[ADR 001 - pump.fun's own feed is the surveillance layer]]).

## Subjects

| subject | carries |
|---|---|
| `unifiedTradeEvent.processed.<mint>` | every Solana trade of a coin, full payload |
| `unifiedTradeEvent.lite.<mint>` | a thin copy, **coalesced** — see [[The lite feed drops a sixth of the trades]] |
| `unifiedCoinCreationEvent` | new coins |
| `multichain.trade.<caip2>.<checksum address>` | EVM trades, e.g. `multichain.trade.eip155:1.0xAbC…` |

**Wildcards are allowed.** `unifiedTradeEvent.processed.>` and
`multichain.trade.>` deliver the whole market, so the filter by wallet happens
on my side.

## Numbers (2026-09-27, ~20:20 São Paulo)

| | Solana `processed.>` | Solana `lite.>` | EVM `multichain.trade.>` |
|---|---|---|---|
| trades per second | ~370 | ~290 | ~29 |
| bandwidth | **~970 KiB/s** | ~186 KiB/s | ~60 KiB/s |
| compression offered | none (no `permessage-deflate`) | none | none |

- **Delay:** a trade arrives p10 1.25 s / p50 **1.69 s** / p90 2.1 s after its
  block timestamp. Timestamps have one-second resolution, so the true delay is
  somewhat lower. `lite` arrives ~0.28 s after `processed`.
- **Programs seen in 8 s** of `processed`: pump_amm 2166, pump 604,
  raydium_cpmm 78, meteora_dbc 38, raydium_launchpad 28, orca_whirlpool 20,
  raydium_v4_amm 18, meteora_damm_v2 4, meteora_dlmm 2. The feed is not only
  pump.fun coins.
- **Double-encoded:** every `processed` payload is a JSON *string* that
  contains the JSON. Parse twice.
- 1,165 distinct wallets traded in those 8 seconds.

## The payloads

Solana (`processed`), the fields the bot uses:
`tx`, `timestamp`, `program`, `mintAddress`, `userAddress`, `type`
(`buy`/`sell`), `amountUsd`, `amountSol`, `baseAmount`, `priceUsd`,
`marketCapUsd`, `isBondingCurve`, `coinMeta.{name,symbol}`, and the fees
`protocolFeeUsd`, `lpFeeUsd`, `creatorFeeUsd`.

EVM (`multichain.trade`), under `trade`: `type` (`BUY`/`SELL`),
`trader_address` (or `user_address`), `amount_usd`, `price_usd`,
`market_cap_usd`, `base_address`; outside it: `token_address`, `chain_id`
(`eip155:<n>`), `identity.tx_hash`. When `evm.via_relay` is true the
transaction sender is a relayer, **not** the user — `trader_address` is still
the user.

## What it costs

The full Solana feed is about **80 GB a day**. That is the price of seeing
every trade of every target for free. On a metered connection, `lite` is a
fifth of that, with a blind spot.
