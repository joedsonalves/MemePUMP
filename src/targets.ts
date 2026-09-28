// The targets: the top N of pump.fun's board, pinned. A list only changes
// when I track the board again or edit it by hand, so closing the app or
// rebooting the machine brings back exactly the same wallets.
import { ApiError, type BoardEntry, type PumpApi } from './pumpapi.ts';
import type { Store } from './store.ts';
import { EVM_ADDRESS, SOLANA_ADDRESS } from './feed/trade.ts';

export interface TargetList {
  id: number;
  created_at: number;
  source: 'board' | 'triage' | 'manual';
  period: string | null;
  sort: string | null;
  size: number | null;
  note: string | null;
  active: number;
}

export interface TargetRow {
  id: number;
  list_id: number;
  rank: number | null;
  sol_address: string;
  evm_address: string | null;
  evm_checked_at: number | null;
  username: string | null;
  pnl_usd: number | null;
  realized_pnl_usd: number | null;
  unrealized_pnl_usd: number | null;
  positions_count: number | null;
  paused: number;
  removed: number;
  note: string | null;
  buys_seen: number;
  last_buy_at: number | null;
}

export interface TargetIndex {
  sol: Map<string, TargetRow>;
  evm: Map<string, TargetRow>;
}

export interface PinMeta {
  source: TargetList['source'];
  period?: string;
  sort?: string;
  note?: string;
}

export class Targets {
  private readonly store: Store;
  private readonly now: () => number;

  constructor(store: Store, now: () => number = Date.now) {
    this.store = store;
    this.now = now;
  }

  activeList(): TargetList | undefined {
    return this.store.get<TargetList>('select * from target_lists where active = 1 order by id desc limit 1');
  }

  lists(limit = 20): TargetList[] {
    return this.store.all<TargetList>('select * from target_lists order by id desc limit ?', limit);
  }

  // The wallets I am watching, best rank first. Removed ones are gone;
  // paused ones stay visible so their skipped signals still show up.
  list(): TargetRow[] {
    const l = this.activeList();
    if (!l) return [];
    return this.store.all<TargetRow>('select * from targets where list_id = ? and removed = 0 order by coalesce(rank, 1e9), id', l.id);
  }

  get(id: number): TargetRow | undefined {
    return this.store.get<TargetRow>('select * from targets where id = ?', id);
  }

  // A new list replaces the active one; the old one is kept as history. An
  // EVM address I already resolved for a wallet is carried over, so tracking
  // again does not cost the same calls twice.
  pin(entries: BoardEntry[], meta: PinMeta, extraNotes: Map<string, string> = new Map()): TargetList {
    return this.store.tx(() => {
      this.store.run('update target_lists set active = 0 where active = 1');
      const { lastId } = this.store.run(
        'insert into target_lists (created_at, source, period, sort, size, note, active) values (?, ?, ?, ?, ?, ?, 1)',
        this.now(),
        meta.source,
        meta.period ?? null,
        meta.sort ?? null,
        entries.length,
        meta.note ?? null,
      );
      for (const e of entries) {
        const known = this.store.get<{ evm_address: string | null; evm_checked_at: number | null }>(
          'select evm_address, evm_checked_at from targets where sol_address = ? and evm_checked_at is not null order by id desc limit 1',
          e.walletAddress,
        );
        this.store.run(
          `insert or ignore into targets (list_id, rank, sol_address, evm_address, evm_checked_at, username, pnl_usd, realized_pnl_usd, unrealized_pnl_usd, positions_count, note)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          lastId,
          e.rank,
          e.walletAddress,
          known?.evm_address ?? null,
          known?.evm_checked_at ?? null,
          e.username || null,
          e.pnlUsd,
          e.realizedPnlUsd,
          e.unrealizedPnlUsd,
          e.positionsCount,
          extraNotes.get(e.walletAddress) ?? null,
        );
      }
      return this.store.get<TargetList>('select * from target_lists where id = ?', lastId)!;
    });
  }

  // A wallet I add by hand joins the active list, or starts a manual one.
  addManual(solAddress: string, username = ''): TargetRow {
    if (!SOLANA_ADDRESS.test(solAddress)) throw new Error('Isso não parece um endereço Solana');
    let list = this.activeList();
    if (!list) list = this.pin([], { source: 'manual', note: 'lista manual' });
    this.store.run(
      'insert into targets (list_id, sol_address, username) values (?, ?, ?) on conflict(list_id, sol_address) do update set removed = 0',
      list.id,
      solAddress,
      username || null,
    );
    return this.store.get<TargetRow>('select * from targets where list_id = ? and sol_address = ?', list.id, solAddress)!;
  }

  setPaused(id: number, paused: boolean): void {
    this.store.run('update targets set paused = ? where id = ?', paused ? 1 : 0, id);
  }

  remove(id: number): void {
    this.store.run('update targets set removed = 1 where id = ?', id);
  }

  setEvm(id: number, evm: string | null): void {
    const clean = evm && EVM_ADDRESS.test(evm) ? evm.toLowerCase() : null;
    this.store.run('update targets set evm_address = ?, evm_checked_at = ? where id = ?', clean, this.now(), id);
  }

  needingEvm(): TargetRow[] {
    return this.list().filter((t) => t.evm_checked_at === null);
  }

  recordBuy(id: number, at: number): void {
    this.store.run('update targets set buys_seen = buys_seen + 1, last_buy_at = max(coalesce(last_buy_at, 0), ?) where id = ?', at, id);
  }

  // What the feed's hot path looks addresses up in.
  index(): TargetIndex {
    const sol = new Map<string, TargetRow>();
    const evm = new Map<string, TargetRow>();
    for (const t of this.list()) {
      sol.set(t.sol_address, t);
      if (t.evm_address) evm.set(t.evm_address, t);
    }
    return { sol, evm };
  }
}

// Resolves the EVM address of every target that has none yet, one call at a
// time through the API's queue. A 429 stops the round; the next round picks
// up where this one stopped.
export async function resolveEvmAddresses(targets: Targets, api: PumpApi, onResolved: () => void = () => {}): Promise<{ resolved: number; stoppedBy?: string }> {
  let resolved = 0;
  for (const t of targets.needingEvm()) {
    try {
      targets.setEvm(t.id, await api.getEvmAddress(t.sol_address));
      resolved++;
      onResolved();
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) return { resolved, stoppedBy: e.message };
      // A wallet pump.fun does not know gets marked as checked, without an address.
      targets.setEvm(t.id, null);
    }
  }
  return { resolved };
}
