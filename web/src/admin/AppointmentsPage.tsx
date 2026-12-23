import { useDeferredValue, useState } from 'react';
import { api, query } from '../api';
import { dateIn, longDate, time } from '../format';
import { useLoad } from '../hooks';
import type { Appointment } from '../types';
import { ErrorNote, Loading, StatusTag } from '../ui';
import type { Studio } from './Admin';
import { AppointmentDialog } from './AppointmentDialog';

const VIEWS = [['upcoming', 'Upcoming'], ['past', 'Past'], ['cancelled', 'Cancelled']] as const;

export function AppointmentsPage(studio: Studio) {
  const zone = studio.settings.timeZone;
  const [show, setShow] = useState<(typeof VIEWS)[number][0]>('upcoming');
  const [search, setSearch] = useState('');
  const term = useDeferredValue(search);
  const [open, setOpen] = useState<string | null>(null);
  const { data, error, reload } = useLoad(
    () => api<Appointment[]>('GET', `/owner/appointments${query({ show, search: term })}`),
    `${show}|${term}`,
  );
  const byDay = new Map<string, Appointment[]>();
  for (const a of data ?? []) {
    const date = dateIn(a.startsAt, zone);
    byDay.set(date, [...(byDay.get(date) ?? []), a]);
  }

  return (
    <>
      <div className="page-head">
        <h1>Appointments</h1>
        <div className="row">
          <div className="segments" role="group" aria-label="Show">
            {VIEWS.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={show === value} onClick={() => setShow(value)}>{label}</button>
            ))}
          </div>
          <input
            type="search" aria-label="Search by name, email or service" placeholder="Name, email or service"
            value={search} onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>
      <ErrorNote error={error} />
      {!data && !error && <Loading what="appointments" />}
      {data?.length === 0 && <p className="empty">{term ? `Nothing matches "${term}".` : 'Nothing here yet.'}</p>}
      {[...byDay].map(([date, list]) => (
        <section key={date} className="day-group">
          <h2>{longDate(date)}</h2>
          <ul className="rows">
            {list.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => setOpen(a.id)}>
                  <time dateTime={a.startsAt}>{time(a.startsAt, zone)}</time>
                  <b>{a.customerName}</b>
                  <span>{a.serviceName} with {a.staffName}</span>
                  <StatusTag status={a.status} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {data?.length === 200 && <p className="hint">Showing the first 200. Search to narrow it down.</p>}
      {open && <AppointmentDialog id={open} studio={studio} onClose={() => setOpen(null)} onChanged={reload} />}
    </>
  );
}
