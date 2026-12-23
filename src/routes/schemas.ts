import { DateTime } from 'luxon';
import { z } from 'zod';
import { isTimeZone } from '../core/slots.js';

const line = (max: number) =>
  z.string().trim().max(max, `Use at most ${max} characters.`).regex(/^[^\p{Cc}]*$/u, 'Remove line breaks and control characters.');
const required = (max: number, message: string) => line(max).min(1, message);

export const id = z.coerce.number().int().positive().max(2_147_483_647);
export const uuid = z.uuid();
export const timeZone = z.string().max(64).refine(isTimeZone, 'Unknown time zone.');
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-03-14.')
  .refine((v) => DateTime.fromISO(v).isValid, 'That date does not exist.');
const instant = z.iso
  .datetime({ offset: true, message: 'Use an ISO date and time with a zone, like 2027-03-14T09:00:00Z.' })
  .transform((v) => Date.parse(v));

export const availabilityQuery = z.object({
  service: id,
  staff: z.union([z.literal('any').transform(() => null), id]).default(null),
  from: isoDate,
  days: z.coerce.number().int().min(1).max(42).default(7),
  tz: timeZone,
});

export const rangeQuery = availabilityQuery.pick({ from: true, days: true, tz: true });

const customer = z.object({
  name: required(100, 'Enter a name.'),
  email: z.email('Enter an email address like name@example.com.').max(254).transform((v) => v.toLowerCase()),
  phone: line(40).default(''),
  notes: z.string().trim().max(1000, 'Use at most 1000 characters.').default(''),
});

export const bookingBody = z.object({
  idempotencyKey: uuid,
  serviceId: id,
  staffId: id.nullable().default(null),
  startsAt: instant,
  timeZone,
  customer,
});

export const rescheduleBody = z.object({ startsAt: instant });
export const ownerRescheduleBody = z.object({ startsAt: instant, staffId: id.optional() });
export const outcomeBody = z.object({ status: z.enum(['confirmed', 'completed', 'no_show']) });

export const loginBody = z.object({
  email: z.string().max(254).trim().toLowerCase(),
  password: z.string().max(200),
});

export const serviceBody = z.object({
  name: required(80, 'Enter a name.'),
  description: line(300).default(''),
  durationMin: z.number().int().min(5).max(720),
  bufferBeforeMin: z.number().int().min(0).max(240).default(0),
  bufferAfterMin: z.number().int().min(0).max(240).default(0),
  priceCents: z.number().int().min(0).max(100_000_00).default(0),
  active: z.boolean().default(true),
  staffIds: z.array(id).max(100).default([]),
});

export const staffBody = z.object({
  name: required(80, 'Enter a name.'),
  title: line(80).default(''),
  active: z.boolean().default(true),
});

const minutes = z.object({ start: z.number().int().min(0).max(1439), end: z.number().int().min(1).max(1440) })
  .refine((r) => r.start < r.end, 'The end has to be after the start.');

export const weekBody = z
  .array(minutes.and(z.object({ weekday: z.number().int().min(1).max(7), breaks: z.array(minutes).max(8).default([]) })))
  .max(7)
  .refine((days) => new Set(days.map((d) => d.weekday)).size === days.length, 'Each weekday can appear once.');

const localDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Use a local date and time like 2027-03-14T09:00.')
  .refine((v) => DateTime.fromISO(v, { zone: 'utc' }).isValid, 'That date does not exist.');

export const timeOffBody = z
  .object({ staffId: id.nullable(), startsLocal: localDateTime, endsLocal: localDateTime, reason: line(120).default('') })
  .refine((t) => t.startsLocal < t.endsLocal, { path: ['endsLocal'], message: 'The end has to be after the start.' });

export const businessBody = z.object({
  name: required(80, 'Enter a name.'),
  tagline: line(160),
  address: line(200),
  timeZone,
  currency: z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code.'),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i, 'Use a color like #0f766e.').toLowerCase(),
  slotStepMin: z.number().int().min(5).max(240),
  minNoticeMin: z.number().int().min(0).max(43_200),
  maxAdvanceDays: z.number().int().min(1).max(365),
  changeCutoffMin: z.number().int().min(0).max(43_200),
  reminderLeadMin: z.number().int().min(0).max(10_080),
});
