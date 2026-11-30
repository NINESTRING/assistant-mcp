import { and, eq, gt, isNull, lte } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { schedules } from '../database/schema.js';
import { DAY_BEFORE_MS, HOUR_BEFORE_MS } from '../schedules/schedules.service.js';
import { formatReminder, type ReminderKind } from './reminder-message.js';

/** Where reminders go. */
export interface Messenger {
  send(text: string): Promise<void>;
}

export interface ReminderLogger {
  error(message: string, ...rest: unknown[]): void;
}

/** Each reminder: its column, how long before the start it is due, and how long before the start it stops being worth sending. */
const KINDS: {
  kind: ReminderKind;
  field: 'dayBeforeSentAt' | 'hourBeforeSentAt';
  column: typeof schedules.dayBeforeSentAt;
  dueBeforeMs: number;
  closesBeforeMs: number;
}[] = [
  // A day-before reminder missed until the last hour is left to the hour-before one: never two in a row.
  { kind: 'dayBefore', field: 'dayBeforeSentAt', column: schedules.dayBeforeSentAt, dueBeforeMs: DAY_BEFORE_MS, closesBeforeMs: HOUR_BEFORE_MS },
  { kind: 'hourBefore', field: 'hourBeforeSentAt', column: schedules.hourBeforeSentAt, dueBeforeMs: HOUR_BEFORE_MS, closesBeforeMs: 0 },
];

/**
 * Sends the reminders that are due, for every owner, to one chat. Each is claimed with a conditional UPDATE
 * before it is sent, so two ticks at once send it once; a send that fails gives the claim back for the next tick.
 */
export class ReminderService {
  constructor(
    private readonly db: NodePgDatabase,
    private readonly messenger: Messenger | null,
    private readonly logger: ReminderLogger,
  ) {}

  async tick(now: Date): Promise<{ sent: number; failed: number }> {
    const result = { sent: 0, failed: 0 };
    if (!this.messenger) return result;
    for (const { kind, field, column, dueBeforeMs, closesBeforeMs } of KINDS) {
      const due = await this.db
        .select({ id: schedules.id })
        .from(schedules)
        .where(
          and(
            isNull(column),
            lte(schedules.startsAt, new Date(now.getTime() + dueBeforeMs)),
            gt(schedules.startsAt, new Date(now.getTime() + closesBeforeMs)),
          ),
        );
      for (const { id } of due) {
        const [claimed] = await this.db
          .update(schedules)
          .set({ [field]: now })
          .where(and(eq(schedules.id, id), isNull(column)))
          .returning();
        if (!claimed) continue;
        try {
          await this.messenger.send(formatReminder(kind, claimed, now));
          result.sent++;
        } catch (error) {
          await this.db
            .update(schedules)
            .set({ [field]: null })
            .where(and(eq(schedules.id, id), eq(column, now)));
          this.logger.error(`Could not send the ${kind} reminder for appointment ${id}`, error);
          result.failed++;
        }
      }
    }
    return result;
  }
}
