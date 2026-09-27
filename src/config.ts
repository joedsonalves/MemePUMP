// Paths and ports. I read the environment once here and nowhere else, and
// nothing in this file touches the disk or the network.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Everything the bot writes lives under data/, which git ignores. Tests point
// MEMEPUMP_DATA_DIR at a temporary folder so they never touch my real files.
export const DATA_DIR = process.env.MEMEPUMP_DATA_DIR ?? path.join(ROOT, 'data');
export const DB_PATH = path.join(DATA_DIR, 'memepump.db');
export const LOG_PATH = path.join(DATA_DIR, 'memepump.log');
export const TRIAGE_DIR = path.join(DATA_DIR, 'triage');

// The bot's own Chrome profile. It holds my pump.fun session, so it must stay
// inside data/ and out of git.
export const CHROME_PROFILE_DIR = path.join(DATA_DIR, 'chrome-profile');

export const WEB_DIR = path.join(ROOT, 'src', 'web', 'public');

// 8500 is MemeOmega, 8600 MemeSol, 8700 Memetic; MemePUMP takes 8800.
export const DASHBOARD_HOST = '127.0.0.1';
export const DASHBOARD_PORT = Number(process.env.MEMEPUMP_PORT ?? 8800);

// 9222 is already taken on this machine, so the bot's Chrome listens on 9333.
export const CDP_PORT = Number(process.env.MEMEPUMP_CDP_PORT ?? 9333);

export const PUMP_ORIGIN = 'https://pump.fun';
export const FRONTEND_API = 'https://frontend-api-v3.pump.fun';
export const PROFILE_API = 'https://profile-api.pump.fun';

// I present myself as the same Chrome I trade with; pump.fun answers a bare
// Node user agent too, but I would rather not stand out.
export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
