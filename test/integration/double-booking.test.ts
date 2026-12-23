import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MINUTE } from '../../src/core/slots.js';
import { transaction } from '../../src/db.js';
import { addTimeOff } from '../../src/services/schedule.js';
import { bookingFor, local, setUpShop, startTestApp, type TestApp, ZONE } from './harness.js';

let t: TestApp;
let shop: Awaited<ReturnType<typeof setUpShop>>;

beforeAll(async () => {
  t = await startTestApp();
  shop = await setUpShop(t);
});
afterAll(() => t.stop());
beforeEach(() => t.db.query('TRUNCATE appointments, time_off CASCADE'));

const count = (list: { status: number }[], status: number) => list.filter((r) => r.status === status).length;

/** Asks PostgreSQL itself whether any two live appointments overlap. */
async function overlaps(): Promise<number> {
  const { rows } = await t.db.query<{ n: number }>(`
    SELECT count(*)::int AS n FROM appointments a JOIN appointments b
      ON a.id < b.id AND a.staff_id = b.staff_id AND a.blocked && b.blocked
     AND a.status <> 'cancelled' AND b.status <> 'cancelled'`);
  return rows[0]!.n;
}

describe('people booking at the same moment', () => {
  it('gives one slot to exactly one of 40 customers', async () => {
    const results = await Promise.all(
      Array.from({ length: 40 }, () =>
        t.call('POST', '/api/bookings', bookingFor(shop.service.id, shop.staff[0], local('2027-01-04T10:00'))),
      ),
    );
    expect(count(results, 201)).toBe(1);
    expect(count(results, 409)).toBe(39);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('slot_taken');
    expect(await overlaps()).toBe(0);
  });

  it('gives overlapping but different start times to only one customer', async () => {
    const results = await Promise.all(
      ['10:00', '10:15', '10:30', '10:45'].flatMap((time) =>
        Array.from({ length: 5 }, () =>
          t.call('POST', '/api/bookings', bookingFor(shop.service.id, shop.staff[0], local(`2027-01-04T${time}`))),
        ),
      ),
    );
    expect(count(results, 201)).toBe(1);
    expect(await overlaps()).toBe(0);
  });

  it('fills all three people when customers have no preference, and no more', async () => {
    const results = await Promise.all(
      Array.from({ length: 30 }, () =>
        t.call('POST', '/api/bookings', bookingFor(shop.service.id, null, local('2027-01-04T10:00'))),
      ),
    );
    expect(count(results, 201)).toBe(3);
    expect(count(results, 409)).toBe(27);
    const names = results.filter((r) => r.status === 201).map((r) => r.body.staffName);
    expect(names.sort()).toEqual(['Ann', 'Ben', 'Cat']);
  });

  it('survives a rush of random requests without a single overlap', async () => {
    const starts = Array.from({ length: 32 }, (_, i) => Date.parse(local('2027-01-04T09:00')) + i * 15 * MINUTE);
    await Promise.all(
      Array.from({ length: 150 }, (_, i) =>
        t.call(
          'POST', '/api/bookings',
          bookingFor(shop.service.id, i % 4 ? shop.staff[i % 3]! : null, new Date(starts[(i * 7) % 32]!).toISOString()),
        ),
      ),
    );
    const { rows } = await t.db.query('SELECT count(*)::int AS n FROM appointments');
    expect(rows[0].n).toBeGreaterThan(9);
    expect(await overlaps()).toBe(0);
  });

  it('lets only one of several customers move into the same free slot', async () => {
    const tokens: string[] = [];
    for (const time of ['09:00', '10:15', '13:00', '14:15']) {
      const r = await t.call('POST', '/api/bookings', bookingFor(shop.service.id, shop.staff[0], local(`2027-01-05T${time}`)));
      tokens.push(r.body.token);
    }
    const results = await Promise.all(
      tokens.map((token) =>
        t.call('POST', `/api/manage/${token}/reschedule`, { startsAt: local('2027-01-06T11:00') }),
      ),
    );
    expect(count(results, 200)).toBe(1);
    expect(count(results, 409)).toBe(3);
    expect(await overlaps()).toBe(0);
  });

  it('treats a double click as one booking, even with no staff preference', async () => {
    const request = bookingFor(shop.service.id, null, local('2027-01-04T10:00'));
    const results = await Promise.all(Array.from({ length: 8 }, () => t.call('POST', '/api/bookings', request)));
    expect(count(results, 201)).toBe(1);
    expect(count(results, 200)).toBe(7);
    expect(new Set(results.map((r) => r.body.token)).size).toBe(1);
  });

  it('never leaves a booking inside time off without telling the owner', async () => {
    for (let round = 0; round < 8; round++) {
      await t.db.query('TRUNCATE appointments, time_off CASCADE');
      const [booking, off] = await Promise.all([
        t.call('POST', '/api/bookings', bookingFor(shop.service.id, shop.staff[0], local('2027-01-04T10:00'))),
        transaction(t.db, (tx) =>
          addTimeOff(tx, ZONE, {
            staffId: shop.staff[0], startsLocal: '2027-01-04T00:00', endsLocal: '2027-01-05T00:00', reason: '',
          }),
        ),
      ]);
      expect(booking.status === 201).toBe(off.conflicts.length === 1);
    }
  });
});

describe('the database constraint on its own', () => {
  const insert = (staff: number, from: string, to: string, status = 'confirmed') =>
    t.db.query(
      `INSERT INTO appointments (idempotency_key, staff_id, service_id, service_name, price_cents, customer_name,
         customer_email, customer_zone, starts_at, ends_at, blocked, status)
       VALUES ($1,$2,$3,'x',0,'x','x@example.com','UTC',$4::timestamptz,$5::timestamptz,
               tstzrange($4::timestamptz,$5::timestamptz),$6::appointment_status)`,
      [randomUUID(), staff, shop.service.id, from, to, status],
    );

  it('refuses an overlap written straight into the table', async () => {
    await insert(shop.staff[0], '2027-01-04T10:00Z', '2027-01-04T11:00Z');
    await expect(insert(shop.staff[0], '2027-01-04T10:59Z', '2027-01-04T12:00Z')).rejects.toMatchObject({
      code: '23P01', constraint: 'no_double_booking',
    });
  });

  it('allows back-to-back times, other people and cancelled rows', async () => {
    await insert(shop.staff[0], '2027-01-04T10:00Z', '2027-01-04T11:00Z');
    await insert(shop.staff[0], '2027-01-04T11:00Z', '2027-01-04T12:00Z');
    await insert(shop.staff[1], '2027-01-04T10:00Z', '2027-01-04T11:00Z');
    await insert(shop.staff[0], '2027-01-04T10:00Z', '2027-01-04T11:00Z', 'cancelled');
    expect(await overlaps()).toBe(0);
  });
});
