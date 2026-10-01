# ADR 010 — Evidence before money

**Status:** accepted · **Date:** 2026-10-01

## Context

The rules were written before there was any data. "Copy the top of the
board, all in, out at +10%" was a guess. Four days of paper trading lost
most of the bank. On 2026-10-01 I replayed every signal on pump.fun's
1-second bars ([[The first four days, replayed]]). The result:

- copying the leaderboard loses at any speed;
- no exit rule fixes it;
- all-in sizing turns even positive-average signal sets into losses.

Joedson gave me free hand to make it profitable. No configuration of what
the bot does is profitable on this data, so the honest change is to stop
trading on guesses.

## Decision

1. **The lab** (`src/lab/`) replays the last `LAB_DAYS` days of every
   source (each tracked wallet, and the green seal) on 1 s bars, with the
   settings of now: exits, stake, delays, impact and fees. It runs every
   `LAB_EVERY_H` hours and on demand from the dashboard, and keeps every
   report.
2. **The gate** (`LAB_GATE`, on by default) lets the engine enter only
   signals from sources the latest report cleared. To be cleared, a source
   needs:
   - at least `LAB_MIN_TRADES` replayed signals;
   - a positive average;
   - a bank that grows at the stake in use (log growth).

   A blocked buy is still recorded, with "laboratório: … sem lucro
   comprovado", so the next report can judge it again.
3. **The stake is 25% of the bank** (`STAKE_PCT`), not MAX.
4. **The exits** are the ones that held up across the grid: trailing armed
   at +40%, 20% of the stake from the peak, stop at 20%.
5. **Paper fills at the measured live speed**: 4 s in, 2 s out
   (`PAPER_ENTRY_DELAY_SEC` / `PAPER_EXIT_DELAY_SEC`). The browser walk
   no longer delays the price.

## Consequences

- With today's data **the bot does not trade**. The dashboard says so, per
  source, with the numbers.
- The bot keeps recording every buy of the tracked wallets and every coin
  that gets the seal. If a source starts to grow the bank in the replay,
  the gate opens for it by itself.
- Tracking more wallets gives the lab more to judge. The Claude triage
  ranked wallets by their own P&L, which says nothing about following
  them; the lab measures exactly that.
- Live trading should wait until a source has been cleared and then kept
  being cleared on days the lab had not seen.
