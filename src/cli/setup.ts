import type { Db } from '../db.js';
import { randomToken } from '../services/tokens.js';

/** Creates the single business row if there is none. */
export async function ensureBusiness(db: Db, name: string, timeZone: string): Promise<void> {
  await db.query(
    'INSERT INTO business (name, time_zone, calendar_feed_token) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
    [name, timeZone, randomToken()],
  );
}
