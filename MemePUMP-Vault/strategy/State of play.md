---
tags: [strategy, state, resume-here]
date: 2026-09-27
---

# State of play — read this first when resuming

## What MemePUMP is

A **scalping copy-trader** on pump.fun. The targets are not chosen by hand:
they are the top N of pump.fun's **Principais traders** board (default 40,
period 1D, sort *combined*), pinned in the database so the list survives a
restart. When a target **buys** at least $50 of a coin, I put the whole
bankroll into that coin through the pump.fun web app (**Compra → MAX → Buy**)
and sell everything at +10% (**Venda rápida 100%**). The product is
`PRD.md` at the root of the repository, outside this vault.

## How it runs

- started **by hand**, never on boot; `start.bat` refuses a second copy
- one Node process: engine + dashboard on **http://127.0.0.1:8800**
- the bot's own Chrome, with its own profile in `data/chrome-profile`,
  attached over CDP on port **9333** — I log into pump.fun there once
- database `data/memepump.db` (`node:sqlite`)
- **paper mode by default** ([[ADR 005 - Paper first, sweeps simulated]])

Ports on this machine: MemeOmega 8500 · MemeSol 8600 · Memetic 8700 ·
**MemePUMP 8800**. Port 9222 is taken by something else — do not use it.

## Where the data comes from

| Question | Source |
|---|---|
| who are the targets | `frontend-api-v3.pump.fun/pnl-leaderboard` |
| what did a target just trade | pump.fun NATS: `unifiedTradeEvent.processed.>` (Solana) and `multichain.trade.>` (EVM) |
| a target's EVM address | `profile-api.pump.fun/balance/summary/<sol>?multi_chain=true` |
| did the target really buy it (optional check) | `profile-api.pump.fun/transactions/<sol>` |
| what is my position worth | the same trade feed, filtered by the coin |

Details in [[pump.fun endpoints]] and [[The realtime feed, measured]].

## Open

- the first paper run end to end
- measuring the real latency from signal to confirmed buy
- deciding when to switch live, and with how much
