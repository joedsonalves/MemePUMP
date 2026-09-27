# Rule — zero means the rule is off

Every rule that governs money is a setting, and **0 turns it off**. It never
means "act immediately".

| setting | 0 means |
|---|---|
| `STOP_LOSS_PCT` | no stop loss |
| `MAX_HOLD_MIN` | no time stop |
| `MIN_TARGET_BUY_USD` | every target buy counts, whatever its size |
| `MAX_SIGNAL_AGE_SEC` | no age limit |
| `SWEEP_CEILING_USD` | no ceiling sweep (the day-change sweep is its own switch) |

Why it is written down: in MemeSol a threshold of zero was once read as
"sell now", and the only protection is a test per rule that feeds it a zero.

`TAKE_PROFIT_PCT` is the exception that proves it: at 0 there is no take
profit at all, and the position waits for a stop or for me. The settings
screen says so next to the field.
