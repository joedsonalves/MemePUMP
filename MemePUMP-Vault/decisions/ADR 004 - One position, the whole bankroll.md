# ADR 004 — One position, the whole bankroll

**Status:** accepted · **Date:** 2026-09-27

## Context

The strategy is the one I run by hand, and it is deliberately 100%
aggressive: **MAX** on every entry, out at +10%. On a $100 base, twenty
winning trades in a day compound to about $672 before fees (1.1²⁰ × 100).

## Decision

- **At most one open position.** A signal that arrives while I am in a
  position is recorded as skipped, reason `em posição`.
- **Entry size is MAX** — whatever the pump.fun panel puts in the box.
- **One entry per coin per day**, the day being São Paulo's. The next day
  the same coin can be copied again.
- **Take profit at +10%** of cost (`TAKE_PROFIT_PCT`), measured as market
  value against what I spent — the way pump.fun shows P&L — and executed
  with **Venda rápida 100%**.
- Stop loss (`STOP_LOSS_PCT`) and time stop (`MAX_HOLD_MIN`) exist and are
  **off** ([[Zero means the rule is off]]).
- **Vender agora** on the dashboard always wins ([[The manual sell always wins]]).

## Consequences

- Nothing in the default configuration ever sells at a loss. A coin that
  never reaches +10% holds the whole bankroll until I sell by hand or turn a
  stop on. That is a choice I am making with eyes open, and the dashboard
  shows the age of the position so it cannot hide.
- Fees are real: pump.fun's trade fee plus my priority fee and tip on both
  sides. The +10% is gross, like the site's own number; the net per trade is
  on the dashboard.
