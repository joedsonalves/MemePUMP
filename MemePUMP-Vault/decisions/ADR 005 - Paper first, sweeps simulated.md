# ADR 005 — Paper first, sweeps simulated

**Status:** accepted · **Date:** 2026-09-27

## Context

MemeSol and Memetic both start with live trading off, and it has saved
money more than once. On 2026-09-27 the pump.fun account holds $0.00. The
withdrawal to Phantom exists in the site (**Retirar**) but nothing automates
it yet.

## Decision

**Paper is the default mode.** It runs every step identically:

1. the signal passes the same gates;
2. the bot's Chrome opens the coin and the trade panel;
3. **Compra** and **MAX** are pressed, and the main button's text is read;
4. it stops **right before** clicking Buy — and later right before
   Venda rápida.

The paper fill is priced from the feed at the moment the click would have
happened, plus the fee rate observed on the target's own trade (protocol +
LP + creator fees over the amount). One ruler prices both ends: the feed.

**Live** is switched on from the dashboard and asks for confirmation.

**Sweeps are simulated:** base **$100**, ceiling **$800**. When flat and at
or above the ceiling, everything above the base goes to a simulated Phantom
balance. At the São Paulo day change, whatever is above the base goes too,
even below the ceiling. **Resgatar (simulado)** does it on demand. The
Phantom address is already a setting.

## Consequences

- A paper run exercises the selectors and the page timing every time, so
  the first live trade is not the first time the panel is touched.
- The paper balance compounds exactly like the real one would, which makes
  the sweep arithmetic testable today.
- Real withdrawals are a later ADR, after a paper run I trust.
