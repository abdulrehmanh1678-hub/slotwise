/** A half-open span of time, [start, end), in epoch milliseconds. */
export interface Interval {
  start: number;
  end: number;
}

export const overlaps = (a: Interval, b: Interval): boolean => a.start < b.end && b.start < a.end;

/** Sorts and joins spans that overlap or touch, dropping empty ones. */
export function merge(spans: readonly Interval[]): Interval[] {
  const sorted = spans.filter((s) => s.start < s.end).sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const span of sorted) {
    const last = out.at(-1);
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else out.push({ ...span });
  }
  return out;
}

/** Everything in `from` that no span in `holes` covers. */
export function subtract(from: readonly Interval[], holes: readonly Interval[]): Interval[] {
  const cuts = merge(holes);
  const out: Interval[] = [];
  for (const span of merge(from)) {
    let cursor = span.start;
    for (const cut of cuts) {
      if (cut.end <= cursor) continue;
      if (cut.start >= span.end) break;
      if (cut.start > cursor) out.push({ start: cursor, end: cut.start });
      cursor = cut.end;
    }
    if (cursor < span.end) out.push({ start: cursor, end: span.end });
  }
  return out;
}
