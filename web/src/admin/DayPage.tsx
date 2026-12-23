import { useEffect, useState } from 'react';
import { api, query } from '../api';
import { addDays, dateIn, longDate, money, time } from '../format';
import { useLoad } from '../hooks';
import type { Appointment, DayView, Overview } from '../types';
import { Button, ErrorNote, Loading } from '../ui';
import type { Studio } from './Admin';
import { AppointmentDialog } from './AppointmentDialog';
import { NewAppointment } from './NewAppointment';

const HOUR = 3_600_000;
const HOUR_PX = 68;

export function DayPage(studio: Studio) {
  const zone = studio.settings.timeZone;
  const [date, setDate] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ staffId?: number; at?: string } | null>(null);
  const day = useLoad(() => api<DayView>('GET', `/owner/day${date ? query({ date }) : ''}`), `day|${date}`);
  const stats = useLoad(() => api<Overview>('GET', '/owner/overview'), 'overview');
  const refresh = () => {
    day.reload();
    stats.reload();
  };
  const [openedAt] = useState(Date.now);
  const shown = date ?? day.data?.today ?? dateIn(openedAt, zone);
  const today = day.data?.today;

  return (
    <>
      <div className="page-head">
        <h1>{longDate(shown)}</h1>
        <div className="row">
          <Button aria-label="Previous day" onClick={() => setDate(addDays(shown, -1))}>←</Button>
          <Button disabled={shown === today} onClick={() => setDate(today ?? null)}>Today</Button>
          <Button aria-label="Next day" onClick={() => setDate(addDays(shown, 1))}>→</Button>
          <input
            type="date" aria-label="Go to date" value={shown}
            onChange={(e) => e.target.value && setDate(e.target.value)}
          />
          <Button look="main" onClick={() => setDraft({})}>New appointment</Button>
        </div>
      </div>
      {stats.data && <Stats data={stats.data} currency={studio.settings.currency} />}
      <ErrorNote error={day.error} />
      {day.data ? (
        <Timeline day={day.data} onOpen={setOpen} onEmpty={(staffId, at) => setDraft({ staffId, at })} />
      ) : (
        !day.error && <Loading what="the day" />
      )}
      {open && <AppointmentDialog id={open} studio={studio} onClose={() => setOpen(null)} onChanged={refresh} />}
      {draft && (
        <NewAppointment
          studio={studio} date={shown} {...draft} onClose={() => setDraft(null)}
          onBooked={() => { setDraft(null); refresh(); }}
        />
      )}
    </>
  );
}

function Stats({ data, currency }: { data: Overview; currency: string }) {
  const { week, noShows } = data;
  return (
    <dl className="stats">
      <div><dt>Booked this week</dt><dd>{week.bookings}</dd></div>
      <div><dt>Value this week</dt><dd>{money(week.valueCents, currency)}</dd></div>
      <div>
        <dt>Working time filled</dt>
        <dd>{Math.round(week.bookedShare * 100)}%</dd>
      </div>
      <div>
        <dt>No-shows, last 30 days</dt>
        <dd>{noShows.missed} <small>of {noShows.total}</small></dd>
      </div>
    </dl>
  );
}

function Timeline({
  day,
  onOpen,
  onEmpty,
}: {
  day: DayView;
  onOpen: (id: string) => void;
  onEmpty: (staffId: number, at: string) => void;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  if (day.staff.length === 0) return <p className="empty">Add your first team member under Team and hours.</p>;

  // Positions come from instants, so a 23- or 25-hour day still lines up.
  const midnight = Date.parse(day.start);
  const edges = day.staff.flatMap((s) => [
    ...s.open.flatMap((o) => [Date.parse(o.start), Date.parse(o.end)]),
    ...s.appointments.flatMap((a) => [Date.parse(a.startsAt), Date.parse(a.endsAt)]),
  ]);
  const closed = edges.length === 0;
  const from = closed ? midnight + 9 * HOUR : midnight + Math.floor((Math.min(...edges) - midnight) / HOUR) * HOUR;
  const to = closed ? midnight + 17 * HOUR : midnight + Math.ceil((Math.max(...edges) - midnight) / HOUR) * HOUR;
  const y = (instant: number) => ((instant - from) / HOUR) * HOUR_PX;
  const hours = Array.from({ length: Math.round((to - from) / HOUR) + 1 }, (_, i) => from + i * HOUR);

  return (
    <div className="timeline" style={{ '--columns': day.staff.length } as React.CSSProperties}>
      <div className="lane-head corner" />
      {day.staff.map((s) => (
        <div key={s.id} className="lane-head">
          <b>{s.name}</b>
          <small>{s.open.length === 0 ? 'Off today' : s.title}</small>
        </div>
      ))}
      <div className="axis" style={{ height: y(to) }}>
        {hours.map((h) => (
          <span key={h} style={{ top: y(h) }}>{time(h, day.timeZone).replace(':00', '')}</span>
        ))}
      </div>
      {day.staff.map((s) => (
        <div key={s.id} className="lane" style={{ height: y(to) }}>
          {s.open.map((o) => (
            <button
              key={o.start} type="button" className="open-block"
              aria-label={`Book ${s.name}, open ${time(o.start, day.timeZone)} to ${time(o.end, day.timeZone)}`}
              style={{
                top: y(Date.parse(o.start)),
                height: y(Date.parse(o.end)) - y(Date.parse(o.start)),
                backgroundPositionY: -y(Date.parse(o.start)), // keeps the lines on the hour
              }}
              onClick={(event) => {
                const offset = event.detail === 0 ? 0 : event.clientY - event.currentTarget.getBoundingClientRect().top;
                const quarter = Math.floor((offset / HOUR_PX) * 4) * (HOUR / 4);
                onEmpty(s.id, new Date(Date.parse(o.start) + quarter).toISOString());
              }}
            />
          ))}
          {s.appointments.map((a) => (
            <Block key={a.id} a={a} top={y(Date.parse(a.startsAt))} bottom={y(Date.parse(a.endsAt))} zone={day.timeZone} onOpen={onOpen} />
          ))}
          {now > from && now < to && <div className="now" style={{ top: y(now) }} />}
        </div>
      ))}
    </div>
  );
}

function Block(props: { a: Appointment; top: number; bottom: number; zone: string; onOpen: (id: string) => void }) {
  const { a, top, bottom, zone, onOpen } = props;
  const height = bottom - top;
  return (
    <button
      type="button" className={`block ${a.status}${height < 40 ? ' short' : ''}`}
      style={{ top, height: height - 2 }} onClick={() => onOpen(a.id)}
    >
      <b>{a.customerName}</b>
      <span>
        <time dateTime={a.startsAt}>{time(a.startsAt, zone)}</time> {a.serviceName}
      </span>
      {a.status === 'no_show' && <em>No-show</em>}
    </button>
  );
}
