import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { contrast, readableOn, textOn } from '../../web/src/color.js';
import { addDays, clockToMinutes, dateIn, duration, minutesToClock, money, zonedToInstant } from '../../web/src/format.js';

describe('accent colors', () => {
  it('stays readable whatever color the owner picks', () => {
    for (const color of ['#0f766e', '#ffe600', '#101010', '#ffffff', '#ff3b30', '#7a7a7a', '#1d4ed8']) {
      expect(contrast(color, textOn(color)), color).toBeGreaterThan(4);
      for (const surface of ['#f3f6f5', '#22302d']) {
        expect(contrast(readableOn(color, surface), surface), `${color} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('measures black on white as 21 to 1', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
  });
});

describe('dates and times', () => {
  it('converts local times like the server does', () => {
    for (const zone of ['America/Chicago', 'Europe/London', 'Asia/Kolkata', 'Pacific/Auckland']) {
      for (const local of ['2027-01-15T09:00', '2027-07-15T18:45', '2027-03-14T12:00', '2027-10-31T15:30']) {
        expect(zonedToInstant(local, zone), `${local} ${zone}`).toBe(DateTime.fromISO(local, { zone }).toMillis());
      }
    }
  });

  it('adds days without being moved by clock changes', () => {
    expect(addDays('2027-03-13', 2)).toBe('2027-03-15');
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(dateIn('2027-01-01T02:00:00Z', 'America/Chicago')).toBe('2026-12-31');
  });

  it('reads and writes clock times, with midnight as the end of a day', () => {
    expect(minutesToClock(570)).toBe('09:30');
    expect(minutesToClock(1440)).toBe('00:00');
    expect(clockToMinutes('00:00', true)).toBe(1440);
    expect(clockToMinutes('00:00')).toBe(0);
  });

  it('formats lengths and prices', () => {
    expect([duration(45), duration(75), duration(120)]).toEqual(['45 min', '1 hr 15 min', '2 hr']);
    expect([money(5800, 'USD'), money(5850, 'USD')]).toEqual(['$58', '$58.50']);
  });
});
