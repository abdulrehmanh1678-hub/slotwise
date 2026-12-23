# Slotwise

[![CI](https://github.com/abdulrehmanh1678-hub/slotwise/actions/workflows/ci.yml/badge.svg)](https://github.com/abdulrehmanh1678-hub/slotwise/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%20|%2017-336791)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

Appointment booking for small businesses such as salons, tutors and clinics, on your own server.
Customers pick a service and a time on a public page. The owner runs the day from a dashboard.
Two people can never end up with the same slot, and that is enforced by the database, not by hope.

![Choosing a time on the booking page](docs/times.png)

## What it does

**For customers**

- Choose a service, a person (or "anyone") and a time from a month calendar
- See times in their own time zone, with the shop's time beside them when it differs
- Get a private link to move or cancel the booking, and an `.ics` file for their calendar
- No account needed

**For the owner**

- A day view with a column per person: bookings, breaks, closed hours and the current time
- Weekly hours and breaks per person, days off, part days and whole-shop closures
- A warning that lists existing bookings when new time off overlaps them
- Book by hand (outside opening hours too), move between people, cancel, mark no-shows
- Services with length, price, clean-up time before and after, and who offers them
- A private calendar address to subscribe to from Google Calendar, Apple Calendar or Outlook
- Rules for notice, how far ahead to book, the cut-off for changes, and an accent color

| Day view | Dark mode |
| --- | --- |
| ![Day view](docs/day.png) | ![Day view in dark mode](docs/day-dark.png) |
| **Hours, breaks and days off** | **Booked** |
| ![Weekly hours](docs/hours.png) | ![Booking confirmation](docs/booked.png) |

<img src="docs/times-mobile.png" alt="The booking page on a phone" width="260">

## Try it

```bash
git clone https://github.com/abdulrehmanh1678-hub/slotwise.git
cd slotwise
docker compose up --build
```

Open <http://localhost:3000> to book, and <http://localhost:3000/admin> for the dashboard. The demo login is
`owner@example.com` / `demo-password`. The salon, its team and its customers are invented.

<details>
<summary>Without Docker</summary>

You need Node 22.12 or newer and a PostgreSQL database.

```bash
npm install
cp .env.example .env        # set DATABASE_URL and APP_SECRET
npm run build
npm run seed                # optional demo data
npm start
```

For development, run `npm run dev` and `npm run dev:web` in two terminals and open the address Vite prints.

</details>

## How double bookings are prevented

Checking "is it free?" and then inserting is not enough: two requests can both see a free slot before either one
saves. Slotwise has two layers.

**1. PostgreSQL refuses overlaps.** Every appointment stores the time it blocks, clean-up included, as a range. An
exclusion constraint makes it impossible to store two live rows for one person whose ranges overlap:

```sql
CONSTRAINT no_double_booking
  EXCLUDE USING gist (staff_id WITH =, blocked WITH &&) WHERE (status <> 'cancelled')
```

This holds for any code path, any number of app servers, and someone typing SQL by hand.

**2. Requests for the same person take turns.** A booking first locks that staff member's row, then checks hours,
breaks, days off and other bookings, then inserts. The second request waits a few milliseconds, sees the slot is gone
and gets a clear "just taken" answer with fresh times. Changes to time off take the same lock, so a day off can't
slip in between a check and an insert.

Each form also sends a unique key, so a double click or a retry after a lost connection returns the first booking
instead of making a second one.

[`double-booking.test.ts`](test/integration/double-booking.test.ts) runs this against a real PostgreSQL:

- 40 customers request one slot at once: 1 booking, 39 clear refusals
- 30 customers ask for "anyone" with three people working: exactly 3 bookings
- 150 mixed requests for overlapping times: the database is searched for overlaps and has none
- Four customers move into the same free slot at once: one succeeds

## How time zones are handled

- Opening hours are stored as wall-clock time in the shop's zone. "9 to 5" stays 9 to 5 when the clocks change.
- Appointments are stored as instants, so they are never ambiguous.
- On the night clocks go forward, the missing hour is not offered. When they go back, the repeated hour is offered
  twice, as two different instants.
- A date in a customer's zone can span two of the shop's days. The calendar groups slots by the customer's dates.

The slot finder is a [pure function](src/core/slots.ts). A property test compares it with a simple independent check
over a thousand random schedules per run, clock-change days included.

## Design

```
web/                 React booking page and dashboard (the dashboard loads only at /admin)
src/core/            Slots, intervals and iCalendar: no database, no clock, no framework
src/services/        Booking, schedule, catalog, sign-in and notifications
src/routes/          HTTP routes and input validation (Fastify, Zod)
migrations/          Plain SQL, applied at startup
test/unit            Core logic, including property tests
test/integration     The real app on a real PostgreSQL, one database per test file
e2e/                 Playwright tests of the built app
```

**Security**

- Manage links are signed with HMAC, so they can't be guessed or altered
- Passwords use scrypt. Session tokens are stored hashed, in an `HttpOnly`, `SameSite=Strict` cookie
- Strict Content Security Policy, an origin check on every write, and rate limits on booking and sign-in
- Logs record the route only, never manage links, names or email addresses

## Messages

Slotwise writes confirmations, changes, cancellations and reminders, but **does not send email**. Each message is
saved in an outbox table in the same transaction as the booking it is about, and shown under Messages in the dashboard.

To send them for real, implement one method and pass it in [`src/server.ts`](src/server.ts):

```ts
export interface Notifier {
  send(message: Message): Promise<void>;
}
```

Messages that fail stay in the outbox and are tried again every minute. A crash between sending and saving can repeat
a message, so pass `message.id` to your provider as its idempotency key.

## Running it for a real business

1. Set `APP_SECRET` (`openssl rand -hex 32`), `POSTGRES_PASSWORD`, `PUBLIC_URL` and `SEED_DEMO=false`.
2. Create the owner login: `OWNER_PASSWORD='...' npm run owner -- you@example.com`. The same command resets a password.
3. Put a reverse proxy with HTTPS in front and set `TRUST_PROXY=true`, so rate limits see real addresses.
4. Back up the database. Changing `APP_SECRET` later breaks manage links that were already handed out.

All settings are explained in [`.env.example`](.env.example).

## Tests

```bash
npm test                # unit and integration; needs PostgreSQL
npm run test:unit       # no database
npm run build && npm run test:e2e
npm run lint && npm run typecheck
```

Integration tests use `TEST_DATABASE_URL`, by default `postgres://slotwise:slotwise@localhost:5432/slotwise_test`. The
role needs permission to create databases, because each test file makes its own and drops it afterwards.

## Limits

One installation serves one business. There are no online payments, recurring appointments or group classes yet, and
shifts can't cross midnight.

## License

[MIT](LICENSE)
