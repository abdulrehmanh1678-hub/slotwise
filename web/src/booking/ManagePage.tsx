import { useState } from 'react';
import { api, query } from '../api';
import { dateTime, duration } from '../format';
import { useAction, useLoad } from '../hooks';
import type { Booking, Shop, SlotDays } from '../types';
import { Button, Dialog, ErrorNote, Link, Loading } from '../ui';
import { BookingCard } from './BookingCard';
import { Shell } from './Shell';
import { SlotPicker } from './SlotPicker';

export const ManagePage = ({ token }: { token: string }) => (
  <Shell title="Your booking">{(shop) => <Manage token={token} shop={shop} />}</Shell>
);

function Manage({ token, shop }: { token: string; shop: Shop }) {
  const { business } = shop;
  const path = `/manage/${token}`;
  const { data, error, loading } = useLoad(() => api<Booking>('GET', path), path);
  const [updated, setUpdated] = useState<Booking | null>(null);
  const [mode, setMode] = useState<'view' | 'move' | 'cancel'>('view');
  const [message, setMessage] = useState('');
  const [zone, setZone] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const action = useAction();

  if (loading) return <Loading what="your booking" />;
  const booking = updated ?? data;
  if (!booking) {
    return (
      <section className="panel">
        <h1>We can't find that booking</h1>
        {error?.status === 404 ? (
          <p>Check that the whole link was copied, or <Link href="/">make a new booking</Link>.</p>
        ) : (
          <ErrorNote error={error} />
        )}
      </section>
    );
  }

  const move = (startsAt: string) =>
    action.run(async () => {
      try {
        setUpdated(await api<Booking>('POST', `${path}/reschedule`, { startsAt }));
        setMessage('Your booking has a new time.');
        setMode('view');
      } finally {
        setSlot(null);
        setRound((r) => r + 1); // fresh times, whether it worked or someone else was faster
      }
    });

  return (
    <section className="panel wide">
      <h1>Your booking</h1>
      <div role="status">{message && <p className="note good">{message}</p>}</div>
      <BookingCard booking={booking} business={business} />

      {booking.canChange && mode !== 'move' && (
        <div className="row">
          <Button look="main" onClick={() => { setMode('move'); setMessage(''); action.clear(); }}>Pick a new time</Button>
          <Button look="danger" onClick={() => { setMode('cancel'); action.clear(); }}>Cancel booking</Button>
        </div>
      )}
      {booking.status === 'confirmed' && !booking.canChange && (
        <p className="note">
          Changes close {duration(business.changeCutoffMin)} before the appointment. Please contact {business.name} directly.
        </p>
      )}
      {booking.status === 'cancelled' && <p><Link href="/">Book another appointment</Link></p>}

      {mode === 'move' && (
        <>
          <h2>Pick a new time with {booking.staffName}</h2>
          <ErrorNote error={action.error} />
          <SlotPicker
            load={(from, days, tz) => api<{ days: SlotDays }>('GET', `${path}/availability${query({ from, days, tz })}`)}
            loadKey={`${token}|${round}`}
            zone={zone ?? booking.timeZone}
            onZone={setZone}
            businessZone={business.timeZone}
            maxAdvanceDays={business.maxAdvanceDays}
            selected={slot}
            onSelect={setSlot}
          />
          <div className="row sticky">
            <Button look="main" busy={action.busy} disabled={!slot} onClick={() => slot && move(slot)}>
              {slot ? `Move to ${dateTime(slot, zone ?? booking.timeZone)}` : 'Choose a time first'}
            </Button>
            <Button onClick={() => { setMode('view'); setSlot(null); }}>Keep my current time</Button>
          </div>
        </>
      )}

      {mode === 'cancel' && (
        <Dialog title="Cancel this booking?" onClose={() => setMode('view')}>
          <p>{booking.serviceName}, {dateTime(booking.startsAt, booking.timeZone)}. The time goes back on sale right away.</p>
          <ErrorNote error={action.error} />
          <div className="row">
            <Button
              look="danger" busy={action.busy}
              onClick={() =>
                action.run(async () => {
                  setUpdated(await api<Booking>('POST', `${path}/cancel`, {}));
                  setMessage('Your booking is cancelled.');
                  setMode('view');
                })
              }
            >
              Cancel booking
            </Button>
            <Button onClick={() => setMode('view')}>Keep it</Button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
