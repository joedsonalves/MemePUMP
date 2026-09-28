// The two long-lived connections to pump.fun's realtime servers. I use the
// official NATS client for the protocol (pings, reconnects, parsing) and keep
// only what is specific to me here: where the login comes from, what to do
// when a connection dies for good, and the numbers that tell a dead feed
// apart from quiet targets.
import { wsconnect, type NatsConnection, type Subscription } from '@nats-io/nats-core';
import type { NatsConfigSource, NatsInstance } from './pumpfun-page.ts';

// Messages and bytes over a sliding window of whole seconds.
export class RateMeter {
  private readonly windowSec: number;
  private readonly slots: number;
  private readonly secs: number[];
  private readonly msgs: number[];
  private readonly bytes: number[];

  // One slot more than the window: the second still running gets its own,
  // so it never overwrites the oldest finished second that is still counted.
  constructor(windowSec = 10) {
    this.windowSec = windowSec;
    this.slots = windowSec + 1;
    this.secs = new Array(this.slots).fill(-1);
    this.msgs = new Array(this.slots).fill(0);
    this.bytes = new Array(this.slots).fill(0);
  }

  add(now: number, size: number): void {
    const sec = Math.floor(now / 1000);
    const i = sec % this.slots;
    if (this.secs[i] !== sec) {
      this.secs[i] = sec;
      this.msgs[i] = 0;
      this.bytes[i] = 0;
    }
    this.msgs[i]! += 1;
    this.bytes[i]! += size;
  }

  // Only the seconds that are fully over count, so the rate does not dip
  // every time a new second starts.
  rate(now: number): { msgsPerSec: number; kibPerSec: number } {
    const current = Math.floor(now / 1000);
    let m = 0;
    let b = 0;
    for (let i = 0; i < this.slots; i++) {
      const s = this.secs[i]!;
      if (s >= current - this.windowSec && s < current) {
        m += this.msgs[i]!;
        b += this.bytes[i]!;
      }
    }
    return { msgsPerSec: m / this.windowSec, kibPerSec: b / 1024 / this.windowSec };
  }
}

export interface FeedStats {
  name: string;
  subject: string;
  connected: boolean;
  connectedSince: number;
  msgs: number;
  lastMsgAt: number;
  msgsPerSec: number;
  kibPerSec: number;
  reconnects: number;
  handlerErrors: number;
  lastError: string;
}

export type RawHandler = (subject: string, payload: string) => void;
type Log = (level: 'info' | 'warn' | 'error', message: string) => void;

export class FeedConnection {
  readonly name: string;
  private readonly instance: NatsInstance;
  private readonly configs: NatsConfigSource;
  private readonly onMessage: RawHandler;
  private readonly log: Log;
  private subject: string;
  private nc: NatsConnection | null = null;
  private sub: Subscription | null = null;
  private stopped = true;
  private readonly meter = new RateMeter();
  private readonly decoder = new TextDecoder();
  private stats: FeedStats;

  constructor(name: string, instance: NatsInstance, subject: string, configs: NatsConfigSource, onMessage: RawHandler, log: Log) {
    this.name = name;
    this.instance = instance;
    this.subject = subject;
    this.configs = configs;
    this.onMessage = onMessage;
    this.log = log;
    this.stats = { name, subject, connected: false, connectedSince: 0, msgs: 0, lastMsgAt: 0, msgsPerSec: 0, kibPerSec: 0, reconnects: 0, handlerErrors: 0, lastError: '' };
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    void this.loop();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    const nc = this.nc;
    this.nc = null;
    if (nc) await nc.close().catch(() => {});
    this.stats.connected = false;
  }

  // Switching between the full and the lite feed does not need a new login.
  setSubject(subject: string): void {
    if (subject === this.subject) return;
    this.subject = subject;
    this.stats.subject = subject;
    if (this.nc && !this.nc.isClosed()) this.subscribe(this.nc);
  }

  snapshot(now: number = Date.now()): FeedStats {
    return { ...this.stats, ...this.meter.rate(now) };
  }

  private subscribe(nc: NatsConnection): void {
    this.sub?.unsubscribe();
    this.sub = nc.subscribe(this.subject, {
      callback: (err, msg) => {
        if (err) {
          this.stats.lastError = String(err.message ?? err);
          return;
        }
        const now = Date.now();
        this.stats.msgs++;
        this.stats.lastMsgAt = now;
        this.meter.add(now, msg.data.length);
        try {
          this.onMessage(msg.subject, this.decoder.decode(msg.data));
        } catch (e) {
          // A bug in my handler must never take the subscription down with it.
          this.stats.handlerErrors++;
          if (this.stats.handlerErrors <= 5 || this.stats.handlerErrors % 1000 === 0) {
            this.log('error', `${this.name}: handler failed (${this.stats.handlerErrors}x): ${(e as Error).message}`);
          }
        }
      },
    });
  }

  private async loop(): Promise<void> {
    let failures = 0;
    while (!this.stopped) {
      try {
        // After a failure I read the login from the page again, in case it rotated.
        const cfg = await this.configs.get(this.instance, failures > 0);
        const nc = await wsconnect({
          servers: cfg.servers,
          user: cfg.user,
          pass: cfg.pass,
          name: 'memepump',
          reconnect: true,
          maxReconnectAttempts: 20,
          reconnectTimeWait: 1000,
          pingInterval: 10_000,
          maxPingOut: 3,
          timeout: 15_000,
        });
        if (this.stopped) {
          await nc.close();
          break;
        }
        this.nc = nc;
        failures = 0;
        this.stats.connected = true;
        this.stats.connectedSince = Date.now();
        this.log('info', `${this.name}: connected to ${cfg.servers}, subscribed to ${this.subject}`);
        this.subscribe(nc);
        void this.watch(nc);
        const err = await nc.closed();
        this.stats.connected = false;
        if (err) throw err;
      } catch (e) {
        this.stats.connected = false;
        this.stats.lastError = (e as Error).message ?? String(e);
        if (!this.stopped) this.log('warn', `${this.name}: ${this.stats.lastError}`);
      }
      if (this.stopped) break;
      failures++;
      const wait = Math.min(30_000, 1000 * 2 ** Math.min(failures, 5));
      await new Promise((r) => setTimeout(r, wait));
    }
  }

  private async watch(nc: NatsConnection): Promise<void> {
    try {
      for await (const s of nc.status()) {
        if (s.type === 'disconnect') {
          this.stats.connected = false;
          this.log('warn', `${this.name}: disconnected`);
        } else if (s.type === 'reconnect') {
          this.stats.connected = true;
          this.stats.reconnects++;
          this.stats.connectedSince = Date.now();
          this.log('info', `${this.name}: reconnected`);
        } else if (s.type === 'error') {
          this.stats.lastError = s.error.message;
        } else if (s.type === 'slowConsumer') {
          this.log('warn', `${this.name}: slow consumer, ${s.pending} pending`);
        }
      }
    } catch {
      // The iterator ends when the connection closes.
    }
  }
}
