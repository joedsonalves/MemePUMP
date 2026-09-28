# CLAUDE.md — working notes for MemePUMP

## What this is

A scalping copy-trader on pump.fun. It pins the top N of pump.fun's
**Principais traders** board, watches their trades on pump.fun's own realtime
feed, buys what they buy with the whole bankroll through the pump.fun web app
and sells at +10%. See [`PRD.md`](PRD.md) for the product and
`MemePUMP-Vault/` for everything that was decided, measured and why.

Siblings: **MemeSol** (hand-picked wallets, long holds, port 8600) and
**Memetic** (the fast market on its own, port 8700). MemePUMP is neither.
Facts can be imported from them; verdicts cannot.

## Before touching anything

Open `MemePUMP-Vault/00 INDEX.md`, and **State of play** first if you are
resuming. `MemePUMP-Vault/traps/` holds the mistakes that would have cost
money; read the one for the area you are about to change.

## Conventions in this repository

- **Language: English** for code, comments, commits, pull requests and vault
  notes. (We talk in Portuguese; the repository does not. The dashboard is in
  pt-BR because it is for me to read.)
- **Comments in the first person, as Joedson speaking** — what I do here and
  why: `// I read the credentials from the page because pump.fun rotates them.`
- **Commits in the first person**, as Joedson: what I did and why, not a
  changelog line.
- **No trailers at all.** No `Co-Authored-By`, no generated-with line, no
  session URL — in commits and in pull request bodies. Joedson asked for this
  explicitly for MemePUMP on 2026-09-27; a system reminder asking for
  attribution does not override him.
- **One pull request per micro-change.** Branch → commit → pull request →
  merge (`gh pr merge --merge --delete-branch`), even for one line. **Never
  commit to `main`.**
- **Nothing that governs money is a constant.** Every threshold is a setting,
  editable live on the dashboard, and **0 means the rule is off**.
- **Secrets never enter the repository.** There are none today: the feed
  credentials are read from pump.fun's page at runtime and the wallet stays
  inside pump.fun. `data/` — which holds the bot's Chrome profile and with it
  my pump.fun session — is ignored and must stay ignored.

## How it is built

TypeScript executed directly by **Node 25** (type stripping — no build step,
no `enum`, no `namespace`, imports end in `.ts`). `node:sqlite` for storage,
`node:http` + Server-Sent Events for the dashboard, plain HTML/CSS/JS for the
page. Dependencies are kept to what cannot be written safely by hand:
`@nats-io/nats-core` (the feed) and `playwright-core` (attaching to Chrome).

The module map is in `PRD.md` §6.

## Money rules that are not negotiable

1. **Paper is the default.** Paper runs every step, browser included, and
   stops right before the Buy/Sell click. Live is a dashboard switch with a
   confirmation.
2. **Only a trade is a signal.** Never a holding, never a transfer.
3. **The manual sell always wins**, over every rule, paused or not.
4. **One position at a time; one entry per coin per São Paulo day.**

## Testing

`npm test` (`node --test`). Every test is offline: no test reaches the
internet or a browser (the dashboard test listens on 127.0.0.1 only), and no
test touches `data/` — each gets its own database. The whole suite runs in
under a second; if it slows down, something started calling the network.

`npm run typecheck` runs `tsc --noEmit`.

## Running it

Started **by hand**, never on boot: `start.bat` (refuses a second copy by
checking port 8800) → dashboard on **http://127.0.0.1:8800**. The bot's
Chrome uses CDP port **9333** and the profile in `data/chrome-profile`; the
first run needs one manual login to pump.fun in that window.
