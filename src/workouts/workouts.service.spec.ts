import { PGlite } from '@electric-sql/pglite';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatDuration, parseDuration } from './duration.js';
import { WorkoutsService, type NewWorkout } from './workouts.service.js';

// PostgreSQL in this process, with the real migrations: never the database in .env.
const client = new PGlite();
const db = drizzle({ client });
const workouts = new WorkoutsService(db as unknown as NodePgDatabase);

beforeAll(() => migrate(db, { migrationsFolder: `${import.meta.dirname}/../../drizzle` }));
afterAll(() => client.close());

let owners = 0;
const newOwner = () => `owner-${++owners}`;

const run = (date: string, distanceM: number, durationS: number): NewWorkout => ({
  kind: 'running',
  date,
  distanceM,
  durationS,
});
const yoga = (date: string, memo?: string): NewWorkout => ({ kind: 'yoga', date, memo });

describe('log', () => {
  it('stores a run with its duration and pace written out', async () => {
    const owner = newOwner();

    const { workout, duplicate } = await workouts.log(owner, run('2026-11-30', 10000, 3150));

    expect(duplicate).toBe(false);
    expect(workout).toMatchObject({
      date: '2026-11-30',
      kind: 'running',
      distanceM: 10000,
      durationS: 3150,
      duration: '52:30',
      pace: '5:15/km',
    });
  });

  it('does not store the same run twice, and returns the one already stored', async () => {
    const owner = newOwner();
    const first = await workouts.log(owner, run('2026-11-30', 10000, 3150));

    const again = await workouts.log(owner, run('2026-11-30', 10000, 3150));

    expect(again).toEqual({ workout: first.workout, duplicate: true });
    expect(await workouts.list(owner, { limit: 50 })).toHaveLength(1);
  });

  it('counts yoga once a day', async () => {
    const owner = newOwner();
    await workouts.log(owner, yoga('2026-11-30', '아침 빈야사'));

    expect(await workouts.log(owner, yoga('2026-11-30', '저녁 하타'))).toMatchObject({ duplicate: true });
    expect(await workouts.log(owner, yoga('2026-12-01'))).toMatchObject({ duplicate: false });
  });

  it('refuses a pace faster than 2:00/km', async () => {
    await expect(workouts.log(newOwner(), run('2026-11-30', 10000, 1100))).rejects.toThrow(BadRequestException);
  });
});

describe('personalRecords', () => {
  it('takes the fastest run within 3% over each distance, and never one longer than that', async () => {
    const owner = newOwner();
    await workouts.log(owner, run('2026-10-01', 10000, 3300));
    await workouts.log(owner, run('2026-10-08', 10300, 3200));
    // 3.1% over 10K, and faster: it is not a 10K.
    await workouts.log(owner, run('2026-10-15', 10310, 3000));
    await workouts.log(owner, run('2026-10-22', 5000, 1500));

    const records = await workouts.personalRecords(owner);

    expect(records).toMatchObject([
      { distance: '5K', record: { date: '2026-10-22', duration: '25:00' } },
      { distance: '10K', record: { date: '2026-10-08', distanceM: 10300, duration: '53:20' } },
      { distance: '하프', record: null },
      { distance: '풀', record: null },
    ]);
  });
});

describe('summarize', () => {
  it("counts each kind and adds up the runs in a day range, one owner's only", async () => {
    const owner = newOwner();
    await workouts.log(owner, run('2026-10-31', 5000, 1500));
    await workouts.log(owner, run('2026-11-02', 10000, 3000));
    await workouts.log(owner, run('2026-11-09', 20000, 7200));
    await workouts.log(owner, yoga('2026-11-03'));
    await workouts.log(owner, yoga('2026-11-10'));
    await workouts.log(owner, yoga('2026-12-01'));
    await workouts.log(newOwner(), yoga('2026-11-04'));

    const summary = await workouts.summarize(owner, { from: '2026-11-01', to: '2026-11-30' });

    expect(summary.byKind).toEqual([
      { kind: 'running', count: 2, totalDuration: '2:50:00', lastDoneOn: '2026-11-09' },
      { kind: 'yoga', count: 2, totalDuration: null, lastDoneOn: '2026-11-10' },
    ]);
    expect(summary.running).toMatchObject({
      count: 2,
      totalDistanceM: 30000,
      averagePace: '5:40/km',
      longest: { date: '2026-11-09', distanceM: 20000 },
      fastest: { date: '2026-11-02', pace: '5:00/km' },
    });
    expect(summary.byMonth).toEqual([
      { month: '2026-11', kind: 'running', count: 2 },
      { month: '2026-11', kind: 'yoga', count: 2 },
    ]);
  });

  it('has no running summary when there are no runs', async () => {
    const owner = newOwner();
    await workouts.log(owner, yoga('2026-11-03'));

    expect((await workouts.summarize(owner, {})).running).toBeNull();
  });
});

describe('update and delete', () => {
  it('change only the given fields, and fail for another owner', async () => {
    const owner = newOwner();
    const { workout } = await workouts.log(owner, run('2026-11-30', 10000, 3150));

    expect(await workouts.update(owner, workout.id, { durationS: 3090 })).toMatchObject({
      durationS: 3090,
      pace: '5:09/km',
    });
    await expect(workouts.update(newOwner(), workout.id, { durationS: 3000 })).rejects.toThrow(NotFoundException);
    await expect(workouts.delete(newOwner(), workout.id)).rejects.toThrow(NotFoundException);

    expect(await workouts.delete(owner, workout.id)).toMatchObject({ id: workout.id });
    expect(await workouts.list(owner, { limit: 50 })).toEqual([]);
  });

  it('refuse to clear the distance of a run, or to make it the same as another', async () => {
    const owner = newOwner();
    await workouts.log(owner, run('2026-11-29', 10000, 3150));
    const { workout } = await workouts.log(owner, run('2026-11-30', 10000, 3150));

    await expect(workouts.update(owner, workout.id, { durationS: null })).rejects.toThrow(BadRequestException);
    await expect(workouts.update(owner, workout.id, { date: '2026-11-29' })).rejects.toThrow(ConflictException);
  });
});

describe('duration', () => {
  it('reads MM:SS and H:MM:SS, and writes them back', () => {
    expect(parseDuration('52:30')).toBe(3150);
    expect(parseDuration('1:52:30')).toBe(6750);
    expect(parseDuration('60:00')).toBe(3600);
    expect(parseDuration('1:75')).toBeNull();
    expect(formatDuration(6750)).toBe('1:52:30');
    expect(formatDuration(65)).toBe('1:05');
  });
});
