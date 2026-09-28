// The bot's own Chrome. I start it as a normal Chrome process with its own
// profile and a debugging port, and the bot only attaches to it over CDP.
// Launched this way it carries no automation flags, so Google lets me log
// into pump.fun there, and the session lives in data/chrome-profile across
// restarts. Chrome keeps running when the bot stops; the next start just
// attaches again.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { CDP_PORT, CHROME_PROFILE_DIR, FRONTEND_API, PUMP_ORIGIN } from '../config.ts';

export function findChrome(configured: string): string | null {
  const env = process.env;
  const candidates = [
    configured,
    env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    env.PROGRAMFILES ? path.join(env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    env['PROGRAMFILES(X86)'] ? path.join(env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
  ].filter((p): p is string => !!p);
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

async function cdpAlive(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

export type BrowserStatus = 'off' | 'starting' | 'connected' | 'error';

export interface BrowserInfo {
  status: BrowserStatus;
  loggedIn: boolean | null;
  address: string | null;
  url: string;
  lastError: string;
  // Until when the login saved in the bot's profile holds without me.
  sessionExpiresAt: number | null;
}

export class BotBrowser {
  private browser: Browser | null = null;
  private page: Page | null = null;
  private starting: Promise<Page> | null = null;
  info: BrowserInfo = { status: 'off', loggedIn: null, address: null, url: '', lastError: '', sessionExpiresAt: null };

  isConnected(): boolean {
    return !!this.browser?.isConnected() && !!this.page && !this.page.isClosed();
  }

  // Returns the trade page, starting Chrome and attaching if needed. Two
  // callers at once share the same start.
  ensure(chromePath: string): Promise<Page> {
    if (this.isConnected()) return Promise.resolve(this.page!);
    if (!this.starting) {
      this.starting = this.start(chromePath).finally(() => {
        this.starting = null;
      });
    }
    return this.starting;
  }

  private async start(chromePath: string): Promise<Page> {
    this.info.status = 'starting';
    try {
      if (!(await cdpAlive(CDP_PORT))) {
        const exe = findChrome(chromePath);
        if (!exe) throw new Error('Não encontrei o Chrome. Informe o caminho nas configurações.');
        fs.mkdirSync(CHROME_PROFILE_DIR, { recursive: true });
        const child = spawn(
          exe,
          [
            `--remote-debugging-port=${CDP_PORT}`,
            `--user-data-dir=${CHROME_PROFILE_DIR}`,
            '--no-first-run',
            '--no-default-browser-check',
            // The window may sit behind others all day; I do not want Chrome
            // to slow the trade page down because it is not in front.
            '--disable-background-timer-throttling',
            '--disable-backgrounding-occluded-windows',
            '--disable-renderer-backgrounding',
            // Below ~1400px pump.fun switches to its phone layout and the
            // trade panel I click moves into a drawer.
            '--window-size=1600,1000',
            `${PUMP_ORIGIN}/`,
          ],
          { detached: true, stdio: 'ignore' },
        );
        child.unref();
        const deadline = Date.now() + 25_000;
        while (!(await cdpAlive(CDP_PORT))) {
          if (Date.now() > deadline) throw new Error(`O Chrome não abriu a porta ${CDP_PORT} a tempo`);
          await new Promise((r) => setTimeout(r, 400));
        }
      }
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`, { timeout: 20_000 });
      browser.on('disconnected', () => {
        this.browser = null;
        this.page = null;
        this.info.status = 'off';
      });
      const context = browser.contexts()[0] ?? (await browser.newContext());
      let page = context.pages().find((p) => p.url().startsWith(PUMP_ORIGIN));
      if (!page) {
        page = context.pages().find((p) => p.url() === 'about:blank' || p.url().startsWith('chrome://newtab')) ?? (await context.newPage());
        await page.goto(`${PUMP_ORIGIN}/`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      }
      this.browser = browser;
      this.page = page;
      this.info.status = 'connected';
      this.info.lastError = '';
      await this.ensureDesktopSize(page);
      await this.ensureEnglish(page);
      await this.refreshLogin().catch(() => {});
      return page;
    } catch (e) {
      this.info.status = 'error';
      this.info.lastError = (e as Error).message;
      throw e;
    }
  }

  // A Chrome that was already open keeps its old size, so I fix it on every
  // attach: the desktop layout is the one whose panel I know how to click.
  private async ensureDesktopSize(page: Page): Promise<void> {
    try {
      const cdp = await page.context().newCDPSession(page);
      const { windowId, bounds } = (await cdp.send('Browser.getWindowForTarget')) as { windowId: number; bounds: { width?: number; height?: number } };
      if ((bounds.width ?? 0) < 1400 || (bounds.height ?? 0) < 850) {
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: 1600, height: 1000 } });
      }
      await cdp.detach();
    } catch {
      // Not fatal: the health check will say so if the panel is not usable.
    }
  }

  // The bot's Chrome shows pump.fun in English. The Solana panel hard-codes
  // English anyway, but the cross-chain panel translates everything — "Máx",
  // "Digite um valor" — and one language is easier to read reliably than two.
  // Only this profile's cookie changes; my own browser keeps Portuguese.
  private async ensureEnglish(page: Page): Promise<void> {
    try {
      const ctx = page.context();
      const current = (await ctx.cookies(PUMP_ORIGIN)).find((c) => c.name === 'pump_locale');
      if (current?.value === 'en') return;
      await ctx.addCookies([{ name: 'pump_locale', value: 'en', url: `${PUMP_ORIGIN}/`, expires: Math.floor(Date.now() / 1000) + 365 * 86400, sameSite: 'Lax' }]);
      if (page.url().startsWith(PUMP_ORIGIN)) await page.reload({ waitUntil: 'domcontentloaded' });
    } catch {
      // Not fatal: the selectors also know the Portuguese labels.
    }
  }

  // Who is logged in, asked the way the site asks: with the page's own cookies.
  async refreshLogin(): Promise<BrowserInfo> {
    const page = this.page;
    if (!page || page.isClosed()) return this.info;
    this.info.url = page.url();
    const who = await page.evaluate(async (api) => {
      try {
        const r = await fetch(`${api}/auth/my-profile`, { credentials: 'include' });
        if (!r.ok) return null;
        const j = (await r.json()) as { address?: string };
        return typeof j.address === 'string' ? j.address : null;
      } catch {
        return null;
      }
    }, FRONTEND_API);
    this.info.loggedIn = !!who;
    this.info.address = who;
    // The login lives on disk in the bot's own profile: pump.fun's auth_token
    // (14 days) and Privy's session (30 days), renewed by Privy's refresh
    // token each time the site is used. Nothing is copied out of Chrome.
    const cookies = await page.context().cookies(['https://pump.fun']).catch(() => []);
    const ends = cookies.filter((c) => (c.name === 'auth_token' || c.name === 'privy-session') && c.expires > 0).map((c) => c.expires * 1000);
    this.info.sessionExpiresAt = who && ends.length ? Math.max(...ends) : null;
    return this.info;
  }

  currentPage(): Page | null {
    return this.isConnected() ? this.page : null;
  }
}
