import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, between, desc, eq, gte, lte, ne, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { workouts } from '../database/schema.js';
import { formatDuration, formatPace } from './duration.js';

export const WORKOUT_KINDS = ['running', 'yoga'] as const;
export type WorkoutKind = (typeof WORKOUT_KINDS)[number];

export type NewWorkout =
  | { kind: 'running'; date: string; distanceM: number; durationS: number; memo?: string }
  | { kind: 'yoga'; date: string; durationS?: number; memo?: string };

/** The fields to change; the rest stay. `null` clears an optional one. */
export interface WorkoutChanges {
  date?: string;
  distanceM?: number;
  durationS?: number | null;
  memo?: string | null;
}

export interface ListWorkoutsQuery {
  from?: string;
  to?: string;
  kind?: WorkoutKind;
  limit: number;
}

export interface WorkoutRange {
  from?: string;
  to?: string;
}

interface Measures {
  date: string;
  distanceM: number | null;
  durationS: number | null;
}

/** What each kind requires, and what makes two logs of it the same workout. */
const KINDS: Record<WorkoutKind, { problem(w: Measures): string | null; dedupeKey(w: Measures): string }> = {
  running: {
    problem: ({ distanceM, durationS }) => {
      if (distanceM === null || durationS === null) return 'A run needs its distance and its duration';
      // Faster than 2:00/km is not a run that happened.
      if (durationS * 1000 < 120 * distanceM) return 'That is faster than 2:00/km: check the distance and the duration';
      return null;
    },
    dedupeKey: ({ date, distanceM, durationS }) => `running:${date}:${distanceM}:${durationS}`,
  },
  yoga: {
    problem: ({ distanceM }) => (distanceM === null ? null : 'Yoga has no distance'),
    // Attendance: one a day.
    dedupeKey: ({ date }) => `yoga:${date}`,
  },
};

/** The standard race distances, and how far over one a run may be and still count as it. */
const RECORD_DISTANCES = [
  { distance: '5K', meters: 5000 },
  { distance: '10K', meters: 10000 },
  { distance: '하프', meters: 21097 },
  { distance: '풀', meters: 42195 },
];
const RECORD_TOLERANCE = 0.03;

const columns = {
  id: workouts.id,
  date: workouts.doneOn,
  kind: workouts.kind,
  distanceM: workouts.distanceM,
  durationS: workouts.durationS,
  memo: workouts.memo,
};
type Row = { id: number; date: string; kind: string; distanceM: number | null; durationS: number | null; memo: string | null };

/** A workout as the tools show it, with its duration and pace written out so nobody does the arithmetic. */
function shown(row: Row) {
  return {
    ...row,
    duration: row.durationS === null ? null : formatDuration(row.durationS),
    pace: row.distanceM === null || row.durationS === null ? null : formatPace(row.durationS, row.distanceM),
  };
}

const count = sql<number>`count(*)`.mapWith(Number);
const isRun = eq(workouts.kind, 'running');

/** Every method takes the owner, and never reads or changes another owner's workouts. */
@Injectable()
export class WorkoutsService {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  /** Stores a workout. The same workout logged again is not stored twice: the one already stored is returned. */
  async log(owner: string, workout: NewWorkout) {
    const measures = { date: workout.date, distanceM: 'distanceM' in workout ? workout.distanceM : null, durationS: workout.durationS ?? null };
    const dedupeKey = checkedKey(workout.kind, measures);
    const [inserted] = await this.db
      .insert(workouts)
      .values({ ownerId: owner, doneOn: measures.date, kind: workout.kind, distanceM: measures.distanceM, durationS: measures.durationS, memo: workout.memo, dedupeKey })
      .onConflictDoNothing({ target: [workouts.ownerId, workouts.dedupeKey] })
      .returning(columns);
    if (inserted) return { workout: shown(inserted), duplicate: false };
    const [stored] = await this.db
      .select(columns)
      .from(workouts)
      .where(and(eq(workouts.ownerId, owner), eq(workouts.dedupeKey, dedupeKey)));
    return { workout: shown(stored), duplicate: true };
  }

  async list(owner: string, { from, to, kind, limit }: ListWorkoutsQuery) {
    const conditions = this.inRange(owner, { from, to });
    if (kind) conditions.push(eq(workouts.kind, kind));
    const rows = await this.db
      .select(columns)
      .from(workouts)
      .where(and(...conditions))
      .orderBy(desc(workouts.doneOn), desc(workouts.id))
      .limit(limit);
    return rows.map(shown);
  }

  /** Each kind's count in a day range, the runs added up, and the count of each kind by month. The sums are PostgreSQL's. */
  async summarize(owner: string, range: WorkoutRange) {
    const inRange = and(...this.inRange(owner, range));
    const totalDuration = sql<number | null>`sum(${workouts.durationS})`.mapWith(Number);
    const month = sql<string>`to_char(${workouts.doneOn}, 'YYYY-MM')`;

    const byKind = await this.db
      .select({ kind: workouts.kind, count, totalDurationS: totalDuration, lastDoneOn: sql<string>`max(${workouts.doneOn})` })
      .from(workouts)
      .where(inRange)
      .groupBy(workouts.kind)
      .orderBy(workouts.kind);
    const byMonth = await this.db
      .select({ month, kind: workouts.kind, count })
      .from(workouts)
      .where(inRange)
      .groupBy(month, workouts.kind)
      .orderBy(month, workouts.kind);
    const [runs] = await this.db
      .select({ count, totalDistanceM: sql<number>`coalesce(sum(${workouts.distanceM}), 0)`.mapWith(Number), totalDurationS: totalDuration })
      .from(workouts)
      .where(and(inRange, isRun));

    const running =
      runs.count === 0
        ? null
        : {
            count: runs.count,
            totalDistanceM: runs.totalDistanceM,
            totalDuration: formatDuration(runs.totalDurationS!),
            averagePace: formatPace(runs.totalDurationS!, runs.totalDistanceM),
            longest: await this.firstRun(and(inRange, isRun)!, desc(workouts.distanceM)),
            fastest: await this.firstRun(and(inRange, isRun)!, asc(sql`${workouts.durationS}::float8 / ${workouts.distanceM}`)),
          };

    return {
      from: range.from ?? null,
      to: range.to ?? null,
      byKind: byKind.map(({ totalDurationS, ...row }) => ({
        ...row,
        totalDuration: totalDurationS === null ? null : formatDuration(totalDurationS),
      })),
      running,
      byMonth,
    };
  }

  /** The fastest run at each standard distance, counting runs up to 3% longer than it. */
  personalRecords(owner: string) {
    return Promise.all(
      RECORD_DISTANCES.map(async ({ distance, meters }) => ({
        distance,
        meters,
        record: await this.firstRun(
          and(eq(workouts.ownerId, owner), isRun, between(workouts.distanceM, meters, Math.floor(meters * (1 + RECORD_TOLERANCE))))!,
          asc(workouts.durationS),
        ),
      })),
    );
  }

  async update(owner: string, id: number, changes: WorkoutChanges) {
    const [current] = await this.db
      .select(columns)
      .from(workouts)
      .where(and(eq(workouts.ownerId, owner), eq(workouts.id, id)));
    if (!current) throw new NotFoundException(`There is no workout ${id}`);
    const measures = {
      date: changes.date ?? current.date,
      distanceM: changes.distanceM ?? current.distanceM,
      durationS: changes.durationS === undefined ? current.durationS : changes.durationS,
    };
    const dedupeKey = checkedKey(current.kind as WorkoutKind, measures);
    const [same] = await this.db
      .select({ id: workouts.id })
      .from(workouts)
      .where(and(eq(workouts.ownerId, owner), eq(workouts.dedupeKey, dedupeKey), ne(workouts.id, id)));
    if (same) throw new ConflictException(`That is the same workout as workout ${same.id}`);
    const [updated] = await this.db
      .update(workouts)
      .set({ doneOn: measures.date, distanceM: measures.distanceM, durationS: measures.durationS, memo: changes.memo, dedupeKey })
      .where(and(eq(workouts.ownerId, owner), eq(workouts.id, id)))
      .returning(columns);
    return shown(updated);
  }

  async delete(owner: string, id: number) {
    const [deleted] = await this.db
      .delete(workouts)
      .where(and(eq(workouts.ownerId, owner), eq(workouts.id, id)))
      .returning(columns);
    if (!deleted) throw new NotFoundException(`There is no workout ${id}`);
    return shown(deleted);
  }

  private async firstRun(where: SQL, order: SQL) {
    const [row] = await this.db.select(columns).from(workouts).where(where).orderBy(order, asc(workouts.doneOn)).limit(1);
    return row ? shown(row) : null;
  }

  private inRange(owner: string, { from, to }: WorkoutRange): SQL[] {
    const conditions: SQL[] = [eq(workouts.ownerId, owner)];
    if (from) conditions.push(gte(workouts.doneOn, from));
    if (to) conditions.push(lte(workouts.doneOn, to));
    return conditions;
  }
}

/** The workout's dedupe key, once its kind's rules hold. */
function checkedKey(kind: WorkoutKind, measures: Measures): string {
  const problem = KINDS[kind].problem(measures);
  if (problem) throw new BadRequestException(problem);
  return KINDS[kind].dedupeKey(measures);
}
