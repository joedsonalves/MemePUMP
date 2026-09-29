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

Since the night of 2026-09-28 there is a **second entry**, chosen with
`STRATEGY` (the COPYTRADE / SELO VERDE pill in the header). On the **green
seal** the bot copies nobody: it buys, all in, a coin the moment pump.fun
adds it to the curated list behind the green check, once the feed shows the
coin trading. Exits, stops and bank are the same as a copy —
[[ADR 009 - A second entry, the green seal]]. The seal list is read every
10 s on both entries. The first read (543 coins, 22:50) is the baseline and
is never bought. On copytrade, sealed coins are only recorded in the "Selo
verde" card.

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

## Status on 2026-09-28, 08:50 São Paulo

- Paper running since 07:09 São Paulo on list #1 (top 40, daily, combined).
  First day: **24 trades, 8 wins / 16 losses, −$92.32**; the paper bank is
  down to **$7.68**, most of it lost copying **xanse**.
- Exits as I set them: **trailing** (arms at +10%, gives back 10% of the
  stake) and **stop loss 15%**, time limit off —
  [[ADR 007 - A 25% stop, and a trailing measured on the stake]].
- **Triage v2** is built and on (`TRIAGE_ENABLED`), but **I have not run it
  yet**: I want to press the button myself on the dashboard, likely top 100 →
  keep 20. The rules alone drop 10 of today's 40 (xanse and Gladey among
  them) — [[ADR 008 - Rules first, then Claude]]. Keep is a ceiling: fewer
  eligible means a shorter list, none means the list stays as it is.
- The dashboard has a **P&L calendar** under Operações: one card per day
  (P&L, wins, losses, trades, hit rate), month by month, a year select, and
  Papel / Real / both. Days follow `TIMEZONE`, by the time a trade closed.
- **A creator's own launch buy is never copied** (`SKIP_CREATOR_BUYS`):
  three of the first seven copies were Gladey's dev buys —
  [[Copying a creator's buy is buying their exit]].
- The morning's paper trades: Provo +$26.88, 0x73bd +$246.79 (tripled while I
  had stopped the bot), OpenToEsex −$230.34, SCAR −$45.79, Community +$15.33,
  Bob −$34.01, and Heist open. Every copied buy was a real, signed buy.
- Who the day's copies came from: **xanse** 12 trades, 2 wins, −$258.08 (a
  sniper that sells within a minute; the copy arrives after the move) ·
  **Gladey** 4, −$79.91 (a launcher; its launch buys are now filtered) ·
  **DEGEN4LIFECHUDS** 5, −$4.36 · **megz0101** 2, +$3.24 · **gr3gor14n** 1,
  +$246.79. Without xanse the day would be +$165.76: dropping wallets like
  that one is what the triage is for.
- 99 pull requests merged, 145 tests, all offline. Run them with
  `npm test` (or `test.bat`): a bare `node --test` also walks into
  `data/chrome-profile` and runs the test files of a Chrome extension there.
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
