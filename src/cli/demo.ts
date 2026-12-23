import { DateTime } from 'luxon';
import type { Context } from '../context.js';
import { MINUTE } from '../core/slots.js';
import { transaction } from '../db.js';
import { AppError } from '../errors.js';
import { listAppointments } from '../services/appointments.js';
import { saveOwner } from '../services/auth.js';
import { availability, book, cancel, reschedule, setOutcome } from '../services/booking.js';
import { listServices, saveService, saveStaff } from '../services/catalog.js';
import { addTimeOff, saveWeek } from '../services/schedule.js';
import { ensureBusiness } from './setup.js';

/** For trying the app on your own machine. Never use these on a public server. */
export const DEMO_LOGIN = { email: 'owner@example.com', password: 'demo-password' };

const hours = (h: number, m = 0) => h * 60 + m;
const ZONE = 'America/Chicago';

const SERVICES = [
  { name: 'Cut and finish', description: 'Consultation, wash, cut and blow-dry.', durationMin: 45, after: 10, price: 5800, staff: [0, 1, 2] },
  { name: 'Clipper cut', description: 'Short back and sides, tidied neckline.', durationMin: 30, after: 5, price: 3200, staff: [1, 2] },
  { name: 'Full color', description: 'Root to tip color with a gloss and finish.', durationMin: 120, after: 15, price: 14500, staff: [0] },
  { name: 'Curl shaping', description: 'Dry cut for natural curls, with a styling lesson.', durationMin: 75, after: 10, price: 8600, staff: [0, 1] },
  { name: 'Beard trim', description: 'Shape, line and hot towel.', durationMin: 20, after: 5, price: 2200, staff: [2] },
];

const PEOPLE = [
  'Avery Lindqvist', 'Bram Okonedo', 'Celia Fontaine', 'Dario Whitlock', 'Esme Tanaka', 'Felix Arroyo',
  'Greta Nwosu', 'Hugo Pemberton', 'Ines Calloway', 'Jonah Brandt', 'Kira Solberg', 'Leo Marchetti',
  'Mina Ostrowski', 'Nils Abernathy', 'Orla Vance', 'Priyanka Dell', 'Quinn Hathaway', 'Rosa Eklund',
];

/** Small deterministic generator, so the demo looks the same every time. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Fills an empty database with an invented salon. Returns false if one is already set up. */
export async function seedDemo(ctx: Context): Promise<boolean> {
  const { db } = ctx;
  const existing = await db.query('SELECT 1 FROM business');
  if (existing.rowCount) return false;

  await ensureBusiness(db, 'Fern & Comb', ZONE);
  await db.query(
    `UPDATE business SET tagline = $1, address = $2, reminder_lead_min = 1440`,
    ['A small hair studio with unhurried appointments.', '218 Sample Street, Exampleville'],
  );
  await saveOwner(db, DEMO_LOGIN.email, DEMO_LOGIN.password);

  const staff: number[] = [];
  for (const [name, title] of [['Marta', 'Color and curls'], ['Theo', 'Senior stylist'], ['Wren', 'Barber']] as const) {
    staff.push((await saveStaff(db, null, { name, title, active: true })).id);
  }
  const [marta, theo, wren] = staff as [number, number, number];
  const week = (days: number[], start: number, end: number, lunch: number) =>
    days.map((weekday) => ({ weekday, start, end, breaks: [{ start: lunch, end: lunch + 45 }] }));
  await transaction(db, async (tx) => {
    await saveWeek(tx, marta, week([2, 3, 4, 5], hours(9), hours(17, 30), hours(12, 30)));
    await saveWeek(tx, theo, week([1, 2, 3, 5, 6], hours(10), hours(19), hours(14)));
    await saveWeek(tx, wren, week([1, 3, 4, 5, 6], hours(8, 30), hours(16, 30), hours(12)));
    for (const s of SERVICES) {
      await saveService(tx, null, {
        name: s.name, description: s.description, durationMin: s.durationMin, bufferBeforeMin: 0,
        bufferAfterMin: s.after, priceCents: s.price, active: true, staffIds: s.staff.map((i) => staff[i]!),
      });
    }
  });

  // Book through the real rules, with a clock that starts ten days ago, so the history is consistent.
  const next = random(20);
  const realNow = ctx.now();
  const today = DateTime.fromMillis(realNow, { zone: ZONE }).startOf('day');
  const services = await listServices(db);
  let customer = 0;
  for (let offset = -10; offset <= 12; offset++) {
    const day = today.plus({ days: offset });
    const clock = { ...ctx, now: () => Math.min(realNow, day.minus({ days: 3 }).toMillis()) };
    const target = offset <= 1 ? 9 : Math.max(2, 9 - offset);
    for (let i = 0; i < target; i++) {
      const service = services[Math.floor(next() * services.length)]!;
      const staffId = service.staffIds[Math.floor(next() * service.staffIds.length)]!;
      const window = { start: day.toMillis(), end: day.plus({ days: 1 }).toMillis() };
      const open = await availability(clock, { serviceId: service.id, staffId, window });
      if (open.length === 0) continue;
      const name = PEOPLE[customer++ % PEOPLE.length]!;
      await book(
        clock,
        {
          idempotencyKey: crypto.randomUUID(),
          serviceId: service.id,
          staffId,
          startsAt: open[Math.floor(next() * open.length)]!,
          timeZone: ZONE,
          customer: {
            name,
            email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`,
            phone: `555-01${String(10 + (customer % 90))}`,
            notes: customer % 6 === 0 ? 'First visit.' : '',
          },
        },
        'customer',
      );
    }
  }

  const past = await listAppointments(db, { where: 'a.ends_at < $1', params: [new Date(realNow)] });
  for (const [i, a] of past.entries()) await setOutcome(ctx, a.id, i % 13 === 5 ? 'no_show' : 'completed');

  const later = await listAppointments(db, {
    where: 'a.starts_at > $1',
    params: [new Date(realNow + 3 * 1440 * MINUTE)],
  });
  if (later[0]) await cancel(ctx, later[0].id, 'customer');
  if (later[1]) {
    const from = later[1].startsAt.getTime();
    for (const shift of [30, -30, 60, 90]) {
      try {
        await reschedule(ctx, later[1].id, { startsAt: from + shift * MINUTE }, 'owner');
        break;
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
      }
    }
  }
  // These messages are part of the invented history, so there is nothing left to deliver.
  await db.query('UPDATE outbox SET delivered_at = created_at');

  const trip = today.plus({ days: 16 });
  await transaction(db, (tx) =>
    addTimeOff(tx, ZONE, {
      staffId: theo,
      startsLocal: trip.toFormat("yyyy-MM-dd'T'00:00"),
      endsLocal: trip.plus({ days: 3 }).toFormat("yyyy-MM-dd'T'00:00"),
      reason: 'Holiday',
    }),
  );
  return true;
}
