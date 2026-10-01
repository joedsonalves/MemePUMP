// Every click on pump.fun's coin page lives here, and nowhere else. The
// selectors were read from the live page on 2026-09-27 (see the vault note
// "Trade panel selectors"). Where the site localizes a label I match both
// Portuguese and English, and where it hard-codes English I rely on that.
import type { Locator, Page } from 'playwright-core';
import { PUMP_ORIGIN } from '../config.ts';

// The main button's text is the trade state.
export const LABEL = {
  buyReady: /^(Migrate & )?Buy\b/,
  sellReady: /^(Migrate & )?Sell\b/,
  inFlight: /^(Buying|Selling)/,
  any: /^(Migrate & )?(Buy|Sell)\b|^Buying|^Selling|^Add (SOL|USDC)|^Insufficient|^Enter an amount|^Connect wallet/,
};

export const FAIL_TOAST = /Trade failed|Transaction failed/i;
export const OK_TOAST: Record<'buy' | 'sell', RegExp> = { buy: /\bBought\b/, sell: /\bSold\b/ };

// Errors carry a Portuguese message: it is the reason I read on the dashboard.
export class PanelError extends Error {}

// The page renders the panel twice — once for desktop, once for the phone
// drawer — so only the visible one counts.
export function panelOf(page: Page): Locator {
  return page.locator('section').filter({ has: page.locator('button[role="tab"][id$="trigger-buy"]'), visible: true }).first();
}

async function clientNav(page: Page, path: string, timeoutMs: number): Promise<'router' | 'goto'> {
  const onPump = page.url().startsWith(PUMP_ORIGIN);
  if (onPump) {
    // Next's own router keeps the app and its realtime worker alive: about
    // one second to a ready trade panel, against several for a full load.
    const pushed = await page
      .evaluate((p) => {
        const r = (window as unknown as { next?: { router?: { push?: (u: string) => void } } }).next?.router;
        if (typeof r?.push !== 'function') return false;
        r.push(p);
        return true;
      }, path)
      .catch(() => false);
    if (pushed) {
      const moved = await page
        .waitForFunction((p) => location.pathname.toLowerCase() === p.toLowerCase(), path, { timeout: Math.min(5000, timeoutMs) })
        .then(() => true)
        .catch(() => false);
      if (moved) return 'router';
    }
  }
  await page.goto(`${PUMP_ORIGIN}${path}`, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  return 'goto';
}

// The page is on the coin and its panel belongs to it. After a client-side
// navigation the old coin's panel can linger for a moment, and buying there
// would buy the wrong coin, so I also wait for the coin's short address to
// show up on the page.
async function waitCoinReady(page: Page, mint: string, timeoutMs: number): Promise<{ identified: boolean }> {
  await page.waitForFunction((m) => location.pathname.toLowerCase() === `/coin/${m}`.toLowerCase(), mint, { timeout: timeoutMs });
  const panel = panelOf(page);
  await panel.waitFor({ state: 'visible', timeout: timeoutMs });
  await panel.locator('input[inputmode="decimal"]').first().waitFor({ state: 'visible', timeout: timeoutMs });
  const identified = await page
    .waitForFunction((short) => document.body.innerText.toLowerCase().includes(short), mint.slice(0, 6).toLowerCase(), { timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  if (!identified) await page.waitForTimeout(500);
  return { identified };
}

export interface OpenResult {
  via: 'router' | 'goto' | 'profile';
  identified: boolean;
}

export async function openCoin(page: Page, mint: string, opts: { navMode: 'direct' | 'profile'; targetSol?: string; timeoutMs?: number }): Promise<OpenResult> {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  if (opts.navMode === 'profile' && opts.targetSol) {
    const clicked = await openThroughProfile(page, mint, opts.targetSol, timeoutMs).catch(() => false);
    if (clicked) return { via: 'profile', ...(await waitCoinReady(page, mint, timeoutMs)) };
    // The coin was not in the target's open list yet; going direct is better
    // than missing the entry.
  }
  const via = await clientNav(page, `/coin/${mint}`, timeoutMs);
  return { via, ...(await waitCoinReady(page, mint, timeoutMs)) };
}

// My manual route: the target's profile → Aberto → Recente → the coin.
async function openThroughProfile(page: Page, mint: string, targetSol: string, timeoutMs: number): Promise<boolean> {
  await clientNav(page, `/profile/${targetSol}`, timeoutMs);
  const open = page.getByRole('button', { name: /^(Aberto|Open)$/ }).first();
  await open.waitFor({ state: 'visible', timeout: timeoutMs });
  await open.click();
  const sort = page.getByRole('combobox').filter({ hasText: /Recente|Recent|Tamanho|Size|Valor|Value/ }).first();
  if ((await sort.count()) && !/Recente|Recent/.test(await sort.innerText())) {
    await sort.click();
    await page.getByRole('option', { name: /Recente|Recent/ }).first().click();
  }
  const link = page.locator(`a[href^="/coin/${mint}"]`).first();
  await link.waitFor({ state: 'visible', timeout: 6000 });
  await link.click();
  return true;
}

export async function selectSide(page: Page, side: 'buy' | 'sell'): Promise<void> {
  const tab = panelOf(page).locator(`button[role="tab"][id$="trigger-${side}"]`);
  if ((await tab.getAttribute('data-state')) !== 'active') {
    await tab.click();
    await page.waitForFunction((s) => document.querySelector(`button[role="tab"][id$="trigger-${s}"]`)?.getAttribute('data-state') === 'active', side, { timeout: 5000 });
  }
}

// The big button under the amount. I find it by shape rather than by its
// words, because the cross-chain panel words it differently: it is the only
// button in the panel with no aria-label that is not a tab, not Max and not
// one of the dollar presets. Its text is then read and judged separately.
function mainButton(page: Page): Locator {
  return panelOf(page)
    .locator('button:not([role="tab"]):not([aria-label])')
    .filter({ hasNotText: /^\s*(\$\s?\d[\d.,]*|\d+%|m[aá]x|USD\S*|[12])\s*$/i })
    .first();
}

// textContent, not innerText: CSS can restyle what I see (the MAX button is
// "Max" in the page and upper-cased by a class), but the page's own text is
// what the site's code wrote.
export async function mainLabel(page: Page): Promise<string> {
  const b = mainButton(page);
  return (await b.count()) ? ((await b.textContent()) ?? '').replace(/\s+/g, ' ').trim() : '';
}

// "Amount in USD" on the Solana panel, "Enter amount in USD" on the
// cross-chain one (and "Digite o valor em USD" if the site is in Portuguese).
const AMOUNT_USD = 'input[inputmode="decimal"][aria-label*="USD"]';

export async function amountUsd(page: Page): Promise<number> {
  const input = panelOf(page).locator(AMOUNT_USD).first();
  if (!(await input.count())) return NaN;
  const v = (await input.inputValue()).replace(/[^0-9.]/g, '');
  return v ? Number(v) : NaN;
}

// MAX fills the box with everything I have. I wait until the main button
// reacts, so the label I read next belongs to the new amount.
export async function pressMax(page: Page): Promise<string> {
  // The button's text is "Max"; only a CSS class shows it as MAX, so an exact
  // "MAX" never matched — that is what the first paper run tripped on. The
  // cross-chain panel says "Máx" when the site is in Portuguese.
  const max = panelOf(page).getByRole('button', { name: /^m[aá]x$/i });
  await max.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
  if (!(await max.count())) throw new PanelError('Não achei o botão MAX');
  await max.click();
  await page
    .waitForFunction(
      (re) => {
        const btns = [...document.querySelectorAll('section button')] as HTMLElement[];
        return btns.some((b) => new RegExp(re).test((b.textContent ?? '').trim()) && !/^Enter an amount/.test((b.textContent ?? '').trim()));
      },
      LABEL.any.source,
      { timeout: 2500 },
    )
    .catch(() => {});
  return mainLabel(page);
}

// A share of the bank instead of everything: I type the dollars into the
// amount box and wait for the main button to react, as after MAX.
export async function setAmountUsd(page: Page, usd: number): Promise<string> {
  const input = panelOf(page).locator(AMOUNT_USD).first();
  await input.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
  if (!(await input.count())) throw new PanelError('Não achei a caixa do valor em USD');
  await input.fill(usd.toFixed(2));
  await page
    .waitForFunction(
      (re) => {
        const btns = [...document.querySelectorAll('section button')] as HTMLElement[];
        return btns.some((b) => new RegExp(re).test((b.textContent ?? '').trim()) && !/^Enter an amount/.test((b.textContent ?? '').trim()));
      },
      LABEL.any.source,
      { timeout: 2500 },
    )
    .catch(() => {});
  return mainLabel(page);
}

// The only click that spends money on the way in. It happens only when the
// button says Buy; anything else is the reason it did not.
export async function clickBuy(page: Page): Promise<string> {
  const label = await mainLabel(page);
  if (!LABEL.buyReady.test(label)) throw new PanelError(label ? `Botão diz "${label}"` : 'Botão de compra não encontrado');
  await mainButton(page).click();
  return label;
}

function quickSellButton(page: Page, pct: number): Locator {
  return panelOf(page)
    .locator('[role="group"][aria-label="Quick sell"] button')
    .filter({ hasText: new RegExp(`^\\s*${pct}%\\s*$`) })
    .first();
}

// "Venda rápida 100%": one click sells the whole bag.
export async function quickSell(page: Page, pct = 100): Promise<void> {
  const btn = quickSellButton(page, pct);
  if (!(await btn.count())) throw new PanelError(`Não achei a venda rápida de ${pct}%`);
  if (await btn.isDisabled()) throw new PanelError(`Venda rápida de ${pct}% desabilitada — sem saldo desta moeda?`);
  await btn.click();
}

export async function toastTexts(page: Page): Promise<string[]> {
  return page
    .evaluate(() => [...document.querySelectorAll('[data-sonner-toast]')].map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()))
    .catch(() => [] as string[]);
}

export interface Outcome {
  ok: boolean;
  via: 'feed' | 'toast' | 'timeout' | 'failed-toast';
  message: string;
}

// Waits for the trade to land. My own trade in the feed is the proof; a
// "Bought"/"Sold" toast is accepted too, and a failure toast ends it at once.
export async function waitOutcome(page: Page, side: 'buy' | 'sell', before: string[], timeoutMs: number, confirmedByFeed: () => boolean): Promise<Outcome> {
  const seen = new Set(before);
  const deadline = Date.now() + timeoutMs;
  let toastOk = '';
  let toastAt = 0;
  while (Date.now() < deadline) {
    if (confirmedByFeed()) return { ok: true, via: 'feed', message: toastOk || 'confirmado no feed' };
    for (const t of await toastTexts(page)) {
      if (seen.has(t)) continue;
      seen.add(t);
      if (FAIL_TOAST.test(t)) return { ok: false, via: 'failed-toast', message: t };
      if (OK_TOAST[side].test(t) && !toastOk) {
        toastOk = t;
        toastAt = Date.now();
      }
    }
    // With the toast in hand I still give the feed five seconds for the exact amounts.
    if (toastOk && Date.now() - toastAt > 5000) return { ok: true, via: 'toast', message: toastOk };
    await page.waitForTimeout(200);
  }
  return toastOk ? { ok: true, via: 'toast', message: toastOk } : { ok: false, via: 'timeout', message: 'sem confirmação no tempo limite' };
}

export async function topbarBalanceUsd(page: Page): Promise<number | null> {
  const el = page.locator('[data-testid="topbar-wallet-trigger"]').first();
  if (!(await el.count())) return null;
  const n = Number((await el.innerText()).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : null;
}

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

// Walks the panel on a known coin and reports every element it could not
// find. Nothing here clicks anything that trades.
export async function healthCheck(page: Page, mint: string, login: { loggedIn: boolean | null; address: string | null } = { loggedIn: null, address: null }): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail = '') => checks.push({ name, ok, detail });
  add('login no pump.fun', login.loggedIn === true, login.loggedIn ? (login.address ?? '') : 'faça login no Chrome do bot (uma vez)');
  // Without a wallet the site hides MAX, the quick buttons and the balance.
  const needsLogin = (found: boolean) => (found || login.loggedIn ? '' : 'requer login');
  const t0 = Date.now();
  try {
    const r = await openCoin(page, mint, { navMode: 'direct', timeoutMs: 20_000 });
    add('abrir a moeda', true, `${r.via} em ${Date.now() - t0} ms${r.identified ? '' : ' (endereço curto não visto)'}`);
  } catch (e) {
    add('abrir a moeda', false, (e as Error).message.split('\n')[0] ?? '');
    return checks;
  }
  const panel = panelOf(page);
  const has = async (name: string, loc: Locator, walletOnly = false) => {
    const n = await loc.count().catch(() => 0);
    add(name, n > 0, n > 0 ? '' : (walletOnly && needsLogin(false)) || 'não encontrado');
  };
  await has('aba Compra', panel.locator('button[role="tab"][id$="trigger-buy"]'));
  await has('aba Venda', panel.locator('button[role="tab"][id$="trigger-sell"]'));
  await has('valor em US$', panel.locator(AMOUNT_USD));
  await has('botão MAX', panel.getByRole('button', { name: /^m[aá]x$/i }), true);
  await has('grupo Venda rápida', panel.locator('[role="group"][aria-label="Quick sell"]'), true);
  await has('venda rápida 100%', quickSellButton(page, 100), true);
  const label = await mainLabel(page);
  add('botão principal', !!label, label || 'não encontrado');
  const bal = await topbarBalanceUsd(page);
  add('saldo no topo', bal !== null, bal !== null ? `US$ ${bal.toFixed(2)}` : needsLogin(false) || 'não encontrado');
  return checks;
}
