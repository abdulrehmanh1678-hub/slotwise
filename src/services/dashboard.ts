import { DateTime } from 'luxon';
import type { Context } from '../context.js';
import type { Interval } from '../core/intervals.js';
import { openDays } from '../core/slots.js';
import { listAppointments } from './appointments.js';
import { getBusiness, listStaff } from './catalog.js';
import { loadSchedules } from './schedule.js';

const span = (spans: readonly Interval[]) => spans.reduce((sum, s) => sum + s.end - s.start, 0);

/** One day as columns: each person's open time and appointments, as instants. */
export async function dayView(ctx: Context, date: string) {
  const business = await getBusiness(ctx.db);
  const start = DateTime.fromISO(date, { zone: business.timeZone }).startOf('day');
  const window = { start: start.toMillis(), end: start.plus({ days: 1 }).toMillis() };
  const appointments = await listAppointments(ctx.db, {
    where: `a.status <> 'cancelled' AND a.starts_at < $2 AND a.ends_at > $1`,
    params: [new Date(window.start), new Date(window.end)],
  });
  const busyStaff = new Set(appointments.map((a) => a.staffId));
  const staff = (await listStaff(ctx.db)).filter((s) => s.active || busyStaff.has(s.id));
  const schedules = await loadSchedules(ctx.db, business.timeZone, staff.map((s) => s.id));
  return {
    date,
    timeZone: business.timeZone,
    start: new Date(window.start),
    end: new Date(window.end),
    staff: staff.map((s) => ({
      ...s,
      open: openDays(schedules.get(s.id)!, window)
        .flatMap((d) => d.open)
        .map((o) => ({ start: new Date(o.start), end: new Date(o.end) })),
      appointments: appointments.filter((a) => a.staffId === s.id),
    })),
  };
}

/** Headline numbers for the week that contains `now`, in the business time zone. */
export async function overview(ctx: Context) {
  const business = await getBusiness(ctx.db);
  const now = ctx.now();
  const local = DateTime.fromMillis(now, { zone: business.timeZone });
  const week = { start: local.startOf('week').toMillis(), end: local.startOf('week').plus({ weeks: 1 }).toMillis() };
  const appointments = await listAppointments(ctx.db, {
    where: `a.status <> 'cancelled' AND a.starts_at >= $1 AND a.starts_at < $2`,
    params: [new Date(week.start), new Date(week.end)],
  });
  const staff = await listStaff(ctx.db, { activeOnly: true });
  const schedules = await loadSchedules(ctx.db, business.timeZone, staff.map((s) => s.id));
  const openMs = staff.reduce(
    (sum, s) => sum + openDays(schedules.get(s.id)!, week).reduce((t, d) => t + span(d.open), 0),
    0,
  );
  const bookedMs = span(appointments.map((a) => ({ start: a.startsAt.getTime(), end: a.endsAt.getTime() })));

  const past = await ctx.db.query<{ kept: number; missed: number }>(
    `SELECT count(*) FILTER (WHERE status = 'completed')::int AS kept,
            count(*) FILTER (WHERE status = 'no_show')::int AS missed
     FROM appointments WHERE starts_at >= $1 AND starts_at < $2`,
    [local.minus({ days: 30 }).toJSDate(), new Date(now)],
  );
  const { kept, missed } = past.rows[0]!;
  const upcoming = await listAppointments(ctx.db, {
    where: `a.status = 'confirmed' AND a.ends_at > $1`,
    params: [new Date(now)],
    limit: 6,
  });
  return {
    week: {
      start: DateTime.fromMillis(week.start, { zone: business.timeZone }).toISODate(),
      bookings: appointments.length,
      valueCents: appointments.filter((a) => a.status !== 'no_show').reduce((sum, a) => sum + a.priceCents, 0),
      bookedShare: openMs > 0 ? Math.min(1, bookedMs / openMs) : 0,
    },
    noShows: { missed, total: kept + missed },
    upcoming,
  };
}
