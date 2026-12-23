import { DateTime } from 'luxon';
import type { Context } from '../context.js';
import { type Db, pgCode, pgConstraint, transaction } from '../db.js';
import type { Interval } from '../core/intervals.js';
import { findSlots, MINUTE } from '../core/slots.js';
import { AppError, notFound, slotTaken } from '../errors.js';
import { type Appointment, findAppointment, type Status } from './appointments.js';
import { type Business, getBusiness, getService } from './catalog.js';
import { queueMessages } from './notifications.js';
import { loadBusy, loadSchedules, lockStaff } from './schedule.js';

export type Actor = 'customer' | 'owner';

interface Shape {
  durationMin: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
}

/** Neighbouring bookings can reach into the window by at most this much (longest service plus buffers). */
const REACH = 1440 * MINUTE;

/** The earliest and latest start a customer may pick right now. */
export function bookingHorizon(business: Business, now: number): Interval {
  const lastDay = DateTime.fromMillis(now, { zone: business.timeZone })
    .startOf('day')
    .plus({ days: business.maxAdvanceDays + 1 });
  return { start: now + business.minNoticeMin * MINUTE, end: lastDay.toMillis() };
}

async function slotsByStaff(
  db: Db,
  business: Business,
  shape: Shape,
  staffIds: readonly number[],
  window: Interval,
  exceptAppointment: string | null,
): Promise<Map<number, number[]>> {
  const out = new Map<number, number[]>();
  if (staffIds.length === 0 || window.start >= window.end) return out;
  const schedules = await loadSchedules(db, business.timeZone, staffIds);
  const reach = { start: window.start - REACH, end: window.end + REACH };
  const busy = await loadBusy(db, staffIds, reach, exceptAppointment);
  for (const id of staffIds) {
    out.set(
      id,
      findSlots({
        ...shape,
        schedule: schedules.get(id)!,
        busy: busy.get(id)!,
        stepMin: business.slotStepMin,
        window,
      }),
    );
  }
  return out;
}

export interface AvailabilityQuery {
  serviceId: number;
  /** null means anyone who offers the service. */
  staffId: number | null;
  window: Interval;
}

/** Start times a customer can book, merged across staff when they have no preference. */
export async function availability(ctx: Context, query: AvailabilityQuery): Promise<number[]> {
  const business = await getBusiness(ctx.db);
  const service = await getService(ctx.db, query.serviceId);
  if (!service.active) throw notFound('That service');
  if (query.staffId !== null && !service.staffIds.includes(query.staffId)) {
    throw new AppError(400, 'staff_mismatch', 'That person does not offer this service.');
  }
  const staffIds = query.staffId === null ? service.staffIds : [query.staffId];
  const horizon = bookingHorizon(business, ctx.now());
  const window = clamp(query.window, horizon);
  const slots = await slotsByStaff(ctx.db, business, service, staffIds, window, null);
  return [...new Set([...slots.values()].flat())].sort((a, b) => a - b);
}

const clamp = (a: Interval, b: Interval): Interval => ({
  start: Math.max(a.start, b.start),
  end: Math.min(a.end, b.end),
});

/** An appointment keeps the length and buffers it was booked with, even if the service has changed since. */
const shapeOf = (a: Appointment): Shape => ({
  durationMin: (a.endsAt.getTime() - a.startsAt.getTime()) / MINUTE,
  bufferBeforeMin: (a.startsAt.getTime() - a.blockedFrom.getTime()) / MINUTE,
  bufferAfterMin: (a.blockedTo.getTime() - a.endsAt.getTime()) / MINUTE,
});

/** Times an existing appointment could move to with the same person. Its own slot does not count as taken. */
export async function rescheduleOptions(ctx: Context, appointment: Appointment, window: Interval): Promise<number[]> {
  const business = await getBusiness(ctx.db);
  const range = clamp(window, bookingHorizon(business, ctx.now()));
  const slots = await slotsByStaff(
    ctx.db, business, shapeOf(appointment), [appointment.staffId], range, appointment.id,
  );
  return (slots.get(appointment.staffId) ?? []).filter((s) => s !== appointment.startsAt.getTime());
}

export interface BookingRequest {
  idempotencyKey: string;
  serviceId: number;
  staffId: number | null;
  startsAt: number;
  customer: { name: string; email: string; phone: string; notes: string };
  timeZone: string;
}

export interface BookingResult {
  appointment: Appointment;
  /** True when this key was already used and the original booking is returned. */
  replayed: boolean;
}

/** Turns the database's refusal of an overlapping row into the ordinary "taken" answer. */
function rethrow(error: unknown): never {
  if (pgCode(error) === '23P01' && pgConstraint(error) === 'no_double_booking') throw slotTaken();
  throw error;
}

/**
 * Checks that `start` is open for this person, assuming their row is locked.
 * Customers can only take times the booking page would offer. The owner can
 * book outside opening hours, but never on top of another appointment.
 */
async function assertOpen(
  tx: Db,
  ctx: Context,
  args: { business: Business; shape: Shape; staffId: number; start: number; actor: Actor; except: string | null },
): Promise<void> {
  const { business, shape, staffId, start, actor, except } = args;
  if (actor === 'owner') {
    const blocked = blockedRange(start, shape);
    const busy = await loadBusy(tx, [staffId], blocked, except);
    if (busy.get(staffId)!.length > 0) throw slotTaken();
    return;
  }
  const horizon = bookingHorizon(business, ctx.now());
  if (start < horizon.start) throw new AppError(409, 'too_soon', 'That time is too soon to book online.');
  if (start >= horizon.end) throw new AppError(409, 'too_far', 'That date is not open for booking yet.');
  const slots = await slotsByStaff(tx, business, shape, [staffId], { start, end: start + 1 }, except);
  if (!slots.get(staffId)!.includes(start)) throw slotTaken();
}

const blockedRange = (start: number, shape: Shape): Interval => ({
  start: start - shape.bufferBeforeMin * MINUTE,
  end: start + (shape.durationMin + shape.bufferAfterMin) * MINUTE,
});

const recordEvent = (tx: Db, ctx: Context, id: string, actor: Actor, kind: string, detail = '') =>
  tx.query('INSERT INTO appointment_events (appointment_id, at, actor, kind, detail) VALUES ($1,$2,$3,$4,$5)', [
    id, new Date(ctx.now()), actor, kind, detail,
  ]);

async function findByKey(db: Db, request: BookingRequest): Promise<Appointment | undefined> {
  const { rows } = await db.query<{ id: string }>('SELECT id FROM appointments WHERE idempotency_key = $1', [
    request.idempotencyKey,
  ]);
  if (!rows[0]) return undefined;
  const found = (await findAppointment(db, rows[0].id))!;
  if (found.customerEmail !== request.customer.email || found.serviceId !== request.serviceId) {
    throw new AppError(422, 'key_reused', 'This request key was already used for a different booking.');
  }
  return found;
}

/** For "anyone": the person with the least booked that day goes first, to spread the work. */
async function rankStaff(db: Db, staffIds: readonly number[], start: number, zone: string): Promise<number[]> {
  const day = DateTime.fromMillis(start, { zone }).startOf('day');
  const { rows } = await db.query<{ id: number }>(
    `SELECT s.id FROM staff s
     LEFT JOIN appointments a ON a.staff_id = s.id AND a.status <> 'cancelled'
                              AND a.starts_at >= $2 AND a.starts_at < $3
     WHERE s.id = ANY($1::int[])
     GROUP BY s.id ORDER BY coalesce(sum(a.ends_at - a.starts_at), '0'), s.position, s.id`,
    [staffIds, day.toJSDate(), day.plus({ days: 1 }).toJSDate()],
  );
  return rows.map((r) => r.id);
}

/**
 * Books an appointment.
 *
 * Two layers stop double bookings. The row lock on the staff member makes
 * competing requests take turns, so the loser gets a clean "taken" answer.
 * Underneath, the no_double_booking constraint makes an overlap impossible to
 * store, whatever code (or person with a SQL prompt) tries it.
 */
export async function book(ctx: Context, request: BookingRequest, actor: Actor): Promise<BookingResult> {
  const service = await getService(ctx.db, request.serviceId);
  if (!service.active) throw notFound('That service');
  if (request.staffId !== null && !service.staffIds.includes(request.staffId)) {
    throw new AppError(400, 'staff_mismatch', 'That person does not offer this service.');
  }
  const business = await getBusiness(ctx.db);
  const candidates =
    request.staffId !== null
      ? [request.staffId]
      : await rankStaff(ctx.db, service.staffIds, request.startsAt, business.timeZone);

  for (const staffId of candidates) {
    try {
      return await transaction(ctx.db, async (tx) => {
        await lockStaff(tx, [staffId]);
        // Looked up after the lock, so a double click waits for the first click and then finds it.
        const existing = await findByKey(tx, request);
        if (existing) return { appointment: existing, replayed: true };

        await assertOpen(tx, ctx, { business, shape: service, staffId, start: request.startsAt, actor, except: null });
        const blocked = blockedRange(request.startsAt, service);
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO appointments
             (idempotency_key, staff_id, service_id, service_name, price_cents, customer_name, customer_email,
              customer_phone, customer_zone, notes, starts_at, ends_at, blocked, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, tstzrange($13,$14), $15, $15) RETURNING id`,
          [
            request.idempotencyKey, staffId, service.id, service.name, service.priceCents,
            request.customer.name, request.customer.email, request.customer.phone, request.timeZone,
            request.customer.notes, new Date(request.startsAt),
            new Date(request.startsAt + service.durationMin * MINUTE),
            new Date(blocked.start), new Date(blocked.end), new Date(ctx.now()),
          ],
        );
        const appointment = (await findAppointment(tx, rows[0]!.id))!;
        await recordEvent(tx, ctx, appointment.id, actor, 'booked');
        await queueMessages(tx, ctx, 'booked', appointment, { tellOwner: actor === 'customer' });
        return { appointment, replayed: false };
      }).catch(rethrow);
    } catch (error) {
      if (pgCode(error) === '23505') {
        // The same key was committed against another staff member a moment ago.
        const existing = await findByKey(ctx.db, request);
        if (existing) return { appointment: existing, replayed: true };
      }
      if (error instanceof AppError && error.code === 'slot_taken') continue; // try the next person
      throw error;
    }
  }
  throw slotTaken();
}

/** Loads and locks an appointment that is about to change. */
async function lockAppointment(tx: Db, id: string): Promise<Appointment> {
  await tx.query('SELECT 1 FROM appointments WHERE id = $1 FOR UPDATE', [id]);
  const appointment = await findAppointment(tx, id);
  if (!appointment) throw notFound('That appointment');
  return appointment;
}

/** Whether the customer may still change this booking online. */
export const canChange = (a: Appointment, business: Business, now: number): boolean =>
  a.status === 'confirmed' && now <= a.startsAt.getTime() - business.changeCutoffMin * MINUTE;

function assertChangeable(a: Appointment, business: Business, actor: Actor, now: number): void {
  if (a.status !== 'confirmed') {
    throw new AppError(409, 'not_active', `This appointment is already ${a.status.replace('_', ' ')}.`);
  }
  if (actor === 'customer' && !canChange(a, business, now)) {
    throw new AppError(403, 'too_late', 'It is too close to the appointment to change it online. Please get in touch.');
  }
}

export async function reschedule(
  ctx: Context,
  id: string,
  to: { startsAt: number; staffId?: number },
  actor: Actor,
): Promise<Appointment> {
  const business = await getBusiness(ctx.db);
  return transaction(ctx.db, async (tx) => {
    const current = await findAppointment(tx, id);
    if (!current) throw notFound('That appointment');
    const staffId = to.staffId ?? current.staffId;
    // Same order as booking: staff first, then the appointment.
    if ((await lockStaff(tx, [staffId])).length === 0) throw notFound('That team member');
    const appointment = await lockAppointment(tx, id);
    assertChangeable(appointment, business, actor, ctx.now());

    const shape = shapeOf(appointment);
    await assertOpen(tx, ctx, { business, shape, staffId, start: to.startsAt, actor, except: id });
    const blocked = blockedRange(to.startsAt, shape);
    await tx.query(
      `UPDATE appointments SET staff_id = $2, starts_at = $3, ends_at = $4, blocked = tstzrange($5, $6),
              sequence = sequence + 1, updated_at = $7 WHERE id = $1`,
      [
        id, staffId, new Date(to.startsAt), new Date(to.startsAt + shape.durationMin * MINUTE),
        new Date(blocked.start), new Date(blocked.end), new Date(ctx.now()),
      ],
    );
    const moved = (await findAppointment(tx, id))!;
    await recordEvent(tx, ctx, id, actor, 'rescheduled', `from ${appointment.startsAt.toISOString()}`);
    await queueMessages(tx, ctx, 'rescheduled', moved, { tellOwner: actor === 'customer' });
    return moved;
  }).catch(rethrow);
}

export async function cancel(ctx: Context, id: string, actor: Actor): Promise<Appointment> {
  const business = await getBusiness(ctx.db);
  return transaction(ctx.db, async (tx) => {
    const appointment = await lockAppointment(tx, id);
    assertChangeable(appointment, business, actor, ctx.now());
    await tx.query(
      `UPDATE appointments SET status = 'cancelled', sequence = sequence + 1, updated_at = $2 WHERE id = $1`,
      [id, new Date(ctx.now())],
    );
    const cancelled = (await findAppointment(tx, id))!;
    await recordEvent(tx, ctx, id, actor, 'cancelled');
    await queueMessages(tx, ctx, 'cancelled', cancelled, { tellOwner: actor === 'customer' });
    return cancelled;
  });
}

/** Marks how a visit went, or undoes that. A cancelled appointment stays cancelled: its time may be resold. */
export async function setOutcome(ctx: Context, id: string, status: Exclude<Status, 'cancelled'>): Promise<Appointment> {
  return transaction(ctx.db, async (tx) => {
    const appointment = await lockAppointment(tx, id);
    if (appointment.status === 'cancelled') {
      throw new AppError(409, 'not_active', 'This appointment was cancelled. Book a new one instead.');
    }
    if (status !== 'confirmed' && appointment.startsAt.getTime() > ctx.now()) {
      throw new AppError(409, 'not_started', 'This appointment has not started yet.');
    }
    if (appointment.status !== status) {
      await tx.query('UPDATE appointments SET status = $2, updated_at = $3 WHERE id = $1', [
        id, status, new Date(ctx.now()),
      ]);
      await recordEvent(tx, ctx, id, 'owner', status === 'confirmed' ? 'reopened' : status);
    }
    return (await findAppointment(tx, id))!;
  });
}
