# ADR 003 — Only a trade is a signal

**Status:** accepted · **Date:** 2026-09-27

## Context

Top wallets receive tokens all day: fee shares, their own transfers between
wallets, and bait sent by people who want copy-traders to buy.
[[The open positions list shows gifts as buys]] happened on the very first
target I looked at.

## Decision

A signal is born from exactly one thing: **a buy by a target in the trade
feed** — `type: "buy"` on Solana, `trade.type: "BUY"` on EVM, with the
target's address as the trader. Nothing else can start a position:

- not a token appearing in the target's holdings;
- not a `RECEIVE` in its activity;
- not a sell (sells only matter to `EXIT_ON_TARGET_SELL`).

When `VERIFY_ON_PROFILE` is on, the signal must also appear in the target's
activity as `BUY` / `SWAP` for that coin before the bot buys.

The size gate uses the trade's own `amountUsd` (`amount_usd` on EVM):
`MIN_TARGET_BUY_USD`, $50 by default.

## Consequences

- Transfers need no special handling: they are not in the feed.
- A target adding to a coin it already holds is still a buy. That is fine
  here — one entry per coin per day ([[ADR 004 - One position, the whole bankroll]])
  already stops a second entry.
- Every signal that is not copied is stored with the gate that stopped it.
