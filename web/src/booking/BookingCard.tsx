import { dateIn, formatDate, longDate, money, time, zoneName } from '../format';
import type { Booking, PublicBusiness } from '../types';
import { StatusTag } from '../ui';

/** The appointment as a tear-off calendar leaf with its details beside it. */
export function BookingCard({ booking, business }: { booking: Booking; business: PublicBusiness }) {
  const zone = booking.timeZone;
  const date = dateIn(booking.startsAt, zone);
  const live = booking.status === 'confirmed';
  return (
    <div className={live ? 'ticket' : 'ticket off'}>
      <div className="leaf" aria-hidden="true">
        <span>{formatDate(date, { month: 'short' })}</span>
        <b>{formatDate(date, { day: 'numeric' })}</b>
        <span>{formatDate(date, { weekday: 'short' })}</span>
      </div>
      <div className="ticket-text">
        {!live && <StatusTag status={booking.status} />}
        <h2>{booking.serviceName}</h2>
        <p>
          {longDate(date)}, {time(booking.startsAt, zone)} to {time(booking.endsAt, zone)}
          {zone !== business.timeZone && ` (${zoneName(zone)} time)`}
        </p>
        <p>
          With {booking.staffName}
          {booking.priceCents > 0 && `, ${money(booking.priceCents, business.currency)}`}
        </p>
        {business.address && <p>{business.address}</p>}
        <p>
          <a className="button plain" href={`/api/manage/${booking.token}/appointment.ics`} download="appointment.ics">
            {live ? 'Add to calendar' : 'Update my calendar'}
          </a>
        </p>
      </div>
    </div>
  );
}
