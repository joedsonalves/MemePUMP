---
tags: [trap, browser, selectors, evm]
date: 2026-09-28
---

# Trap — the cross-chain panel speaks the site's language

**Cost:** every EVM entry would have failed: no amount box, no MAX, no main
button found.

The coin page has **two different trade panels**:

| | Solana coin | EVM coin (cross-chain) |
|---|---|---|
| amount box | `Amount in USD` (English, hard-coded) | `Digite o valor em USD` → in en: `Enter amount in USD` |
| max | `Max` | `Máx` → in en: `Max` |
| main button, empty | `Enter an amount` | `Digite um valor` → in en: `Enter an amount` |
| quick groups | `Quick buy` / `Quick sell` | same |
| logged out | `Connect wallet to trade` | `A negociação entre redes exige login social` |

The Solana panel hard-codes English; the cross-chain one is translated, and
its component is loaded on demand, so its strings are not in the bundles a
page ships at first.

**What the bot does:**

1. Its own Chrome runs pump.fun in **English**: on every attach it sets
   pump.fun's `pump_locale` cookie to `en` in the bot's profile (and reloads
   if it changed). My everyday browser keeps Portuguese.
2. The amount box is `input[inputmode=decimal][aria-label*=USD]`, which both
   panels share in every language.
3. The main button is found by **shape** — the one button in the panel with
   no aria-label that is not a tab, Max or a dollar preset — and its text is
   judged separately. The bot clicks only on `Buy …`; anything else is a
   refusal with the label as the reason, so an unknown label can never turn
   into a wrong click.

Verified 2026-09-28 in the logged-in bot Chrome: both panels pass every
health check.
