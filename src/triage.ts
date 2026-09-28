// Optional triage: hand the evidence on the tracked wallets to the Claude
// Code CLI signed in on this machine, with the model and effort I choose,
// and keep the K most promising and active. It is off by default — the feed
// already watches every target for free — and it is a heuristic read by a
// language model, never proof.
//
// The evidence goes in on stdin, not on the command line: forty wallets of
// JSON do not fit Windows' 32 KB command line. No tools are enabled, and an
// address that was not in the input is never accepted.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ActivityRow, PumpApi } from './pumpapi.ts';
import type { TargetRow } from './targets.ts';

const CURRENCIES = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
]);

export interface WalletEvidence {
  address: string;
  username: string;
  rank: number | null;
  board: { pnlUsd: number | null; realizedPnlUsd: number | null; unrealizedPnlUsd: number | null; positionsCount: number | null };
  recent: {
    rows: number;
    buys: number;
    sells: number;
    receives: number;
    sends: number;
    evmTrades: number;
    distinctCoins: number;
    avgBuySol: number | null;
    lastTradeMinAgo: number | null;
    spanMin: number | null;
  };
  seenByMe: { buysSeen: number; lastBuyMinAgo: number | null };
}

// What the last page of a wallet's activity says about how it trades.
export function summarizeActivity(rows: ActivityRow[], now: number): WalletEvidence['recent'] {
  const swaps = rows.filter((r) => r.type === 'SWAP');
  const buys = swaps.filter((r) => r.transaction_type === 'BUY');
  const coins = new Set<string>();
  for (const r of swaps) for (const t of [r.token_in, r.token_out]) if (t?.mint && !CURRENCIES.has(t.mint)) coins.add(t.mint.toLowerCase());
  const times = rows.map((r) => r.block_time * 1000).filter(Number.isFinite);
  const lastSwap = Math.max(0, ...swaps.map((r) => r.block_time * 1000));
  const buySol = buys.map((r) => Number(r.sol_value)).filter((n) => Number.isFinite(n) && n > 0);
  return {
    rows: rows.length,
    buys: buys.length,
    sells: swaps.filter((r) => r.transaction_type === 'SELL').length,
    receives: rows.filter((r) => r.transaction_type === 'RECEIVE').length,
    sends: rows.filter((r) => r.transaction_type === 'SEND').length,
    evmTrades: swaps.filter((r) => !!r.chain).length,
    distinctCoins: coins.size,
    avgBuySol: buySol.length ? buySol.reduce((a, b) => a + b, 0) / buySol.length : null,
    lastTradeMinAgo: lastSwap > 0 ? Math.round((now - lastSwap) / 60_000) : null,
    spanMin: times.length > 1 ? Math.round((Math.max(...times) - Math.min(...times)) / 60_000) : null,
  };
}

export async function gatherEvidence(targets: TargetRow[], api: PumpApi, now: () => number = Date.now, onProgress: (done: number) => void = () => {}): Promise<WalletEvidence[]> {
  const out: WalletEvidence[] = [];
  for (const t of targets) {
    let rows: ActivityRow[] = [];
    try {
      rows = await api.getActivity(t.sol_address);
    } catch {
      // A wallet whose activity could not be read goes in with empty
      // evidence, and the model is told so by the zeros.
    }
    out.push({
      address: t.sol_address,
      username: t.username ?? '',
      rank: t.rank,
      board: { pnlUsd: t.pnl_usd, realizedPnlUsd: t.realized_pnl_usd, unrealizedPnlUsd: t.unrealized_pnl_usd, positionsCount: t.positions_count },
      recent: summarizeActivity(rows, now()),
      seenByMe: { buysSeen: t.buys_seen, lastBuyMinAgo: t.last_buy_at ? Math.round((now() - t.last_buy_at) / 60_000) : null },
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

export function buildInstruction(keep: number, minBuyUsd: number, takeProfitPct: number): string {
  return [
    'Você está escolhendo carteiras para um copy-trader scalper no pump.fun.',
    `A estratégia: quando uma carteira escolhida COMPRA pelo menos US$ ${minBuyUsd} de uma moeda, o bot compra a mesma moeda com a banca inteira e vende tudo a +${takeProfitPct}%. Uma posição por vez, uma entrada por moeda por dia.`,
    'As melhores carteiras para isso: compram com frequência AGORA (atividade nas últimas horas); têm lucro realizado consistente, não um único bag não realizado; fazem compras reais (swaps) e não vivem de recebimentos; não parecem isca.',
    'Evite: carteiras paradas há horas; lucro quase todo não realizado em poucas posições; muito mais RECEIVE/SEND do que BUY/SELL; compras minúsculas.',
    'Os dados de cada carteira estão no JSON da entrada padrão: "board" é o ranking do pump.fun, "recent" resume a última página de atividade, "seenByMe" são as compras que o meu feed já viu hoje.',
    `Escolha até ${keep} endereços da lista, do mais promissor ao menos, com uma nota de 0 a 100 e uma razão curta em português para cada um. Use somente endereços que estão no JSON.`,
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
    selected.push({ address, score: typeof raw.score === 'number' ? raw.score : null, reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 300) : '' });
    if (selected.length >= keep) break;
  }
  if (!selected.length) throw new TriageError('O claude não escolheu nenhuma carteira da lista');
  return { selected, summary: typeof body.summary === 'string' ? body.summary.slice(0, 1000) : '', costUsd: typeof envelope.total_cost_usd === 'number' ? envelope.total_cost_usd : null };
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
  minBuyUsd: number;
  takeProfitPct: number;
  cwd: string;
  timeoutMs?: number;
  runner?: Runner;
}): Promise<TriageResult> {
  const args = [
    '-p',
    buildInstruction(opts.keep, opts.minBuyUsd, opts.takeProfitPct),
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
