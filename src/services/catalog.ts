import type { Db } from '../db.js';
import { notFound } from '../errors.js';

export interface Business {
  name: string;
  tagline: string;
  address: string;
  timeZone: string;
  currency: string;
  accent: string;
  slotStepMin: number;
  minNoticeMin: number;
  maxAdvanceDays: number;
  changeCutoffMin: number;
  reminderLeadMin: number;
  calendarFeedToken: string;
}

export interface Service {
  id: number;
  name: string;
  description: string;
  durationMin: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  priceCents: number;
  active: boolean;
  staffIds: number[];
}

export interface Staff {
  id: number;
  name: string;
  title: string;
  active: boolean;
}

export async function getBusiness(db: Db): Promise<Business> {
  const { rows } = await db.query<Business>(`
    SELECT name, tagline, address, time_zone AS "timeZone", currency, accent,
           slot_step_min AS "slotStepMin", min_notice_min AS "minNoticeMin",
           max_advance_days AS "maxAdvanceDays", change_cutoff_min AS "changeCutoffMin",
           reminder_lead_min AS "reminderLeadMin", calendar_feed_token AS "calendarFeedToken"
    FROM business`);
  if (!rows[0]) throw new Error('No business is set up yet. Run "npm run seed" or "npm run owner".');
  return rows[0];
}

const SERVICE = `
  SELECT s.id, s.name, s.description, s.duration_min AS "durationMin",
         s.buffer_before_min AS "bufferBeforeMin", s.buffer_after_min AS "bufferAfterMin",
         s.price_cents AS "priceCents", s.active,
         coalesce(array_agg(ss.staff_id ORDER BY st.position, st.id) FILTER (WHERE st.active), '{}') AS "staffIds"
  FROM services s
  LEFT JOIN service_staff ss ON ss.service_id = s.id
  LEFT JOIN staff st ON st.id = ss.staff_id`;

export async function listServices(db: Db, { activeOnly = false } = {}): Promise<Service[]> {
  const { rows } = await db.query<Service>(
    `${SERVICE} ${activeOnly ? 'WHERE s.active' : ''} GROUP BY s.id ORDER BY s.position, s.id`,
  );
  return rows;
}

export async function getService(db: Db, id: number): Promise<Service> {
  const { rows } = await db.query<Service>(`${SERVICE} WHERE s.id = $1 GROUP BY s.id`, [id]);
  if (!rows[0]) throw notFound('That service');
  return rows[0];
}

export type ServiceInput = Omit<Service, 'id'>;

const serviceValues = (s: ServiceInput) => [
  s.name, s.description, s.durationMin, s.bufferBeforeMin, s.bufferAfterMin, s.priceCents, s.active,
];

/** Call inside a transaction: the row and its staff links change together. */
export async function saveService(tx: Db, id: number | null, input: ServiceInput): Promise<Service> {
  const { rows } =
    id === null
      ? await tx.query<{ id: number }>(
          `INSERT INTO services (name, description, duration_min, buffer_before_min, buffer_after_min, price_cents, active, position)
           VALUES ($1,$2,$3,$4,$5,$6,$7, (SELECT coalesce(max(position), 0) + 1 FROM services)) RETURNING id`,
          serviceValues(input),
        )
      : await tx.query<{ id: number }>(
          `UPDATE services SET name=$1, description=$2, duration_min=$3, buffer_before_min=$4,
                  buffer_after_min=$5, price_cents=$6, active=$7 WHERE id=$8 RETURNING id`,
          [...serviceValues(input), id],
        );
  const saved = rows[0];
  if (!saved) throw notFound('That service');
  await tx.query('DELETE FROM service_staff WHERE service_id = $1', [saved.id]);
  await tx.query(
    'INSERT INTO service_staff (service_id, staff_id) SELECT $1, id FROM staff WHERE id = ANY($2::int[])',
    [saved.id, input.staffIds],
  );
  return getService(tx, saved.id);
}

export async function listStaff(db: Db, { activeOnly = false } = {}): Promise<Staff[]> {
  const { rows } = await db.query<Staff>(
    `SELECT id, name, title, active FROM staff ${activeOnly ? 'WHERE active' : ''} ORDER BY position, id`,
  );
  return rows;
}

export async function saveStaff(db: Db, id: number | null, input: Omit<Staff, 'id'>): Promise<Staff> {
  const values = [input.name, input.title, input.active];
  const { rows } =
    id === null
      ? await db.query<Staff>(
          `INSERT INTO staff (name, title, active, position)
           VALUES ($1,$2,$3, (SELECT coalesce(max(position), 0) + 1 FROM staff)) RETURNING id, name, title, active`,
          values,
        )
      : await db.query<Staff>(
          'UPDATE staff SET name=$1, title=$2, active=$3 WHERE id=$4 RETURNING id, name, title, active',
          [...values, id],
        );
  if (!rows[0]) throw notFound('That team member');
  return rows[0];
}
