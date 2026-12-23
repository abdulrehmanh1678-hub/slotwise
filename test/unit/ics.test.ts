import { describe, expect, it } from 'vitest';
import { type CalendarEvent, fold, toCalendar } from '../../src/core/ics.js';

const event = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  uid: 'abc@slotwise',
  sequence: 2,
  startsAt: new Date('2027-03-14T13:00:00Z'),
  endsAt: new Date('2027-03-14T13:45:00Z'),
  updatedAt: new Date('2027-03-01T08:00:00Z'),
  summary: 'Cut; wash, dry',
  description: 'Line one\nC:\\path',
  location: '',
  cancelled: false,
  ...over,
});

describe('toCalendar', () => {
  it('writes UTC times, the revision number and CRLF line ends', () => {
    const text = toCalendar('Shop', [event()]);
    expect(text).toContain('DTSTART:20270314T130000Z\r\nDTEND:20270314T134500Z\r\n');
    expect(text).toContain('SEQUENCE:2\r\n');
    expect(text.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
    expect(text.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(text.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  it('escapes special characters, so a customer cannot inject calendar lines', () => {
    const text = toCalendar('Shop', [event({ summary: 'x\r\nATTENDEE:mailto:a@example.com' })]);
    expect(text).not.toMatch(/^ATTENDEE/m);
    expect(toCalendar('Shop', [event()])).toContain('SUMMARY:Cut\\; wash\\, dry');
    expect(toCalendar('Shop', [event()])).toContain('DESCRIPTION:Line one\\nC:\\\\path');
  });

  it('marks cancelled events', () => {
    expect(toCalendar('Shop', [event({ cancelled: true })])).toContain('STATUS:CANCELLED');
  });
});

describe('fold', () => {
  it('keeps every line within 75 octets and loses nothing', () => {
    const line = 'SUMMARY:' + 'Größe 💇 '.repeat(30);
    const folded = fold(line);
    for (const part of folded.split('\r\n')) expect(Buffer.byteLength(part)).toBeLessThanOrEqual(75);
    expect(folded.replaceAll('\r\n ', '')).toBe(line);
  });
});
