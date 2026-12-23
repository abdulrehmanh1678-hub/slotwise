import type { Config } from './config.js';
import type { Pool } from './db.js';
import type { Notifier } from './services/notifications.js';

/** What every service needs. The clock is injectable so tests can choose "now". */
export interface Context {
  db: Pool;
  config: Config;
  notifier: Notifier;
  now: () => number;
}
