/** Calendar dates travel as "YYYY-MM-DD" text, so no time zone can shift them. */
export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export const dateIn = (instant: string | number | Date, zone: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(instant),
  );

export const formatDate = (date: string, options: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat('en', { ...options, timeZone: 'UTC' }).format(new Date(`${date}T00:00Z`));

export const longDate = (date: string) => formatDate(date, { weekday: 'long', day: 'numeric', month: 'long' });

export const time = (instant: string | number, zone: string): string =>
  new Intl.DateTimeFormat('en', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(new Date(instant));

export const hourIn = (instant: string, zone: string): number =>
  Number(new Intl.DateTimeFormat('en', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(new Date(instant)));

export const dateTime = (instant: string, zone: string) => `${longDate(dateIn(instant, zone))}, ${time(instant, zone)}`;

export const money = (cents: number, currency: string): string =>
  new Intl.NumberFormat('en', {
    style: 'currency',
    currency,
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);

export function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h && `${h} hr`, m && `${m} min`].filter(Boolean).join(' ') || '0 min';
}

export const zoneName = (zone: string) => zone.replace(/_/g, ' ').replace(/^.*\//, '');

function offsetAt(instant: number, zone: string): number {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - instant;
}

/** The instant at which clocks in `zone` show the local time "YYYY-MM-DDTHH:mm". */
export function zonedToInstant(local: string, zone: string): number {
  const wall = Date.parse(`${local}Z`);
  const guess = wall - offsetAt(wall, zone);
  return wall - offsetAt(guess, zone);
}

/** "09:30" for 570. Midnight at the end of a day (1440) shows as "00:00". */
export const minutesToClock = (minutes: number): string =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

export function clockToMinutes(clock: string, isEnd = false): number {
  const [h = 0, m = 0] = clock.split(':').map(Number);
  const minutes = h * 60 + m;
  return isEnd && minutes === 0 ? 1440 : minutes;
}
