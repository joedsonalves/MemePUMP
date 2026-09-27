---
tags: [reference, browser, selectors]
date: 2026-09-27
---

# Trade panel selectors

The trade panel on `pump.fun/coin/<mint>`, read from the live DOM on
2026-09-27 with the site in Portuguese. Several labels are **localized**, so
the bot matches both languages; the ones in English on a Portuguese page are
hard-coded in the site and do not change with the language.

The panel is a `<section>` that contains the tab list and the quick buttons.
The bot scopes every query to it, because the page has other buttons with the
same words.

| element | selector | notes |
|---|---|---|
| panel | the `section` that contains `button[role=tab][id$="trigger-buy"]` | |
| **Compra** tab | `button[role=tab][id$="trigger-buy"]` | `data-state=active` when selected. The id suffix does not change with the language |
| **Venda** tab | `button[role=tab][id$="trigger-sell"]` | |
| amount (buy) | `input[aria-label="Amount in USD"]` | `inputmode=decimal`; English even in pt |
| amount (sell) | `input[aria-label^="Amount in "]` | e.g. `Amount in scoobert` |
| payment asset | `[data-testid="payment-asset-selector-trigger"]` | shows `0 SOL ≈ $0.00` |
| **MAX** | the button whose text is exactly `MAX` | no aria-label; only on the buy side |
| presets | `button[aria-label="Usar Preset 1"]` / `2` | localized (`Use Preset …` in en) |
| settings | `button[aria-label="Configurações de negociação"]` | localized. Opens a modal with slippage, priority fee, MEV protection, tip |
| main button | the full-width button right under the amount row | its **text is state** — see below |
| quick buy | `[role=group][aria-label="Quick buy"] button` | group label is English; each button's aria-label is localized: `Compra rápida de $25` |
| **quick sell 100%** | `[role=group][aria-label="Quick sell"] button` whose text is `100%` | button aria-label: `Venda rápida de 100%`. **One click sells** — it calls `executeQuickSellPreset(100)` |

## The main button's text is the trade state

Hard-coded in English in the bundle (`13yj14_x1awia.js` on 2026-09-27):

| text | meaning |
|---|---|
| `Connect wallet to trade` | logged out |
| `Buying…` / `Selling…` | a trade is in flight |
| `Add SOL` / `Add USDC` | balance is zero |
| `Insufficient <ticker>` | not enough to pay |
| `Insufficient liquidity` | sell side |
| `Enter an amount` / `Enter an amount to sell` | empty input |
| `Buy <amount>` / `Sell <amount>` | ready; `Migrate & Buy …` when the coin must migrate |

The bot only clicks when the text starts with `Buy` (or `Migrate & Buy`).
Anything else is the reason it did not.

## Toasts

`Bought`, `Sold`, `Trade failed:`, `Transaction failed to send`,
`Transaction failed to confirm in 60s`,
`Transaction failed due to high slippage - please increase max slippage`.

## My trade settings (Preset 2, 2026-09-27)

Max slippage 10% · priority fee 0.001 SOL · MEV protection on · tip 0.001 SOL.
The bot never changes them.

## The profile (for navigation mode `profile`)

Tabs **Aberto · Fechadas · Respostas · Atividade · Mais**; under Aberto a
sort dropdown with **Recente**. Coin links are `a[href^="/coin/"]`.
