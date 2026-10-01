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

## Status on 2026-10-01 — read this before changing anything

- **Four days of paper said no.** Copytrade lost US$ 313 in 91 trades (26%
  wins) and the green seal lost US$ 29 in 6. Replaying every signal on
  pump.fun's 1-second bars showed that **copying the leaderboard loses at
  any speed and under any exit rule**: the coins these wallets buy fall
  about 43% (median) within 30 minutes, and even mirroring a wallet in and
  out half a second behind it averages −6% per trade. Slow strategies on
  established coins (breakout, dip, momentum on 15-minute bars) did not
  beat a no-signal baseline either, and that baseline lost about 4% a
  trade. The detail is in [[The first four days, replayed]].
- What changed, per [[ADR 010 - Evidence before money]]:
  - **25% of the bank per trade** instead of MAX.
  - **Exits:** trailing armed at +40%, 20% of the stake from the peak,
    stop at 20%.
  - **Paper fills at the measured live speed** (4 s in, 2 s out).
  - **A lab** replays every source's last 3 days on 1-second bars every
    6 hours. **The gate lets the bot trade only sources that grew the bank
    there.** With today's data nothing is cleared, so the bot records and
    does not buy.
- **The Claude triage is off.** It ranked wallets by their own P&L, which
  says nothing about following them; the lab measures exactly that.
- **Do not go live** until a source has been cleared and then stayed
  cleared on days the lab had not seen.
- The pump.fun wallet holds $0.

## Where the data comes from

| Question | Source |
|---|---|
| who are the targets | `frontend-api-v3.pump.fun/pnl-leaderboard` |
| what did a target just trade | pump.fun NATS: `unifiedTradeEvent.processed.>` (Solana) and `multichain.trade.>` (EVM) |
| a target's EVM address | `profile-api.pump.fun/balance/summary/<sol>?multi_chain=true` |
| did the target really buy it (optional check) | `profile-api.pump.fun/transactions/<sol>` |
| what is my position worth | the same trade feed, filtered by the coin |

## Open

- **Is there any edge at all for a bot that trades through the web app?**
  Costs are about 4.5% per round trip (fees and impact), and a fill comes
  about 6 s after the signal. Every idea goes through the lab before it
  touches the bank.
- **More wallets to judge.** The lab can only clear wallets the bot
  records. Tracking the whole top 100 (and the weekly and monthly boards)
  gives it more to look at; most will fail.
- **Execution speed** was ruled out for copying (mirroring at 0.5 s still
  loses). It only matters again if another signal shows an edge that
  delay destroys.
