-- btree_gist lets one exclusion constraint combine "same staff member" (=)
-- with "overlapping time" (&&). It is a trusted extension, so the database
-- owner can create it without being a superuser.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- One row: this installation serves one business.
CREATE TABLE business (
  id                  smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  name                text NOT NULL,
  tagline             text NOT NULL DEFAULT '',
  address             text NOT NULL DEFAULT '',
  time_zone           text NOT NULL,
  currency            char(3) NOT NULL DEFAULT 'USD',
  accent              text NOT NULL DEFAULT '#0f766e' CHECK (accent ~ '^#[0-9a-f]{6}$'),
  slot_step_min       int  NOT NULL DEFAULT 15 CHECK (slot_step_min BETWEEN 5 AND 240),
  min_notice_min      int  NOT NULL DEFAULT 120 CHECK (min_notice_min BETWEEN 0 AND 43200),
  max_advance_days    int  NOT NULL DEFAULT 60 CHECK (max_advance_days BETWEEN 1 AND 365),
  change_cutoff_min   int  NOT NULL DEFAULT 1440 CHECK (change_cutoff_min BETWEEN 0 AND 43200),
  reminder_lead_min   int  NOT NULL DEFAULT 1440 CHECK (reminder_lead_min BETWEEN 0 AND 10080),
  calendar_feed_token text NOT NULL
);

CREATE TABLE owners (
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  owner_id   int NOT NULL REFERENCES owners ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE staff (
  id        int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name      text NOT NULL,
  title     text NOT NULL DEFAULT '',
  active    boolean NOT NULL DEFAULT true,
  position  int NOT NULL DEFAULT 0
);

CREATE TABLE services (
  id                int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name              text NOT NULL,
  description       text NOT NULL DEFAULT '',
  duration_min      int NOT NULL CHECK (duration_min BETWEEN 5 AND 720),
  buffer_before_min int NOT NULL DEFAULT 0 CHECK (buffer_before_min BETWEEN 0 AND 240),
  buffer_after_min  int NOT NULL DEFAULT 0 CHECK (buffer_after_min BETWEEN 0 AND 240),
  price_cents       int NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  active            boolean NOT NULL DEFAULT true,
  position          int NOT NULL DEFAULT 0
);

CREATE TABLE service_staff (
  service_id int NOT NULL REFERENCES services ON DELETE CASCADE,
  staff_id   int NOT NULL REFERENCES staff ON DELETE CASCADE,
  PRIMARY KEY (service_id, staff_id)
);

-- Opening hours and breaks are wall-clock minutes from midnight in the
-- business time zone, so "9 to 5" stays 9 to 5 when the clocks change.
CREATE TABLE working_hours (
  staff_id  int NOT NULL REFERENCES staff ON DELETE CASCADE,
  weekday   smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7), -- ISO: 1 = Monday
  start_min smallint NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min   smallint NOT NULL CHECK (end_min BETWEEN 1 AND 1440),
  PRIMARY KEY (staff_id, weekday),
  CHECK (start_min < end_min)
);

CREATE TABLE breaks (
  id        int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  staff_id  int NOT NULL,
  weekday   smallint NOT NULL,
  start_min smallint NOT NULL,
  end_min   smallint NOT NULL,
  FOREIGN KEY (staff_id, weekday) REFERENCES working_hours ON DELETE CASCADE,
  CHECK (start_min < end_min)
);

-- Days off and one-off closures, also in local wall-clock time.
-- staff_id NULL closes the whole business.
CREATE TABLE time_off (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  staff_id     int REFERENCES staff ON DELETE CASCADE,
  starts_local timestamp NOT NULL,
  ends_local   timestamp NOT NULL,
  reason       text NOT NULL DEFAULT '',
  CHECK (starts_local < ends_local)
);

CREATE TYPE appointment_status AS ENUM ('confirmed', 'completed', 'no_show', 'cancelled');

CREATE TABLE appointments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  staff_id        int NOT NULL REFERENCES staff,
  service_id      int NOT NULL REFERENCES services,
  -- What was sold, so later edits to the service don't rewrite history.
  service_name    text NOT NULL,
  price_cents     int NOT NULL,
  customer_name   text NOT NULL,
  customer_email  text NOT NULL,
  customer_phone  text NOT NULL DEFAULT '',
  customer_zone   text NOT NULL,
  notes           text NOT NULL DEFAULT '',
  starts_at       timestamptz NOT NULL,
  ends_at         timestamptz NOT NULL,
  -- The appointment plus its clean-up buffers: the time nobody else can have.
  blocked         tstzrange NOT NULL,
  status          appointment_status NOT NULL DEFAULT 'confirmed',
  sequence        int NOT NULL DEFAULT 0, -- iCalendar revision number
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (starts_at < ends_at),
  CHECK (blocked @> tstzrange(starts_at, ends_at)),

  -- The guarantee behind "no double bookings". Whatever the application
  -- does, PostgreSQL refuses a second live appointment that overlaps.
  CONSTRAINT no_double_booking
    EXCLUDE USING gist (staff_id WITH =, blocked WITH &&) WHERE (status <> 'cancelled')
);

CREATE INDEX appointments_starts_at ON appointments (starts_at);

CREATE TABLE appointment_events (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  appointment_id uuid NOT NULL REFERENCES appointments ON DELETE CASCADE,
  at             timestamptz NOT NULL DEFAULT now(),
  actor          text NOT NULL CHECK (actor IN ('customer', 'owner')),
  kind           text NOT NULL CHECK (kind IN ('booked', 'rescheduled', 'cancelled', 'completed', 'no_show', 'reopened')),
  detail         text NOT NULL DEFAULT ''
);
CREATE INDEX appointment_events_appointment ON appointment_events (appointment_id, id);

-- Messages are written here in the same transaction as the change they
-- announce, then handed to the notifier. No real email leaves the app.
CREATE TABLE outbox (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  appointment_id uuid NOT NULL REFERENCES appointments ON DELETE CASCADE,
  kind           text NOT NULL,
  sequence       int NOT NULL,
  recipient      text NOT NULL,
  subject        text NOT NULL,
  body           text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  delivered_at   timestamptz,
  UNIQUE (appointment_id, kind, sequence)
);
CREATE INDEX outbox_pending ON outbox (id) WHERE delivered_at IS NULL;
