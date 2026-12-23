import type { FastifyInstance } from 'fastify';
import { DateTime } from 'luxon';
import { z } from 'zod';
import type { Context } from '../context.js';
import { groupByDate } from '../core/slots.js';
import { notFound, parse } from '../errors.js';
import { type Appointment, findAppointment, listAppointments } from '../services/appointments.js';
import { availability, book, canChange, cancel, reschedule, rescheduleOptions } from '../services/booking.js';
import { type Business, getBusiness, listServices, listStaff } from '../services/catalog.js';
import { manageToken, readManageToken, safeEqual } from '../services/tokens.js';
import { customerCalendar, ownerCalendar, sendCalendar } from './calendar.js';
import * as schemas from './schemas.js';

/** `days` calendar days from local midnight in the reader's own zone. */
const localWindow = (from: string, days: number, tz: string) => {
  const start = DateTime.fromISO(from, { zone: tz }).startOf('day');
  return { start: start.toMillis(), end: start.plus({ days }).toMillis() };
};

const asDays = (slots: readonly number[], tz: string) => ({
  timeZone: tz,
  days: Object.fromEntries(
    [...groupByDate(slots, tz)].map(([date, list]) => [date, list.map((s) => new Date(s).toISOString())]),
  ),
});

export const publicBusiness = (b: Business) => ({
  name: b.name,
  tagline: b.tagline,
  address: b.address,
  timeZone: b.timeZone,
  currency: b.currency,
  accent: b.accent,
  maxAdvanceDays: b.maxAdvanceDays,
  changeCutoffMin: b.changeCutoffMin,
});

export function publicRoutes(app: FastifyInstance, ctx: Context, onChange: () => void): void {
  const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });
  const manageUrl = (id: string) => `${ctx.config.publicUrl}/manage/${manageToken(ctx.config.secret, id)}`;

  const forCustomer = (a: Appointment, business: Business) => ({
    token: manageToken(ctx.config.secret, a.id),
    serviceName: a.serviceName,
    staffName: a.staffName,
    priceCents: a.priceCents,
    customerName: a.customerName,
    customerEmail: a.customerEmail,
    startsAt: a.startsAt,
    endsAt: a.endsAt,
    timeZone: a.customerZone,
    status: a.status,
    canChange: canChange(a, business, ctx.now()),
  });

  const byToken = async (params: unknown): Promise<Appointment> => {
    const { token } = params as { token: string };
    const id = readManageToken(ctx.config.secret, token);
    const appointment = id && (await findAppointment(ctx.db, id));
    if (!appointment) throw notFound('That booking');
    return appointment;
  };

  app.get('/api/business', async () => {
    const [business, services, staff] = await Promise.all([
      getBusiness(ctx.db),
      listServices(ctx.db, { activeOnly: true }),
      listStaff(ctx.db, { activeOnly: true }),
    ]);
    return {
      business: publicBusiness(business),
      services: services
        .filter((s) => s.staffIds.length > 0)
        .map(({ id, name, description, durationMin, priceCents, staffIds }) => ({
          id, name, description, durationMin, priceCents, staffIds,
        })),
      staff: staff.map(({ id, name, title }) => ({ id, name, title })),
    };
  });

  app.get('/api/availability', limit(120), async (request) => {
    const q = parse(schemas.availabilityQuery, request.query);
    const slots = await availability(ctx, {
      serviceId: q.service,
      staffId: q.staff,
      window: localWindow(q.from, q.days, q.tz),
    });
    return asDays(slots, q.tz);
  });

  app.post('/api/bookings', limit(10), async (request, reply) => {
    const body = parse(schemas.bookingBody, request.body);
    const { appointment, replayed } = await book(ctx, body, 'customer');
    if (!replayed) onChange();
    return reply.code(replayed ? 200 : 201).send(forCustomer(appointment, await getBusiness(ctx.db)));
  });

  app.get('/api/manage/:token', async (request) =>
    forCustomer(await byToken(request.params), await getBusiness(ctx.db)),
  );

  app.get('/api/manage/:token/availability', limit(120), async (request) => {
    const appointment = await byToken(request.params);
    const q = parse(schemas.rangeQuery, request.query);
    return asDays(await rescheduleOptions(ctx, appointment, localWindow(q.from, q.days, q.tz)), q.tz);
  });

  app.post('/api/manage/:token/reschedule', limit(10), async (request) => {
    const appointment = await byToken(request.params);
    const { startsAt } = parse(schemas.rescheduleBody, request.body);
    const moved = await reschedule(ctx, appointment.id, { startsAt }, 'customer');
    onChange();
    return forCustomer(moved, await getBusiness(ctx.db));
  });

  app.post('/api/manage/:token/cancel', limit(10), async (request) => {
    const appointment = await byToken(request.params);
    const cancelled = await cancel(ctx, appointment.id, 'customer');
    onChange();
    return forCustomer(cancelled, await getBusiness(ctx.db));
  });

  app.get('/api/manage/:token/appointment.ics', async (request, reply) => {
    const appointment = await byToken(request.params);
    const business = await getBusiness(ctx.db);
    return sendCalendar(reply, 'appointment.ics', customerCalendar(appointment, business, manageUrl(appointment.id)));
  });

  // The owner's subscription feed. Calendar apps cannot sign in, so the address itself is the secret.
  app.get('/calendar/:file', async (request, reply) => {
    const { file } = parse(z.object({ file: z.string().max(200) }), request.params);
    const business = await getBusiness(ctx.db);
    if (!safeEqual(file, `${business.calendarFeedToken}.ics`)) throw notFound('That calendar');
    const appointments = await listAppointments(ctx.db, {
      where: 'a.starts_at > $1',
      params: [new Date(ctx.now() - 30 * 86_400_000)],
      limit: 5000,
    });
    return sendCalendar(reply, 'bookings.ics', ownerCalendar(appointments, business));
  });
}
