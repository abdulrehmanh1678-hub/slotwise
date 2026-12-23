import { randomBytes, randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import pg from 'pg';
import type { InjectOptions } from 'fastify';
import { buildApp } from '../../src/app.js';
import { ensureBusiness } from '../../src/cli/setup.js';
import type { Config } from '../../src/config.js';
import type { Context } from '../../src/context.js';
import { createPool, migrate, transaction } from '../../src/db.js';
import { saveOwner } from '../../src/services/auth.js';
import { saveService, saveStaff } from '../../src/services/catalog.js';
import type { Message } from '../../src/services/notifications.js';
import { saveWeek } from '../../src/services/schedule.js';

const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://slotwise:slotwise@localhost:5432/slotwise_test';

export const ZONE = 'America/New_York';
/** Friday 1 January 2027, 08:00 in New York. */
export const NOW = DateTime.fromISO('2027-01-01T08:00', { zone: ZONE }).toMillis();
export const local = (iso: string) => DateTime.fromISO(iso, { zone: ZONE }).toUTC().toISO()!;
export const OWNER = { email: 'owner@example.com', password: 'a-test-password' };

/** Every test file gets a database of its own, so files can run side by side. */
export async function startTestApp(overrides: Partial<Config> = {}) {
  const name = `slotwise_test_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;

  const db = createPool(url.href, 20);
  await migrate(db);
  const clock = { now: NOW };
  const sent: Message[] = [];
  const config: Config = {
    databaseUrl: url.href, secret: 'test-secret-that-is-long-enough-for-hmac', publicUrl: 'http://localhost:3000',
    host: '127.0.0.1', port: 0, trustProxy: false, seedDemo: false, logLevel: 'silent', rateLimit: false,
    ...overrides,
  };
  const ctx: Context = {
    db, config, now: () => clock.now,
    notifier: { send: (m) => { sent.push(m); return Promise.resolve(); } },
  };
  const app = await buildApp(ctx);
  await app.ready();

  return {
    app, ctx, db, clock, sent,
    async call(method: InjectOptions['method'], path: string, body?: unknown, cookie?: string) {
      const response = await app.inject({
        method, url: path,
        ...(body === undefined ? {} : { payload: body as object }),
        headers: cookie ? { cookie } : {},
      });
      const isJson = response.headers['content-type']?.toString().includes('json');
      return { status: response.statusCode, body: isJson ? response.json() : response.body, headers: response.headers };
    },
    async signIn(): Promise<string> {
      const response = await app.inject({ method: 'POST', url: '/api/owner/login', payload: OWNER });
      const [cookie] = response.cookies;
      return `${cookie!.name}=${cookie!.value}`;
    },
    async stop() {
      await app.close();
      await db.end();
      // The pool resolves before its sockets have closed, so give the server a moment.
      for (let tries = 0; tries < 100; tries++) {
        const { rows } = await admin.query('SELECT 1 FROM pg_stat_activity WHERE datname = $1', [name]);
        if (rows.length === 0) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    },
  };
}

export type TestApp = Awaited<ReturnType<typeof startTestApp>>;

/** Three people who work 09:00-17:00 every day with lunch at noon, and a one-hour service. */
export async function setUpShop(t: TestApp) {
  await ensureBusiness(t.db, 'Test Shop', ZONE);
  await saveOwner(t.db, OWNER.email, OWNER.password);
  const staff: number[] = [];
  for (const name of ['Ann', 'Ben', 'Cat']) {
    const { id } = await saveStaff(t.db, null, { name, title: '', active: true });
    staff.push(id);
    await transaction(t.db, (tx) =>
      saveWeek(tx, id, [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday, start: 540, end: 1020, breaks: [{ start: 720, end: 780 }],
      }))),
    );
  }
  const service = await transaction(t.db, (tx) =>
    saveService(tx, null, {
      name: 'Haircut', description: '', durationMin: 60, bufferBeforeMin: 0, bufferAfterMin: 15,
      priceCents: 5000, active: true, staffIds: staff,
    }),
  );
  return { staff: staff as [number, number, number], service };
}

export const bookingFor = (serviceId: number, staffId: number | null, startsAt: string, over: object = {}) => ({
  idempotencyKey: randomUUID(),
  serviceId, staffId, startsAt,
  timeZone: ZONE,
  customer: { name: 'Sam Example', email: 'sam@example.com' },
  ...over,
});
