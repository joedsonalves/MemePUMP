// One logger for the whole bot: the console, a file in data/, the last few
// hundred lines for the dashboard, and the important ones in the database.
// Writing the log must never be the reason the bot stops, so every sink
// swallows its own failures.
import fs from 'node:fs';
import path from 'node:path';
import type { Store } from './store.ts';

export type Level = 'info' | 'warn' | 'error';

export interface LogLine {
  at: number;
  level: Level;
  message: string;
}

export class Logger {
  private readonly file: string | null;
  private store: Store | null = null;
  private readonly ring: LogLine[] = [];
  private readonly listeners = new Set<(l: LogLine) => void>();
  quiet = false;

  constructor(file: string | null) {
    this.file = file;
    if (file) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
      } catch {
        // no log file then
      }
    }
  }

  attachStore(store: Store): void {
    this.store = store;
  }

  onLine(fn: (l: LogLine) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  recent(): LogLine[] {
    return [...this.ring];
  }

  // `kind` marks a line worth keeping in the database's event log.
  write(level: Level, message: string, kind?: string, data?: unknown): void {
    const line: LogLine = { at: Date.now(), level, message };
    this.ring.push(line);
    if (this.ring.length > 300) this.ring.shift();
    const text = `${new Date(line.at).toISOString()} ${level.toUpperCase().padEnd(5)} ${message}`;
    if (!this.quiet) (level === 'error' ? console.error : console.log)(text);
    if (this.file) {
      try {
        fs.appendFileSync(this.file, text + '\n');
      } catch {
        // a full disk must not stop trading
      }
    }
    if (kind && this.store) {
      try {
        this.store.run('insert into events (at, level, kind, message, data) values (?, ?, ?, ?, ?)', line.at, level, kind, message, data === undefined ? null : JSON.stringify(data));
      } catch {
        // same
      }
    }
    for (const fn of this.listeners) {
      try {
        fn(line);
      } catch {
        // a broken listener is not my logger's problem
      }
    }
  }

  info = (m: string, kind?: string, data?: unknown) => this.write('info', m, kind, data);
  warn = (m: string, kind?: string, data?: unknown) => this.write('warn', m, kind, data);
  error = (m: string, kind?: string, data?: unknown) => this.write('error', m, kind, data);
}
