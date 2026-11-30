import { describe, expect, it } from 'vitest';
import { formatKst, parseKst } from './kst.js';

describe('parseKst', () => {
  it('reads a local time as Korea time', () => {
    expect(parseKst('2026-12-03T14:00').toISOString()).toBe('2026-12-03T05:00:00.000Z');
  });

  it.each(['2026-12-03T14:00Z', '2026-12-03T14:00+09:00', '2026-02-30T10:00', '2026-12-03 14:00', '2026-12-03T24:00'])(
    'rejects %s',
    (text) => {
      expect(() => parseKst(text)).toThrow(RangeError);
    },
  );
});

describe('formatKst', () => {
  it('writes the Korea time, across a year boundary', () => {
    expect(formatKst(new Date('2026-12-31T15:30:00Z'))).toBe('2027-01-01T00:30');
  });
});
