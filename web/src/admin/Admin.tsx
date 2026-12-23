import { type FormEvent, useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { applyAccent } from '../color';
import { useAction, useLoad } from '../hooks';
import { navigate, usePath } from '../router';
import type { Service, Settings, StaffMember } from '../types';
import { Button, ErrorNote, Field, Link, Loading } from '../ui';
import { AppointmentsPage } from './AppointmentsPage';
import { DayPage } from './DayPage';
import { MessagesPage } from './MessagesPage';
import { ServicesPage } from './ServicesPage';
import { SettingsPage } from './SettingsPage';
import { TeamPage } from './TeamPage';

/** What every dashboard page needs, loaded once and refreshed after an edit. */
export interface Studio {
  settings: Settings;
  services: Service[];
  staff: StaffMember[];
  reload: () => void;
}

const PAGES = [
  ['/admin', 'Day', DayPage],
  ['/admin/appointments', 'Appointments', AppointmentsPage],
  ['/admin/services', 'Services', ServicesPage],
  ['/admin/team', 'Team and hours', TeamPage],
  ['/admin/messages', 'Messages', MessagesPage],
  ['/admin/settings', 'Settings', SettingsPage],
] as const;

export default function Admin() {
  const [round, setRound] = useState(0);
  const { data, error, loading } = useLoad(() => api<{ email: string }>('GET', '/owner/me'), `me|${round}`);
  const check = () => setRound((r) => r + 1);
  if (loading && !data) return <Loading what="the dashboard" />;
  if (error?.status === 401) return <SignIn onDone={check} />;
  if (error || !data) return <main className="narrow"><ErrorNote error={error} /><Button onClick={check}>Try again</Button></main>;
  return <Dashboard onSignedOut={check} />;
}

function SignIn({ onDone }: { onDone: () => void }) {
  const { busy, error, run } = useAction();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      await api('POST', '/owner/login', { email: form.get('email'), password: form.get('password') });
      onDone();
    });
  };
  useEffect(() => {
    document.title = 'Sign in | Slotwise';
  }, []);
  return (
    <main className="narrow">
      <h1>Owner sign-in</h1>
      <form className="panel" onSubmit={submit}>
        <Field label="Email">{(p) => <input {...p} name="email" type="email" autoComplete="username" required />}</Field>
        <Field label="Password">
          {(p) => <input {...p} name="password" type="password" autoComplete="current-password" required />}
        </Field>
        <ErrorNote error={error} />
        <Button type="submit" look="main" busy={busy}>Sign in</Button>
      </form>
      <p><Link href="/">Back to the booking page</Link></p>
    </main>
  );
}

function Dashboard({ onSignedOut }: { onSignedOut: () => void }) {
  const path = usePath();
  const { data, error, reload } = useLoad(async () => {
    const [settings, services, staff] = await Promise.all([
      api<Settings>('GET', '/owner/settings'),
      api<Service[]>('GET', '/owner/services'),
      api<StaffMember[]>('GET', '/owner/staff'),
    ]);
    return { settings, services, staff };
  }, 'studio');
  const [, label, Page] = PAGES.find(([p]) => p === path) ?? PAGES[0];
  useEffect(() => {
    if (!data) return;
    applyAccent(data.settings.accent);
    document.title = `${label} | ${data.settings.name}`;
  }, [data, label]);

  if (error instanceof ApiError && error.status === 401) return <SignIn onDone={() => location.reload()} />;
  if (error && !data) return <main className="narrow"><ErrorNote error={error} /><Button onClick={reload}>Try again</Button></main>;
  if (!data) return <Loading what="the dashboard" />;

  return (
    <div className="admin">
      <header className="admin-head">
        <span className="shop-name">{data.settings.name}</span>
        <nav aria-label="Dashboard">
          {PAGES.map(([p, name]) => (
            <Link key={p} href={p} aria-current={name === label ? 'page' : undefined}>{name}</Link>
          ))}
        </nav>
        <div className="admin-links">
          <a href="/" target="_blank" rel="noreferrer">Booking page</a>
          <button
            type="button" className="text-button"
            onClick={() => void api('POST', '/owner/logout', {}).finally(() => { navigate('/admin'); onSignedOut(); })}
          >
            Sign out
          </button>
        </div>
      </header>
      <main>
        <Page settings={data.settings} services={data.services} staff={data.staff} reload={reload} />
      </main>
    </div>
  );
}
