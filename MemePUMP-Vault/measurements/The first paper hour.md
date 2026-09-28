---
tags: [measurement, paper, latency]
date: 2026-09-28
---

# The first paper hour

Top 40 of the daily board (combined), pinned at 07:01 São Paulo on
2026-09-28; the full Solana feed and the EVM feed; the bot's Chrome logged
in and rehearsing every step.

## Latency, measured per step

| step | Provo (Solana) | 0x73bd (EVM) | OpenToEsex (Solana) |
|---|---|---|---|
| block → signal (feed delay) | 2.0 s | 1.8 s | 2.1 s |
| page ready (Next router) | 2.5 s | 1.7 s | 1.4 s |
| MAX pressed | — (the Max trap) | — | 0.9 s |
| next trade to price the fill | 0.3 s | 0.04 s | 0.2 s |
| **signal → fill** | **3.2 s** | **1.8 s** | **2.5 s** |

So a copied buy lands about **4.5 seconds after the target's block**: ~2 s
of feed, ~2.5 s of page and panel. Live adds the transaction itself.

Outside a trade, with the bot's Chrome already on pump.fun: a coin page via
the router is 1.2–2.0 s to a ready panel, MAX appears 0.5–1.0 s after.

## The three trades

| coin | what happened | result |
|---|---|---|
| Provo | xanse bought $230.66; copied $100; +16.7% eight seconds later | **+$26.88** |
| 0x73bd (EVM, eip155:4663) | a $79.75 buy copied with $126.88; **the bot was stopped by me for 7 minutes** with the position open; on restart the coin had tripled ($18k → $54k market cap) and the take profit sold at +194% | +$246.79 — real prices, but a product of downtime: running, it would have left near +10% |
| OpenToEsex | xanse bought $288.30; copied with the whole $373.67 | −55% within minutes, **open**, holding the whole bankroll |

## What it says

- The machinery works end to end: signal, gates, page, MAX, simulated fill,
  take profit, paper bank.
- A restart resumes an open position and exits on the first price it sees
  — right in live too, since the coins stay in the wallet while the bot is
  down.
- **With the stop off, one bad copy freezes the strategy.** While
  OpenToEsex sits at −55%, every new target buy is skipped as `em posição`
  (six of them in the first minutes). This is ADR 004's consequence showing
  up on day one; whether to switch on `STOP_LOSS_PCT` or `MAX_HOLD_MIN` is my
  call, and the paper run is where to measure it.
