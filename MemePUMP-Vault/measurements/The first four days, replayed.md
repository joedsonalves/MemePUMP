---
tags: [measurement, backtest, copy, seal, sizing]
date: 2026-10-01
---

# The first four days, replayed

**Why:** after four days of paper trading (28/09 to 01/10) the copytrade had
lost **US$ 313 in 91 trades (26% wins)** and the green seal **US$ 29 in 6**.
Joedson asked me to find out why and to change whatever it takes. I did
not tune the settings. I replayed every signal on pump.fun's own price
history, under every rule, to see if any configuration could have made
money.

## The data

- pump.fun serves **1-second OHLCV bars for the last 7 days** for any coin
  (`frontend-api-v3 …/candles/<chain>/<mint>?res=1s`), and a full trade
  tape with the trader of each trade (`…/trades/<chain>/<mint>`).
- **1,055 target buys** recorded by the bot, on 365 coins, plus 11 coins
  that got the green seal. For each one I fetched the 1 s bars from 30 s
  before to 30 min after, and 1 m bars for the 6 hours after.
- For **344 first buys**, I also took the target's own first sell of the
  coin from the trade tape.
- The replay is conservative. The entry fills at the close of the second
  the delay ends in, plus 1% impact. A stop is checked before the high
  inside a bar. An exit fills the exit delay later, minus 1% impact. Fees
  are 1.25% per side. So one round trip costs about **4.5%**.

## What the paper results really were

- **The entry was late.** On median it filled 5.7 s after the signal and
  **+6% above the target's price**, with p90 at +26%. 19 buys and 17
  sells waited out a **20 s browser timeout** before being priced: a
  paper sell looked for quick-sell buttons that only exist for coins the
  real wallet holds. That is how a 10% stop filled at −15%.
- **The exits were the worst of the grid.** Arming the trailing at +5%
  sold winners for about +5%, barely above the 4.5% round trip. Losers
  ran to the stop.

## What the replay says

1. **The coins these wallets buy fall.** From the target's own price, with
   no delay, and after the round-trip cost:

   | holding time | average | median | coin above entry |
   |---|---|---|---|
   | 1 min | −2.7% | | |
   | 5 min | −18% | | |
   | 30 min | −20% | −43% | 16% |
   | 1 h | −39% | | 14% |
   | 6 h | −49% | −67% | 7% |

   No wallet's buys keep rising for hours.
2. **No exit rule makes the whole set profitable.** Over about 500
   combinations of stop, take profit, trailing and time limit at my real
   delay, the best was −2.2% per trade.
3. **The subsets that looked positive did not hold up:**
   - Coins older than 6 h gave +9, −6, +8 and −2 by day.
   - "MC ≥ $100k or a buy ≥ $1,000" came to about breakeven (bank
     $100 → $108). Moving the line to $50k or $200k made it a loss,
     which is a sign of overfitting.
   - The best-looking union ($100 → $261) depended on one wallet. Without
     boapranois it was $125.
4. **Speed does not save it.** Entering 0.5 s after the target and leaving
   0.5 s after its own first sell gave **−6.4% average, −19% median, 22%
   wins**, over 344 trades. Even the targets' own first round trips, at
   their own prices and my fees, averaged −1.1% with a −10% median. Their
   leaderboard profit comes from a few huge wins (one of +487%) that
   nobody can pick in advance.
5. **All-in turns a positive average into a loss.** With the same signals
   and exits:

   | signal set | all-in, 1 position | 25% of the bank | 20% × 5 slots |
   |---|---|---|---|
   | MC ≥ $100k | $100 → $55 | $101 | $108 |
   | raydium_cpmm | $100 → $48 | $125 | $118 |

   One −60% trade erases several wins.
6. **The green seal** (10 coins) is too few to judge. Six hours after the
   seal they ranged from +128% to −89%. Short holds lost on average.
7. **Slow strategies on established coins do not beat doing nothing in
   particular.** I took 15-minute market-cap bars for the 109 Solana
   coins on the seal list that traded continuously from 23/09 to 01/10,
   where a few seconds of delay do not matter. The baseline enters every
   4 hours with no signal at all.

   | strategy | average per trade |
   |---|---|
   | baseline | −5% to −9% |
   | 24 h breakout with 3× volume | −5% to −11% |
   | buy 40% under the 24 h high | −3% to −8% |
   | +50% momentum | −9% to −17% |

   It was a falling week, and the round-trip cost alone is about 4.5%.

## What changed because of this

See [[ADR 010 - Evidence before money]].

- **25% of the bank per trade** instead of MAX.
- **Exits:** trailing armed at +40%, 20% of the stake from the peak, stop
  at 20%.
- **Paper fills at the measured live speed**, never at the browser's pace.
- **A lab inside the bot** replays the last days of every source on 1 s
  bars. A gate lets the engine trade only the sources that grew the bank.
  With today's data, nothing qualifies.
