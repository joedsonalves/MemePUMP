import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Bank } from '../src/bank.ts';
import { Engine } from '../src/engine.ts';
import { Executor } from '../src/executor.ts';
import { Logger } from '../src/log.ts';
import { Market } from '../src/market.ts';
import { Positions } from '../src/positions.ts';
import { DEFAULTS, Settings } from '../src/settings.ts';
import { Targets } from '../src/targets.ts';
import { createServer } from '../src/web/server.ts';
import type { BotBrowser } from '../src/browser/chrome.ts';
import type { NatsConfigSource } from '../src/feed/pumpfun-page.ts';
import type { PumpApi } from '../src/pumpapi.ts';
import { tempStore } from './helpers.ts';

// The dashboard on an ephemeral port, on 127.0.0.1 only. Nothing here reaches
// the internet or a browser.
async function withServer(fn: (base: string, settings: Settings) => Promise<void>): Promise<void> {
  const store = tempStore();
  const settings = new Settings(store);
  const log = new Logger(null);
  log.quiet = true;
  const market = new Market();
  const browser = { info: { status: 'off', loggedIn: null, address: null, url: '', lastError: '', sessionExpiresAt: null }, currentPage: () => null, ensure: async () => { throw new Error('no chrome'); } } as unknown as BotBrowser;
  const executor = new Executor(browser, settings, market, () => {});
  const targets = new Targets(store);
  const positions = new Positions(store);
  const bank = new Bank(store, settings);
  const engine = new Engine({ store, settings, targets, positions, bank, api: {} as PumpApi, market, executor, browser, configs: {} as NatsConfigSource, log });
  const server = createServer({ engine, settings, targets, positions, bank, store, browser, log });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  try {
    await fn(`http://127.0.0.1:${port}`, settings);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
}

const post = (base: string, path: string, body: unknown, headers: Record<string, string>) =>
  fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });

test('the page and the state are served', async () => {
  await withServer(async (base) => {
    const html = await (await fetch(base + '/')).text();
    assert.match(html, /MemePUMP/);
    const state = await (await fetch(base + '/api/state')).json();
    assert.equal(state.mode, 'paper');
    assert.equal(state.bank.base, 100);
    assert.ok(Array.isArray(state.settings.fields));
    assert.equal(state.strategy, 'copy');
    assert.equal(state.seal.pollSec, 10);
    assert.deepEqual(state.seal.recent, []);
    assert.equal(state.lab.last, null, 'no lab report yet');
    assert.equal(state.settings.values.LAB_GATE, true);
  });
});

test('a POST from another origin, or without an origin, or without JSON, is refused', async () => {
  await withServer(async (base, settings) => {
    const json = { 'content-type': 'application/json' };
    assert.equal((await post(base, '/api/settings', { TAKE_PROFIT_PCT: 99 }, json)).status, 403, 'no origin');
    assert.equal((await post(base, '/api/settings', { TAKE_PROFIT_PCT: 99 }, { ...json, origin: 'https://evil.example' })).status, 403, 'foreign origin');
    assert.equal((await post(base, '/api/settings', { TAKE_PROFIT_PCT: 99 }, { origin: base, 'content-type': 'text/plain' })).status, 403, 'a form post cannot send JSON');
    assert.equal(settings.get('TAKE_PROFIT_PCT'), DEFAULTS.TAKE_PROFIT_PCT, 'nothing changed');
  });
});

test('the dashboard itself can change a setting, and a bad value comes back as a readable error', async () => {
  await withServer(async (base, settings) => {
    const h = { origin: base, 'content-type': 'application/json' };
    const ok = await (await post(base, '/api/settings', { TAKE_PROFIT_PCT: 12 }, h)).json();
    assert.equal(ok.ok, true);
    assert.equal(settings.get('TAKE_PROFIT_PCT'), 12);
    const bad = await post(base, '/api/settings', { TRACK_SIZE: 500 }, h);
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /máximo 100/);
  });
});

test('going live needs the confirmation, going back does not', async () => {
  await withServer(async (base, settings) => {
    const h = { origin: base, 'content-type': 'application/json' };
    assert.equal((await post(base, '/api/mode', { mode: 'live' }, h)).status, 400);
    assert.equal(settings.get('MODE'), 'paper');
    assert.equal((await (await post(base, '/api/mode', { mode: 'live', confirm: true }, h)).json()).mode, 'live');
    assert.equal((await (await post(base, '/api/mode', { mode: 'paper' }, h)).json()).mode, 'paper');
  });
});

test('the calendar answers a month, and refuses a month that does not exist', async () => {
  await withServer(async (base) => {
    const ok = await (await fetch(base + '/api/calendar?year=2026&month=9')).json();
    assert.equal(ok.ok, true);
    assert.equal(ok.mode, 'paper', 'the current mode by default');
    assert.deepEqual(ok.days, []);
    assert.equal((await fetch(base + '/api/calendar?year=2026&month=13')).status, 400);
  });
});

test('selling with no position says so instead of pretending', async () => {
  await withServer(async (base) => {
    const r = await (await post(base, '/api/sell', {}, { origin: base, 'content-type': 'application/json' })).json();
    assert.equal(r.ok, false);
    assert.match(r.message ?? '', /Não há posição/);
  });
});
