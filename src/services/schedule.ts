import type { Db } from '../db.js';
import type { Interval } from '../core/intervals.js';
import { localToInstant, type Schedule, type WorkDay } from '../core/slots.js';
import { AppError, notFound } from '../errors.js';

export interface WeekDay extends WorkDay {
  weekday: number;
}

export interface TimeOff {
  id: number;
  staffId: number | null;
  startsLocal: string;
  endsLocal: string;
  reason: string;
}

/**
 * Takes the row lock that every booking and schedule change for these people
 * goes through, in id order so two callers cannot deadlock.
 *
 * It keeps "read the schedule, then write" safe: a day off added while someone
 * is booking either happens first, and the booking sees it, or happens second,
 * and the owner is told about the booking.
 */
export async function lockStaff(tx: Db, staffIds: readonly number[] | 'all'): Promise<number[]> {
  const all = staffIds === 'all';
  const { rows } = await tx.query<{ id: number }>(
    `SELECT id FROM staff ${all ? '' : 'WHERE id = ANY($1::int[])'} ORDER BY id FOR NO KEY UPDATE`,
    all ? [] : [staffIds],
  );
  return rows.map((r) => r.id);
}

export async function getWeek(db: Db, staffIds: readonly number[]): Promise<Map<number, WeekDay[]>> {
  const { rows } = await db.query<WeekDay & { staffId: number }>(
    `SELECT h.staff_id AS "staffId", h.weekday, h.start_min AS start, h.end_min AS end,
            coalesce(json_agg(json_build_object('start', b.start_min, 'end', b.end_min) ORDER BY b.start_min)
                     FILTER (WHERE b.id IS NOT NULL), '[]') AS breaks
     FROM working_hours h
     LEFT JOIN breaks b USING (staff_id, weekday)
     WHERE h.staff_id = ANY($1::int[])
     GROUP BY h.staff_id, h.weekday ORDER BY h.staff_id, h.weekday`,
    [staffIds],
  );
  const out = new Map<number, WeekDay[]>(staffIds.map((id) => [id, []]));
  for (const { staffId, ...day } of rows) out.get(staffId)!.push(day);
  return out;
}

const TIME_OFF = `
  SELECT id, staff_id AS "staffId", to_char(starts_local, 'YYYY-MM-DD"T"HH24:MI') AS "startsLocal",
         to_char(ends_local, 'YYYY-MM-DD"T"HH24:MI') AS "endsLocal", reason
  FROM time_off`;

export async function listTimeOff(db: Db, fromLocal: string): Promise<TimeOff[]> {
  const { rows } = await db.query<TimeOff>(
    `${TIME_OFF} WHERE ends_local > $1::timestamp ORDER BY starts_local, id`,
    [fromLocal],
  );
  return rows;
}

export async function loadSchedules(db: Db, zone: string, staffIds: readonly number[]): Promise<Map<number, Schedule>> {
  const weeks = await getWeek(db, staffIds);
  const { rows } = await db.query<TimeOff>(`${TIME_OFF} WHERE staff_id IS NULL OR staff_id = ANY($1::int[])`, [
    staffIds,
  ]);
  return new Map(
    staffIds.map((id) => [
      id,
      {
        zone,
        week: new Map(weeks.get(id)!.map((day) => [day.weekday, day])),
        timeOff: rows.filter((t) => t.staffId === null || t.staffId === id),
      },
    ]),
  );
}

export async function loadBusy(
  db: Db,
  staffIds: readonly number[],
  window: Interval,
  exceptAppointment: string | null = null,
): Promise<Map<number, Interval[]>> {
  const { rows } = await db.query<{ staffId: number; start: Date; end: Date }>(
    `SELECT staff_id AS "staffId", lower(blocked) AS start, upper(blocked) AS end
     FROM appointments
     WHERE staff_id = ANY($1::int[]) AND status <> 'cancelled'
       AND blocked && tstzrange($2, $3) AND id IS DISTINCT FROM $4::uuid`,
    [staffIds, new Date(window.start), new Date(window.end), exceptAppointment],
  );
  const out = new Map<number, Interval[]>(staffIds.map((id) => [id, []]));
  for (const row of rows) out.get(row.staffId)!.push({ start: row.start.getTime(), end: row.end.getTime() });
  return out;
}

/** Replaces a person's weekly hours. Call inside a transaction. */
export async function saveWeek(tx: Db, staffId: number, week: readonly WeekDay[]): Promise<void> {
  if ((await lockStaff(tx, [staffId])).length === 0) throw notFound('That team member');
  for (const day of week) {
    const outside = day.breaks.some((b) => b.start < day.start || b.end > day.end);
    if (outside) throw new AppError(400, 'invalid_input', 'Breaks have to fall inside working hours.');
  }
  await tx.query('DELETE FROM working_hours WHERE staff_id = $1', [staffId]);
  for (const day of week) {
    await tx.query('INSERT INTO working_hours (staff_id, weekday, start_min, end_min) VALUES ($1,$2,$3,$4)', [
      staffId, day.weekday, day.start, day.end,
    ]);
    for (const b of day.breaks) {
      await tx.query('INSERT INTO breaks (staff_id, weekday, start_min, end_min) VALUES ($1,$2,$3,$4)', [
        staffId, day.weekday, b.start, b.end,
      ]);
    }
  }
}

/** Adds time off and reports the live appointments that now fall inside it. Call inside a transaction. */
export async function addTimeOff(
  tx: Db,
  zone: string,
  input: Omit<TimeOff, 'id'>,
): Promise<{ id: number; conflicts: string[] }> {
  const locked = await lockStaff(tx, input.staffId === null ? 'all' : [input.staffId]);
  if (input.staffId !== null && locked.length === 0) throw notFound('That team member');
  const { rows } = await tx.query<{ id: number }>(
    'INSERT INTO time_off (staff_id, starts_local, ends_local, reason) VALUES ($1,$2,$3,$4) RETURNING id',
    [input.staffId, input.startsLocal, input.endsLocal, input.reason],
  );
  const conflicts = await tx.query<{ id: string }>(
    `SELECT id FROM appointments
     WHERE status = 'confirmed' AND staff_id = ANY($1::int[])
       AND tstzrange(starts_at, ends_at) && tstzrange($2, $3)
     ORDER BY starts_at`,
    [locked, new Date(localToInstant(input.startsLocal, zone)), new Date(localToInstant(input.endsLocal, zone))],
  );
  return { id: rows[0]!.id, conflicts: conflicts.rows.map((r) => r.id) };
}
