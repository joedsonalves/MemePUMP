---
tags: [trap, api, verification]
date: 2026-09-28
---

# Trap — pump.fun's activity misreads the V2 instructions

**Cost:** a wrong conclusion of mine, said out loud before I checked the
chain; and, if `VERIFY_ON_PROFILE` were on, real buys refused.

pump.fun's programs now have **`BuyV2` / `SellV2`** instructions next to
`Buy` / `Sell`. The trade feed types them correctly. The profile's activity
endpoint (`profile-api …/transactions`, the **Atividade** tab) does not.

xanse and the coin Heist, 2026-09-28, side by side:

| time (UTC) | on chain (RPC, `jsonParsed`) | profile activity said |
|---|---|---|
| 10:33:44 | **BuyV2**, −2.505 SOL, +56.49M — the buy I copied | **SEND / TRANSFER** |
| 10:33:49 | **BuyV2**, −1.002 SOL, +24.47M | RECEIVE 24.5M |
| 10:33:51 | TransferChecked −26.82M to `7LECVU…` | SEND 26.8M |
| 10:33:51 | TransferChecked −29.17M to `FtxBDd…` | SEND 29.2M |
| 10:33:55 | **BuyV2**, −0.252 SOL, +5.52M | RECEIVE 5.5M |
| 10:34:05 | **SellV2**, +3.39 SOL, −86.49M — xanse's exit | *(not in the rows read)* |

Reading only the activity, I told myself — and Joedson — that xanse "never
sells, it hands the bag to side wallets". The chain says it bought three
times, moved part of the bag, and **sold everything from its own wallet 21
seconds after the first buy**.

## Rules

- **The chain is the judge**, then the trade feed. The activity endpoint is
  a convenience that can be wrong about new instructions.
- `VERIFY_ON_PROFILE` checks the activity for a `BUY` row. With V2 buys
  typed as transfers it would refuse real buys, so it stays **off**, and its
  help on the dashboard says why.
- The Claude triage builds its evidence from the same activity: counts of
  buys and transfers for wallets that use V2 are unreliable until that
  evidence is read from the chain.
- Before stating what a wallet did, read its transactions on the RPC.
