import { sql } from 'drizzle-orm';
import { check, date, index, integer, pgTable, primaryKey, text, timestamp, unique } from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const transactions = pgTable(
  'transactions',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    // Whose spending it is: the token's subject over HTTP, ASSISTANT_OWNER over stdio.
    ownerId: text('owner_id').notNull(),
    // The day of the purchase, as the statement prints it: a calendar day, no time zone.
    spentOn: date('spent_on', { mode: 'string' }).notNull(),
    // The merchant as the statement names it, and the normalized form categories are keyed by.
    merchant: text('merchant').notNull(),
    merchantKey: text('merchant_key').notNull(),
    // Won, without decimals. Negative for a cancellation or a refund.
    amount: integer('amount').notNull(),
    category: text('category').notNull(),
    // A label for the card, such as its last four digits. Never the full number.
    card: text('card'),
    approvalNo: text('approval_no'),
    memo: text('memo'),
    // What makes a statement line the same line when it is imported again.
    dedupeKey: text('dedupe_key').notNull(),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (table) => [
    unique('transactions_owner_id_dedupe_key_unique').on(table.ownerId, table.dedupeKey),
    // Every query starts with the owner, and most of them with a range of days.
    index('transactions_owner_id_spent_on_idx').on(table.ownerId, table.spentOn),
    index('transactions_owner_id_merchant_key_idx').on(table.ownerId, table.merchantKey),
  ],
);

/** The category each merchant was first filed under, so the same merchant is the same category every month. */
export const merchantCategories = pgTable(
  'merchant_categories',
  {
    ownerId: text('owner_id').notNull(),
    merchantKey: text('merchant_key').notNull(),
    category: text('category').notNull(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.ownerId, table.merchantKey] })],
);

export type Transaction = typeof transactions.$inferSelect;

/** What the owner did on a day, in their own words. */
export const diaryEntries = pgTable(
  'diary_entries',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    ownerId: text('owner_id').notNull(),
    // The day it happened: a calendar day, no time zone.
    happenedOn: date('happened_on', { mode: 'string' }).notNull(),
    content: text('content').notNull(),
    // Words to find the entry by that its text may not contain, such as 미용실 for "머리 잘랐다".
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (table) => [index('diary_entries_owner_id_happened_on_idx').on(table.ownerId, table.happenedOn)],
);

/** One workout: a run with its distance and time, or a yoga class attended. */
export const workouts = pgTable(
  'workouts',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    ownerId: text('owner_id').notNull(),
    doneOn: date('done_on', { mode: 'string' }).notNull(),
    // One of WORKOUT_KINDS in src/workouts/workouts.service.ts.
    kind: text('kind').notNull(),
    distanceM: integer('distance_m'),
    durationS: integer('duration_s'),
    memo: text('memo'),
    // What makes two logs the same workout: a retry stores nothing.
    dedupeKey: text('dedupe_key').notNull(),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (table) => [
    unique('workouts_owner_id_dedupe_key_unique').on(table.ownerId, table.dedupeKey),
    index('workouts_owner_id_done_on_idx').on(table.ownerId, table.doneOn),
    check(
      'workouts_running_has_distance_and_duration',
      sql`${table.kind} <> 'running' or (${table.distanceM} is not null and ${table.durationS} is not null)`,
    ),
    check('workouts_distance_m_positive', sql`${table.distanceM} > 0`),
    check('workouts_duration_s_positive', sql`${table.durationS} > 0`),
  ],
);

/** An appointment at a set time, and when each of its Telegram reminders was sent. */
export const schedules = pgTable(
  'schedules',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    ownerId: text('owner_id').notNull(),
    title: text('title').notNull(),
    startsAt: at('starts_at').notNull(),
    place: text('place'),
    memo: text('memo'),
    // When the reminder was sent, or a moment before it was due when it was skipped. Null while it is pending.
    dayBeforeSentAt: at('day_before_sent_at'),
    hourBeforeSentAt: at('hour_before_sent_at'),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (table) => [
    index('schedules_owner_id_starts_at_idx').on(table.ownerId, table.startsAt),
    // The reminder job looks across every owner by time.
    index('schedules_starts_at_idx').on(table.startsAt),
  ],
);
