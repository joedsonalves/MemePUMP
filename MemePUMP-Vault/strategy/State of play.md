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

## Status on 2026-09-28 (afternoon)

- Paper running since 07:09 São Paulo on list #1 (top 40, daily, combined).
- Exits: **stop loss 25%**, profit exit **stop win +10%** (the **trailing**
  mode is one setting away), time limit off —
  [[ADR 007 - A 25% stop, and a trailing measured on the stake]].
- **A creator's own launch buy is never copied** (`SKIP_CREATOR_BUYS`):
  three of the first seven copies were Gladey's dev buys —
  [[Copying a creator's buy is buying their exit]].
- The morning's paper trades: Provo +$26.88, 0x73bd +$246.79 (tripled while I
  had stopped the bot), OpenToEsex −$230.34, SCAR −$45.79, Community +$15.33,
  Bob −$34.01, and Heist open. Every copied buy was a real, signed buy.
- The copied targets so far are only three: **xanse** (a sniper that exits
  within about a minute), **Gladey** (a launcher; now filtered) and
  **gr3gor14n**. The rest of the forty have not bought ≥ $50 yet.
- 72 pull requests merged, 114 tests, all offline, about a second.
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

- **Which targets are worth copying.** The daily board ranks by P&L, and a
  launcher or a one-minute sniper can top it. Pausing xanse, turning the
  triage on, or sorting by *realized* are the levers; decide from paper data.
- **How young is too young.** Signals now record the coin's creation time;
  measure the result by coin age at the target's buy before adding a gate.
- Trailing vs stop win: run both in paper and compare.
- Going live: fund the wallet, run the panel test on the dashboard, flip the
  switch (it asks to confirm).
- Real sweeps to Phantom: automate **Retirar** only after a live week.
