// The entry point. I build every piece here, start the feed and the
// dashboard, attach the bot's Chrome in the background, and on the very first
// run — when no list is pinned yet — track the board with my defaults. After
// that the pinned list is the one that comes back on every start.
import { Bank } from './bank.ts';
import { BotBrowser } from './browser/chrome.ts';
import { DASHBOARD_HOST, DASHBOARD_PORT, DB_PATH, LOG_PATH } from './config.ts';
import { Engine } from './engine.ts';
import { Executor } from './executor.ts';
import { NatsConfigSource } from './feed/pumpfun-page.ts';
import { Logger } from './log.ts';
import { Market } from './market.ts';
import { Positions } from './positions.ts';
import { PumpApi } from './pumpapi.ts';
import { Settings } from './settings.ts';
import { Store } from './store.ts';
import { Targets } from './targets.ts';
import { createServer } from './web/server.ts';

const log = new Logger(LOG_PATH);
const store = new Store(DB_PATH);
log.attachStore(store);

// A bug somewhere must be loud, never the end of a running position.
process.on('uncaughtException', (e) => log.error(`erro não tratado: ${e.stack ?? e.message}`, 'crash'));
process.on('unhandledRejection', (e) => log.error(`promessa rejeitada: ${(e as Error)?.stack ?? String(e)}`, 'crash'));

const settings = new Settings(store);
const targets = new Targets(store);
const positions = new Positions(store);
const bank = new Bank(store, settings);
const api = new PumpApi();
const market = new Market();
const browser = new BotBrowser();
const configs = new NatsConfigSource();
const executor = new Executor(browser, settings, market, (level, message) => log.write(level, message));
const engine = new Engine({ store, settings, targets, positions, bank, api, market, executor, browser, configs, log });
const server = createServer({ engine, settings, targets, positions, bank, store, browser, log });

server.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EADDRINUSE') {
    log.error(`A porta ${DASHBOARD_PORT} já está em uso: já existe um MemePUMP rodando? Não vou abrir um segundo.`);
    process.exit(1);
  }
  log.error(`painel: ${e.message}`);
});

server.listen(DASHBOARD_PORT, DASHBOARD_HOST, () => {
  log.info(`Painel em http://${DASHBOARD_HOST}:${DASHBOARD_PORT}`);
  engine.start();

  if (settings.get('PAPER_USES_BROWSER') || settings.get('MODE') === 'live') {
    engine
      .openBrowser()
      .then(() => log.info(browser.info.loggedIn ? `Chrome do bot logado como ${browser.info.address}` : 'Chrome do bot aberto SEM LOGIN: entre no pump.fun nele uma vez', 'browser'))
      .catch((e: Error) => log.warn(`Chrome do bot: ${e.message}`, 'browser'));
  }

  if (!targets.activeList()) {
    engine
      .track(settings.get('TRACK_SIZE'), settings.get('TRACK_PERIOD'), settings.get('TRACK_SORT'))
      .catch((e: Error) => log.warn(`Não consegui rastrear o ranking: ${e.message}`, 'track'));
  }
});

// Closing the window or Ctrl+C stops the engine; the bot's Chrome stays open
// with my session, and the next start attaches to it again.
let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  log.info('Encerrando o MemePUMP (o Chrome do bot continua aberto)', 'stop');
  await engine.stop().catch(() => {});
  server.closeAllConnections();
  server.close();
  store.close();
  process.exit(0);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => void shutdown());
