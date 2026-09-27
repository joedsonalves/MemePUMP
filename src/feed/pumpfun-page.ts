// pump.fun's pages carry the connection settings of their realtime servers
// (server, user, password) as props of the NATS provider in the HTML. I read
// them from the page every time instead of writing them down: they are the
// site's public subscriber login, and if pump.fun rotates them the bot keeps
// working without a code change.
import { PUMP_ORIGIN, USER_AGENT } from '../config.ts';

export type NatsInstance = 'UNIFIED' | 'MULTICHAIN' | 'ADVANCED' | 'CORE';

export interface NatsConfig {
  servers: string;
  user: string;
  pass: string;
}

export function extractNatsConfigs(html: string): Partial<Record<NatsInstance, NatsConfig>> {
  const out: Partial<Record<NatsInstance, NatsConfig>> = {};
  for (const instance of ['UNIFIED', 'MULTICHAIN', 'ADVANCED', 'CORE'] as const) {
    // The props sit inside a JS string, so the quotes may be escaped.
    const m = html.match(new RegExp(`${instance}\\\\?"\\s*:\\s*\\{([^}]*)\\}`));
    if (!m?.[1]) continue;
    const body = m[1].replace(/\\"/g, '"');
    const servers = body.match(/"servers"\s*:\s*\[?\s*"([^"]+)"/)?.[1];
    const user = body.match(/"user"\s*:\s*"([^"]*)"/)?.[1];
    const pass = body.match(/"pass"\s*:\s*"([^"]*)"/)?.[1];
    if (servers && /^wss:\/\//.test(servers) && user !== undefined && pass !== undefined) {
      out[instance] = { servers, user, pass };
    }
  }
  return out;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export class NatsConfigSource {
  private readonly fetchImpl: FetchLike;
  private cache: Partial<Record<NatsInstance, NatsConfig>> = {};
  private fetchedAt = 0;
  private readonly maxAgeMs: number;

  constructor(fetchImpl: FetchLike = fetch, maxAgeMs = 10 * 60_000) {
    this.fetchImpl = fetchImpl;
    this.maxAgeMs = maxAgeMs;
  }

  // After a failed connection I ask again with force=true, in case the
  // credentials changed under me.
  async get(instance: NatsInstance, force = false): Promise<NatsConfig> {
    const fresh = Date.now() - this.fetchedAt < this.maxAgeMs;
    if (force || !fresh || !this.cache[instance]) {
      const res = await this.fetchImpl(`${PUMP_ORIGIN}/`, { headers: { 'user-agent': USER_AGENT, accept: 'text/html' } });
      if (!res.ok) throw new Error(`pump.fun answered ${res.status} for its home page`);
      const found = extractNatsConfigs(await res.text());
      if (!found.UNIFIED && !found.MULTICHAIN) throw new Error('pump.fun page no longer carries the NATS settings');
      this.cache = found;
      this.fetchedAt = Date.now();
    }
    const cfg = this.cache[instance];
    if (!cfg) throw new Error(`pump.fun page has no ${instance} NATS settings`);
    return cfg;
  }
}
