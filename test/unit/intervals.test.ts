import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { merge, overlaps, subtract } from '../../src/core/intervals.js';

const span = fc
  .tuple(fc.integer({ min: 0, max: 60 }), fc.integer({ min: 0, max: 60 }))
  .map(([a, b]) => ({ start: Math.min(a, b), end: Math.max(a, b) }));
const spans = fc.array(span, { maxLength: 8 });
const covered = (list: { start: number; end: number }[], point: number) =>
  list.some((s) => s.start <= point && point < s.end);

describe('intervals', () => {
  it('treats back-to-back spans as not overlapping', () => {
    expect(overlaps({ start: 0, end: 10 }, { start: 10, end: 20 })).toBe(false);
    expect(overlaps({ start: 0, end: 11 }, { start: 10, end: 20 })).toBe(true);
  });

  it('joins spans that touch', () => {
    expect(merge([{ start: 5, end: 9 }, { start: 0, end: 5 }, { start: 3, end: 3 }])).toEqual([{ start: 0, end: 9 }]);
  });

  it('cuts holes out', () => {
    expect(subtract([{ start: 0, end: 10 }], [{ start: 3, end: 4 }, { start: 8, end: 20 }])).toEqual([
      { start: 0, end: 3 },
      { start: 4, end: 8 },
    ]);
  });

  it('agrees with a point-by-point check for any input', async () => {
    await fc.assert(
      fc.property(spans, spans, (from, holes) => {
        const result = subtract(from, holes);
        for (let p = 0; p <= 60; p++) expect(covered(result, p)).toBe(covered(from, p) && !covered(holes, p));
        for (let i = 1; i < result.length; i++) expect(result[i]!.start).toBeGreaterThan(result[i - 1]!.end);
      }),
    );
  });
});
