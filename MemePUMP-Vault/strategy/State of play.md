---
tags: [strategy, state, resume-here]
date: 2026-09-28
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

- started **by hand** with `start.bat`, never on boot; it refuses a second
  copy by checking port 8800 and just opens the dashboard instead
- one Node process: engine + dashboard on **http://127.0.0.1:8800**; closing
  its window stops the engine, the bot's Chrome stays open
- the bot's own Chrome, profile in `data/chrome-profile`, CDP on **9333**;
  **I am logged in there** (2026-09-28) and the session survives restarts
  (auth_token 14 d, Privy session 30 d, renewed by use). Its pump.fun runs
  in **English** on purpose ([[The cross-chain panel speaks the site's language]])
- database `data/memepump.db` (`node:sqlite`); log `data/memepump.log`
- **paper mode** ([[ADR 005 - Paper first, sweeps simulated]])

Ports on this machine: MemeOmega 8500 · MemeSol 8600 · Memetic 8700 ·
**MemePUMP 8800**. Port 9222 is taken by something else — do not use it.

## Status on 2026-09-28

- Paper running since 07:09 São Paulo on list #1 (top 40, daily, combined).
- First hour: 3 copies — +$26.88, +$246.79 (an EVM coin that tripled while
  I had the bot stopped), and OpenToEsex at −55%, holding the bankroll.
  Details in [[The first paper hour]].
- 58 pull requests merged, 101 tests, all offline, under two seconds.
- The pump.fun wallet holds $0, so live cannot trade yet.

## Where the data comes from

| Question | Source |
|---|---|
| who are the targets | `frontend-api-v3.pump.fun/pnl-leaderboard` |
| what did a target just trade | pump.fun NATS: `unifiedTradeEvent.processed.>` (Solana) and `multichain.trade.>` (EVM) |
| a target's EVM address | `profile-api.pump.fun/balance/summary/<sol>?multi_chain=true` |
| did the target really buy it (optional check) | `profile-api.pump.fun/transactions/<sol>` |
| what is my position worth | the same trade feed, filtered by the coin |

## Open

- **The stop.** With `STOP_LOSS_PCT` and `MAX_HOLD_MIN` off, one bad copy
  freezes the strategy. Decide from paper data.
- Going live: fund the wallet, run the panel test on the dashboard, flip the
  switch (it asks to confirm).
- Real sweeps to Phantom: automate **Retirar** only after a live week.
