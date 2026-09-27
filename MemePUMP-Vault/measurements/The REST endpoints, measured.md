---
tags: [measurement, rest, rate-limit]
date: 2026-09-27
---

# The REST endpoints, measured

**Question:** could the bot poll each target's profile every second instead
of listening to the feed?

**Answer:** it could survive it for a while on one endpoint, and it would be a
bad idea: the throttles are per IP, and my own browser — the one that trades —
shares that IP.

## Numbers, from a plain Node `fetch` (2026-09-27)

| endpoint | what happened |
|---|---|
| `frontend-api-v3 …/pnl-leaderboard` | 200 in ~310 ms. Headers: `x-ratelimit-limit: 60`, reset 60 s |
| `frontend-api-v3 …/portfolio-summary` | headers: `x-ratelimit-limit: 50`, reset 60 s |
| `profile-api …/transactions/<wallet>` | 40 sequential (3.1/s), then 120 at 8 in flight (23.6/s), then 200 at 20 in flight (**37.4/s**): **all 200**. p50 ~190 ms, p90 ~900 ms |
| `profile-api …/balance/summary/<wallet>` | 40 at 8 in flight: **23 answered 429** with `Retry-After: 180`. A minute later everything answered 200 again |

`profile-api` sends no rate-limit headers; `frontend-api-v3` does. No
endpoint needed cookies or a login to answer.

## What the bot does with this

- The feed is the surveillance layer, not polling
  ([[ADR 001 - pump.fun's own feed is the surveillance layer]]).
- The board is read only when I press **Rastrear**.
- `balance/summary` (EVM address) is called once per target when a list is
  pinned, **paced one at a time**, and cached. A 429 waits `Retry-After`.
- `transactions` is used only for the optional profile check of a signal
  (one call per signal).
- Every REST call goes through one queue, so the bot never bursts.
