import { DateTime } from 'luxon';
import { type Interval, overlaps, subtract } from './intervals.js';

export const MINUTE = 60_000;

/** Wall-clock minutes from midnight. */
export interface MinuteRange {
  start: number;
  end: number;
}

export interface WorkDay extends MinuteRange {
  breaks: MinuteRange[];
}

/** One person's schedule, in the wall-clock time of `zone`. */
export interface Schedule {
  zone: string;
  /** Keyed by ISO weekday, 1 = Monday. A missing day is a day off. */
  week: ReadonlyMap<number, WorkDay>;
  /** Local date-times such as "2027-01-04T00:00". */
  timeOff: readonly { startsLocal: string; endsLocal: string }[];
}

export interface SlotRequest {
  schedule: Schedule;
  /** Time already taken, buffers included. */
  busy: readonly Interval[];
  durationMin: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  stepMin: number;
  /** Only slots that start inside this window are returned. */
  window: Interval;
}

/**
 * The instant at which a wall clock in `zone` shows `minute` on `date`.
 *
 * Built from the calendar fields instead of "midnight plus n minutes", because
 * a day on which the clocks change is 23 or 25 hours long. A time the clocks
 * skip (02:30 on a spring-forward night) resolves to the equivalent later time,
 * and a time they repeat (01:30 on a fall-back night) to its first occurrence.
 */
export function wallTime(date: DateTime, minute: number): number {
  const day = minute === 1440 ? date.plus({ days: 1 }) : date;
  const inDay = minute % 1440;
  return first(
    DateTime.fromObject(
      { year: day.year, month: day.month, day: day.day, hour: Math.floor(inDay / 60), minute: inDay % 60 },
      { zone: date.zone },
    ),
  );
}

/** Luxon makes no promise about which occurrence of a repeated time it returns, so choose one. */
const first = (time: DateTime): number => Math.min(...time.getPossibleOffsets().map((t) => t.toMillis()));

export function localToInstant(local: string, zone: string): number {
  return first(DateTime.fromISO(local, { zone }));
}

export interface OpenDay {
  /** Opening time of the day the span belongs to. The slot grid starts here. */
  opens: number;
  open: Interval[];
}

/** Working time (hours minus breaks and time off) on every local day that touches the window. */
export function openDays(schedule: Schedule, window: Interval): OpenDay[] {
  const { zone, week } = schedule;
  const off = schedule.timeOff.map((t) => ({
    start: localToInstant(t.startsLocal, zone),
    end: localToInstant(t.endsLocal, zone),
  }));
  const days: OpenDay[] = [];
  let day = DateTime.fromMillis(window.start, { zone }).startOf('day');
  while (day.toMillis() < window.end) {
    const work = week.get(day.weekday);
    if (work) {
      const at = (minute: number) => wallTime(day, minute);
      const hours = { start: at(work.start), end: at(work.end) };
      const breaks = work.breaks.map((b) => ({ start: at(b.start), end: at(b.end) }));
      const open = subtract([hours], [...breaks, ...off]);
      if (open.length > 0) days.push({ opens: hours.start, open });
    }
    day = day.plus({ days: 1 });
  }
  return days;
}

/**
 * Start times at which the service fits, in ascending order.
 *
 * The service itself has to fit inside working time. Its buffers only have to
 * stay clear of other bookings, so a five-minute clean-up may run into lunch
 * or past closing.
 */
export function findSlots(request: SlotRequest): number[] {
  const { schedule, busy, window } = request;
  const duration = request.durationMin * MINUTE;
  const before = request.bufferBeforeMin * MINUTE;
  const after = request.bufferAfterMin * MINUTE;
  const step = request.stepMin * MINUTE;
  if (duration <= 0 || step <= 0) throw new RangeError('duration and step must be positive');

  const slots: number[] = [];
  for (const { opens, open } of openDays(schedule, window)) {
    for (const span of open) {
      const earliest = Math.max(span.start, window.start);
      // Stay on the grid that starts at opening time, even after a break or an odd-length booking.
      let start = opens + Math.ceil((earliest - opens) / step) * step;
      for (; start + duration <= span.end && start < window.end; start += step) {
        const blocked = { start: start - before, end: start + duration + after };
        if (!busy.some((b) => overlaps(b, blocked))) slots.push(start);
      }
    }
  }
  return slots;
}

/** Groups instants by the calendar date they fall on in `zone`. */
export function groupByDate(instants: readonly number[], zone: string): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const instant of instants) {
    const date = DateTime.fromMillis(instant, { zone }).toISODate()!;
    const list = out.get(date);
    if (list) list.push(instant);
    else out.set(date, [instant]);
  }
  return out;
}

export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    // Fixed offsets such as "+05:00" are valid to Intl but are not places.
    return /^[A-Za-z]/.test(zone);
  } catch {
    return false;
  }
}
