import { type FormEvent, useState } from 'react';
import { api } from '../api';
import { dateIn, duration, zonedToInstant } from '../format';
import { useAction } from '../hooks';
import { Button, Dialog, ErrorNote, Field } from '../ui';
import type { Studio } from './Admin';

const clock = (instant: string, zone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' }).format(new Date(instant));

/** Lets the owner book any time that is free, inside opening hours or not. */
export function NewAppointment({
  studio,
  date,
  staffId,
  at,
  onClose,
  onBooked,
}: {
  studio: Studio;
  date: string;
  staffId?: number;
  at?: string;
  onClose: () => void;
  onBooked: () => void;
}) {
  const zone = studio.settings.timeZone;
  const services = studio.services.filter((s) => s.active && s.staffIds.length > 0);
  const { busy, error, run } = useAction();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [form, setForm] = useState(() => {
    const service = services.find((s) => staffId === undefined || s.staffIds.includes(staffId)) ?? services[0];
    return {
      serviceId: service?.id ?? 0,
      staffId: staffId ?? service?.staffIds[0] ?? 0,
      date: at ? dateIn(at, zone) : date,
      time: at ? clock(at, zone) : '10:00',
      name: '', email: '', phone: '', notes: '',
    };
  });
  const service = services.find((s) => s.id === form.serviceId);
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: event.target.value }));

  if (!service) {
    return (
      <Dialog title="New appointment" onClose={onClose}>
        <p>Add a service and choose who offers it first.</p>
      </Dialog>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api('POST', '/owner/appointments', {
        idempotencyKey,
        serviceId: form.serviceId,
        staffId: form.staffId,
        startsAt: new Date(zonedToInstant(`${form.date}T${form.time}`, zone)).toISOString(),
        timeZone: zone,
        customer: { name: form.name, email: form.email, phone: form.phone, notes: form.notes },
      });
      onBooked();
    });
  };

  return (
    <Dialog title="New appointment" onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Service">
          {(p) => (
            <select
              {...p} value={form.serviceId}
              onChange={(e) => {
                const next = services.find((s) => s.id === Number(e.target.value))!;
                setForm((f) => ({
                  ...f,
                  serviceId: next.id,
                  staffId: next.staffIds.includes(f.staffId) ? f.staffId : next.staffIds[0]!,
                }));
              }}
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({duration(s.durationMin)})</option>
              ))}
            </select>
          )}
        </Field>
        <Field label="With">
          {(p) => (
            <select {...p} value={form.staffId} onChange={(e) => setForm((f) => ({ ...f, staffId: Number(e.target.value) }))}>
              {studio.staff.filter((s) => service.staffIds.includes(s.id)).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          )}
        </Field>
        <div className="pair">
          <Field label="Date">{(p) => <input {...p} type="date" required value={form.date} onChange={set('date')} />}</Field>
          <Field label="Start">{(p) => <input {...p} type="time" required value={form.time} onChange={set('time')} />}</Field>
        </div>
        <Field label="Customer name" error={error?.fields['customer.name']}>
          {(p) => <input {...p} required value={form.name} onChange={set('name')} />}
        </Field>
        <div className="pair">
          <Field label="Email" error={error?.fields['customer.email']}>
            {(p) => <input {...p} type="email" required value={form.email} onChange={set('email')} />}
          </Field>
          <Field label="Phone (optional)" error={error?.fields['customer.phone']}>
            {(p) => <input {...p} type="tel" value={form.phone} onChange={set('phone')} />}
          </Field>
        </div>
        <Field label="Notes (optional)">{(p) => <textarea {...p} rows={2} value={form.notes} onChange={set('notes')} />}</Field>
        <ErrorNote error={error} />
        <div className="row">
          <Button type="submit" look="main" busy={busy}>Book appointment</Button>
          <Button onClick={onClose}>Close</Button>
        </div>
      </form>
    </Dialog>
  );
}
