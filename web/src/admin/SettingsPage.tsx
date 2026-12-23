import { type FormEvent, useState } from 'react';
import { api } from '../api';
import { useAction } from '../hooks';
import type { Settings } from '../types';
import { Button, ErrorNote, Field } from '../ui';
import type { Studio } from './Admin';

const NOTICE = [[0, 'No minimum'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [1440, '1 day'], [2880, '2 days']] as const;
const CUTOFF = [[0, 'The start time'], [120, '2 hours before'], [720, '12 hours before'], [1440, '1 day before'], [2880, '2 days before']] as const;
const REMINDER = [[0, 'No reminder'], [120, '2 hours before'], [1440, '1 day before'], [2880, '2 days before']] as const;
const STEPS = [[10, '10 minutes'], [15, '15 minutes'], [20, '20 minutes'], [30, '30 minutes'], [60, '1 hour']] as const;

export function SettingsPage({ settings, reload }: Studio) {
  const [form, setForm] = useState<Settings>(settings);
  const [calendarUrl, setCalendarUrl] = useState(settings.calendarUrl);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const link = useAction();

  const update = (values: Partial<Settings>) => {
    setSaved(false);
    setForm((f) => ({ ...f, ...values }));
  };
  const text = (key: 'name' | 'tagline' | 'address') => ({
    value: form[key], onChange: (e: { target: { value: string } }) => update({ [key]: e.target.value }),
  });
  const choice = (
    label: string,
    key: 'slotStepMin' | 'minNoticeMin' | 'changeCutoffMin' | 'reminderLeadMin',
    options: readonly (readonly [number, string])[],
  ) => (
    <Field label={label}>
      {(p) => (
        <select {...p} value={form[key]} onChange={(e) => update({ [key]: Number(e.target.value) })}>
          {!options.some(([v]) => v === form[key]) && <option value={form[key]}>{form[key]} minutes</option>}
          {options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      )}
    </Field>
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const { calendarUrl: _, ...body } = form;
      setForm(await api<Settings>('PUT', '/owner/settings', body));
      setSaved(true);
      reload();
    });
  };

  return (
    <>
      <div className="page-head"><h1>Settings</h1></div>
      <form onSubmit={submit} className="panel wide">
        <h2>Business</h2>
        <div className="pair">
          <Field label="Name" error={error?.fields.name}>{(p) => <input {...p} required maxLength={80} {...text('name')} />}</Field>
          <Field label="Address" error={error?.fields.address}>{(p) => <input {...p} maxLength={200} {...text('address')} />}</Field>
        </div>
        <Field label="Line under the name" error={error?.fields.tagline}>{(p) => <input {...p} maxLength={160} {...text('tagline')} />}</Field>
        <div className="pair">
          <Field label="Time zone" hint="Working hours follow this zone, including clock changes.">
            {(p) => (
              <select {...p} value={form.timeZone} onChange={(e) => update({ timeZone: e.target.value })}>
                {[...new Set([form.timeZone, ...Intl.supportedValuesOf('timeZone')])].map((z) => (
                  <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Currency" error={error?.fields.currency}>
            {(p) => (
              <select {...p} value={form.currency} onChange={(e) => update({ currency: e.target.value })}>
                {Intl.supportedValuesOf('currency').map((c) => <option key={c}>{c}</option>)}
              </select>
            )}
          </Field>
        </div>
        <Field label="Accent color" error={error?.fields.accent}>
          {(p) => <input {...p} type="color" value={form.accent} onChange={(e) => update({ accent: e.target.value })} />}
        </Field>

        <h2>Booking rules</h2>
        <div className="pair">
          {choice('Offer a start time every', 'slotStepMin', STEPS)}
          {choice('Shortest notice for a booking', 'minNoticeMin', NOTICE)}
          <Field label="Book up to (days ahead)" error={error?.fields.maxAdvanceDays}>
            {(p) => <input {...p} type="number" min={1} max={365} required value={form.maxAdvanceDays} onChange={(e) => update({ maxAdvanceDays: Number(e.target.value) })} />}
          </Field>
          {choice('Change or cancel until', 'changeCutoffMin', CUTOFF)}
          {choice('Reminder', 'reminderLeadMin', REMINDER)}
        </div>
        <ErrorNote error={error} />
        <div className="row">
          <Button type="submit" look="main" busy={busy}>Save settings</Button>
          <span role="status" className="hint">{saved && 'Settings saved'}</span>
        </div>
      </form>

      <section className="panel wide">
        <h2>Calendar subscription</h2>
        <p>Add this address to Google Calendar, Apple Calendar or Outlook to see bookings there. Anyone who has it can read them.</p>
        <Field label="Private calendar address">
          {(p) => <input {...p} readOnly value={calendarUrl} onFocus={(e) => e.target.select()} />}
        </Field>
        <ErrorNote error={link.error} />
        <Button
          busy={link.busy}
          onClick={() => link.run(async () => setCalendarUrl((await api<Settings>('POST', '/owner/settings/calendar-link', {})).calendarUrl))}
        >
          Replace with a new address
        </Button>
      </section>
    </>
  );
}
