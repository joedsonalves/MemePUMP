# ADR 001 — pump.fun's own feed is the surveillance layer

**Status:** accepted · **Date:** 2026-09-27

## Context

I want every trade of forty wallets — or sixty, or a hundred — second by
second, for free, and I want to be sure a transfer is never read as a buy.
If that turned out impossible, the fallback was to have Claude pick the
twenty most promising wallets and watch only those.

What was on the table:

| option | verdict |
|---|---|
| poll each profile's activity | one endpoint took 37 req/s, but the throttles are per IP and my trading browser shares it ([[The REST endpoints, measured]]) |
| Solana RPC `logsSubscribe` per wallet | Solana only; every notification still needs a `getTransaction` to parse; transfers arrive as activity too; the public node throttles |
| PumpPortal `subscribeAccountTrade` | now paid: 0.01 SOL per 10k messages, an API key and 0.02 SOL parked |
| third-party "pump.fun SDK" repositories | unofficial; this niche is full of packages that drain wallets. Not installed |
| **pump.fun's own NATS feed** | free, complete, typed as buy/sell, Solana **and** EVM, ~1.7 s after the block ([[The realtime feed, measured]]) |

## Decision

Surveillance is pump.fun's realtime feed:

- `unifiedTradeEvent.processed.>` on the UNIFIED server for Solana;
- `multichain.trade.>` on the MULTICHAIN server for the EVM chains;
- the whole market arrives, and the filter by wallet happens here;
- the connection settings are read from pump.fun's page on every start and
  never written to the repository;
- the client is the official NATS library, `@nats-io/nats-core`
  (`wsconnect`), the same family pump.fun's own front end uses.

## Consequences

- Every target is watched, however many there are. **The AI triage stops
  being a necessity** and becomes an option for choosing *which* wallets are
  worth following, not for making surveillance affordable.
- About 80 GB a day of download for the Solana feed. The dashboard shows the
  rate.
- The feed is undocumented and can change. Payloads are checked on the way
  in and a mismatch is logged loudly; the connection status and the message
  rate are on the dashboard, so a dead feed never looks like quiet targets.
