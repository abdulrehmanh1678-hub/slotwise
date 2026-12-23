import type { FastifyReply } from 'fastify';
import { toCalendar } from '../core/ics.js';
import type { Appointment } from '../services/appointments.js';
import type { Business } from '../services/catalog.js';

const uid = (a: Appointment) => `${a.id}@slotwise`;

export const customerCalendar = (a: Appointment, business: Business, manageUrl: string): string =>
  toCalendar(business.name, [
    {
      uid: uid(a),
      sequence: a.sequence,
      startsAt: a.startsAt,
      endsAt: a.endsAt,
      updatedAt: a.updatedAt,
      summary: `${a.serviceName} at ${business.name}`,
      description: `With ${a.staffName}.\nChange or cancel: ${manageUrl}`,
      location: business.address,
      cancelled: a.status === 'cancelled',
    },
  ]);

export const ownerCalendar = (appointments: readonly Appointment[], business: Business): string =>
  toCalendar(
    `${business.name} bookings`,
    appointments.map((a) => ({
      uid: uid(a),
      sequence: a.sequence,
      startsAt: a.startsAt,
      endsAt: a.endsAt,
      updatedAt: a.updatedAt,
      summary: `${a.customerName}: ${a.serviceName}`,
      description: [`With ${a.staffName}`, a.customerPhone, a.notes].filter(Boolean).join('\n'),
      location: business.address,
      cancelled: a.status === 'cancelled',
    })),
  );

export const sendCalendar = (reply: FastifyReply, filename: string, body: string) =>
  reply
    .type('text/calendar; charset=utf-8')
    .header('content-disposition', `attachment; filename="${filename}"`)
    .header('cache-control', 'no-store')
    .send(body);
