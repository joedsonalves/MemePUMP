---
tags: [trap, api, verification, triage]
date: 2026-09-28
---

# Trap — the profile is not the record of what a wallet traded

**Cost:** trust in real signals. On 2026-09-28 Joedson saw Dolo buying
Coinlator on the dashboard, opened Dolo's pump.fun profile, did not find the
coin there, and rightly asked how the bot could show a buy the profile does
not have.

The bot never reads buys from the profile. It reads them from pump.fun's
realtime trade feed, filtered by the target's wallet
([[ADR 001 - pump.fun's own feed is the surveillance layer]]). When the two
disagree, the chain decides, and here the chain sided with the feed.

## What the chain says (RPC, `jsonParsed`)

- The feed attributed **8 Coinlator buys** to Dolo (`CKB1XY…uN5d`) between
  19:08 and 19:18 São Paulo. **All 8 are signed by Dolo's wallet**, and in
  each one the tokens land in that wallet.
- Dolo actually bought **10 times**, paying **USDC** (500, 500, 500, 100, 100,
  100, 25, 100, 25, 100). The feed missed 2 of them
  ([[The lite feed drops a sixth of the trades]]).
- Then it **sold everything** in three sells (19:18:35, 19:20:40, 19:23:32)
  for about 3,269 USDC against 2,050 spent, and **closed the token account**
  at 19:23:52.
- Every one of those transactions goes through program
  `6Vo3245eszAb5wuqEMw8mGdbfRUdKbHhDHP5LcaGuTAB`, which routes USDC through
  Raydium into PumpSwap. The fees are paid by
  `FHpcNSe6tb2n15bAdq4BkeYWGyZKFD7yLYrH92ng7wCT`, not by Dolo, and each
  transaction carries an encoded memo. An OpenChainBench pull request names
  that program as **pump.fun's own app program** (what DefiLlama's
  `dexs/pumpfun-app.ts` keys on).

## Why the profile could not show it

- **Holdings** list what the wallet holds now. Dolo had already sold and
  closed the account.
- **P&L history** (`frontend-api-v3 …/user-portfolio`) was a day behind. At
  22:05 its newest entry for Dolo was from **27/09 13:38**, and **none of
  the 39 coins** the feed saw Dolo buy on 28/09 were in it, open or closed.
  At 09:10 the same endpoint had shown a close from about 03:40 that same
  morning, so its freshness does not even move in one direction.
- **Activity** misreads V2 instructions
  ([[pump.fun's activity misreads the V2 instructions]]).

## Rules

- **The proof of a signal is its transaction.** Every signal keeps the
  signature (`signals.tx`). Judge a signal by opening that transaction,
  never by the profile.
- The triage evidence comes from `user-portfolio`, so for some wallets it can
  be a day old. `lastCloseMinAgo` in the evidence shows how stale it is.
- A wallet that trades in USDC through the app with sponsored fees looks
  the same on the feed as one that pays in SOL: the feed reports the
  trader, the coin and the side either way.
