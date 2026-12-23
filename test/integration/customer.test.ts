import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { queueReminders, deliverPending } from '../../src/services/notifications.js';
import { bookingFor, local, NOW, setUpShop, startTestApp, type TestApp, ZONE } from './harness.js';

let t: TestApp;
let shop: Awaited<ReturnType<typeof setUpShop>>;

beforeAll(async () => {
  t = await startTestApp();
  shop = await setUpShop(t);
});
afterAll(() => t.stop());
beforeEach(async () => {
  t.clock.now = NOW;
  t.sent.length = 0;
  await t.db.query('TRUNCATE appointments, time_off CASCADE');
});

const slotsOn = async (date: string, query = '') => {
  const r = await t.call('GET', `/api/availability?service=${shop.service.id}&from=${date}&days=1&tz=${ZONE}${query}`);
  return ((r.body.days[date] ?? []) as string[]).map((iso) =>
    new Date(iso).toLocaleTimeString('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit' }),
  );
};
const book = (startsAt: string, staff: number | null = shop.staff[0], over = {}) =>
  t.call('POST', '/api/bookings', bookingFor(shop.service.id, staff, startsAt, over));

describe('availability', () => {
  it('offers working hours around lunch and removes booked time with its buffer', async () => {
    const before = await slotsOn('2027-01-04', `&staff=${shop.staff[0]}`);
    expect(before[0]).toBe('09:00');
    expect(before.at(-1)).toBe('16:00');
    expect(before).not.toContain('11:15');
    await book(local('2027-01-04T14:00'));
    const after = await slotsOn('2027-01-04', `&staff=${shop.staff[0]}`);
    expect(after).not.toContain('13:00'); // its own 15-minute buffer would run into 14:00
    expect(after).toContain('15:15');
    expect(after).not.toContain('15:00');
  });

  it('keeps a slot open for "anyone" until everybody is taken', async () => {
    for (const staff of shop.staff) {
      expect(await slotsOn('2027-01-04')).toContain('10:00');
      await book(local('2027-01-04T10:00'), staff);
    }
    expect(await slotsOn('2027-01-04')).not.toContain('10:00');
  });

  it('respects the minimum notice and the booking horizon', async () => {
    expect((await slotsOn('2027-01-01'))[0]).toBe('10:00'); // 08:00 now + 2 hours
    expect(await slotsOn('2027-03-02')).not.toEqual([]); // day 60
    expect(await slotsOn('2027-03-03')).toEqual([]);
  });

  it("answers in the visitor's zone and dates", async () => {
    const r = await t.call(
      'GET', `/api/availability?service=${shop.service.id}&from=2027-01-05&days=1&tz=Asia/Tokyo`,
    );
    // 5 January in Tokyo covers the New York afternoon of the 4th and nothing of its morning.
    expect(Object.keys(r.body.days)).toEqual(['2027-01-05']);
    expect(r.body.days['2027-01-05'][0]).toBe(local('2027-01-04T10:00'));
  });

  it('explains bad input', async () => {
    const r = await t.call('GET', '/api/availability?service=1&from=2027-02-31&tz=Nowhere');
    expect(r.status).toBe(400);
    expect(Object.keys(r.body.error.details.fields).sort()).toEqual(['from', 'tz']);
  });
});

describe('booking', () => {
  it('books, tells the customer and the owner, and hands over a manage link', async () => {
    const r = await book(local('2027-01-04T10:00'));
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ serviceName: 'Haircut', staffName: 'Ann', status: 'confirmed', canChange: true });
    await deliverPending(t.ctx);
    expect(t.sent.map((m) => m.kind).sort()).toEqual(['booked', 'owner_booked']);
    const message = t.sent.find((m) => m.kind === 'booked')!;
    expect(message.recipient).toBe('sam@example.com');
    expect(message.body).toContain('Monday 4 January 2027 at 10:00 AM (EST)');
    expect(message.body).toContain(`/manage/${r.body.token}`);
  });

  it("refuses times the page would not offer", async () => {
    const codes = [];
    for (const time of ['2027-01-04T12:00', '2027-01-04T10:07', '2027-01-04T20:00', '2027-01-01T09:00', '2027-06-01T10:00']) {
      codes.push((await book(local(time))).body.error.code);
    }
    expect(codes).toEqual(['slot_taken', 'slot_taken', 'slot_taken', 'too_soon', 'too_far']);
  });

  it('shares work out: "anyone" goes to whoever has least booked that day', async () => {
    await book(local('2027-01-04T14:00'), shop.staff[0]);
    const r = await book(local('2027-01-04T10:00'), null);
    expect(r.body.staffName).toBe('Ben');
  });

  it('will not reuse a request key for a different booking', async () => {
    const idempotencyKey = randomUUID();
    await book(local('2027-01-04T10:00'), shop.staff[0], { idempotencyKey });
    const other = await book(local('2027-01-04T10:00'), shop.staff[0], {
      idempotencyKey, customer: { name: 'Kim', email: 'kim@example.com' },
    });
    expect(other.status).toBe(422);
    expect(JSON.stringify(other.body)).not.toContain('sam@example.com');
  });

  it('names the fields that need fixing', async () => {
    const r = await book(local('2027-01-04T10:00'), shop.staff[0], { customer: { name: ' ', email: 'nope' } });
    expect(r.status).toBe(400);
    expect(Object.keys(r.body.error.details.fields)).toEqual(['customer.name', 'customer.email']);
  });
});

describe('managing a booking', () => {
  it('moves it, frees the old time and updates the calendar entry', async () => {
    const { token } = (await book(local('2027-01-04T10:00'))).body;
    const moved = await t.call('POST', `/api/manage/${token}/reschedule`, { startsAt: local('2027-01-04T10:15') });
    expect(moved.body.startsAt).toBe(local('2027-01-04T10:15')); // overlapping its own old time is fine
    expect(await slotsOn('2027-01-04', `&staff=${shop.staff[0]}`)).toContain('09:00');

    const ics = await t.call('GET', `/api/manage/${token}/appointment.ics`);
    expect(ics.headers['content-type']).toContain('text/calendar');
    expect(ics.body).toContain('SEQUENCE:1');
    expect(ics.body).toContain('DTSTART:20270104T151500Z');
  });

  it('does not offer the current time as a new time', async () => {
    const { token } = (await book(local('2027-01-04T10:00'))).body;
    const r = await t.call('GET', `/api/manage/${token}/availability?from=2027-01-04&days=1&tz=${ZONE}`);
    expect(r.body.days['2027-01-04']).not.toContain(local('2027-01-04T10:00'));
    expect(r.body.days['2027-01-04']).toContain(local('2027-01-04T10:15'));
  });

  it('keeps the length it was booked with when the service changes later', async () => {
    const { token } = (await book(local('2027-01-04T10:00'))).body;
    await t.db.query('UPDATE services SET duration_min = 30');
    const moved = await t.call('POST', `/api/manage/${token}/reschedule`, { startsAt: local('2027-01-05T10:00') });
    await t.db.query('UPDATE services SET duration_min = 60');
    expect(Date.parse(moved.body.endsAt) - Date.parse(moved.body.startsAt)).toBe(3_600_000);
  });

  it('cancels once, frees the time and keeps the record', async () => {
    const { token } = (await book(local('2027-01-04T10:00'))).body;
    expect((await t.call('POST', `/api/manage/${token}/cancel`, {})).body.status).toBe('cancelled');
    expect((await t.call('POST', `/api/manage/${token}/cancel`, {})).body.error.code).toBe('not_active');
    expect((await book(local('2027-01-04T10:00'))).status).toBe(201);
    expect((await t.call('GET', `/api/manage/${token}/appointment.ics`)).body).toContain('STATUS:CANCELLED');
  });

  it('closes online changes 24 hours before', async () => {
    const { token } = (await book(local('2027-01-04T10:00'))).body;
    t.clock.now = Date.parse(local('2027-01-03T10:01'));
    expect((await t.call('GET', `/api/manage/${token}`)).body.canChange).toBe(false);
    const r = await t.call('POST', `/api/manage/${token}/cancel`, {});
    expect([r.status, r.body.error.code]).toEqual([403, 'too_late']);
  });

  it('answers a wrong link with a plain 404', async () => {
    const { token } = (await book(local('2027-01-04T10:00'))).body;
    expect((await t.call('GET', `/api/manage/${token.slice(0, -1)}x`)).status).toBe(404);
    expect((await t.call('GET', '/api/manage/nonsense')).status).toBe(404);
  });
});

describe('reminders', () => {
  it('goes out once, and again after a move', async () => {
    const { token } = (await book(local('2027-01-06T10:00'))).body;
    expect(await queueReminders(t.ctx)).toBe(0);
    t.clock.now = Date.parse(local('2027-01-05T09:59'));
    expect(await queueReminders(t.ctx)).toBe(0);
    t.clock.now = Date.parse(local('2027-01-05T10:00'));
    expect(await queueReminders(t.ctx)).toBe(1);
    expect(await queueReminders(t.ctx)).toBe(0);
    await t.call('POST', `/api/manage/${token}/reschedule`, { startsAt: local('2027-01-09T10:00') });
    t.clock.now = Date.parse(local('2027-01-08T12:00'));
    expect(await queueReminders(t.ctx)).toBe(1);
  });

  it('is skipped for a booking made inside the reminder window', async () => {
    await book(local('2027-01-01T14:00'));
    t.clock.now += 3_600_000;
    expect(await queueReminders(t.ctx)).toBe(0);
  });

  it('retries a message whose delivery failed', async () => {
    await book(local('2027-01-04T10:00'));
    await deliverPending(t.ctx);
    await t.db.query('UPDATE outbox SET delivered_at = NULL');
    const broken = { ...t.ctx, notifier: { send: () => Promise.reject(new Error('down')) } };
    expect(await deliverPending(broken)).toBe(0);
    expect(await deliverPending(t.ctx)).toBe(2);
    expect(await deliverPending(t.ctx)).toBe(0);
  });
});
