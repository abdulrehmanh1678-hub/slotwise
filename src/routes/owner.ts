import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { DateTime } from 'luxon';
import { z } from 'zod';
import type { Context } from '../context.js';
import { transaction } from '../db.js';
import { AppError, notFound, parse } from '../errors.js';
import { findAppointment, listAppointments } from '../services/appointments.js';
import { login, logout, ownerFor, SESSION_DAYS } from '../services/auth.js';
import { book, cancel, reschedule, setOutcome } from '../services/booking.js';
import { getBusiness, listServices, listStaff, saveService, saveStaff } from '../services/catalog.js';
import { dayView, overview } from '../services/dashboard.js';
import type { Message } from '../services/notifications.js';
import { addTimeOff, getWeek, listTimeOff, saveWeek } from '../services/schedule.js';
import { randomToken } from '../services/tokens.js';
import * as schemas from './schemas.js';

export const COOKIE = 'slotwise_session';

export function ownerRoutes(app: FastifyInstance, ctx: Context, onChange: () => void): void {
  const cookie = {
    path: '/',
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: ctx.config.publicUrl.startsWith('https:'),
  };
  const idOf = (request: FastifyRequest) => parse(z.object({ id: schemas.id }), request.params).id;
  const uuidOf = (request: FastifyRequest) => parse(z.object({ id: schemas.uuid }), request.params).id;
  const zone = async () => (await getBusiness(ctx.db)).timeZone;

  app.post(
    '/api/owner/login',
    { config: { rateLimit: { max: 10, timeWindow: '5 minutes' } } },
    async (request, reply) => {
      const { email, password } = parse(schemas.loginBody, request.body);
      const { token, owner } = await login(ctx, email, password);
      return reply
        .setCookie(COOKIE, token, { ...cookie, maxAge: SESSION_DAYS * 86_400 })
        .send({ email: owner.email });
    },
  );

  // Everything registered inside this scope needs a signed-in owner.
  app.register(async (owner) => {
    owner.addHook('onRequest', async (request) => {
      const found = await ownerFor(ctx, request.cookies[COOKIE]);
      if (!found) throw new AppError(401, 'signed_out', 'Please sign in.');
      request.ownerEmail = found.email;
    });

    owner.get('/api/owner/me', async (request) => ({ email: request.ownerEmail }));

    owner.post('/api/owner/logout', async (request, reply: FastifyReply) => {
      await logout(ctx, request.cookies[COOKIE]!);
      return reply.clearCookie(COOKIE, cookie).code(204).send();
    });

    owner.get('/api/owner/overview', () => overview(ctx));

    owner.get('/api/owner/day', async (request) => {
      const q = parse(z.object({ date: schemas.isoDate.optional() }), request.query);
      const today = DateTime.fromMillis(ctx.now(), { zone: await zone() }).toISODate()!;
      return { today, ...(await dayView(ctx, q.date ?? today)) };
    });

    owner.get('/api/owner/appointments', async (request) => {
      const q = parse(
        z.object({
          show: z.enum(['upcoming', 'past', 'cancelled']).default('upcoming'),
          search: z.string().trim().max(100).default(''),
        }),
        request.query,
      );
      const where = {
        upcoming: `a.status = 'confirmed' AND a.ends_at > $1`,
        past: `a.status <> 'cancelled' AND a.ends_at <= $1`,
        cancelled: `a.status = 'cancelled' AND $1::timestamptz IS NOT NULL`,
      }[q.show];
      return listAppointments(ctx.db, {
        where: `${where} AND ($2 = '' OR strpos(lower(concat_ws(' ', a.customer_name, a.customer_email, a.service_name)), lower($2)) > 0)`,
        params: [new Date(ctx.now()), q.search],
        order: q.show === 'upcoming' ? 'a.starts_at, a.id' : 'a.starts_at DESC, a.id',
        limit: 200,
      });
    });

    owner.get('/api/owner/appointments/:id', async (request) => {
      const id = uuidOf(request);
      const appointment = await findAppointment(ctx.db, id);
      if (!appointment) throw notFound('That appointment');
      const { rows: events } = await ctx.db.query(
        'SELECT at, actor, kind, detail FROM appointment_events WHERE appointment_id = $1 ORDER BY id',
        [id],
      );
      return { ...appointment, events };
    });

    owner.post('/api/owner/appointments', async (request, reply) => {
      const body = parse(schemas.bookingBody, request.body);
      const { appointment, replayed } = await book(ctx, body, 'owner');
      onChange();
      return reply.code(replayed ? 200 : 201).send(appointment);
    });

    owner.post('/api/owner/appointments/:id/reschedule', async (request) => {
      const to = parse(schemas.ownerRescheduleBody, request.body);
      const moved = await reschedule(ctx, uuidOf(request), to, 'owner');
      onChange();
      return moved;
    });

    owner.post('/api/owner/appointments/:id/cancel', async (request) => {
      const cancelled = await cancel(ctx, uuidOf(request), 'owner');
      onChange();
      return cancelled;
    });

    owner.post('/api/owner/appointments/:id/outcome', async (request) =>
      setOutcome(ctx, uuidOf(request), parse(schemas.outcomeBody, request.body).status),
    );

    owner.get('/api/owner/services', () => listServices(ctx.db));
    owner.post('/api/owner/services', async (request, reply) => {
      const body = parse(schemas.serviceBody, request.body);
      return reply.code(201).send(await transaction(ctx.db, (tx) => saveService(tx, null, body)));
    });
    owner.put('/api/owner/services/:id', async (request) => {
      const body = parse(schemas.serviceBody, request.body);
      return transaction(ctx.db, (tx) => saveService(tx, idOf(request), body));
    });

    owner.get('/api/owner/staff', async () => {
      const staff = await listStaff(ctx.db);
      const weeks = await getWeek(ctx.db, staff.map((s) => s.id));
      return staff.map((s) => ({ ...s, week: weeks.get(s.id) }));
    });
    owner.post('/api/owner/staff', async (request, reply) =>
      reply.code(201).send({ ...(await saveStaff(ctx.db, null, parse(schemas.staffBody, request.body))), week: [] }),
    );
    owner.put('/api/owner/staff/:id', async (request) =>
      saveStaff(ctx.db, idOf(request), parse(schemas.staffBody, request.body)),
    );
    owner.put('/api/owner/staff/:id/week', async (request) => {
      const id = idOf(request);
      const week = parse(schemas.weekBody, request.body);
      await transaction(ctx.db, (tx) => saveWeek(tx, id, week));
      return (await getWeek(ctx.db, [id])).get(id);
    });

    owner.get('/api/owner/time-off', async () =>
      listTimeOff(ctx.db, DateTime.fromMillis(ctx.now(), { zone: await zone() }).toFormat("yyyy-MM-dd'T'HH:mm")),
    );
    owner.post('/api/owner/time-off', async (request, reply) => {
      const body = parse(schemas.timeOffBody, request.body);
      const timeZone = await zone();
      const { id, conflicts } = await transaction(ctx.db, (tx) => addTimeOff(tx, timeZone, body));
      const affected = conflicts.length
        ? await listAppointments(ctx.db, { where: 'a.id = ANY($1::uuid[])', params: [conflicts] })
        : [];
      return reply.code(201).send({ id, conflicts: affected });
    });
    owner.delete('/api/owner/time-off/:id', async (request, reply) => {
      const { rowCount } = await ctx.db.query('DELETE FROM time_off WHERE id = $1', [idOf(request)]);
      if (!rowCount) throw notFound('That time off');
      return reply.code(204).send();
    });

    const settings = async () => {
      const { calendarFeedToken, ...business } = await getBusiness(ctx.db);
      return { ...business, calendarUrl: `${ctx.config.publicUrl}/calendar/${calendarFeedToken}.ics` };
    };
    owner.get('/api/owner/settings', settings);
    owner.put('/api/owner/settings', async (request) => {
      const b = parse(schemas.businessBody, request.body);
      await ctx.db.query(
        `UPDATE business SET name=$1, tagline=$2, address=$3, time_zone=$4, currency=$5, accent=$6, slot_step_min=$7,
                min_notice_min=$8, max_advance_days=$9, change_cutoff_min=$10, reminder_lead_min=$11`,
        [
          b.name, b.tagline, b.address, b.timeZone, b.currency, b.accent, b.slotStepMin,
          b.minNoticeMin, b.maxAdvanceDays, b.changeCutoffMin, b.reminderLeadMin,
        ],
      );
      return settings();
    });
    owner.post('/api/owner/settings/calendar-link', async () => {
      await ctx.db.query('UPDATE business SET calendar_feed_token = $1', [randomToken()]);
      return settings();
    });

    owner.get('/api/owner/messages', async () => {
      const { rows } = await ctx.db.query<Message & { createdAt: Date }>(
        `SELECT id, kind, recipient, subject, body, created_at AS "createdAt"
         FROM outbox ORDER BY id DESC LIMIT 100`,
      );
      return rows;
    });
  });
}
