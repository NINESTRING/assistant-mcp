import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, gte, lte, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { schedules } from '../database/schema.js';
import { formatKst } from './kst.js';

export const DAY_BEFORE_MS = 24 * 3600_000;
export const HOUR_BEFORE_MS = 3600_000;

/** What time it is: injected so that tests can fix it. */
export const CLOCK = Symbol('CLOCK');
export type Clock = () => Date;

export type ReminderState = 'pending' | 'sent' | 'skipped';

export interface StoredSchedule {
  id: number;
  title: string;
  /** Korea time, as YYYY-MM-DDTHH:mm. */
  startsAt: string;
  place: string | null;
  memo: string | null;
  reminders: { dayBefore: ReminderState; hourBefore: ReminderState };
}

export interface NewSchedule {
  title: string;
  startsAt: Date;
  place?: string;
  memo?: string;
}

/** The fields to change; the rest stay. `null` clears an optional one. */
export interface ScheduleChanges {
  title?: string;
  startsAt?: Date;
  place?: string | null;
  memo?: string | null;
}

export interface ListSchedulesQuery {
  from?: Date;
  to?: Date;
  limit: number;
}

type Row = typeof schedules.$inferSelect;

/**
 * How a reminder starts out for an appointment at `startsAt`: pending (null) while its time is still to
 * come, otherwise marked skipped, a moment before its time, so that it is never sent and never reads as sent.
 */
export function initialMark(startsAt: Date, offsetMs: number, now: Date): Date | null {
  const fireAt = startsAt.getTime() - offsetMs;
  return now.getTime() >= fireAt ? new Date(fireAt - 1) : null;
}

/** Every method takes the owner, and never reads or changes another owner's appointments. */
@Injectable()
export class SchedulesService {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async add(owner: string, { title, startsAt, place, memo }: NewSchedule): Promise<StoredSchedule> {
    const now = this.clock();
    if (startsAt <= now) throw new BadRequestException(`${formatKst(startsAt)} has already passed`);
    const [row] = await this.db
      .insert(schedules)
      .values({ ownerId: owner, title, startsAt, place, memo, ...this.marks(startsAt, now) })
      .returning();
    return this.shown(row, now);
  }

  async list(owner: string, { from, to, limit }: ListSchedulesQuery): Promise<StoredSchedule[]> {
    const now = this.clock();
    const conditions: SQL[] = [eq(schedules.ownerId, owner), gte(schedules.startsAt, from ?? now)];
    if (to) conditions.push(lte(schedules.startsAt, to));
    const rows = await this.db
      .select()
      .from(schedules)
      .where(and(...conditions))
      .orderBy(asc(schedules.startsAt), asc(schedules.id))
      .limit(limit);
    return rows.map((row) => this.shown(row, now));
  }

  async update(owner: string, id: number, changes: ScheduleChanges): Promise<StoredSchedule> {
    const now = this.clock();
    if (changes.startsAt && changes.startsAt <= now) {
      throw new BadRequestException(`${formatKst(changes.startsAt)} has already passed`);
    }
    const [row] = await this.db
      .update(schedules)
      .set({ ...changes, ...(changes.startsAt ? this.marks(changes.startsAt, now) : {}) })
      .where(and(eq(schedules.ownerId, owner), eq(schedules.id, id)))
      .returning();
    if (!row) throw new NotFoundException(`There is no appointment ${id}`);
    return this.shown(row, now);
  }

  async delete(owner: string, id: number): Promise<StoredSchedule> {
    const [row] = await this.db
      .delete(schedules)
      .where(and(eq(schedules.ownerId, owner), eq(schedules.id, id)))
      .returning();
    if (!row) throw new NotFoundException(`There is no appointment ${id}`);
    return this.shown(row, this.clock());
  }

  private marks(startsAt: Date, now: Date) {
    return {
      dayBeforeSentAt: initialMark(startsAt, DAY_BEFORE_MS, now),
      hourBeforeSentAt: initialMark(startsAt, HOUR_BEFORE_MS, now),
    };
  }

  private shown(row: Row, now: Date): StoredSchedule {
    return {
      id: row.id,
      title: row.title,
      startsAt: formatKst(row.startsAt),
      place: row.place,
      memo: row.memo,
      reminders: {
        // The day-before reminder goes out until an hour before; the hour-before one until the start.
        dayBefore: state(row.dayBeforeSentAt, row.startsAt, DAY_BEFORE_MS, HOUR_BEFORE_MS, now),
        hourBefore: state(row.hourBeforeSentAt, row.startsAt, HOUR_BEFORE_MS, 0, now),
      },
    };
  }
}

function state(sentAt: Date | null, startsAt: Date, offsetMs: number, closesBeforeMs: number, now: Date): ReminderState {
  if (sentAt) return sentAt.getTime() >= startsAt.getTime() - offsetMs ? 'sent' : 'skipped';
  return now.getTime() >= startsAt.getTime() - closesBeforeMs ? 'skipped' : 'pending';
}
