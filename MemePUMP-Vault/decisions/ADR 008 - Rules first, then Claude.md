# ADR 008 — Rules first, then Claude

**Status:** accepted · **Date:** 2026-09-28

## Context

I want to track the top 100 and let a triage keep the 20 best — run by me,
from the dashboard, so I can watch it work. The first triage could not have
done it: its evidence came from the activity tab (wrong about V2 buys and
sells) and said nothing about launching coins. On day one the wallet with
the best win rate and the longest streak of my top 40 was Gladey, a
launcher with 12,484 coins created ([[The top 40 on day one]]).

## Decision

The triage runs in two stages.

1. **Rules**, deterministic, before any model:
   - created at least `TRIAGE_MAX_CREATED_COINS` coins (20 by default,
     0 = off) → dropped as a launcher;
   - caught by my feed buying in a coin's launch second → dropped
     ([[Copying a creator's buy is buying their exit]]).
2. **Claude** (the CLI signed in on this machine; model and effort are
   settings) reads the rest, with evidence it can trust:
   - the last 24 h of closed positions from pump.fun's P&L engine — count,
     wins, losses, win rate, realized dollars, best and current streak,
     median size, positions with token transfers;
   - coins created, and how long since the newest;
   - my feed's view: buys, buys above my minimum, launch buys, median coin
     age at the buy.
   The instruction states my real latency (4–5 s), my exits and my minimum,
   and asks for up to K wallets with a score and a reason citing numbers.

Every run is saved with every wallet's verdict — dropped by rule (and why),
kept (score and reason), or not chosen — and the evidence. The dashboard's
**Triagem** card shows it. The kept wallets become the new pinned list; the
old list stays in history; a failed run changes nothing.

## Consequences

- A launcher can never be picked, however good its numbers look.
- A run over 100 wallets reads a few hundred pump.fun endpoints at just
  under 60 a minute: several minutes before the model even starts.
- The model still judges the rest, and a heuristic read is not proof. The
  saved evidence is what lets me disagree with it.
