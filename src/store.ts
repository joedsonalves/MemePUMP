// sqlite through node:sqlite, no ORM. The schema only ever moves forward:
// a new column goes into a new migration at the end of MIGRATIONS, never
// into one that already ran on my database.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

export const MIGRATIONS: readonly string[] = [
  // 1 — the floor.
  `
  create table settings (
    key text primary key,
    value text not null,
    updated_at integer not null
  );

  -- Every time I track the board I get a new list. Old lists stay, so I can
  -- see what the board looked like when a trade was taken.
  create table target_lists (
    id integer primary key,
    created_at integer not null,
    source text not null,
    period text,
    sort text,
    size integer,
    note text,
    active integer not null default 0
  );

  create table targets (
    id integer primary key,
    list_id integer not null references target_lists(id),
    rank integer,
    sol_address text not null,
    evm_address text,
    evm_checked_at integer,
    username text,
    pnl_usd real,
    realized_pnl_usd real,
    unrealized_pnl_usd real,
    positions_count integer,
    paused integer not null default 0,
    removed integer not null default 0,
    note text,
    buys_seen integer not null default 0,
    last_buy_at integer,
    unique (list_id, sol_address)
  );

  -- Every buy a target makes, copied or not. A skipped one carries its reason.
  create table signals (
    id integer primary key,
    received_at integer not null,
    trade_at integer,
    chain text not null,
    target_id integer,
    target_sol text not null,
    trader text not null,
    mint text not null,
    symbol text,
    name text,
    amount_usd real,
    price_usd real,
    market_cap_usd real,
    fee_rate real,
    program text,
    tx text not null,
    decision text not null,
    reason text,
    position_id integer
  );
  create unique index signals_trade on signals (tx, mint, trader);
  create index signals_received on signals (received_at);

  create table positions (
    id integer primary key,
    signal_id integer,
    mode text not null,
    chain text not null,
    mint text not null,
    symbol text,
    name text,
    target_sol text,
    status text not null,
    day text not null,
    opened_at integer not null,
    cost_usd real,
    tokens real,
    entry_price_usd real,
    fee_rate real,
    last_price_usd real,
    last_price_at integer,
    peak_price_usd real,
    closed_at integer,
    exit_reason text,
    proceeds_usd real,
    pnl_usd real,
    error text,
    latency text
  );
  create index positions_day_mint on positions (day, mint);

  create table trades (
    id integer primary key,
    position_id integer not null references positions(id),
    side text not null,
    mode text not null,
    at integer not null,
    usd real,
    tokens real,
    price_usd real,
    fee_usd real,
    tx text,
    source text not null
  );

  -- One row: the balance I trade with and the simulated Phantom balance.
  create table bank (
    id integer primary key check (id = 1),
    balance_usd real not null,
    phantom_usd real not null default 0,
    updated_at integer not null
  );

  create table sweeps (
    id integer primary key,
    at integer not null,
    day text not null,
    amount_usd real not null,
    reason text not null,
    balance_before real not null,
    balance_after real not null,
    mode text not null,
    status text not null
  );

  create table events (
    id integer primary key,
    at integer not null,
    level text not null,
    kind text not null,
    message text not null,
    data text
  );
  create index events_at on events (at);
  `,
  // 2 — who created the coin and when, on every signal, so "how young is too
  // young" and "is the target its creator" can be measured later.
  `
  alter table signals add column creator text;
  alter table signals add column coin_created_at integer;
  `,
  // 3 — every triage run, and every wallet it looked at with the verdict and
  // the evidence behind it, so I can see why a wallet was kept or dropped.
  `
  create table triage_runs (
    id integer primary key,
    at integer not null,
    model text,
    effort text,
    keep integer,
    source_list_id integer,
    result_list_id integer,
    evaluated integer,
    dropped integer,
    kept integer,
    cost_usd real,
    summary text,
    error text
  );
  create table triage_items (
    id integer primary key,
    run_id integer not null references triage_runs(id),
    wallet text not null,
    username text,
    rank integer,
    verdict text not null,
    reason text,
    score real,
    evidence text
  );
  create index triage_items_run on triage_items (run_id);
  `,
  // 4 — the green seal: every mint I have seen on pump.fun's top-tokens list,
  // when I first saw it, how I read its arrival (the list I found on the first
  // read, a newcomer between two close reads, one found after a long gap, one
  // of a reshuffle) and what I did about it. Positions say which entry opened
  // them.
  `
  create table verified_coins (
    mint text primary key,
    chain text,
    first_seen_at integer not null,
    list_index integer,
    origin text not null,
    symbol text,
    name text,
    program text,
    coin_created_at integer,
    market_cap_usd real,
    liquidity_usd real,
    price_usd real,
    decision text,
    reason text,
    position_id integer
  );
  create index verified_coins_seen on verified_coins (first_seen_at);
  alter table positions add column strategy text not null default 'copy';
  `,
  // 5 — the lab: the 1-second bars it replays signals on (pump.fun keeps
  // them for 7 days, so they are kept here), which stretches of each coin
  // were already fetched, and every report it wrote.
  `
  create table lab_bars (
    mint text not null,
    t integer not null,
    o real not null,
    h real not null,
    l real not null,
    c real not null,
    v real not null,
    n integer not null,
    primary key (mint, t)
  ) without rowid;
  create table lab_fetched (
    mint text not null,
    from_t integer not null,
    to_t integer not null
  );
  create index lab_fetched_mint on lab_fetched (mint);
  create table lab_reports (
    id integer primary key,
    at integer not null,
    report text not null
  );
  `,
];

export type Row = Record<string, unknown>;

export class Store {
  readonly db: DatabaseSync;
  readonly file: string;

  constructor(file: string) {
    this.file = file;
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    // WAL lets the dashboard read while the engine writes.
    this.db.exec('pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 5000;');
    this.migrate();
  }

  get schemaVersion(): number {
    return Number(this.getMeta('schema_version') ?? 0);
  }

  private migrate(): void {
    this.db.exec('create table if not exists meta (key text primary key, value text not null)');
    for (let v = this.schemaVersion; v < MIGRATIONS.length; v++) {
      this.tx(() => {
        this.db.exec(MIGRATIONS[v]!);
        this.setMeta('schema_version', String(v + 1));
      });
    }
  }

  getMeta(key: string): string | undefined {
    const row = this.get<{ value: string }>('select value from meta where key = ?', key);
    return row?.value;
  }

  setMeta(key: string, value: string): void {
    this.run('insert into meta (key, value) values (?, ?) on conflict(key) do update set value = excluded.value', key, value);
  }

  run(sql: string, ...params: SQLInputValue[]): { changes: number; lastId: number } {
    const r = this.db.prepare(sql).run(...params);
    return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
  }

  get<T = Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.db.prepare(sql).get(...params) as T | undefined;
  }

  all<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.db.prepare(sql).all(...params) as T[];
  }

  // I nest nothing here: a transaction inside a transaction would be a bug.
  tx<T>(fn: () => T): T {
    this.db.exec('begin');
    try {
      const out = fn();
      this.db.exec('commit');
      return out;
    } catch (e) {
      this.db.exec('rollback');
      throw e;
    }
  }

  close(): void {
    this.db.close();
  }
}
