import { DateTime } from 'luxon';
import type { Context } from '../context.js';
import { type Db, transaction } from '../db.js';
import { MINUTE } from '../core/slots.js';
import { type Appointment, listAppointments } from './appointments.js';
import { type Business, getBusiness } from './catalog.js';
import { manageToken } from './tokens.js';

export interface Message {
  id: string;
  kind: string;
  recipient: string;
  subject: string;
  body: string;
}

/**
 * Where messages go. The one implementation here only writes a log line; to
 * send real email, implement this with your provider and pass it to the app.
 */
export interface Notifier {
  send(message: Message): Promise<void>;
}

export class LogNotifier implements Notifier {
  constructor(private readonly log: (line: string) => void) {}
  send(message: Message): Promise<void> {
    // The text stays in the outbox table. Names and addresses stay out of the logs.
    this.log(`notification #${message.id} (${message.kind}) recorded, not emailed`);
    return Promise.resolve();
  }
}

export type Kind = 'booked' | 'rescheduled' | 'cancelled' | 'reminder';

const when = (a: Appointment, zone: string) =>
  DateTime.fromJSDate(a.startsAt, { zone }).toFormat("cccc d LLLL yyyy 'at' h:mm a (ZZZZ)", { locale: 'en' });

const HEADLINES: Record<Kind, { subject: string; opening: string }> = {
  booked: { subject: 'Booking confirmed', opening: 'Your appointment is booked.' },
  rescheduled: { subject: 'Booking moved', opening: 'Your appointment has a new time.' },
  cancelled: { subject: 'Booking cancelled', opening: 'Your appointment has been cancelled.' },
  reminder: { subject: 'Reminder', opening: 'Your appointment is coming up.' },
};

export function customerMessage(kind: Kind, a: Appointment, business: Business, manageUrl: string) {
  const { subject, opening } = HEADLINES[kind];
  const lines = [
    `Hi ${a.customerName},`,
    '',
    opening,
    '',
    `${a.serviceName} with ${a.staffName}`,
    when(a, a.customerZone),
  ];
  if (business.address) lines.push(business.address);
  lines.push('', kind === 'cancelled' ? `Book again: ${new URL('/', manageUrl).href}` : `Change or cancel: ${manageUrl}`);
  lines.push('', business.name);
  return { subject: `${subject}: ${a.serviceName} at ${business.name}`, body: lines.join('\n') };
}

/** Records the messages for a change, inside the transaction that makes the change. */
export async function queueMessages(
  tx: Db,
  ctx: Context,
  kind: Kind,
  a: Appointment,
  options: { tellOwner: boolean },
): Promise<void> {
  const business = await getBusiness(tx);
  const manageUrl = `${ctx.config.publicUrl}/manage/${manageToken(ctx.config.secret, a.id)}`;
  const add = (name: string, recipient: string, subject: string, body: string) =>
    tx.query(
      `INSERT INTO outbox (appointment_id, kind, sequence, recipient, subject, body, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
      [a.id, name, a.sequence, recipient, subject, body, new Date(ctx.now())],
    );

  const message = customerMessage(kind, a, business, manageUrl);
  await add(kind, a.customerEmail, message.subject, message.body);

  if (options.tellOwner) {
    const { rows } = await tx.query<{ email: string }>('SELECT email FROM owners ORDER BY id LIMIT 1');
    if (rows[0]) {
      const verb = { booked: 'booked', rescheduled: 'moved', cancelled: 'cancelled', reminder: '' }[kind];
      await add(
        `owner_${kind}`,
        rows[0].email,
        `${a.customerName} ${verb} ${a.serviceName}`,
        `${a.customerName} ${verb} ${a.serviceName} with ${a.staffName}.\n${when(a, business.timeZone)}`,
      );
    }
  }
}

/** Hands waiting messages to the notifier. SKIP LOCKED lets several instances share the work. */
export async function deliverPending(ctx: Context, limit = 50): Promise<number> {
  return transaction(ctx.db, async (tx) => {
    const { rows } = await tx.query<Message>(
      `SELECT id, kind, recipient, subject, body FROM outbox
       WHERE delivered_at IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    const sent: string[] = [];
    for (const message of rows) {
      try {
        await ctx.notifier.send(message);
        sent.push(message.id);
      } catch {
        // Left in the outbox; the next run tries again.
      }
    }
    await tx.query('UPDATE outbox SET delivered_at = $2 WHERE id = ANY($1::bigint[])', [sent, new Date(ctx.now())]);
    return sent.length;
  });
}

/**
 * Queues a reminder for each appointment that has entered the reminder window.
 * One booked inside the window is skipped: its confirmation just went out.
 */
export async function queueReminders(ctx: Context): Promise<number> {
  const business = await getBusiness(ctx.db);
  if (business.reminderLeadMin === 0) return 0;
  const now = ctx.now();
  const lead = business.reminderLeadMin * MINUTE;
  const due = await listAppointments(ctx.db, {
    where: `a.status = 'confirmed' AND a.starts_at > $1 AND a.starts_at <= $2
            AND a.updated_at < a.starts_at - make_interval(mins => $3)
            AND NOT EXISTS (SELECT 1 FROM outbox o
                            WHERE o.appointment_id = a.id AND o.kind = 'reminder' AND o.sequence = a.sequence)`,
    params: [new Date(now), new Date(now + lead), business.reminderLeadMin],
  });
  for (const appointment of due) await queueMessages(ctx.db, ctx, 'reminder', appointment, { tellOwner: false });
  return due.length;
}
