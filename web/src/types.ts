export interface PublicBusiness {
  name: string;
  tagline: string;
  address: string;
  timeZone: string;
  currency: string;
  accent: string;
  maxAdvanceDays: number;
  changeCutoffMin: number;
}

export interface PublicService {
  id: number;
  name: string;
  description: string;
  durationMin: number;
  priceCents: number;
  staffIds: number[];
}

export interface PublicStaff {
  id: number;
  name: string;
  title: string;
}

export interface Shop {
  business: PublicBusiness;
  services: PublicService[];
  staff: PublicStaff[];
}

/** Calendar date to ISO instants. */
export type SlotDays = Record<string, string[]>;

export type Status = 'confirmed' | 'completed' | 'no_show' | 'cancelled';

export interface Booking {
  token: string;
  serviceName: string;
  staffName: string;
  priceCents: number;
  customerName: string;
  customerEmail: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  status: Status;
  canChange: boolean;
}

export interface Appointment {
  id: string;
  staffId: number;
  staffName: string;
  serviceId: number;
  serviceName: string;
  priceCents: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  notes: string;
  startsAt: string;
  endsAt: string;
  status: Status;
}

export interface AppointmentDetail extends Appointment {
  events: { at: string; actor: 'customer' | 'owner'; kind: string }[];
}

export interface Service extends PublicService {
  bufferBeforeMin: number;
  bufferAfterMin: number;
  active: boolean;
}

export interface MinuteRange {
  start: number;
  end: number;
}

export interface WeekDay extends MinuteRange {
  weekday: number;
  breaks: MinuteRange[];
}

export interface StaffMember extends PublicStaff {
  active: boolean;
  week: WeekDay[];
}

export interface TimeOff {
  id: number;
  staffId: number | null;
  startsLocal: string;
  endsLocal: string;
  reason: string;
}

export interface Settings extends PublicBusiness {
  slotStepMin: number;
  minNoticeMin: number;
  reminderLeadMin: number;
  calendarUrl: string;
}

export interface DayView {
  today: string;
  date: string;
  timeZone: string;
  start: string;
  end: string;
  staff: (PublicStaff & {
    active: boolean;
    open: { start: string; end: string }[];
    appointments: Appointment[];
  })[];
}

export interface Overview {
  week: { start: string; bookings: number; valueCents: number; bookedShare: number };
  noShows: { missed: number; total: number };
  upcoming: Appointment[];
}

export interface OutboxMessage {
  id: string;
  kind: string;
  recipient: string;
  subject: string;
  body: string;
  createdAt: string;
}
