import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bank } from '../src/bank.ts';
import { Engine } from '../src/engine.ts';
import { Executor } from '../src/executor.ts';
import { Logger } from '../src/log.ts';
import { Market } from '../src/market.ts';
import { Positions } from '../src/positions.ts';
import { Settings } from '../src/settings.ts';
import { Targets } from '../src/targets.ts';
import { lastTriageRun, type Runner } from '../src/triage.ts';
import type { BotBrowser } from '../src/browser/chrome.ts';
import type { NatsConfigSource } from '../src/feed/pumpfun-page.ts';
import type { PortfolioPosition, PumpApi } from '../src/pumpapi.ts';
import { tempStore } from './helpers.ts';

const GLADEY = 'GeUnv1jmtviRbR7Gu1JnXSGkUMUgFVBHuEVQVpTaUX1W';
const GOOD = 'boaPranoisGoodTraderWa11etAddressXXXXXXXXXX1';
const BAD = 'B9K2wTQcRDLRLhMKFyRh2hPqHrr6VKiCC9yNGpkMUXrh';

function closed(n: number, win: boolean): PortfolioPosition[] {
  return Array.from({ length: n }, (_, i) => ({
    coinMint: `C${i}`, chainId: 1399811149, isExited: true, amountBoughtUsd: 200, realizedPnlUsd: win ? 40 : -60, pnlUsd: 0, pnlPercentage: 0, hasTransfers: false,
    updatedAt: new Date(Date.now() - (i + 1) * 600_000).toISOString(),
  }));
}

function setup(runner: Runner) {
  const store = tempStore();
  const settings = new Settings(store);
  const log = new Logger(null);
  log.quiet = true;
  const market = new Market();
  const browser = { info: { loggedIn: false }, currentPage: () => null, ensure: async () => { throw new Error('no chrome'); } } as unknown as BotBrowser;
  const targets = new Targets(store);
  targets.pin(
    [GLADEY, GOOD, BAD].map((w, i) => ({ rank: i + 1, walletAddress: w, username: ['Gladey', 'boapranois', 'xanse'][i]!, pnlUsd: 1000, realizedPnlUsd: 500, unrealizedPnlUsd: 500, positionsCount: 3 })),
    { source: 'board', period: 'daily', sort: 'combined' },
  );
  // Gladey: a perfect record and 12,484 coins created. xanse: 20 wins, 68 losses.
  const api = {
    getClosedSince: async (w: string) => (w === GLADEY ? closed(47, true) : w === GOOD ? closed(8, true) : [...closed(20, true), ...closed(68, false)]),
    getCreatedCoins: async (w: string) => ({ count: w === GLADEY ? 12484 : 0, newestAt: null }),
  } as unknown as PumpApi;
  const engine = new Engine({
    store, settings, targets, positions: new Positions(store), bank: new Bank(store, settings), api, market,
    executor: new Executor(browser, settings, market, () => {}), browser, configs: {} as NatsConfigSource, log, triageRunner: runner,
  });
  return { store, targets, engine };
}

const answer = (selected: { address: string; score: number; reason: string }[]) =>
  JSON.stringify({ type: 'result', is_error: false, structured_output: { selected, summary: 'poucos bons' }, total_cost_usd: 0.9 });

test('a triage drops the launcher by rule, never shows it to the model, and pins what the model kept', async () => {
  let stdin = '';
  const { store, targets, engine } = setup(async (_args, input) => {
    stdin = input;
    return answer([{ address: GOOD, score: 81, reason: '8/8 fechadas no lucro' }]);
  });
  await engine.runTriage();
  assert.ok(!stdin.includes(GLADEY), 'the launcher never reaches the model');
  assert.ok(stdin.includes(GOOD) && stdin.includes(BAD));
  const list = targets.activeList()!;
  assert.equal(list.source, 'triage');
  assert.deepEqual(targets.list().map((t) => t.username), ['boapranois']);
  const last = lastTriageRun(store)!;
  assert.deepEqual([last.run.evaluated, last.run.dropped, last.run.kept, last.run.result_list_id], [3, 1, 1, list.id]);
  const byName = new Map(last.items.map((i) => [i.username, i]));
  assert.equal(byName.get('Gladey')?.verdict, 'rule');
  assert.match(byName.get('Gladey')?.reason ?? '', /criou 12484 moedas/);
  assert.equal(byName.get('boapranois')?.verdict, 'kept');
  assert.equal(byName.get('boapranois')?.score, 81);
  assert.equal(byName.get('xanse')?.verdict, 'not_selected');
  assert.equal(byName.get('xanse')?.e.last24h.losses, 68);
});

test('when the model fails, the run is saved with the error and my list does not change', async () => {
  const { store, targets, engine } = setup(async () => {
    throw new Error('claude fora do ar');
  });
  const before = targets.activeList()!.id;
  await engine.runTriage();
  assert.equal(targets.activeList()!.id, before);
  assert.match(engine.triage.error, /claude fora do ar/);
  const last = lastTriageRun(store)!;
  assert.match(last.run.error ?? '', /claude fora do ar/);
  assert.equal(last.items.find((i) => i.username === 'Gladey')?.verdict, 'rule', 'the rule verdicts are still on record');
});
