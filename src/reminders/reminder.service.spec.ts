import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schedules } from '../database/schema.js';
import { parseKst } from '../schedules/kst.js';
import { SchedulesService } from '../schedules/schedules.service.js';
import { ReminderService, type Messenger } from './reminder.service.js';

// PostgreSQL in this process, with the real migrations: never the database in .env.
const client = new PGlite();
const db = drizzle({ client }) as unknown as NodePgDatabase;
let now: Date;
const schedulesService = new SchedulesService(db, () => now);

class FakeMessenger implements Messenger {
  sent: string[] = [];
  fail = false;
  async send(text: string) {
    if (this.fail) throw new Error('Telegram is down');
    this.sent.push(text);
  }
}

let messenger: FakeMessenger;
let reminders: ReminderService;
const quietLogger = { error: () => {} };

beforeAll(() => migrate(drizzle({ client }), { migrationsFolder: `${import.meta.dirname}/../../drizzle` }));
afterAll(() => client.close());
beforeEach(async () => {
  // Each test starts with no appointments, since the job looks across every owner.
  await db.delete(schedules);
  messenger = new FakeMessenger();
  reminders = new ReminderService(db, messenger, quietLogger);
  now = parseKst('2026-12-01T09:00');
});

const add = (startsAt: string, owner = 'owner-1') =>
  schedulesService.add(owner, { title: '서울정형외과 진료', startsAt: parseKst(startsAt) });

describe('tick', () => {
  it('sends nothing before the day-before reminder is due', async () => {
    await add('2026-12-03T14:00');

    expect(await reminders.tick(parseKst('2026-12-02T13:00'))).toEqual({ sent: 0, failed: 0 });
    expect(messenger.sent).toEqual([]);
  });

  it('sends the day-before reminder once', async () => {
    await add('2026-12-03T14:00');

    expect(await reminders.tick(parseKst('2026-12-02T14:00'))).toEqual({ sent: 1, failed: 0 });
    expect(await reminders.tick(parseKst('2026-12-02T14:00'))).toEqual({ sent: 0, failed: 0 });
    expect(messenger.sent).toEqual(['[일정 알림] 내일 12월 3일(목) 14:00 · 서울정형외과 진료']);
  });

  it('sends the hour-before reminder once, and nothing once it has started', async () => {
    await add('2026-12-03T14:00');
    await reminders.tick(parseKst('2026-12-02T14:00'));

    expect(await reminders.tick(parseKst('2026-12-03T13:00'))).toEqual({ sent: 1, failed: 0 });
    expect(await reminders.tick(parseKst('2026-12-03T14:00'))).toEqual({ sent: 0, failed: 0 });
    expect(messenger.sent[1]).toBe('[일정 알림] 1시간 후 14:00 · 서울정형외과 진료');
  });

  it('sends nothing for an appointment that has started without its reminders', async () => {
    await add('2026-12-03T14:00');

    expect(await reminders.tick(parseKst('2026-12-03T14:01'))).toEqual({ sent: 0, failed: 0 });
  });

  it('after missing the day-before reminder, sends only the hour-before one', async () => {
    await add('2026-12-03T14:00');

    expect(await reminders.tick(parseKst('2026-12-03T13:30'))).toEqual({ sent: 1, failed: 0 });
    expect(messenger.sent).toEqual(['[일정 알림] 30분 후 14:00 · 서울정형외과 진료']);
  });

  it('sends every owner’s reminders to the one chat', async () => {
    await add('2026-12-03T14:00', 'owner-1');
    await add('2026-12-03T15:00', 'owner-2');

    expect(await reminders.tick(parseKst('2026-12-02T15:00'))).toEqual({ sent: 2, failed: 0 });
  });

  it('sends a reminder that failed on the next tick', async () => {
    await add('2026-12-03T14:00');
    messenger.fail = true;

    expect(await reminders.tick(parseKst('2026-12-02T14:00'))).toEqual({ sent: 0, failed: 1 });
    messenger.fail = false;
    expect(await reminders.tick(parseKst('2026-12-02T14:01'))).toEqual({ sent: 1, failed: 0 });
    expect(messenger.sent).toHaveLength(1);
  });

  it('sends a reminder once when two ticks run at the same time', async () => {
    await add('2026-12-03T14:00');
    const due = parseKst('2026-12-02T14:00');

    await Promise.all([reminders.tick(due), new ReminderService(db, messenger, quietLogger).tick(due)]);

    expect(messenger.sent).toHaveLength(1);
  });

  it('does nothing without a messenger', async () => {
    const { id } = await add('2026-12-03T14:00');

    expect(await new ReminderService(db, null, quietLogger).tick(parseKst('2026-12-02T14:00'))).toEqual({ sent: 0, failed: 0 });
    const [row] = await db.select().from(schedules).where(eq(schedules.id, id));
    expect(row.dayBeforeSentAt).toBeNull();
  });
});
