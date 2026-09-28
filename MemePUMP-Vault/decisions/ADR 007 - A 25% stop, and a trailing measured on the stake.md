# ADR 007 — A 25% stop, and a trailing measured on the stake

**Status:** accepted · **Date:** 2026-09-28 · changes the stop part of
[[ADR 004 - One position, the whole bankroll]]

## Context

ADR 004 left the stop loss off. The first paper morning showed what that
costs: OpenToEsex fell 62% and held the whole bankroll, and every new
signal was skipped as `em posição` until I sold it by hand. I also wanted a
way to stay in a coin that keeps running instead of always leaving at +10%.

## Decision

1. **Stop loss at 25%** (`STOP_LOSS_PCT = 25`, the default now). It acts
   first, in every mode.
2. **Two profit exits**, chosen with `EXIT_MODE`:
   - **Stop win** (`tp`, the default): sell 100% when the value reaches cost
     × (1 + `TAKE_PROFIT_PCT`).
   - **Trailing** (`trailing`): reaching the take profit **does not sell**; it
     arms the trailing. From then on the position sells when its value falls
     from the peak by **`TRAIL_PCT` of the stake, in dollars** — not a
     percentage of the peak.
3. The time limit (`MAX_HOLD_MIN`) stays last and off.

My own example, $100 in, take profit 10%, trail 10%:

| value path | stop win | trailing |
|---|---|---|
| 100 → 110 | sells at 110 | arms, keeps holding |
| 110 → 100 | — | sells at 100 (peak 110 − $10) |
| 110 → 1,000 → 990 | — | sells at 990 (peak 1,000 − $10) |
| 100 → 75 | stop loss at 75 | stop loss at 75 |

With `TAKE_PROFIT_PCT = 0` in trailing mode the trailing is armed from the
entry; `TRAIL_PCT = 0` turns the trailing off.

## Consequences

- One bad copy costs at most about a quarter of the bankroll, plus the gap
  between two trades.
- Because the distance is fixed in dollars, the trailing gets tighter in
  relative terms as the run grows: at a $1,000 peak, $10 is 1%. That is what
  I asked for — lock in almost the whole run — and it will also sell on
  ordinary noise near a high peak.
- The peak is tracked on every trade in memory and written to the position,
  so a restart keeps it.
