import { PGlite } from '@electric-sql/pglite';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schedules } from '../database/schema.js';
import { parseKst } from './kst.js';
import { SchedulesService } from './schedules.service.js';

// PostgreSQL in this process, with the real migrations: never the database in .env.
const client = new PGlite();
const db = drizzle({ client });
let now: Date;
const service = new SchedulesService(db as unknown as NodePgDatabase, () => now);

beforeAll(() => migrate(db, { migrationsFolder: `${import.meta.dirname}/../../drizzle` }));
afterAll(() => client.close());
// 2026-12-01 09:00 KST
beforeEach(() => {
  now = parseKst('2026-12-01T09:00');
});

let owners = 0;
const newOwner = () => `owner-${++owners}`;
const at = parseKst;
const visit = (startsAt: string, title = '서울정형외과 진료') => ({ title, startsAt: at(startsAt), place: '강남역 3번 출구' });

describe('add', () => {
  it('stores an appointment with both reminders pending, in Korea time', async () => {
    const schedule = await service.add(newOwner(), visit('2026-12-03T14:00'));

    expect(schedule).toMatchObject({
      title: '서울정형외과 진료',
      startsAt: '2026-12-03T14:00',
      place: '강남역 3번 출구',
      memo: null,
      reminders: { dayBefore: 'pending', hourBefore: 'pending' },
    });
  });

  it('skips the day-before reminder for an appointment less than a day away', async () => {
    const schedule = await service.add(newOwner(), visit('2026-12-02T08:00'));

    expect(schedule.reminders).toEqual({ dayBefore: 'skipped', hourBefore: 'pending' });
  });

  it('skips both reminders for an appointment less than an hour away', async () => {
    const schedule = await service.add(newOwner(), visit('2026-12-01T09:30'));

    expect(schedule.reminders).toEqual({ dayBefore: 'skipped', hourBefore: 'skipped' });
  });

  it('refuses an appointment that has already started', async () => {
    await expect(service.add(newOwner(), visit('2026-12-01T09:00'))).rejects.toThrow(BadRequestException);
  });
});

describe('list', () => {
  it('lists the coming appointments, soonest first, and only the owner’s', async () => {
    const owner = newOwner();
    await service.add(owner, visit('2026-12-05T10:00', '치과'));
    await service.add(owner, visit('2026-12-02T10:00', '안과'));
    await service.add(newOwner(), visit('2026-12-03T10:00', '남의 일정'));
    now = parseKst('2026-12-02T12:00');

    const titles = (await service.list(owner, { limit: 50 })).map((s) => s.title);

    expect(titles).toEqual(['치과']);
  });

  it('lists a range of time', async () => {
    const owner = newOwner();
    await service.add(owner, visit('2026-12-02T10:00', '안과'));
    await service.add(owner, visit('2026-12-05T10:00', '치과'));
    await service.add(owner, visit('2026-12-09T10:00', '피부과'));

    const titles = (await service.list(owner, { from: at('2026-12-03T00:00'), to: at('2026-12-09T00:00'), limit: 50 })).map(
      (s) => s.title,
    );

    expect(titles).toEqual(['치과']);
  });
});

describe('update', () => {
  it('re-arms the day-before reminder when the appointment moves further away', async () => {
    const owner = newOwner();
    const { id } = await service.add(owner, visit('2026-12-02T08:00'));

    const moved = await service.update(owner, id, { startsAt: at('2026-12-04T08:00') });

    expect(moved.startsAt).toBe('2026-12-04T08:00');
    expect(moved.reminders).toEqual({ dayBefore: 'pending', hourBefore: 'pending' });
  });

  it('keeps the reminders as they were when only the title changes', async () => {
    const owner = newOwner();
    const { id } = await service.add(owner, visit('2026-12-03T14:00'));
    await db.update(schedules).set({ dayBeforeSentAt: at('2026-12-02T14:00') }).where(eq(schedules.id, id));
    now = parseKst('2026-12-02T15:00');

    const renamed = await service.update(owner, id, { title: '정형외과 재진', memo: '엑스레이' });

    expect(renamed).toMatchObject({ title: '정형외과 재진', memo: '엑스레이', reminders: { dayBefore: 'sent', hourBefore: 'pending' } });
  });

  it('refuses to move an appointment into the past', async () => {
    const owner = newOwner();
    const { id } = await service.add(owner, visit('2026-12-03T14:00'));

    await expect(service.update(owner, id, { startsAt: at('2026-11-30T14:00') })).rejects.toThrow(BadRequestException);
  });

  it('refuses another owner’s appointment and leaves it as it was', async () => {
    const owner = newOwner();
    const { id } = await service.add(owner, visit('2026-12-03T14:00'));

    await expect(service.update(newOwner(), id, { title: '바꿈' })).rejects.toThrow(NotFoundException);
    await expect(service.delete(newOwner(), id)).rejects.toThrow(NotFoundException);
    expect((await service.list(owner, { limit: 50 }))[0].title).toBe('서울정형외과 진료');
  });
});

describe('delete', () => {
  it('deletes the appointment and returns it', async () => {
    const owner = newOwner();
    const { id } = await service.add(owner, visit('2026-12-03T14:00'));

    expect(await service.delete(owner, id)).toMatchObject({ id, title: '서울정형외과 진료' });
    expect(await service.list(owner, { limit: 50 })).toEqual([]);
  });
});

describe('reminders', () => {
  it('shows a day-before reminder that was never sent as skipped once its window has passed', async () => {
    const owner = newOwner();
    await service.add(owner, visit('2026-12-03T14:00'));
    now = parseKst('2026-12-03T13:30');

    expect((await service.list(owner, { limit: 50 }))[0].reminders.dayBefore).toBe('skipped');
  });
});
