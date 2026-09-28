// The triage: which of the tracked wallets are worth copying. It runs in two
// stages. First, rules that cannot be argued with: a wallet that launches
// coins, or that my feed caught buying in a coin's launch second, is out,
// however good its numbers look — a launcher's win rate is not trading skill,
// and on 2026-09-28 the best-looking wallet of the top 40 (45 wins, 2 losses,
// 17 in a row) was Gladey, who had created 12,482 coins. Then the Claude Code
// CLI signed in on this machine, with the model and effort I choose, reads
// the evidence on the rest and keeps the K most promising. It is a heuristic
// read by a language model, never proof.
//
// The evidence comes from pump.fun's own P&L engine (which reads the V2
// instructions right, unlike the activity tab), from the count of coins each
// wallet created, and from what my feed saw it buy. It goes to the model on
// stdin — a hundred wallets of JSON do not fit a Windows command line — with
// no tools enabled, and an address that was not in the input is never kept.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PortfolioPosition, PumpApi } from './pumpapi.ts';
import { LAUNCH_WINDOW_MS } from './signals.ts';
import type { Store } from './store.ts';
import type { TargetRow } from './targets.ts';

export const WINDOW_MS = 24 * 3600_000;

export interface WalletEvidence {
  address: string;
  username: string;
  rank: number | null;
  board: { pnlUsd: number | null; realizedPnlUsd: number | null; unrealizedPnlUsd: number | null; positionsCount: number | null };
  // Positions closed in the last 24 hours, by pump.fun's P&L engine.
  last24h: {
    closed: number;
    wins: number;
    losses: number;
    winRatePct: number | null;
    realizedUsd: number;
    bestStreak: number;
    currentStreak: number;
    medianBuyUsd: number | null;
    withTransfers: number;
    lastCloseMinAgo: number | null;
  };
  created: { coins: number | null; newestDaysAgo: number | null };
  // What my own feed saw this wallet buy in the last 24 hours.
  feed: { buys: number; buysAboveMin: number; launchBuys: number; medianCoinAgeSec: number | null; lastBuyMinAgo: number | null };
  // What could not be read, so an empty field is never mistaken for a zero.
  missing: string[];
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

export function summarizeClosed(positions: PortfolioPosition[], now: number): WalletEvidence['last24h'] {
  const sorted = [...positions].sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
  let wins = 0;
  let losses = 0;
  let best = 0;
  let run = 0;
  let realized = 0;
  for (const p of sorted) {
    const r = Number(p.realizedPnlUsd ?? p.pnlUsd ?? 0);
    realized += r;
    if (r > 0) {
      wins++;
      run++;
      best = Math.max(best, run);
    } else {
      losses++;
      run = 0;
    }
  }
  let current = 0;
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (Number(sorted[i]!.realizedPnlUsd ?? 0) > 0) current++;
    else break;
  }
  const last = sorted.length ? Date.parse(sorted[sorted.length - 1]!.updatedAt) : 0;
  return {
    closed: sorted.length,
    wins,
    losses,
    winRatePct: sorted.length ? (wins / sorted.length) * 100 : null,
    realizedUsd: realized,
    bestStreak: best,
    currentStreak: current,
    medianBuyUsd: median(sorted.map((p) => Number(p.amountBoughtUsd)).filter((n) => Number.isFinite(n) && n > 0)),
    withTransfers: sorted.filter((p) => p.hasTransfers).length,
    lastCloseMinAgo: last ? Math.round((now - last) / 60_000) : null,
  };
}

export function feedStats(store: Store, wallet: string, minUsd: number, since: number, now: number): WalletEvidence['feed'] {
  const rows = store.all<{ trade_at: number | null; amount_usd: number | null; coin_created_at: number | null }>(
    'select trade_at, amount_usd, coin_created_at from signals where target_sol = ? and received_at >= ?',
    wallet,
    since,
  );
  const aged = rows.filter((r) => r.trade_at && r.coin_created_at);
  const last = Math.max(0, ...rows.map((r) => r.trade_at ?? 0));
  const age = median(aged.map((r) => (r.trade_at! - r.coin_created_at!) / 1000));
  return {
    buys: rows.length,
    buysAboveMin: rows.filter((r) => (r.amount_usd ?? 0) >= minUsd).length,
    launchBuys: aged.filter((r) => Math.abs(r.trade_at! - r.coin_created_at!) <= LAUNCH_WINDOW_MS).length,
    medianCoinAgeSec: age === null ? null : Math.round(age),
    lastBuyMinAgo: last ? Math.round((now - last) / 60_000) : null,
  };
}

// The rules that run before any model: a reason to drop, or null.
export function ruleVerdict(e: WalletEvidence, maxCreatedCoins: number): string | null {
  if (maxCreatedCoins > 0 && (e.created.coins ?? 0) >= maxCreatedCoins) return `lançador: criou ${e.created.coins} moedas`;
  if (e.feed.launchBuys > 0) return `comprou no lançamento de moedas (${e.feed.launchBuys}x no meu feed)`;
  return null;
}

export async function gatherEvidence(
  targets: TargetRow[],
  api: PumpApi,
  store: Store,
  minUsd: number,
  now: () => number = Date.now,
  onProgress: (done: number) => void = () => {},
): Promise<WalletEvidence[]> {
  const out: WalletEvidence[] = [];
  for (const t of targets) {
    const at = now();
    const missing: string[] = [];
    let closed: PortfolioPosition[] = [];
    try {
      closed = await api.getClosedSince(t.sol_address, at - WINDOW_MS);
    } catch {
      missing.push('posições fechadas');
    }
    let created: { coins: number | null; newestDaysAgo: number | null } = { coins: null, newestDaysAgo: null };
    try {
      const c = await api.getCreatedCoins(t.sol_address);
      created = { coins: c.count, newestDaysAgo: c.newestAt ? Math.round((at - c.newestAt) / 86_400_000) : null };
    } catch {
      missing.push('moedas criadas');
    }
    out.push({
      address: t.sol_address,
      username: t.username ?? '',
      rank: t.rank,
      board: { pnlUsd: t.pnl_usd, realizedPnlUsd: t.realized_pnl_usd, unrealizedPnlUsd: t.unrealized_pnl_usd, positionsCount: t.positions_count },
      last24h: summarizeClosed(closed, at),
      created,
      feed: feedStats(store, t.sol_address, minUsd, at - WINDOW_MS, at),
      missing,
    });
    onProgress(out.length);
  }
  return out;
}

export const TRIAGE_SCHEMA = {
  type: 'object',
  properties: {
    selected: {
      type: 'array',
      items: {
        type: 'object',
        properties: { address: { type: 'string' }, score: { type: 'number' }, reason: { type: 'string' } },
        required: ['address', 'reason'],
      },
    },
    summary: { type: 'string' },
  },
  required: ['selected'],
};

export interface ExitContext {
  minBuyUsd: number;
  takeProfitPct: number;
  stopLossPct: number;
  exitMode: 'tp' | 'trailing';
  trailPct: number;
}

export function buildInstruction(keep: number, x: ExitContext): string {
  const exit =
    x.exitMode === 'trailing'
      ? `arma um trailing em +${x.takeProfitPct}% que vende quando o valor cai ${x.trailPct}% do aporte a partir do pico`
      : `vende tudo no take profit de +${x.takeProfitPct}%`;
  return [
    'Você está escolhendo carteiras para um copy-trader no pump.fun.',
    `Como o bot opera: quando uma carteira escolhida COMPRA pelo menos US$ ${x.minBuyUsd} de uma moeda, o bot compra a mesma moeda com a banca inteira cerca de 4 a 5 segundos depois da compra dela — esse é o atraso real medido. Ele ${exit}, e o stop loss vende em −${x.stopLossPct}%. Uma posição por vez, uma entrada por moeda por dia.`,
    'Então a carteira ideal compra moedas que continuam subindo por pelo menos alguns minutos depois da compra dela: muitas posições fechadas nas últimas 24 h, lucro realizado positivo, taxa de acerto alta, compras de tamanho relevante, e atividade recente.',
    'Penalize forte: lucro realizado negativo em 24 h; taxa de acerto abaixo de ~40%; amostra pequena (poucas posições fechadas); muitas posições com transferências (move tokens entre carteiras); compras muito cedo na vida da moeda (mediana de idade da moeda na compra de poucos segundos) — com 4–5 s de atraso nós entramos depois do movimento e viramos a liquidez de saída; lucro do ranking quase todo não realizado.',
    'Carteiras que criam moedas ou compram no segundo do lançamento já foram retiradas por regra antes de chegar aqui.',
    'Os dados de cada carteira estão no JSON da entrada padrão: "board" é o ranking do pump.fun; "last24h" são as posições fechadas nas últimas 24 h segundo o motor de lucro do próprio pump.fun; "created" são as moedas que a carteira criou; "feed" são as compras que o meu feed viu nas últimas 24 h, com a idade da moeda no momento da compra; "missing" lista o que não foi possível ler.',
    `Escolha até ${keep} endereços da lista, do mais promissor ao menos, com uma nota de 0 a 100 e uma razão curta em português citando os números que pesaram. ${keep} é um teto, não uma cota: se só algumas valem a pena, devolva só essas — nunca complete a lista com carteiras que você não copiaria com o próprio dinheiro. Use somente endereços que estão no JSON. No campo "summary", diga em uma ou duas frases o que achou do conjunto e, se devolveu menos de ${keep}, por quê.`,
  ].join('\n');
}

export interface TriagePick {
  address: string;
  score: number | null;
  reason: string;
}

export interface TriageResult {
  selected: TriagePick[];
  summary: string;
  costUsd: number | null;
  model: string;
  effort: string;
}

export class TriageError extends Error {}

// The CLI's JSON: `structured_output` when the schema was honoured, `result`
// as a JSON string otherwise. Anything outside the input list is dropped.
export function parseTriageOutput(stdout: string, allowed: Set<string>, keep: number): Omit<TriageResult, 'model' | 'effort'> {
  let envelope: { is_error?: boolean; result?: string; structured_output?: unknown; total_cost_usd?: number; subtype?: string };
  try {
    envelope = JSON.parse(stdout);
  } catch {
    throw new TriageError('A resposta do claude não é JSON');
  }
  if (envelope.is_error) throw new TriageError(`O claude respondeu com erro (${envelope.subtype ?? 'desconhecido'}): ${String(envelope.result ?? '').slice(0, 200)}`);
  let body = envelope.structured_output as { selected?: unknown; summary?: unknown } | undefined;
  if (!body && typeof envelope.result === 'string') {
    try {
      body = JSON.parse(envelope.result);
    } catch {
      body = undefined;
    }
  }
  if (!body || !Array.isArray(body.selected)) throw new TriageError('A resposta do claude não trouxe a lista "selected"');
  const seen = new Set<string>();
  const selected: TriagePick[] = [];
  for (const raw of body.selected as { address?: unknown; score?: unknown; reason?: unknown }[]) {
    const address = typeof raw?.address === 'string' ? raw.address.trim() : '';
    if (!allowed.has(address) || seen.has(address)) continue;
    seen.add(address);
    selected.push({ address, score: typeof raw.score === 'number' ? raw.score : null, reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 400) : '' });
    if (selected.length >= keep) break;
  }
  if (!selected.length) throw new TriageError('O claude não escolheu nenhuma carteira da lista');
  return { selected, summary: typeof body.summary === 'string' ? body.summary.slice(0, 1000) : '', costUsd: typeof envelope.total_cost_usd === 'number' ? envelope.total_cost_usd : null };
}

// ── the record of each run ──────────────────────────────────────────────

export type Verdict = 'kept' | 'rule' | 'not_selected';

export interface TriageItem {
  evidence: WalletEvidence;
  verdict: Verdict;
  reason: string;
  score: number | null;
}

export interface TriageRunRow {
  id: number;
  at: number;
  model: string | null;
  effort: string | null;
  keep: number | null;
  source_list_id: number | null;
  result_list_id: number | null;
  evaluated: number | null;
  dropped: number | null;
  kept: number | null;
  cost_usd: number | null;
  summary: string | null;
  error: string | null;
}

// The verdict of every wallet: dropped by a rule, kept by the model with its
// score and reason, or not chosen.
export function verdicts(evidence: WalletEvidence[], maxCreatedCoins: number, picks: TriagePick[]): TriageItem[] {
  const picked = new Map(picks.map((p, i) => [p.address, { ...p, order: i }]));
  return evidence.map((e) => {
    const rule = ruleVerdict(e, maxCreatedCoins);
    if (rule) return { evidence: e, verdict: 'rule' as const, reason: rule, score: null };
    const p = picked.get(e.address);
    return p ? { evidence: e, verdict: 'kept' as const, reason: p.reason, score: p.score } : { evidence: e, verdict: 'not_selected' as const, reason: '', score: null };
  });
}

export function saveTriageRun(
  store: Store,
  run: { at: number; model: string; effort: string; keep: number; sourceListId: number | null; resultListId: number | null; costUsd: number | null; summary: string; error: string },
  items: TriageItem[],
): number {
  return store.tx(() => {
    const { lastId } = store.run(
      'insert into triage_runs (at, model, effort, keep, source_list_id, result_list_id, evaluated, dropped, kept, cost_usd, summary, error) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      run.at,
      run.model,
      run.effort,
      run.keep,
      run.sourceListId,
      run.resultListId,
      items.length,
      items.filter((i) => i.verdict === 'rule').length,
      items.filter((i) => i.verdict === 'kept').length,
      run.costUsd,
      run.summary || null,
      run.error || null,
    );
    for (const i of items) {
      store.run(
        'insert into triage_items (run_id, wallet, username, rank, verdict, reason, score, evidence) values (?, ?, ?, ?, ?, ?, ?, ?)',
        lastId,
        i.evidence.address,
        i.evidence.username || null,
        i.evidence.rank,
        i.verdict,
        i.reason || null,
        i.score,
        JSON.stringify(i.evidence),
      );
    }
    return lastId;
  });
}

// The latest run, compact enough to travel with every dashboard update.
export function lastTriageRun(store: Store): { run: TriageRunRow; items: { wallet: string; username: string | null; rank: number | null; verdict: Verdict; reason: string | null; score: number | null; e: Pick<WalletEvidence, 'last24h' | 'created' | 'feed'> }[] } | null {
  const run = store.get<TriageRunRow>('select * from triage_runs order by id desc limit 1');
  if (!run) return null;
  const rows = store.all<{ wallet: string; username: string | null; rank: number | null; verdict: Verdict; reason: string | null; score: number | null; evidence: string }>(
    'select wallet, username, rank, verdict, reason, score, evidence from triage_items where run_id = ? order by id',
    run.id,
  );
  return {
    run,
    items: rows.map((r) => {
      const ev = JSON.parse(r.evidence) as WalletEvidence;
      return { wallet: r.wallet, username: r.username, rank: r.rank, verdict: r.verdict, reason: r.reason, score: r.score, e: { last24h: ev.last24h, created: ev.created, feed: ev.feed } };
    }),
  };
}

export type Runner = (args: string[], stdin: string, cwd: string, timeoutMs: number) => Promise<string>;

function claudeExecutable(): string {
  const local = path.join(os.homedir(), '.local', 'bin', 'claude.exe');
  return fs.existsSync(local) ? local : 'claude';
}

export const spawnClaude: Runner = (args, stdin, cwd, timeoutMs) =>
  new Promise((resolve, reject) => {
    fs.mkdirSync(cwd, { recursive: true });
    const child = spawn(claudeExecutable(), args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new TriageError(`O claude passou de ${Math.round(timeoutMs / 60_000)} min e foi interrompido`));
    }, timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new TriageError(`Não consegui iniciar o claude: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (out.trim()) resolve(out);
      else reject(new TriageError(`O claude saiu com código ${code}: ${err.slice(0, 300)}`));
    });
    child.stdin.end(stdin);
  });

export async function runTriage(opts: {
  evidence: WalletEvidence[];
  keep: number;
  model: string;
  effort: string;
  exit: ExitContext;
  cwd: string;
  timeoutMs?: number;
  runner?: Runner;
}): Promise<TriageResult> {
  const args = [
    '-p',
    buildInstruction(opts.keep, opts.exit),
    '--model',
    opts.model,
    '--effort',
    opts.effort,
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(TRIAGE_SCHEMA),
    '--tools',
    '',
    '--no-session-persistence',
  ];
  const stdin = JSON.stringify({ wallets: opts.evidence });
  const stdout = await (opts.runner ?? spawnClaude)(args, stdin, opts.cwd, opts.timeoutMs ?? 20 * 60_000);
  const parsed = parseTriageOutput(stdout, new Set(opts.evidence.map((e) => e.address)), opts.keep);
  return { ...parsed, model: opts.model, effort: opts.effort };
}
