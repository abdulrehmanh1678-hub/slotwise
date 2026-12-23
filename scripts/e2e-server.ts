import { randomBytes } from 'node:crypto';
import pg from 'pg';

/** Creates a throwaway database, seeds the demo salon and starts the real server on it. */
const url = new URL(process.env.DATABASE_URL!);
const name = `slotwise_e2e_${randomBytes(4).toString('hex')}`;
const admin = new pg.Client({ connectionString: url.href });
await admin.connect();
// Leftovers of earlier runs that were killed before they could clean up.
const { rows } = await admin.query<{ datname: string }>(
  `SELECT datname FROM pg_database d WHERE datname LIKE 'slotwise\\_e2e\\_%'
   AND NOT EXISTS (SELECT 1 FROM pg_stat_activity a WHERE a.datname = d.datname)`,
);
for (const { datname } of rows) await admin.query(`DROP DATABASE ${datname}`);
await admin.query(`CREATE DATABASE ${name}`);
await admin.end();

url.pathname = `/${name}`;
Object.assign(process.env, {
  DATABASE_URL: url.href,
  APP_SECRET: randomBytes(32).toString('hex'),
  PUBLIC_URL: `http://localhost:${process.env.PORT}`,
  SEED_DEMO: 'true',
  LOG_LEVEL: 'warn',
});
await import('../src/server.js');
