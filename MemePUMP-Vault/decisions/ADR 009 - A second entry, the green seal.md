# ADR 009 — A second entry: the green seal

**Status:** accepted · **Date:** 2026-09-28

## Context

I want a mode where the bot copies nobody. Instead, it waits for pump.fun to
give a coin the green seal and buys that coin, all in, with the same
trailing, stops and bank as a copy. I want to switch between the two
entries from the dashboard.

What I measured before building it, all on 2026-09-28:

- The seal is membership in `frontend-api-v3 …/coins/top-tokens/mints`: an
  admin-curated array of mints with no dates. The site reads it every
  60 s. See [[pump.fun endpoints]].
- The endpoint is not cached at the edge (`cf-cache-status: DYNAMIC`) and
  sits under the same 60-requests-a-minute limit as the rest of
  frontend-api-v3. Six reads over half a minute returned the same 543 mints
  in the same order. The list did not change from about 22:15 to 22:45.
- The realtime feed prices most sealed coins. In 60 s it carried trades of
  180 of the 543, across pump, PumpSwap, Orca, Raydium, Meteora and the EVM
  chains. It did not price all of them: HOOKED (`non_launchpad`, unknown to
  pump.fun's registry) had 200 transactions on-chain in 12 s and none on
  the feed.

## Decision

- **`STRATEGY`** chooses the entry: `copy` (the default) or `verified`.
  Everything after the decision to buy is one path (`enterCoin`), so
  all-in, the paper fill, the trailing, the stops, the manual sell and the
  sweeps behave the same for both.
- **The list is read every `VERIFIED_POLL_SEC`** (10 s, at least 3, 0 = off)
  on both entries. On copytrade a sealed coin is only recorded, which gives
  me a record to compare the two entries.
- **A newcomer is only "just verified" if the reads around it prove it:**
  - The first read is the **baseline**: the list as I found it, never
    bought.
  - A newcomer after a read older than `VERIFIED_FRESH_SEC` (120 s) is
    **late**. The bot was stopped or the network was down, so the coin may
    have had the seal for hours. It is recorded and not bought.
  - More than `VERIFIED_MAX_NEW_PER_READ` (3) newcomers at once is a
    **flood**, a reshuffle of the list rather than coins getting the
    seal. Recorded and not bought.
  - A mint seen once is never new again, even if it leaves the list and
    comes back.
- **The gates** (`decideSeal`) run in a fixed order: entry chosen, banned,
  chains, pump.fun-only, optional caps on the coin's age and market cap
  (0 = off), paused, sweep pending, in a position, already traded today. A
  filter that is on but cannot be checked stops the entry.
- **No price, no entry.** A sealed coin is watched on the feed from the
  moment I see it. It is bought only after the feed shows it trading
  (`VERIFIED_PRICE_WAIT_SEC`, 30 s), because the trailing and the stops run
  on the feed's prices. The gates run again after that wait.
- One position at a time still holds: a second coin sealed in the same
  read is skipped while the first is on its way in.
- On the seal entry a target's buy is still recorded as a signal, stopped by
  its own gate ("entrada em selo verde: não copio alvos").

## Consequences

- Sealed coins that the feed does not cover are never bought. That is the
  price of having a stop.
- The detection delay is up to one read interval plus however long
  pump.fun's curators take. The list has no dates, so I cannot measure the
  second part.
- Whether the seal moves a coin's price at all is **unproven**. The paper
  run decides, and the "Selo verde" card keeps every sealed coin, bought
  or not, on both entries.
- The paper fee for a sealed coin is the rate the feed showed on its latest
  trade, 0 when no trade stated one. The 1% simulated impact on each side
  still applies.
