---
tags: [session]
date: 2026-09-28
---

# 2026-09-28 — The first paper hour

## The login stays

I logged into pump.fun in the bot's Chrome and accepted the site's terms
myself. The session is kept by Chrome in the bot's own profile
(`data/chrome-profile`): pump.fun's `auth_token` (14 days), Privy's
`privy-session` (30 days) and Privy's refresh token in local storage, which
renews them whenever the site is used. Proved by closing that Chrome cleanly
and starting it again: logged into my wallet in 5.3 s. The dashboard shows
until when the saved session holds. Nothing is copied out of Chrome.

## Finished and started

The dashboard (server, page, live script), `main.ts`, `start.bat`,
`test.bat`. The first start pinned the **top 40 of the daily board** and
went straight to work in paper; see [[The first paper hour]].

## Found on the way

- [[The MAX button is Max in the page]] — the first paper entry could not
  press MAX.
- [[The cross-chain panel speaks the site's language]] — EVM coins have a
  second, translated panel; the bot's Chrome now runs pump.fun in English.
- The dashboard rebuilt whole cards on every price, including the Vender
  agora button under the cursor; each card now has stable parts.
- An empty warning banner showed as a yellow strip: a class's `display`
  beat the `hidden` attribute.
- The Claude-in-Chrome extension cannot screenshot on this machine (known
  from Memetic); the dashboard was checked with a separate headless Chrome
  in both themes instead.

## A mistake of mine, on the record

Pull request **#50** carries the commit message I had written for
`main.ts`, while its files are `start.bat` and `test.bat`: the ship command
for `main.ts` failed (a branch cannot be named `main`) and the next command
reused the old message. `main` was not rewritten; the pull request's title
and description were corrected on GitHub, `main.ts` arrived in **#51**, and
the ship helper now refuses `main` as a branch name.

## Open

- **The stop.** OpenToEsex went −55% and froze the strategy; the stop and
  the time limit are still off, as decided in
  [[ADR 004 - One position, the whole bankroll]]. My call.
- Going live: needs a funded pump.fun wallet, a paper run I trust, and the
  switch on the dashboard.
