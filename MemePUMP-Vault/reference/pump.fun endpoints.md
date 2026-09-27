---
tags: [reference, api]
date: 2026-09-27
---

# pump.fun endpoints

Everything here was read from the live site on 2026-09-27 and answers
without cookies. Limits are in [[The REST endpoints, measured]].

## The board — who the targets are

`GET https://frontend-api-v3.pump.fun/pnl-leaderboard?period=<p>&sort=<s>&limit=<n>`

| param | values |
|---|---|
| `period` | `daily` (label 24h), `weekly` (7d), `monthly` (30d). `day` and `1d` answer 400 |
| `sort` | `combined` (what the site calls *Lucro*), `realized`, `unrealized`. `pnl` answers 400 |
| `limit` | up to **100**; 200 is silently capped to 100 |

```json
{ "entries": [ {
    "rank": 1, "walletAddress": "…", "username": "…", "userId": "…",
    "pnlUsd": 86239.8, "pnlSol": 709.2, "pnlPercent": 21.5,
    "realizedPnlUsd": 0, "unrealizedPnlUsd": 86239.8, "buySpendSol": 0.43,
    "positionsCount": 32, "lastRefreshedAtMs": 1790550872955,
    "profileImage": "…", "xUsername": "…", "isVerified": false,
    "verifiedBadgeVisible": false,
    "topPositions": [ { "mint": "…", "chainId": 1399811149, "symbol": "…", "name": "…", "imageUri": "…" } ]
} ],
  "periodType": 3, "periodLabel": "24h", "windowStartSec": … }
```

The *combined* number includes unrealized gains: on 2026-09-27 the #1 wallet
had realized 0 and was on the board for one open bag. `realized` ranks
wallets that actually closed trades.

## A wallet's activity — did it buy or did it receive?

`GET https://profile-api.pump.fun/transactions/<solana wallet>?dustFilter=true&includeEvm=true`

`{ "transactions": [...], "pagination": { "has_more", "next_cursor", "total" } }`

| `transaction_type` | `type` | meaning |
|---|---|---|
| `BUY` / `SELL` | `SWAP` | a trade: `token_in` is what arrived, `token_out` what left |
| `RECEIVE` / `SEND` | `TRANSFER` | a transfer: `token_transferred`, `from_address`, `to_address`, `direction` |

`sol_value` is the trade's value in SOL, EVM trades included. `chain` is
`ethereum` etc. for EVM rows and absent for Solana. This is the **Atividade**
tab of a profile.

## A wallet's addresses on every chain

`GET https://profile-api.pump.fun/balance/summary/<solana wallet>?multi_chain=true`

`data.multi_chain_breakdown` has one entry per chain — `solana`, `ethereum`,
`bsc`, `base`, `robinhood`, `hype`, `ink`, `arc` — each with its
`wallet_address` and `total_value`. The EVM address is **the same on every
EVM chain**. `data.sol_price` is SOL in USD.

## Open positions

`GET https://profile-api.pump.fun/balance/tokens/<solana wallet>?page=1&size=200&chain=all`
— what the **Aberto** tab lists. It includes tokens that were *sent* to the
wallet: see [[The open positions list shows gifts as buys]].

## Coin pages

- Solana: `https://pump.fun/coin/<mint>`
- EVM: `https://pump.fun/coin/<0x address, lowercase>` — no chain parameter
- The profile adds `?highlight_holder=<wallet>`; harmless

## The realtime feed

See [[The realtime feed, measured]]. The connection settings are read from
the HTML of `https://pump.fun/` — the `UNIFIED` and `MULTICHAIN` objects
(`servers`, `user`, `pass`).

## Seen but not used

`frontend-api-v3 …/portfolio-summary?user=<w>&period=1d`,
`profile-api …/wallet-overview`, `profile-api …/wallet-history/address-mapping/lookup` (POST),
`profile-api …/pnl/coin/<mint>/holders`, `frontend-api-v3 …/coins-v2/mints`,
`pump.fun/api/relay/rpc/tokens/batch`.
