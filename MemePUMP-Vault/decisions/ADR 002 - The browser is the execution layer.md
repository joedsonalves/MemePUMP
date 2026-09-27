# ADR 002 — The browser is the execution layer

**Status:** accepted · **Date:** 2026-09-27

## Context

My pump.fun wallet is the embedded wallet that comes with logging in with
Google. The site signs for me; nothing on this machine holds the key. The way
I trade by hand is the site's own panel: **Compra → MAX → Buy**, then
**Venda rápida 100%**. The site also routes a buy of an EVM coin through its
cross-chain relay without me doing anything, and applies my presets
(slippage, priority fee, MEV protection, tip).

| option | verdict |
|---|---|
| export the key and sign transactions myself | fastest, but the bot would hold the key to everything, and cross-chain routing would have to be rebuilt |
| a third-party trade API | needs a key or a funded account elsewhere, and a fee |
| **drive the pump.fun app** | the key stays with pump.fun, cross-chain comes for free, my presets apply, and it is the flow I already trust |

## Decision

The bot drives the pump.fun web app in **its own Chrome**:

- Chrome is started as a normal process, with its own profile in
  `data/chrome-profile` and `--remote-debugging-port=9333`, and the bot only
  *attaches* over CDP (`playwright-core`, `connectOverCDP`). No automation
  flags are set, so Google lets me log in there — once, by hand — and the
  session stays in the profile across restarts.
- A buy opens `pump.fun/coin/<mint>` directly (`NAV_MODE=direct`) or goes
  through the target's profile → Aberto → Recente (`NAV_MODE=profile`), then
  **Compra → MAX → Buy**.
- The main button's text decides whether to click: only `Buy …`
  ([[Trade panel selectors]]).
- The exit is **Venda rápida 100%**, one click.
- A buy is confirmed by my own trade arriving in the feed, which also gives
  the exact tokens, USD and price.

## Consequences

- A page load costs seconds. Every step is timed and shown, so the real
  signal-to-fill latency is a number, not a guess.
- Selectors can break when pump.fun ships. A health check walks the panel on
  a known coin and reports every element it could not find.
- The bot never changes my trade presets.
