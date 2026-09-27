---
tags: [trap, feed]
date: 2026-09-27
---

# Trap — the lite feed drops a sixth of the trades

**Cost:** would have been silent: missed signals that look exactly like a
quiet target.

`unifiedTradeEvent.lite.>` is five times lighter than `processed.>` (186 vs
~970 KiB/s) and carries every field a signal needs: `mint`, `tx`,
`userAddress`, `type`, `amountUsd`, `priceUsd`, `marketCap`. It looked like
the obvious choice.

Run side by side for 20 seconds on 2026-09-27:

| | trades |
|---|---|
| `processed` | 4,251 |
| `lite` | 3,584 |
| in both | 3,564 |
| **only in `processed`** | **687** (pump_amm 598, pump 85, meteora_damm_v2 4) |
| only in `lite` | 20 (edges of the window) |

`lite` exists to refresh market caps on lists, and the front end subscribes
to it with `coalesce: "latest"`: when a coin trades several times in a burst,
only some of those trades are published. A target's buy in a busy coin is
exactly the trade that can vanish.

**Rule:** surveillance uses `processed`. `FEED_MODE=lite` stays as an option
for a metered connection, labelled with this blind spot on the dashboard.
