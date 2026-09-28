---
tags: [session]
date: 2026-09-27
---

# 2026-09-27 — The feed is free

The day MemePUMP went from a brief to a tested engine.

## What I asked for

A 100% aggressive copy-trader on pump.fun: pin the top 40 of the board,
watch their trades second by second for free, buy what they buy with MAX,
sell at +10% with the quick 100% button, one entry per coin per day, a $50
minimum, sweeps to Phantom above a $100 base and an $800 ceiling
(simulated), light and dark mode, and — only if free per-second
surveillance proved impossible — Claude choosing the twenty best wallets.
See [[Prompt v1 - as I wrote it]].

## What was found before building

- The "top 40" is the **Principais traders** board, served by
  `pnl-leaderboard` ([[pump.fun endpoints]]).
- pump.fun's own **NATS feed** takes wildcard subscriptions from a plain
  Node process: every trade, typed, Solana and EVM, ~1.7 s after the block
  ([[The realtime feed, measured]]). Free surveillance of every target was
  possible, so the triage became optional
  ([[ADR 001 - pump.fun's own feed is the surveillance layer]]).
- The gift trap on my very first example target
  ([[The open positions list shows gifts as buys]]).
- The `lite` feed drops a sixth of the trades
  ([[The lite feed drops a sixth of the trades]]).
- PumpPortal's account streams became paid; third-party pump.fun SDKs were
  not installed.

## What was built

PRD, this vault, CLAUDE.md, and the engine in TypeScript run directly by
Node 25: config, clock, store, settings, the feed (page config, Solana and
EVM parsers, connections), the REST side channel, targets, signals,
positions, bank, the browser (Chrome over CDP, the trade panel), market,
executor, triage, log, engine. 43 pull requests, 96 tests.

## What the tests and live checks caught

- The rate meter read 0.9 of the truth (the running second evicted the
  oldest finished one).
- Base buys arrive without `amount_usd`; the parser dropped them.
- The fill was stamped with my own clock while the feed orders trades by
  block time, so the take profit would never have seen a new price.
- The bot's Chrome opened 929 px wide and pump.fun switched to its phone
  layout.

## Where it stopped

Usage limit, with the dashboard's front end written but not committed.
