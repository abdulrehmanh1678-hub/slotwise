import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { PROJECT_ROOT } from './paths.js';

// Keep calendar values as text. Letting the driver build a Date from a
// "timestamp without time zone" would silently apply the server's own zone.
const asText = (value: string) => value;
const plainDates = new Set<number>([pg.types.builtins.DATE, pg.types.builtins.TIMESTAMP]);
const types = {
  getTypeParser(oid: number, format?: 'text' | 'binary'): unknown {
    if (plainDates.has(oid)) return asText;
    return pg.types.getTypeParser(oid, format);
  },
};

export type Pool = pg.Pool;
/** A pool or a client inside a transaction. */
export type Db = pg.Pool | pg.PoolClient;

export const createPool = (connectionString: string, max = 10): Pool =>
  new pg.Pool({ connectionString, max, types: types });

export const pgCode = (error: unknown): string | undefined =>
  error instanceof pg.DatabaseError ? error.code : undefined;

export const pgConstraint = (error: unknown): string | undefined =>
  error instanceof pg.DatabaseError ? error.constraint : undefined;

const RETRYABLE = new Set(['40001', '40P01']); // serialization failure, deadlock

/** Runs `work` in a transaction. Deadlock victims are retried, since nothing was saved. */
export async function transaction<T>(pool: Pool, work: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const client = await pool.connect();
    let broken: Error | undefined;
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch((e: Error) => (broken = e));
      if (attempt < 4 && RETRYABLE.has(pgCode(error) ?? '')) continue;
      throw error;
    } finally {
      client.release(broken);
    }
  }
}

const MIGRATION_LOCK = 7_061_402;

/** Applies new files from migrations/ in name order. Safe to run from several instances at once. */
export async function migrate(pool: Pool, dir = new URL('migrations/', PROJECT_ROOT)): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  return transaction(pool, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
    await tx.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    const { rows } = await tx.query<{ name: string }>('SELECT name FROM schema_migrations');
    const done = new Set(rows.map((r) => r.name));
    const applied: string[] = [];
    for (const file of files) {
      if (done.has(file)) continue;
      await tx.query(await readFile(new URL(file, dir), 'utf8'));
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      applied.push(file);
    }
    return applied;
  });
}
