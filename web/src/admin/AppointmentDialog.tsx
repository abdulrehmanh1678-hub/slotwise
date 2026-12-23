import { useState } from 'react';
import { api } from '../api';
import { dateIn, dateTime, money, time, zonedToInstant } from '../format';
import { useAction, useLoad } from '../hooks';
import type { AppointmentDetail } from '../types';
import { Button, Dialog, ErrorNote, Field, Loading, StatusTag } from '../ui';
import type { Studio } from './Admin';

const EVENTS: Record<string, string> = {
  booked: 'Booked', rescheduled: 'Moved', cancelled: 'Cancelled', completed: 'Marked completed',
  no_show: 'Marked as a no-show', reopened: 'Set back to confirmed',
};

export function AppointmentDialog({
  id,
  studio,
  onClose,
  onChanged,
}: {
  id: string;
  studio: Studio;
  onClose: () => void;
  onChanged: () => void;
}) {
  const zone = studio.settings.timeZone;
  const { data: a, error, reload } = useLoad(() => api<AppointmentDetail>('GET', `/owner/appointments/${id}`), id);
  const [mode, setMode] = useState<'view' | 'move' | 'cancel'>('view');
  const action = useAction();
  const [openedAt] = useState(Date.now);

  const act = (path: string, body: object) =>
    action.run(async () => {
      await api('POST', `/owner/appointments/${id}/${path}`, body);
      setMode('view');
      reload();
      onChanged();
    });

  if (!a) {
    return (
      <Dialog title="Appointment" onClose={onClose}>
        {error ? <ErrorNote error={error} /> : <Loading what="the appointment" />}
      </Dialog>
    );
  }
  const started = Date.parse(a.startsAt) <= openedAt;

  return (
    <Dialog title={a.customerName} onClose={onClose}>
      <p>
        <StatusTag status={a.status} /> {a.serviceName} with {a.staffName}
        {a.priceCents > 0 && `, ${money(a.priceCents, studio.settings.currency)}`}
      </p>
      <p>{dateTime(a.startsAt, zone)} to {time(a.endsAt, zone)}</p>
      <p>
        <a href={`mailto:${a.customerEmail}`}>{a.customerEmail}</a>
        {a.customerPhone && <><br /><a href={`tel:${a.customerPhone}`}>{a.customerPhone}</a></>}
      </p>
      {a.notes && <p className="note">{a.notes}</p>}

      {mode === 'view' && a.status !== 'cancelled' && (
        <div className="row">
          {a.status === 'confirmed' ? (
            <>
              {started && <Button look="main" busy={action.busy} onClick={() => act('outcome', { status: 'completed' })}>Completed</Button>}
              {started && <Button busy={action.busy} onClick={() => act('outcome', { status: 'no_show' })}>No-show</Button>}
              <Button onClick={() => setMode('move')}>Move</Button>
              <Button look="danger" onClick={() => setMode('cancel')}>Cancel appointment</Button>
            </>
          ) : (
            <Button busy={action.busy} onClick={() => act('outcome', { status: 'confirmed' })}>Set back to confirmed</Button>
          )}
        </div>
      )}

      {mode === 'cancel' && (
        <>
          <p>This frees the time and records a message for {a.customerName}.</p>
          <div className="row">
            <Button look="danger" busy={action.busy} onClick={() => act('cancel', {})}>Cancel appointment</Button>
            <Button onClick={() => setMode('view')}>Keep it</Button>
          </div>
        </>
      )}

      {mode === 'move' && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const text = (name: string) => form.get(name) as string;
            void act('reschedule', {
              startsAt: new Date(zonedToInstant(`${text('date')}T${text('time')}`, zone)).toISOString(),
              staffId: Number(form.get('staff')),
            });
          }}
        >
          <div className="pair">
            <Field label="Date">{(p) => <input {...p} name="date" type="date" required defaultValue={dateIn(a.startsAt, zone)} />}</Field>
            <Field label="Start">
              {(p) => (
                <input
                  {...p} name="time" type="time" required
                  defaultValue={new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' }).format(new Date(a.startsAt))}
                />
              )}
            </Field>
          </div>
          <Field label="With">
            {(p) => (
              <select {...p} name="staff" defaultValue={a.staffId}>
                {studio.staff.filter((s) => s.active || s.id === a.staffId).map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            )}
          </Field>
          <div className="row">
            <Button type="submit" look="main" busy={action.busy}>Move appointment</Button>
            <Button onClick={() => { setMode('view'); action.clear(); }}>Back</Button>
          </div>
        </form>
      )}
      <ErrorNote error={action.error} />

      <h3>History</h3>
      <ol className="history">
        {a.events.map((e) => (
          <li key={`${e.at}${e.kind}`}>
            {EVENTS[e.kind] ?? e.kind} by {e.actor === 'owner' ? 'you' : 'the customer'}
            <small>{dateTime(e.at, zone)}</small>
          </li>
        ))}
      </ol>
    </Dialog>
  );
}
