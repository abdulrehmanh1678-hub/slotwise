import { useMemo, useState } from 'react';
import { addDays, dateIn, formatDate, hourIn, longDate, time, zoneName } from '../format';
import { useLoad } from '../hooks';
import type { SlotDays } from '../types';
import { ErrorNote } from '../ui';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const monthOf = (date: string) => date.slice(0, 7);
const mondayIndex = (date: string) => (new Date(`${date}T00:00Z`).getUTCDay() + 6) % 7;

export const visitorZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

function groups(slots: string[], zone: string) {
  const parts: [string, string[]][] = [['Morning', []], ['Afternoon', []], ['Evening', []]];
  for (const slot of slots) {
    const hour = hourIn(slot, zone);
    parts[hour < 12 ? 0 : hour < 17 ? 1 : 2]![1].push(slot);
  }
  return parts.filter(([, list]) => list.length > 0);
}

/** A month calendar with open days marked, and the chosen day's times beside it. */
export function SlotPicker({
  load,
  loadKey,
  zone,
  onZone,
  businessZone,
  maxAdvanceDays,
  selected,
  onSelect,
}: {
  load: (from: string, days: number, zone: string) => Promise<{ days: SlotDays }>;
  /** Changes whenever `load` would return something different. */
  loadKey: string;
  zone: string;
  onZone: (zone: string) => void;
  businessZone: string;
  maxAdvanceDays: number;
  selected: string | null;
  onSelect: (slot: string) => void;
}) {
  const [openedAt] = useState(Date.now);
  const today = dateIn(openedAt, zone);
  const [month, setMonth] = useState(monthOf(today));
  const [picked, setPicked] = useState<string | null>(null);

  const first = `${month}-01`;
  const length = new Date(Date.parse(`${shiftMonth(month, 1)}-01T00:00Z`) - 1).getUTCDate();
  const { data, error, loading, reload } = useLoad(() => load(first, length, zone), `${loadKey}|${month}|${zone}`);
  const days: SlotDays = (!loading && data?.days) || {};
  const openDates = Object.keys(days).sort();
  const day = picked && days[picked] ? picked : (openDates[0] ?? null);
  const lastMonth = monthOf(addDays(today, maxAdvanceDays));
  const zones = useMemo(
    () => [...new Set([businessZone, visitorZone(), ...Intl.supportedValuesOf('timeZone')])],
    [businessZone],
  );

  return (
    <div className="picker">
      <section aria-label="Choose a day" className="month">
        <div className="month-head">
          <h3 aria-live="polite">{formatDate(first, { month: 'long', year: 'numeric' })}</h3>
          <button
            type="button" className="icon-button" aria-label="Previous month"
            disabled={month <= monthOf(today)} onClick={() => setMonth(shiftMonth(month, -1))}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 3-5 5 5 5" /></svg>
          </button>
          <button
            type="button" className="icon-button" aria-label="Next month"
            disabled={month >= lastMonth} onClick={() => setMonth(shiftMonth(month, 1))}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
          </button>
        </div>
        <div className="month-grid" aria-busy={loading}>
          {WEEKDAYS.map((d) => (
            <span key={d} className="weekday" aria-hidden="true">{d}</span>
          ))}
          {Array.from({ length }, (_, i) => {
            const date = addDays(first, i);
            const count = days[date]?.length ?? 0;
            return (
              <button
                key={date} type="button"
                className={date === today ? 'date today' : 'date'}
                style={i === 0 ? { gridColumnStart: mondayIndex(date) + 1 } : undefined}
                disabled={count === 0}
                aria-pressed={date === day}
                aria-label={`${longDate(date)}, ${count ? `${count} times open` : 'nothing open'}`}
                onClick={() => setPicked(date)}
              >
                {i + 1}
              </button>
            );
          })}
        </div>
        <label className="zone">
          Times shown in
          <select value={zone} onChange={(e) => onZone(e.target.value)}>
            {zones.map((z) => (
              <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>
            ))}
          </select>
        </label>
      </section>

      <section aria-label="Choose a time" className="times">
        <ErrorNote error={error} />
        {error && <button type="button" className="button plain" onClick={reload}>Try again</button>}
        {loading && !error && <p className="loading" role="status">Looking for open times…</p>}
        {!loading && !error && !day && (
          <div className="empty">
            <p>Nothing is open in {formatDate(first, { month: 'long' })}.</p>
            {month < lastMonth && (
              <button type="button" className="button plain" onClick={() => setMonth(shiftMonth(month, 1))}>
                See {formatDate(`${shiftMonth(month, 1)}-01`, { month: 'long' })}
              </button>
            )}
          </div>
        )}
        {day && (
          <>
            <h3>{longDate(day)}</h3>
            {groups(days[day]!, zone).map(([label, slots]) => (
              <div key={label} className="time-group">
                <h4>{label}</h4>
                <div className="time-list">
                  {slots.map((slot) => (
                    <button
                      key={slot} type="button" className="time" aria-pressed={slot === selected}
                      onClick={() => onSelect(slot)}
                    >
                      {time(slot, zone)}
                      {zone !== businessZone && (
                        <small>{time(slot, businessZone)} in {zoneName(businessZone)}</small>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </>
        )}
      </section>
    </div>
  );
}
