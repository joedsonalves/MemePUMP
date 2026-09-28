---
tags: [trap, signals, targets]
date: 2026-09-28
---

# Trap — copying a creator's buy is buying their exit

**Cost:** −$45.79 and −$34.01 in paper on the first morning, and a +$15.33
that was luck.

After the first paper hour I asked whether the targets had really bought
the coins we copied. Every trade was audited three ways: the transaction on
the Solana RPC, pump.fun's coin record, and the target's own activity.

| # | coin | target | on chain | creator | target's buy | what the target did next | ours |
|---|---|---|---|---|---|---|---|
| 1 | Provo | xanse | signed by the target, −2.00 SOL, `Buy` | someone else | 6 s after creation | bought 5 more times, sold everything 74 s later | +$26.88 |
| 3 | OpenToEsex | xanse | signed, −2.50 SOL, `Buy` | someone else | 56 s after creation | two more buys, sold everything 59 s later | −$230.34 |
| 4 | SCAR | Gladey | signed, −3.11 SOL, **`CreateV2, Buy`** | **the target** | **0 s — the creation itself** | sold half at +3 s, the rest at +7 s | −$45.79 |
| 5 | Community | Gladey | signed, −3.11 SOL, **`CreateV2, Buy`** | **the target** | **0 s** | sold everything within 5 s | +$15.33 |
| 6 | Bob | Gladey | signed, −3.11 SOL, **`CreateV2, Buy`** | **the target** | **0 s** | sold everything within 28 s | −$34.01 |

**Every buy was real** — the feed never confused a transfer with a trade.
The problem is what kind of buy it was.

- **Gladey launches coins.** Each "buy" was the dev buy inside the coin's
  own creation transaction, ~$361 every time, at the curve's opening price
  (~$4,010 market cap). Seconds later Gladey sold into whoever followed —
  which, four and a half seconds later, was us. A wallet can sit on the
  daily board by doing exactly this.
- **xanse snipes.** It buys in the first seconds or the first minute of a
  coin, adds, and sells everything in about a minute. Our +10% can beat its
  exit (Provo, in 8 s) or miss it (OpenToEsex, held after xanse sold).

## What changed

- **A creator's buy is never copied** (`SKIP_CREATOR_BUYS`, on by default):
  the feed carries the coin's creator, and when it is the trader the signal
  is skipped with the reason `alvo é o criador da moeda`.
- Every signal now stores the coin's creator and creation time, so the next
  question — how young is too young? — can be answered from data.
- A 25% stop loss, on my decision, so one sniper's exit cannot hold the
  whole bankroll again.
