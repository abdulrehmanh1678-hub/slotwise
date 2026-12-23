import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api, query } from '../api';
import { dateTime, duration, money, zoneName } from '../format';
import { useAction } from '../hooks';
import type { Booking, PublicService, Shop, SlotDays } from '../types';
import { Button, ErrorNote, Field } from '../ui';
import { BookingCard } from './BookingCard';
import { Shell } from './Shell';
import { SlotPicker, visitorZone } from './SlotPicker';

export const BookingPage = () => <Shell title="Book an appointment">{(shop) => <Flow shop={shop} />}</Shell>;

function Flow({ shop }: { shop: Shop }) {
  const { business, services, staff } = shop;
  const [service, setService] = useState<PublicService | null>(null);
  const [staffId, setStaffId] = useState<number | null>(null);
  const [zone, setZone] = useState(visitorZone);
  const [slot, setSlot] = useState<string | null>(null);
  const [step, setStep] = useState<'service' | 'time' | 'details'>('service');
  const [booked, setBooked] = useState<Booking | null>(null);
  const [round, setRound] = useState(0);
  const [taken, setTaken] = useState(false);

  // Move focus to the new step, so keyboard and screen reader users follow along.
  const heading = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current) heading.current?.focus();
    mounted.current = true;
  }, [step, booked]);

  if (booked) {
    return (
      <section className="panel">
        <h1 ref={heading} tabIndex={-1}>You're booked</h1>
        <BookingCard booking={booked} business={business} />
        <p>
          <a href={`/manage/${booked.token}`}>Change or cancel this booking</a>. Keep that link: anyone who has it can
          change the appointment.
        </p>
      </section>
    );
  }

  const person = staff.find((s) => s.id === staffId);

  return (
    <>
      <ol className="steps" aria-label="Progress">
        {(
          [
            ['service', 'Service', service?.name],
            ['time', 'Time', slot && dateTime(slot, zone)],
            ['details', 'Your details', null],
          ] as const
        ).map(([key, label, value], i) => {
          const reachable = key === 'service' || (key === 'time' && service) || (key === 'details' && slot);
          return (
            <li key={key} aria-current={step === key ? 'step' : undefined}>
              <button type="button" disabled={!reachable || step === key} onClick={() => setStep(key)}>
                <b>{i + 1}</b>
                <span>
                  {label}
                  {value && step !== key && <small>{value}</small>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {step === 'service' && (
        <section>
          <h1 ref={heading} tabIndex={-1}>What would you like to book?</h1>
          {services.length === 0 && <p className="empty">Online booking isn't open yet. Please check back soon.</p>}
          <ul className="services">
            {services.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => {
                    setService(s);
                    if (staffId !== null && !s.staffIds.includes(staffId)) setStaffId(null);
                    setSlot(null);
                    setTaken(false);
                    setStep('time');
                  }}
                >
                  <span className="service-name">{s.name}</span>
                  <span className="service-text">{s.description}</span>
                  <span className="service-time">{duration(s.durationMin)}</span>
                  <span className="service-price">{s.priceCents ? money(s.priceCents, business.currency) : 'Free'}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {step === 'time' && service && (
        <section>
          <h1 ref={heading} tabIndex={-1}>When suits you?</h1>
          {taken && <p className="note bad" role="alert">Someone just took that time. Here is what's still open.</p>}
          <fieldset className="people">
            <legend>With</legend>
            {[{ id: null, name: 'Anyone', title: 'Most open times' }, ...staff.filter((s) => service.staffIds.includes(s.id))].map(
              (s) => (
                <label key={s.id ?? 'any'}>
                  <input
                    type="radio" name="staff" checked={staffId === s.id}
                    onChange={() => {
                      setStaffId(s.id);
                      setSlot(null);
                    }}
                  />
                  <span>
                    {s.name}
                    <small>{s.title}</small>
                  </span>
                </label>
              ),
            )}
          </fieldset>
          <SlotPicker
            load={(from, days, tz) =>
              api<{ days: SlotDays }>(
                'GET',
                `/availability${query({ service: service.id, staff: staffId ?? 'any', from, days, tz })}`,
              )
            }
            loadKey={`${service.id}|${staffId}|${round}`}
            zone={zone}
            onZone={setZone}
            businessZone={business.timeZone}
            maxAdvanceDays={business.maxAdvanceDays}
            selected={slot}
            onSelect={(s) => {
              setSlot(s);
              setTaken(false);
              setStep('details');
            }}
          />
        </section>
      )}

      {step === 'details' && service && slot && (
        <section className="panel">
          <h1 ref={heading} tabIndex={-1}>Who is it for?</h1>
          <p className="summary">
            <strong>{service.name}</strong> {person ? `with ${person.name}` : 'with whoever is free'}
            <br />
            {dateTime(slot, zone)}
            {zone !== business.timeZone && ` (${zoneName(zone)} time)`}
          </p>
          <Details
            service={service}
            staffId={staffId}
            slot={slot}
            zone={zone}
            onBooked={setBooked}
            onTaken={() => {
              setSlot(null);
              setRound((r) => r + 1);
              setTaken(true);
              setStep('time');
            }}
          />
        </section>
      )}
    </>
  );
}

function Details(props: {
  service: PublicService;
  staffId: number | null;
  slot: string;
  zone: string;
  onBooked: (booking: Booking) => void;
  onTaken: () => void;
}) {
  const { busy, error, run } = useAction();
  // One key per attempt at this slot: pressing twice, or retrying after a lost answer, books once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [customer, setCustomer] = useState({ name: '', email: '', phone: '', notes: '' });
  const set = (key: keyof typeof customer) => (event: { target: { value: string } }) =>
    setCustomer((c) => ({ ...c, [key]: event.target.value }));
  const fieldError = (key: string) => error?.fields[`customer.${key}`];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      try {
        props.onBooked(
          await api<Booking>('POST', '/bookings', {
            idempotencyKey,
            serviceId: props.service.id,
            staffId: props.staffId,
            startsAt: props.slot,
            timeZone: props.zone,
            customer,
          }),
        );
      } catch (e) {
        if ((e as { code?: string }).code === 'slot_taken') props.onTaken();
        else throw e;
      }
    });
  };

  return (
    <form onSubmit={submit} noValidate>
      <Field label="Name" error={fieldError('name')}>
        {(p) => <input {...p} autoComplete="name" value={customer.name} onChange={set('name')} />}
      </Field>
      <Field label="Email" error={fieldError('email')}>
        {(p) => <input {...p} type="email" autoComplete="email" value={customer.email} onChange={set('email')} />}
      </Field>
      <Field label="Phone (optional)" error={fieldError('phone')}>
        {(p) => <input {...p} type="tel" autoComplete="tel" value={customer.phone} onChange={set('phone')} />}
      </Field>
      <Field label="Anything we should know? (optional)" error={fieldError('notes')}>
        {(p) => <textarea {...p} rows={3} value={customer.notes} onChange={set('notes')} />}
      </Field>
      <ErrorNote error={error} />
      <Button type="submit" look="main" busy={busy}>
        {busy ? 'Booking…' : 'Book appointment'}
      </Button>
    </form>
  );
}
