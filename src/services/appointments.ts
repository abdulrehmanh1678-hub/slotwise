import type { Db } from '../db.js';

export type Status = 'confirmed' | 'completed' | 'no_show' | 'cancelled';

export interface Appointment {
  id: string;
  staffId: number;
  staffName: string;
  serviceId: number;
  serviceName: string;
  priceCents: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerZone: string;
  notes: string;
  startsAt: Date;
  endsAt: Date;
  blockedFrom: Date;
  blockedTo: Date;
  status: Status;
  sequence: number;
  createdAt: Date;
  updatedAt: Date;
}

const SELECT = `
  SELECT a.id, a.staff_id AS "staffId", st.name AS "staffName", a.service_id AS "serviceId",
         a.service_name AS "serviceName", a.price_cents AS "priceCents",
         a.customer_name AS "customerName", a.customer_email AS "customerEmail",
         a.customer_phone AS "customerPhone", a.customer_zone AS "customerZone", a.notes,
         a.starts_at AS "startsAt", a.ends_at AS "endsAt",
         lower(a.blocked) AS "blockedFrom", upper(a.blocked) AS "blockedTo",
         a.status, a.sequence, a.created_at AS "createdAt", a.updated_at AS "updatedAt"
  FROM appointments a JOIN staff st ON st.id = a.staff_id`;

/** `where` is a trusted SQL fragment written in this codebase; values go in `params`. */
export async function listAppointments(
  db: Db,
  query: { where: string; params?: unknown[]; limit?: number; order?: string },
): Promise<Appointment[]> {
  const { rows } = await db.query<Appointment>(
    `${SELECT} WHERE ${query.where} ORDER BY ${query.order ?? 'a.starts_at, a.id'} LIMIT ${query.limit ?? 1000}`,
    query.params,
  );
  return rows;
}

export async function findAppointment(db: Db, id: string): Promise<Appointment | undefined> {
  return (await listAppointments(db, { where: 'a.id = $1', params: [id], limit: 1 }))[0];
}
