import { type FormEvent, useState } from 'react';
import { api } from '../api';
import { addDays, clockToMinutes, dateIn, dateTime, formatDate, minutesToClock } from '../format';
import { useAction, useLoad } from '../hooks';
import type { Appointment, MinuteRange, StaffMember, TimeOff, WeekDay } from '../types';
import { Button, Dialog, ErrorNote, Field } from '../ui';
import type { Studio } from './Admin';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function TeamPage(studio: Studio) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="page-head">
        <h1>Team and hours</h1>
        <Button look="main" onClick={() => setAdding(true)}>Add team member</Button>
      </div>
      {studio.staff.length === 0 && <p className="empty">Add yourself first, then set your working hours.</p>}
      <div className="team">
        {studio.staff.map((s) => <Person key={s.id} person={s} onSaved={studio.reload} />)}
      </div>
      <TimeOffSection {...studio} />
      {adding && <PersonDialog person={null} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); studio.reload(); }} />}
    </>
  );
}

function PersonDialog({ person, onClose, onSaved }: { person: StaffMember | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: person?.name ?? '', title: person?.title ?? '', active: person?.active ?? true });
  const { busy, error, run } = useAction();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await (person ? api('PUT', `/owner/staff/${person.id}`, form) : api('POST', '/owner/staff', form));
      onSaved();
    });
  };
  return (
    <Dialog title={person ? 'Edit team member' : 'Add team member'} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Name" error={error?.fields.name}>
          {(p) => <input {...p} required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
        </Field>
        <Field label="Role (optional)" error={error?.fields.title}>
          {(p) => <input {...p} maxLength={80} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />}
        </Field>
        <label className="check">
          <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
          Takes online bookings
        </label>
        <ErrorNote error={error} />
        <div className="row">
          <Button type="submit" look="main" busy={busy}>Save</Button>
          <Button onClick={onClose}>Close</Button>
        </div>
      </form>
    </Dialog>
  );
}

function Person({ person, onSaved }: { person: StaffMember; onSaved: () => void }) {
  const [week, setWeek] = useState<WeekDay[]>(person.week);
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState(false);
  const { busy, error, run } = useAction();
  const change = (next: WeekDay[]) => {
    setSaved(false);
    setWeek(next);
  };
  const patch = (weekday: number, values: Partial<WeekDay>) =>
    change(week.map((d) => (d.weekday === weekday ? { ...d, ...values } : d)));

  return (
    <section className="person" aria-label={person.name}>
      <header>
        <h2>{person.name}</h2>
        <span>{person.active ? person.title : 'Not taking online bookings'}</span>
        <button type="button" className="text-button" onClick={() => setEditing(true)}>Edit</button>
      </header>
      {DAYS.map((name, i) => {
        const weekday = i + 1;
        const day = week.find((d) => d.weekday === weekday);
        return (
          <div key={name} className="hours-row">
            <label className="check">
              <input
                type="checkbox" checked={Boolean(day)}
                onChange={(e) =>
                  change(e.target.checked ? [...week, { weekday, start: 540, end: 1020, breaks: [] }] : week.filter((d) => d.weekday !== weekday))
                }
              />
              {name}
            </label>
            {day ? (
              <div className="hours">
                <Range label={name} value={day} onChange={(r) => patch(weekday, r)} />
                {day.breaks.map((b, index) => (
                  <span key={index} className="break">
                    Break
                    <Range
                      label={`${name} break`} value={b}
                      onChange={(r) => patch(weekday, { breaks: day.breaks.map((x, j) => (j === index ? r : x)) })}
                    />
                    <button
                      type="button" className="icon-button" aria-label={`Remove ${name} break`}
                      onClick={() => patch(weekday, { breaks: day.breaks.filter((_, j) => j !== index) })}
                    >
                      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg>
                    </button>
                  </span>
                ))}
                <button
                  type="button" className="text-button"
                  onClick={() => {
                    const middle = Math.round((day.start + day.end) / 2 / 30) * 30;
                    patch(weekday, { breaks: [...day.breaks, { start: middle, end: Math.min(day.end, middle + 30) }] });
                  }}
                >
                  Add break
                </button>
              </div>
            ) : (
              <span className="hint">Off</span>
            )}
          </div>
        );
      })}
      <ErrorNote error={error} />
      <div className="row">
        <Button
          look="main" busy={busy}
          onClick={() => run(async () => {
            setWeek(await api<WeekDay[]>('PUT', `/owner/staff/${person.id}/week`, week));
            setSaved(true);
            onSaved();
          })}
        >
          Save hours
        </Button>
        <span role="status" className="hint">{saved && 'Hours saved'}</span>
      </div>
      {editing && <PersonDialog person={person} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); onSaved(); }} />}
    </section>
  );
}

function Range({ label, value, onChange }: { label: string; value: MinuteRange; onChange: (r: MinuteRange) => void }) {
  return (
    <span className="range">
      <input
        type="time" step={300} required aria-label={`${label} from`} value={minutesToClock(value.start)}
        onChange={(e) => e.target.value && onChange({ start: clockToMinutes(e.target.value), end: value.end })}
      />
      to
      <input
        type="time" step={300} required aria-label={`${label} until`} value={minutesToClock(value.end)}
        onChange={(e) => e.target.value && onChange({ start: value.start, end: clockToMinutes(e.target.value, true) })}
      />
    </span>
  );
}

function describe(t: TimeOff): string {
  const [from, fromTime] = t.startsLocal.split('T') as [string, string];
  const [to, toTime] = t.endsLocal.split('T') as [string, string];
  const day = (d: string) => formatDate(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  if (fromTime === '00:00' && toTime === '00:00') {
    const last = addDays(to, -1);
    return last === from ? day(from) : `${day(from)} to ${day(last)}`;
  }
  return from === to ? `${day(from)}, ${fromTime} to ${toTime}` : `${day(from)} ${fromTime} to ${day(to)} ${toTime}`;
}

function TimeOffSection({ settings, staff }: Studio) {
  const { data, error: loadError, reload } = useLoad(() => api<TimeOff[]>('GET', '/owner/time-off'), 'time-off');
  const [form, setForm] = useState(() => {
    const today = dateIn(Date.now(), settings.timeZone);
    return { who: 'all', from: today, to: today, allDay: true, start: '09:00', end: '12:00', reason: '' };
  });
  const [conflicts, setConflicts] = useState<Appointment[]>([]);
  const { busy, error, run } = useAction();
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await api<{ conflicts: Appointment[] }>('POST', '/owner/time-off', {
        staffId: form.who === 'all' ? null : Number(form.who),
        startsLocal: `${form.from}T${form.allDay ? '00:00' : form.start}`,
        endsLocal: form.allDay ? `${addDays(form.to, 1)}T00:00` : `${form.to}T${form.end}`,
        reason: form.reason,
      });
      setConflicts(result.conflicts);
      setForm((f) => ({ ...f, reason: '' }));
      reload();
    });
  };

  return (
    <section className="panel wide">
      <h2>Days off and closures</h2>
      <ErrorNote error={loadError} />
      {data?.length === 0 && <p className="hint">Nothing planned.</p>}
      <ul className="plain-list">
        {data?.map((t) => (
          <li key={t.id}>
            <b>{t.staffId === null ? 'Everyone' : staff.find((s) => s.id === t.staffId)?.name}</b>
            <span>{describe(t)}</span>
            <span className="hint">{t.reason}</span>
            <button type="button" className="text-button" onClick={() => run(async () => { await api('DELETE', `/owner/time-off/${t.id}`); reload(); })}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      {conflicts.length > 0 && (
        <div className="note bad" role="alert">
          <p>
            {conflicts.length === 1 ? 'One appointment is' : `${conflicts.length} appointments are`} already booked in
            that time. Move or cancel {conflicts.length === 1 ? 'it' : 'them'} under Appointments:
          </p>
          <ul>
            {conflicts.map((a) => (
              <li key={a.id}>{a.customerName}, {dateTime(a.startsAt, settings.timeZone)} with {a.staffName}</li>
            ))}
          </ul>
        </div>
      )}
      <form onSubmit={submit} className="inline-form">
        <Field label="Who">
          {(p) => (
            <select {...p} value={form.who} onChange={set('who')}>
              <option value="all">Everyone</option>
              {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
        </Field>
        <Field label="First day">{(p) => <input {...p} type="date" required value={form.from} onChange={set('from')} />}</Field>
        <Field label="Last day">{(p) => <input {...p} type="date" required min={form.from} value={form.to} onChange={set('to')} />}</Field>
        <Field label="Reason (only you see this)">{(p) => <input {...p} maxLength={120} value={form.reason} onChange={set('reason')} />}</Field>
        <label className="check">
          <input type="checkbox" checked={form.allDay} onChange={(e) => setForm({ ...form, allDay: e.target.checked })} />
          Whole days
        </label>
        {!form.allDay && (
          <>
            <Field label="From">{(p) => <input {...p} type="time" required value={form.start} onChange={set('start')} />}</Field>
            <Field label="Until">{(p) => <input {...p} type="time" required value={form.end} onChange={set('end')} />}</Field>
          </>
        )}
        <Button type="submit" busy={busy}>Add time off</Button>
      </form>
      {error && <p className="note bad" role="alert">{Object.values(error.fields)[0] ?? error.message}</p>}
    </section>
  );
}
