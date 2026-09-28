# MemePUMP

A copy-trader for pump.fun. It pins the top of pump.fun's **Principais
traders** board, watches every trade those wallets make on pump.fun's own
realtime feed (Solana and the EVM chains), buys what they buy with the whole
bankroll through the pump.fun web app, and sells everything at +10%.

It starts in **paper mode**: every step runs — the coin opens in the bot's
Chrome, MAX is pressed — and it stops right before the click.

## Running it

Requirements: Windows, **Node 25**, Google Chrome.

1. Double-click `start.bat`. It installs the dependencies on the first run,
   starts the engine and opens the dashboard at **http://127.0.0.1:8800**.
   A second double-click just opens the dashboard: it never starts a second
   copy.
2. The first start opens the **bot's own Chrome** (a separate profile in
   `data/chrome-profile`). Log into pump.fun there once; the session stays
   in that profile across restarts.
3. The first start also pins the **top 40 of the daily board**. Track again
   from the dashboard whenever you want (top N, 1D/1W/1M, sort).

Closing the MemePUMP window stops the engine. The bot's Chrome stays open,
and the next start attaches to it again.

`test.bat` runs the test suite (offline, about a second).

## What happens on a signal

```
target buys ≥ $50 (feed, ~2 s after the block)
  → gates: not paused · target active · no open position ·
           coin not entered today (São Paulo day) · signal ≤ 30 s old
  → open the coin → Compra → MAX → Buy        (paper stops before Buy)
  → every trade of the coin re-prices the position
  → value ≥ cost × 1.10 → Venda rápida 100%   (Vender agora always wins)
  → above the $800 ceiling, or at the day change: sweep to Phantom (simulated)
```

Every target buy is recorded, and every one that is not copied carries its
reason on the dashboard. Every money rule is a setting on the dashboard, and
0 turns a rule off.

## Where things are

- `PRD.md` — the product.
- `MemePUMP-Vault/` — the Obsidian brain: decisions, measurements, traps,
  sessions. Start at `00 INDEX.md`, or `strategy/State of play.md` to resume.
- `src/` — TypeScript run directly by Node (no build step).
- `data/` — database, log and the bot's Chrome profile. Never committed.

## Safety

- The bot never holds a private key: trades go through the pump.fun web app,
  logged in with my own account in a dedicated Chrome.
- The dashboard listens on 127.0.0.1 only and refuses any request that does
  not come from itself.
- Live mode is a switch on the dashboard that asks for confirmation.
