// The dashboard's server: node:http, a JSON API, and Server-Sent Events for
// the live parts. It listens on 127.0.0.1 only, and every POST must come from
// the dashboard's own origin with a JSON body — a web page elsewhere in my
// browser must never be able to press "sell" or switch the bot to live.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { dayKey } from '../clock.ts';
import { DASHBOARD_PORT, WEB_DIR } from '../config.ts';
import type { Bank } from '../bank.ts';
import type { BotBrowser } from '../browser/chrome.ts';
import type { Engine } from '../engine.ts';
import type { Logger } from '../log.ts';
import type { Positions } from '../positions.ts';
import { FIELDS, GROUPS, SettingsError, type Settings } from '../settings.ts';
import { recentSignals } from '../signals.ts';
import type { Store } from '../store.ts';
import type { Targets } from '../targets.ts';
import { lastTriageRun } from '../triage.ts';
import { monthPnl, type CalendarMode } from '../calendar.ts';

export interface ServerDeps {
  engine: Engine;
  settings: Settings;
  targets: Targets;
  positions: Positions;
  bank: Bank;
  store: Store;
  browser: BotBrowser;
  log: Logger;
  port?: number;
}

const STATIC: Record<string, string> = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/app.js': 'app.js',
  '/style.css': 'style.css',
  '/favicon.svg': 'favicon.svg',
};

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

export function snapshot(d: ServerDeps) {
  const s = d.settings.all();
  const now = Date.now();
  return {
    now,
    mode: s.MODE,
    strategy: s.STRATEGY,
    paused: d.engine.paused,
    settings: { values: s, fields: FIELDS, groups: GROUPS },
    bank: {
      ...d.bank.state(),
      base: s.BANK_BASE_USD,
      ceiling: s.SWEEP_CEILING_USD,
      sweepsEnabled: s.SWEEPS_ENABLED,
      pending: d.bank.pending() ?? null,
      sweeps: d.bank.history(20),
      today: d.positions.dayStats(dayKey(now, s.TIMEZONE)),
    },
    position: d.engine.positionView(),
    targets: { list: d.targets.list(), active: d.targets.activeList() ?? null, lists: d.targets.lists(8) },
    signals: recentSignals(d.store, 80),
    history: d.positions.history(30),
    feed: d.engine.feedStats(),
    browser: d.browser.info,
    health: d.engine.health,
    triage: { ...d.engine.triage, run: lastTriageRun(d.store) },
    seal: d.engine.sealView(),
    lab: d.engine.lab,
    logs: d.log.recent().slice(-80),
  };
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(text);
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 64 * 1024) throw new Error('corpo grande demais');
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  const v = JSON.parse(text);
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('esperava um objeto JSON');
  return v as Record<string, unknown>;
}

export function sameOrigin(req: http.IncomingMessage, port: number): boolean {
  const origin = req.headers.origin;
  const allowed = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
  if (!origin || !allowed.includes(origin)) return false;
  return String(req.headers['content-type'] ?? '').startsWith('application/json');
}

export function createServer(d: ServerDeps): http.Server {
  const port = d.port ?? DASHBOARD_PORT;
  const clients = new Set<http.ServerResponse>();
  let pending: ReturnType<typeof setTimeout> | null = null;

  const push = (event: string, data: unknown) => {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of clients) c.write(frame);
  };
  // Many events can land in the same instant; the page gets one snapshot.
  const pushState = () => {
    if (pending || !clients.size) return;
    pending = setTimeout(() => {
      pending = null;
      push('state', snapshot(d));
    }, 300);
  };
  for (const e of ['signal', 'position', 'bank', 'targets', 'state', 'triage', 'seal', 'lab']) d.engine.on(e, pushState);
  // The fast-moving parts travel on their own light events, so the page does
  // not rebuild every card (and every button under my mouse) several times a second.
  d.engine.on('price', (view) => clients.size && push('price', view));
  d.engine.on('feed', (stats) => clients.size && push('feed', stats));
  d.log.onLine((line) => clients.size && push('log', line));
  const beat = setInterval(() => {
    for (const c of clients) c.write(': ping\n\n');
  }, 15_000);

  const routes: Record<string, (body: Record<string, unknown>) => Promise<unknown> | unknown> = {
    '/api/settings': (b) => ({ changed: d.settings.patch(b) }),
    '/api/mode': (b) => {
      d.settings.setMode(b.mode === 'live' ? 'live' : 'paper', b.confirm === true);
      d.log.info(`Modo agora: ${d.settings.get('MODE') === 'live' ? 'REAL' : 'PAPEL'}`, 'mode');
      d.engine.emit('state');
      return { mode: d.settings.get('MODE') };
    },
    '/api/pause': (b) => {
      d.engine.setPaused(b.paused === true);
      return { paused: d.engine.paused };
    },
    '/api/sell': () => d.engine.sellNow(),
    '/api/track': (b) =>
      d.engine.track(Number(b.size ?? d.settings.get('TRACK_SIZE')), String(b.period ?? d.settings.get('TRACK_PERIOD')), String(b.sort ?? d.settings.get('TRACK_SORT'))),
    '/api/targets/add': (b) => {
      const t = d.targets.addManual(String(b.address ?? '').trim(), String(b.username ?? ''));
      d.engine.refreshIndex();
      d.engine.emit('targets');
      return { id: t.id };
    },
    '/api/targets/pause': (b) => {
      d.targets.setPaused(Number(b.id), b.paused === true);
      d.engine.refreshIndex();
      d.engine.emit('targets');
      return {};
    },
    '/api/targets/remove': (b) => {
      d.targets.remove(Number(b.id));
      d.engine.refreshIndex();
      d.engine.emit('targets');
      return {};
    },
    '/api/sweep': () => {
      if (d.engine.positionView()) throw new Error('Resgate só com a posição fechada');
      const s = d.bank.sweepNow();
      if (s) d.log.info(`Resgate manual${s.status === 'pending' ? ' pendente' : ' simulado'}: US$ ${s.amount_usd.toFixed(2)}`, 'sweep', s);
      d.engine.emit('bank');
      return { sweep: s };
    },
    '/api/sweep/confirm': () => {
      const s = d.bank.confirmPending();
      d.engine.emit('bank');
      return { sweep: s };
    },
    '/api/sweep/ignore': () => {
      d.bank.ignorePending();
      d.engine.emit('bank');
      return {};
    },
    '/api/bank/reset': () => {
      if (d.settings.get('MODE') !== 'paper') throw new Error('Só dá para zerar a banca de papel');
      if (d.engine.positionView()) throw new Error('Feche a posição antes de zerar a banca');
      d.bank.resetPaper();
      d.log.info('Banca de papel reiniciada na base', 'bank');
      d.engine.emit('bank');
      return {};
    },
    '/api/browser/open': () => d.engine.openBrowser().then(() => d.browser.info),
    '/api/health': () => d.engine.runHealthCheck(),
    '/api/triage': () => {
      void d.engine.runTriage();
      return { started: true };
    },
    '/api/lab': () => {
      void d.engine.runLab();
      return { started: true };
    },
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
    try {
      if (req.method === 'GET' && STATIC[url.pathname]) {
        const file = path.join(WEB_DIR, STATIC[url.pathname]!);
        res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
        fs.createReadStream(file).pipe(res);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, snapshot(d));
      if (req.method === 'GET' && url.pathname === '/api/calendar') {
        // One month of daily P&L. The mode defaults to the one I am trading in.
        const year = Number(url.searchParams.get('year'));
        const month = Number(url.searchParams.get('month'));
        const m = url.searchParams.get('mode');
        const mode: CalendarMode = m === 'paper' || m === 'live' || m === 'all' ? m : d.settings.get('MODE');
        if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
          return send(res, 400, { ok: false, error: 'ano ou mês inválido' });
        }
        return send(res, 200, { ok: true, ...monthPnl(d.store, year, month, d.settings.get('TIMEZONE'), mode) });
      }
      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(`event: state\ndata: ${JSON.stringify(snapshot(d))}\n\n`);
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      const route = req.method === 'POST' ? routes[url.pathname] : undefined;
      if (route) {
        // The port actually bound, so a test on an ephemeral port checks the same thing.
        const bound = (server.address() as AddressInfo | null)?.port ?? port;
        if (!sameOrigin(req, bound)) return send(res, 403, { ok: false, error: 'origem não permitida' });
        const body = await readJson(req);
        const out = await route(body);
        return send(res, 200, { ok: true, ...(out && typeof out === 'object' && !Array.isArray(out) ? out : { result: out }) });
      }
      send(res, 404, { ok: false, error: 'não encontrado' });
    } catch (e) {
      const msg = (e as Error).message;
      if (!(e instanceof SettingsError)) d.log.warn(`painel: ${url.pathname}: ${msg}`);
      if (!res.headersSent) send(res, 400, { ok: false, error: msg });
    }
  });
  server.on('close', () => clearInterval(beat));
  return server;
}
