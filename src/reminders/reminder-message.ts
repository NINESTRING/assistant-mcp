import { formatKst } from '../schedules/kst.js';

export type ReminderKind = 'dayBefore' | 'hourBefore';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const DAY_MS = 24 * 3600_000;

/** The day of a Korea time, counted in days since the epoch: what 오늘 and 내일 compare. */
const kstDay = (at: Date) => Math.floor(Date.parse(`${formatKst(at).slice(0, 10)}T00:00Z`) / DAY_MS);

/** The Telegram message for a reminder sent at `now`. */
export function formatReminder(kind: ReminderKind, s: { title: string; startsAt: Date; place: string | null }, now: Date): string {
  const local = formatKst(s.startsAt);
  const time = local.slice(11, 16);
  const what = `${time} · ${s.title}${s.place ? ` (${s.place})` : ''}`;
  if (kind === 'hourBefore') {
    const minutes = Math.round((s.startsAt.getTime() - now.getTime()) / 60_000);
    return `[일정 알림] ${minutes >= 55 ? '1시간' : `${minutes}분`} 후 ${what}`;
  }
  const days = kstDay(s.startsAt) - kstDay(now);
  const relative = days === 0 ? '오늘 ' : days === 1 ? '내일 ' : '';
  const month = Number(local.slice(5, 7));
  const day = Number(local.slice(8, 10));
  const weekday = WEEKDAYS[new Date(`${local.slice(0, 10)}T00:00Z`).getUTCDay()];
  return `[일정 알림] ${relative}${month}월 ${day}일(${weekday}) ${what}`;
}
