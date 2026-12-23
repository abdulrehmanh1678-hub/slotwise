import { type FormEvent, useState } from 'react';
import { api } from '../api';
import { duration, money } from '../format';
import { useAction } from '../hooks';
import type { Service } from '../types';
import { Button, Dialog, ErrorNote, Field } from '../ui';
import type { Studio } from './Admin';

const BLANK: Omit<Service, 'id'> = {
  name: '', description: '', durationMin: 30, bufferBeforeMin: 0, bufferAfterMin: 0, priceCents: 0, active: true, staffIds: [],
};

export function ServicesPage(studio: Studio) {
  const { services, staff, settings } = studio;
  const [editing, setEditing] = useState<Service | 'new' | null>(null);
  const names = (s: Service) => staff.filter((p) => s.staffIds.includes(p.id)).map((p) => p.name).join(', ');
  return (
    <>
      <div className="page-head">
        <h1>Services</h1>
        <Button look="main" onClick={() => setEditing('new')}>Add service</Button>
      </div>
      {services.length === 0 && <p className="empty">Add the first thing customers can book.</p>}
      <ul className="rows">
        {services.map((s) => (
          <li key={s.id}>
            <button type="button" onClick={() => setEditing(s)}>
              <b>{s.name}</b>
              <span>
                {duration(s.durationMin)}
                {s.bufferAfterMin > 0 && `, then ${duration(s.bufferAfterMin)} to reset`}
              </span>
              <span>{names(s) || 'Nobody offers this yet'}</span>
              {s.active ? <span className="end">{money(s.priceCents, settings.currency)}</span> : <span className="tag cancelled">Hidden</span>}
            </button>
          </li>
        ))}
      </ul>
      {editing && (
        <ServiceDialog
          studio={studio} service={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); studio.reload(); }}
        />
      )}
    </>
  );
}

function ServiceDialog(props: { studio: Studio; service: Service | null; onClose: () => void; onSaved: () => void }) {
  const { studio, service, onClose, onSaved } = props;
  const [form, setForm] = useState<Omit<Service, 'id'>>(
    service ?? { ...BLANK, staffIds: studio.staff.filter((s) => s.active).map((s) => s.id) },
  );
  const [price, setPrice] = useState((form.priceCents / 100).toFixed(2));
  const { busy, error, run } = useAction();
  const number = (key: 'durationMin' | 'bufferBeforeMin' | 'bufferAfterMin') => ({
    type: 'number', step: 5, value: form[key], required: true,
    onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: Number(e.target.value) })),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const body = { ...form, priceCents: Math.round(Number(price) * 100) };
      await (service ? api('PUT', `/owner/services/${service.id}`, body) : api('POST', '/owner/services', body));
      onSaved();
    });
  };
  return (
    <Dialog title={service ? 'Edit service' : 'Add service'} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Name" error={error?.fields.name}>
          {(p) => <input {...p} required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
        </Field>
        <Field label="Description" error={error?.fields.description}>
          {(p) => <input {...p} maxLength={300} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}
        </Field>
        <div className="pair">
          <Field label="Length in minutes">{(p) => <input {...p} {...number('durationMin')} min={5} max={720} />}</Field>
          <Field label={`Price in ${studio.settings.currency}`}>
            {(p) => <input {...p} type="number" min={0} max={100000} step="0.01" required value={price} onChange={(e) => setPrice(e.target.value)} />}
          </Field>
        </div>
        <div className="pair">
          <Field label="Minutes kept free before">{(p) => <input {...p} {...number('bufferBeforeMin')} min={0} max={240} />}</Field>
          <Field label="Minutes kept free after">{(p) => <input {...p} {...number('bufferAfterMin')} min={0} max={240} />}</Field>
        </div>
        <fieldset className="checks">
          <legend>Offered by</legend>
          {studio.staff.map((s) => (
            <label key={s.id}>
              <input
                type="checkbox" checked={form.staffIds.includes(s.id)}
                onChange={(e) =>
                  setForm((f) => ({ ...f, staffIds: e.target.checked ? [...f.staffIds, s.id] : f.staffIds.filter((id) => id !== s.id) }))
                }
              />
              {s.name}
            </label>
          ))}
        </fieldset>
        <label className="check">
          <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
          Show on the booking page
        </label>
        <ErrorNote error={error} />
        <div className="row">
          <Button type="submit" look="main" busy={busy}>Save service</Button>
          <Button onClick={onClose}>Close</Button>
        </div>
      </form>
    </Dialog>
  );
}
