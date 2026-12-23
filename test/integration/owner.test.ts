import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEMO_LOGIN, seedDemo } from '../../src/cli/demo.js';
import { migrate } from '../../src/db.js';
import { bookingFor, local, NOW, OWNER, setUpShop, startTestApp, type TestApp, ZONE } from './harness.js';

let t: TestApp;
let shop: Awaited<ReturnType<typeof setUpShop>>;
let cookie: string;

beforeAll(async () => {
  t = await startTestApp();
  shop = await setUpShop(t);
  cookie = await t.signIn();
});
afterAll(() => t.stop());
beforeEach(async () => {
  t.clock.now = NOW;
  await t.db.query('TRUNCATE appointments, time_off CASCADE');
});

const owner = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) =>
  t.call(method, `/api/owner${path}`, body, cookie);
const bookAs = async (startsAt: string, staff = shop.staff[0]) =>
  (await owner('POST', '/appointments', bookingFor(shop.service.id, staff, startsAt))).body;

describe('signing in', () => {
  it('protects every owner address', async () => {
    for (const path of ['/me', '/overview', '/day', '/appointments', '/services', '/staff', '/time-off', '/settings', '/messages']) {
      expect((await t.call('GET', `/api/owner${path}`)).status, path).toBe(401);
    }
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrong = await t.call('POST', '/api/owner/login', { ...OWNER, password: 'nope' });
    const unknown = await t.call('POST', '/api/owner/login', { ...OWNER, email: 'who@example.com' });
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
  });

  it('sets a locked-down cookie, which stops working after signing out or expiring', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/api/owner/login', payload: OWNER });
    expect(r.cookies[0]).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/' });
    const mine = `${r.cookies[0]!.name}=${r.cookies[0]!.value}`;
    expect((await t.call('GET', '/api/owner/me', undefined, mine)).body).toEqual({ email: OWNER.email });
    t.clock.now += 15 * 86_400_000;
    expect((await t.call('GET', '/api/owner/me', undefined, mine)).status).toBe(401);
    t.clock.now = NOW;
    expect((await t.call('POST', '/api/owner/logout', {}, mine)).status).toBe(204);
    expect((await t.call('GET', '/api/owner/me', undefined, mine)).status).toBe(401);
  });

  it('refuses requests that come from another site', async () => {
    const send = (headers: Record<string, string>) =>
      t.app.inject({ method: 'POST', url: '/api/owner/settings/calendar-link', payload: {}, headers: { cookie, ...headers } });
    expect((await send({ origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await send({ origin: 'null' })).statusCode).toBe(403);
    expect((await send({ origin: 'http://localhost:3000' })).statusCode).toBe(200);
    const form = await t.app.inject({
      method: 'POST', url: '/api/owner/login', payload: 'x', headers: { 'content-type': 'text/plain' },
    });
    expect(form.statusCode).toBe(415);
  });
});

describe('appointments', () => {
  it('lets the owner book outside opening hours but not over another booking', async () => {
    const evening = await owner('POST', '/appointments', bookingFor(shop.service.id, shop.staff[0], local('2027-01-04T19:00')));
    expect(evening.status).toBe(201);
    const clash = await owner('POST', '/appointments', bookingFor(shop.service.id, shop.staff[0], local('2027-01-04T19:30')));
    expect(clash.body.error.code).toBe('slot_taken');
  });

  it('moves a booking to another person and records the history', async () => {
    const { id } = await bookAs(local('2027-01-04T10:00'));
    const moved = await owner('POST', `/appointments/${id}/reschedule`, {
      startsAt: local('2027-01-04T10:00'), staffId: shop.staff[1],
    });
    expect(moved.body.staffName).toBe('Ben');
    const full = await owner('GET', `/appointments/${id}`);
    expect(full.body.events.map((e: { kind: string }) => e.kind)).toEqual(['booked', 'rescheduled']);
  });

  it('records outcomes only once the visit has started', async () => {
    const { id } = await bookAs(local('2027-01-04T10:00'));
    expect((await owner('POST', `/appointments/${id}/outcome`, { status: 'no_show' })).body.error.code).toBe('not_started');
    t.clock.now = Date.parse(local('2027-01-04T10:30'));
    expect((await owner('POST', `/appointments/${id}/outcome`, { status: 'no_show' })).body.status).toBe('no_show');
    expect((await owner('POST', `/appointments/${id}/outcome`, { status: 'confirmed' })).body.status).toBe('confirmed');
    await owner('POST', `/appointments/${id}/cancel`, {});
    expect((await owner('POST', `/appointments/${id}/outcome`, { status: 'completed' })).body.error.code).toBe('not_active');
  });

  it('lists and searches by state', async () => {
    const { id } = await bookAs(local('2027-01-04T10:00'));
    await bookAs(local('2027-01-05T10:00'));
    await owner('POST', `/appointments/${id}/cancel`, {});
    expect((await owner('GET', '/appointments')).body).toHaveLength(1);
    expect((await owner('GET', '/appointments?show=cancelled')).body).toHaveLength(1);
    expect((await owner('GET', '/appointments?show=past')).body).toHaveLength(0);
    expect((await owner('GET', '/appointments?search=SAM')).body).toHaveLength(1);
    expect((await owner('GET', '/appointments?search=%25')).body).toHaveLength(0);
  });

  it('answers 404 for an appointment that does not exist', async () => {
    const path = '/appointments/3f0c5a52-6a0e-4c55-9d3a-0e1f6f6f3b11';
    expect((await owner('GET', path)).status).toBe(404);
    expect((await owner('POST', `${path}/cancel`, {})).status).toBe(404);
    expect((await owner('POST', `${path}/reschedule`, { startsAt: local('2027-01-04T10:00') })).status).toBe(404);
    expect((await owner('GET', '/appointments/not-an-id')).status).toBe(400);
  });
});

describe('schedule', () => {
  it('replaces weekly hours and checks breaks', async () => {
    const path = `/staff/${shop.staff[2]}/week`;
    const saved = await owner('PUT', path, [{ weekday: 1, start: 600, end: 720, breaks: [] }]);
    expect(saved.body).toEqual([{ weekday: 1, start: 600, end: 720, breaks: [] }]);
    const outside = await owner('PUT', path, [{ weekday: 1, start: 600, end: 720, breaks: [{ start: 700, end: 730 }] }]);
    expect(outside.status).toBe(400);
    expect((await owner('PUT', path, [{ weekday: 1, start: 720, end: 600 }])).status).toBe(400);
    expect((await owner('PUT', '/staff/9999/week', [])).status).toBe(404);
  });

  it('closes the whole shop and lists the bookings that are in the way', async () => {
    const { id } = await bookAs(local('2027-01-04T10:00'));
    const off = await owner('POST', '/time-off', {
      staffId: null, startsLocal: '2027-01-04T00:00', endsLocal: '2027-01-05T00:00', reason: 'Closed',
    });
    expect(off.body.conflicts.map((c: { id: string }) => c.id)).toEqual([id]);
    const slots = () => t.call('GET', `/api/availability?service=${shop.service.id}&from=2027-01-04&days=1&tz=${ZONE}`);
    expect((await slots()).body.days).toEqual({});
    expect((await owner('GET', '/time-off')).body).toHaveLength(1);
    expect((await owner('DELETE', `/time-off/${off.body.id}`)).status).toBe(204);
    expect((await owner('DELETE', `/time-off/${off.body.id}`)).status).toBe(404);
    expect(Object.keys((await slots()).body.days)).toEqual(['2027-01-04']);
  });

  it('shows a day as columns with open time and appointments', async () => {
    await bookAs(local('2027-01-05T10:00'));
    const day = (await owner('GET', '/day?date=2027-01-05')).body;
    expect(day.today).toBe('2027-01-01');
    expect(day.staff[0].open).toEqual([
      { start: local('2027-01-05T09:00'), end: local('2027-01-05T12:00') },
      { start: local('2027-01-05T13:00'), end: local('2027-01-05T17:00') },
    ].map((o) => ({ start: new Date(o.start).toISOString(), end: new Date(o.end).toISOString() })));
    expect(day.staff[0].appointments).toHaveLength(1);
  });
});

describe('services, staff and settings', () => {
  it('adds and edits a service, and hides an inactive one from customers', async () => {
    const input = { name: 'Color', durationMin: 90, priceCents: 9000, staffIds: [shop.staff[0]] };
    const added = await owner('POST', '/services', input);
    expect(added.status).toBe(201);
    const names = async () => (await t.call('GET', '/api/business')).body.services.map((s: { name: string }) => s.name);
    expect(await names()).toContain('Color');
    await owner('PUT', `/services/${added.body.id}`, { ...input, active: false });
    expect(await names()).not.toContain('Color');
    const booking = await t.call('POST', '/api/bookings', bookingFor(added.body.id, null, local('2027-01-04T10:00')));
    expect(booking.status).toBe(404);
  });

  it('refuses to book someone who does not offer the service', async () => {
    const { body } = await owner('POST', '/services', { name: 'Solo', durationMin: 30, staffIds: [shop.staff[0]] });
    const r = await t.call('POST', '/api/bookings', bookingFor(body.id, shop.staff[1], local('2027-01-04T10:00')));
    expect(r.body.error.code).toBe('staff_mismatch');
  });

  it('adds a team member, and an inactive one disappears from the booking page', async () => {
    const { body } = await owner('POST', '/staff', { name: 'Dee' });
    await owner('PUT', `/staff/${body.id}`, { name: 'Dee', active: false });
    const staff = (await t.call('GET', '/api/business')).body.staff;
    expect(staff.map((s: { name: string }) => s.name)).toEqual(['Ann', 'Ben', 'Cat']);
  });

  it('saves settings and never shows the calendar secret on the public page', async () => {
    const { calendarUrl, ...current } = (await owner('GET', '/settings')).body;
    const saved = await owner('PUT', '/settings', { ...current, name: 'New Name', slotStepMin: 30 });
    expect(saved.body).toMatchObject({ name: 'New Name', slotStepMin: 30, calendarUrl });
    expect(JSON.stringify((await t.call('GET', '/api/business')).body)).not.toContain('calendar');
    expect((await owner('PUT', '/settings', { ...current, timeZone: 'Nope' })).status).toBe(400);
    await owner('PUT', '/settings', current);
  });

  it('serves the calendar feed at a secret address that can be replaced', async () => {
    await bookAs(local('2027-01-04T10:00'));
    const path = async () => new URL((await owner('GET', '/settings')).body.calendarUrl).pathname;
    const before = await path();
    expect((await t.call('GET', before)).body).toContain('SUMMARY:Sam Example: Haircut');
    await owner('POST', '/settings/calendar-link', {});
    expect((await t.call('GET', before)).status).toBe(404);
    expect((await t.call('GET', await path())).status).toBe(200);
  });
});

describe('the server', () => {
  it('reports health, applies migrations once and answers unknown addresses', async () => {
    expect((await t.call('GET', '/healthz')).body).toEqual({ ok: true });
    expect(await migrate(t.db)).toEqual([]);
    expect((await t.call('GET', '/api/nope')).status).toBe(404);
  });

  it('limits how fast bookings can be made from one address', async () => {
    const limited = await startTestApp({ rateLimit: true });
    try {
      const statuses = [];
      for (let i = 0; i < 12; i++) statuses.push((await limited.call('POST', '/api/bookings', {})).status);
      expect(statuses.filter((s) => s === 400)).toHaveLength(10);
      expect(statuses.slice(-2)).toEqual([429, 429]);
    } finally {
      await limited.stop();
    }
  });
});

describe('demo data', () => {
  it('fills an empty database once, with a working dashboard', async () => {
    const demo = await startTestApp();
    try {
      expect(await seedDemo(demo.ctx)).toBe(true);
      expect(await seedDemo(demo.ctx)).toBe(false);
      const login = await demo.app.inject({ method: 'POST', url: '/api/owner/login', payload: DEMO_LOGIN });
      const session = `${login.cookies[0]!.name}=${login.cookies[0]!.value}`;
      const { body } = await demo.call('GET', '/api/owner/overview', undefined, session);
      expect(body.week.bookings).toBeGreaterThan(5);
      expect(body.week.bookedShare).toBeGreaterThan(0);
      expect(body.noShows.total).toBeGreaterThan(20);
      expect(body.upcoming).toHaveLength(6);
      const { rows } = await demo.db.query(`SELECT customer_email FROM appointments WHERE customer_email NOT LIKE '%@example.com'`);
      expect(rows).toEqual([]);
    } finally {
      await demo.stop();
    }
  });
});
