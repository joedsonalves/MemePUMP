# ADR 006 — A live sweep waits for me

**Status:** accepted · **Date:** 2026-09-28 · refines [[ADR 005 - Paper first, sweeps simulated]]

## Context

The sweep rule is mine: keep the base in the pump.fun wallet, send
everything above it to Phantom — at the ceiling, or at the São Paulo day
change. In paper the whole thing is simulated. In live, nothing withdraws
money automatically yet.

The problem is **MAX**. If a sweep is due in live and the bot simply keeps
trading, the next entry puts the whole balance — including what I meant to
keep — back into a coin.

## Decision

In live, a due sweep becomes **pending**:

- new entries stop, with the reason `resgate pendente` on every skipped
  signal;
- the dashboard shows the amount and the reason, with **Já retirei** and
  **Ignorar**;
- **Já retirei** records the sweep as done (and adds it to the Phantom
  total); **Ignorar** drops it, and entries resume;
- exits never wait: a pending sweep never blocks a sell.

In paper nothing changes: the sweep is simulated at once.

## Consequences

- The money above the base is never re-risked by MAX between the moment the
  sweep is due and the moment I withdraw it.
- Entries can stop for as long as I am away. That is the price of not
  automating a withdrawal I have not tested; automating **Retirar** is a
  later decision.
