import * as fc from 'fast-check';
import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { findSlots, groupByDate, isTimeZone, MINUTE, type Schedule, type SlotRequest, wallTime } from '../../src/core/slots.js';

const at = (iso: string, zone = 'America/New_York') => DateTime.fromISO(iso, { zone }).toMillis();
const h = (hour: number, minute = 0) => hour * 60 + minute;

const everyDay = (start: number, end: number, breaks: { start: number; end: number }[] = []) =>
  new Map([1, 2, 3, 4, 5, 6, 7].map((d) => [d, { start, end, breaks }]));

const schedule = (over: Partial<Schedule> = {}): Schedule => ({
  zone: 'America/New_York',
  week: everyDay(h(9), h(12)),
  timeOff: [],
  ...over,
});

function slots(date: string, over: Partial<SlotRequest> = {}): string[] {
  const zone = over.schedule?.zone ?? 'America/New_York';
  const start = at(`${date}T00:00`, zone);
  const end = DateTime.fromMillis(start, { zone }).plus({ days: 1 }).toMillis();
  return findSlots({
    schedule: schedule(), busy: [], durationMin: 60, bufferBeforeMin: 0, bufferAfterMin: 0, stepMin: 30,
    window: { start, end }, ...over,
  }).map((s) => DateTime.fromMillis(s, { zone }).toFormat('HH:mm'));
}

describe('findSlots', () => {
  it('offers starts that let the service finish by closing time', () => {
    expect(slots('2027-02-01')).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00']);
  });

  it('offers nothing on a weekday without hours', () => {
    const week = new Map([[2, { start: h(9), end: h(12), breaks: [] }]]);
    expect(slots('2027-02-01', { schedule: schedule({ week }) })).toEqual([]); // a Monday
    expect(slots('2027-02-02', { schedule: schedule({ week }) })).toHaveLength(5);
  });

  it('keeps breaks free and returns to the same grid afterwards', () => {
    const week = everyDay(h(9), h(13), [{ start: h(10, 15), end: h(10, 45) }]);
    expect(slots('2027-02-01', { schedule: schedule({ week }) })).toEqual(['09:00', '11:00', '11:30', '12:00']);
  });

  it('allows a booking that ends exactly when another begins', () => {
    const busy = [{ start: at('2027-02-01T10:00'), end: at('2027-02-01T11:00') }];
    expect(slots('2027-02-01', { busy })).toEqual(['09:00', '11:00']);
  });

  it('keeps buffers clear of other bookings', () => {
    const busy = [{ start: at('2027-02-01T10:00'), end: at('2027-02-01T10:30') }];
    expect(slots('2027-02-01', { busy, bufferAfterMin: 15, stepMin: 15, durationMin: 30 })).toEqual([
      '09:00', '09:15', '10:30', '10:45', '11:00', '11:15', '11:30',
    ]);
    expect(slots('2027-02-01', { busy, bufferBeforeMin: 15, stepMin: 15, durationMin: 30 })).toEqual([
      '09:00', '09:15', '09:30', '10:45', '11:00', '11:15', '11:30',
    ]);
  });

  it('removes whole days off and part days off', () => {
    const timeOff = [
      { startsLocal: '2027-02-01T00:00', endsLocal: '2027-02-02T00:00' },
      { startsLocal: '2027-02-02T09:00', endsLocal: '2027-02-02T10:30' },
    ];
    expect(slots('2027-02-01', { schedule: schedule({ timeOff }) })).toEqual([]);
    expect(slots('2027-02-02', { schedule: schedule({ timeOff }) })).toEqual(['10:30', '11:00']);
  });

  it('only returns starts inside the window, still on the grid', () => {
    const window = { start: at('2027-02-01T09:40'), end: at('2027-02-01T11:00') };
    expect(slots('2027-02-01', { window })).toEqual(['10:00', '10:30']);
  });

  it('works until midnight', () => {
    const week = everyDay(h(22), 1440);
    expect(slots('2027-02-01', { schedule: schedule({ week }) })).toEqual(['22:00', '22:30', '23:00']);
  });

  it('rejects a zero-length service', () => {
    expect(() => slots('2027-02-01', { durationMin: 0 })).toThrow(RangeError);
  });
});

describe('clock changes', () => {
  it('opens at 9 local time on both sides of the change', () => {
    // New York moves its clocks forward on 14 March 2027.
    const first = (date: string) => {
      const start = at(`${date}T00:00`);
      return findSlots({
        schedule: schedule(), busy: [], durationMin: 60, bufferBeforeMin: 0, bufferAfterMin: 0, stepMin: 60,
        window: { start, end: start + 86_400_000 },
      })[0]!;
    };
    expect(new Date(first('2027-03-13')).toISOString()).toBe('2027-03-13T14:00:00.000Z');
    expect(new Date(first('2027-03-14')).toISOString()).toBe('2027-03-14T13:00:00.000Z');
  });

  it('skips the hour that does not exist in spring', () => {
    const week = everyDay(h(0), h(5));
    expect(slots('2027-03-14', { schedule: schedule({ week }), stepMin: 60 })).toEqual(['00:00', '01:00', '03:00', '04:00']);
  });

  it('offers the repeated hour twice in autumn, as two different instants', () => {
    const week = everyDay(h(0), h(4));
    expect(slots('2027-11-07', { schedule: schedule({ week }), stepMin: 60 })).toEqual([
      '00:00', '01:00', '01:00', '02:00', '03:00',
    ]);
  });

  it('turns a skipped wall time into the equivalent later time', () => {
    const day = DateTime.fromISO('2027-03-14', { zone: 'America/New_York' });
    expect(new Date(wallTime(day, h(2, 30))).toISOString()).toBe('2027-03-14T07:30:00.000Z');
  });

  it('uses the first occurrence of a repeated wall time', () => {
    const day = DateTime.fromISO('2027-11-07', { zone: 'America/New_York' });
    expect(new Date(wallTime(day, h(1, 30))).toISOString()).toBe('2027-11-07T05:30:00.000Z');
  });

  it('handles half-hour zones', () => {
    const zoned = schedule({ zone: 'Asia/Kolkata' });
    expect(slots('2027-02-01', { schedule: zoned })[0]).toBe('09:00');
  });
});

describe('any schedule and any set of bookings', () => {
  const minute = fc.integer({ min: 0, max: 288 }).map((n) => n * 5);
  const range = fc
    .tuple(minute, minute)
    .filter(([a, b]) => a !== b)
    .map(([a, b]) => ({ start: Math.min(a, b), end: Math.max(a, b) }));
  const date = fc.constantFrom('2027-02-01', '2027-03-14', '2027-11-07');

  it('matches a minute-by-minute check', async () => {
    await fc.assert(
      fc.property(
        date, range, fc.array(range, { maxLength: 3 }), fc.array(range, { maxLength: 4 }), range,
        fc.constantFrom(15, 30, 45), fc.constantFrom(0, 10), fc.constantFrom(0, 15),
        (day, hours, breaks, busyRanges, off, durationMin, before, after) => {
          const local = DateTime.fromISO(day, { zone: 'America/New_York' });
          const start = local.toMillis();
          const end = local.plus({ days: 1 }).toMillis();
          const busy = busyRanges.map((r) => ({ start: start + r.start * MINUTE, end: start + r.end * MINUTE }));
          const clock = (m: number) =>
            local.set({ hour: Math.floor((m % 1440) / 60), minute: m % 60 }).plus({ days: m === 1440 ? 1 : 0 });
          const iso = (m: number) => clock(m).toFormat("yyyy-MM-dd'T'HH:mm");
          const timeOff = [{ startsLocal: iso(off.start), endsLocal: iso(off.end) }].filter(
            (t) => t.startsLocal < t.endsLocal,
          );
          const got = new Set(
            findSlots({
              schedule: { zone: 'America/New_York', week: everyDay(hours.start, hours.end, breaks), timeOff },
              busy, durationMin, bufferBeforeMin: before, bufferAfterMin: after, stepMin: 15, window: { start, end },
            }),
          );

          const instants = (r: { start: number; end: number }) => ({
            start: clock(r.start).toMillis(), end: clock(r.end).toMillis(),
          });
          const open = instants(hours);
          const closed = [
            ...breaks.map(instants),
            ...(timeOff.length ? [instants(off)] : []),
          ].filter((c) => c.start < c.end);
          const hit = (s: { start: number; end: number }, a: number, b: number) => s.start < b && a < s.end;

          for (let s = open.start; s < Math.min(open.end, end); s += 15 * MINUTE) {
            const e = s + durationMin * MINUTE;
            const free =
              e <= open.end &&
              !closed.some((c) => hit(c, s, e)) &&
              !busy.some((b) => hit(b, s - before * MINUTE, e + after * MINUTE));
            expect(got.has(s)).toBe(free);
            got.delete(s);
          }
          expect(got.size).toBe(0);
        },
      ),
      { numRuns: 1000 },
    );
  });
});

describe('zones', () => {
  it("groups by the reader's calendar date", () => {
    const evening = at('2027-02-01T20:00');
    expect([...groupByDate([evening], 'America/New_York').keys()]).toEqual(['2027-02-01']);
    expect([...groupByDate([evening], 'Asia/Tokyo').keys()]).toEqual(['2027-02-02']);
  });

  it('accepts place names only', () => {
    expect(isTimeZone('Europe/Lisbon')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    expect(isTimeZone('+05:00')).toBe(false);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
  });
});
