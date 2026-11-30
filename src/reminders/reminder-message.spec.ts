import { describe, expect, it } from 'vitest';
import { parseKst } from '../schedules/kst.js';
import { formatReminder } from './reminder-message.js';

const visit = (startsAt: string, place: string | null = '강남역 3번 출구') => ({
  title: '서울정형외과 진료',
  startsAt: parseKst(startsAt),
  place,
});

describe('formatReminder', () => {
  it('writes the day-before reminder with the day, the time, the title and the place', () => {
    expect(formatReminder('dayBefore', visit('2026-12-03T14:00'), parseKst('2026-12-02T14:00'))).toBe(
      '[일정 알림] 내일 12월 3일(목) 14:00 · 서울정형외과 진료 (강남역 3번 출구)',
    );
  });

  it('leaves the place out when there is none', () => {
    expect(formatReminder('dayBefore', visit('2026-12-03T14:00', null), parseKst('2026-12-02T14:00'))).toBe(
      '[일정 알림] 내일 12월 3일(목) 14:00 · 서울정형외과 진료',
    );
  });

  it('says 내일 across a year boundary', () => {
    expect(formatReminder('dayBefore', visit('2027-01-01T15:00'), parseKst('2026-12-31T15:00'))).toContain('내일 1월 1일(금) 15:00');
  });

  it('says 오늘 when a late day-before reminder goes out on the day itself', () => {
    expect(formatReminder('dayBefore', visit('2026-12-03T10:00'), parseKst('2026-12-03T08:30'))).toContain('오늘 12월 3일(목) 10:00');
  });

  it('writes the hour-before reminder as 1시간 후', () => {
    expect(formatReminder('hourBefore', visit('2026-12-03T14:00'), parseKst('2026-12-03T13:00'))).toBe(
      '[일정 알림] 1시간 후 14:00 · 서울정형외과 진료 (강남역 3번 출구)',
    );
  });

  it('still says 1시간 후 with 55 minutes to go', () => {
    expect(formatReminder('hourBefore', visit('2026-12-03T14:00'), parseKst('2026-12-03T13:05'))).toContain('1시간 후 14:00');
  });

  it('counts the minutes when an hour-before reminder goes out late', () => {
    expect(formatReminder('hourBefore', visit('2026-12-03T14:00'), parseKst('2026-12-03T13:20'))).toContain('40분 후 14:00');
  });
});
