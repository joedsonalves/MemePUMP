---
tags: [trap, signals]
date: 2026-09-27
---

# Trap — the open positions list shows gifts as buys

**Cost:** would have been my first copied trade.

The manual flow I described was: when a target buys, open its profile,
**Aberto**, sort by **Recente**, click the first coin, **MAX**, **Comprar**.

On 2026-09-27 at 20:19 São Paulo, my example target midtermdevv
(`BvApEL…SruZ`, #3 on the board) had **scoobert** first in Aberto → Recente,
with "Gasto $347.95". Its **Atividade** tab says otherwise:

| time (UTC) | action | from / to |
|---|---|---|
| 21:48:06 | **RECEIVE** 22.3M Scoobert | from `FHpcNS…` |
| 21:48:14 | SEND 22.3M Scoobert | to `FHpcNS…` |
| 21:48:33 | RECEIVE 0.000015 SOL | from `FHpcNS…` |

No swap. The token arrived as a transfer; the open positions list does not
care how a token arrived, and the "spent" figure is a valuation, not a
purchase. Following the list would have put the whole bankroll into a coin
the target never chose. Airdropping tokens into famous wallets so that
copy-traders buy them is a known bait.

The same wallet also moves real positions to and from `FHpcNS…` (MINI,
VAULT, USDC), which shows up the same way.

**Rule:** a signal is a **trade event** — a buy in pump.fun's trade feed, or a
`BUY`/`SWAP` row in the activity endpoint. Never a holding, never a
`RECEIVE`. See [[ADR 003 - Only a trade is a signal]].

**Test:** a feed payload that is not a trade, and an activity row typed
`RECEIVE`, both produce no signal.
