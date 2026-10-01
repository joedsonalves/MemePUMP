# MemePUMP — the brain

Copy-trading **pump.fun's own top-traders board**: pin the top N wallets, read
every trade they make from pump.fun's realtime feed, buy what they buy with
the whole bankroll, sell everything at +10%.

Siblings in `MEU PROJETOS - PROGRAMAS`: **MemeSol** follows a few hand-picked
wallets through long holds; **Memetic** trades the fast market on its own.
MemePUMP is a scalper that lets pump.fun's board pick the wallets. **Advice
does not transfer between them without checking.**

> Resuming a session? Start at **[[State of play]]**.

## Strategy

- [[State of play]] — what runs, how, and what is open

## Decisions

- [[ADR 001 - pump.fun's own feed is the surveillance layer]]
- [[ADR 002 - The browser is the execution layer]]
- [[ADR 003 - Only a trade is a signal]]
- [[ADR 004 - One position, the whole bankroll]]
- [[ADR 005 - Paper first, sweeps simulated]]
- [[ADR 006 - A live sweep waits for me]]
- [[ADR 007 - A 25% stop, and a trailing measured on the stake]]
- [[ADR 008 - Rules first, then Claude]]
- [[ADR 009 - A second entry, the green seal]]
- [[ADR 010 - Evidence before money]]

## Measurements

- [[The realtime feed, measured]] — rates, bandwidth, delay, coverage
- [[The REST endpoints, measured]] — what throttles and what does not
- [[The first paper hour]] — 4.5 s from block to fill, and the stop question
- [[The top 40 on day one]] — who traded, who only won, and whose streaks they were
- [[The first four days, replayed]] — every signal on 1 s bars: copying loses at any speed

## Reference

- [[pump.fun endpoints]] — every URL the bot reads, with its shape
- [[Trade panel selectors]] — every element the bot clicks, in pt and en

## Rules

- [[Zero means the rule is off]]
- [[The manual sell always wins]]

## Traps — each of these would have cost money

- [[The open positions list shows gifts as buys]]
- [[The lite feed drops a sixth of the trades]]
- [[The MAX button is Max in the page]]
- [[The cross-chain panel speaks the site's language]]
- [[Copying a creator's buy is buying their exit]]
- [[pump.fun's activity misreads the V2 instructions]]
- [[The profile is not the record of what a wallet traded]]

## Prompts

- [[Prompt v1 - as I wrote it]]
- [[Prompt v2 - ambiguities resolved]]
- [[Prompt v3 - acceptance and guard-rails]]

## Sessions

- [[2026-09-27 - The feed is free]]
- [[2026-09-28 - The first paper hour]]
