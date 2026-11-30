import { PGlite } from '@electric-sql/pglite';
import { NotFoundException } from '@nestjs/common';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DiaryService } from './diary.service.js';

// PostgreSQL in this process, with the real migrations: never the database in .env.
const client = new PGlite();
const db = drizzle({ client });
const diary = new DiaryService(db as unknown as NodePgDatabase);

beforeAll(() => migrate(db, { migrationsFolder: `${import.meta.dirname}/../../drizzle` }));
afterAll(() => client.close());

let owners = 0;
const newOwner = () => `owner-${++owners}`;

describe('search', () => {
  it('finds the newest entry whose text or tags contain any keyword', async () => {
    const owner = newOwner();
    await diary.write(owner, { date: '2026-09-14', content: '미용실 가서 커트함', tags: ['미용실'] });
    await diary.write(owner, { date: '2026-11-02', content: '머리 자르고 친구랑 저녁', tags: ['미용실', '머리', '친구'] });
    await diary.write(owner, { date: '2026-11-20', content: '헬스장 다녀옴', tags: ['운동'] });

    const entries = await diary.search(owner, { keywords: ['미용실', '헤어'], limit: 20 });

    expect(entries.map((entry) => entry.date)).toEqual(['2026-11-02', '2026-09-14']);
  });

  it('matches a keyword found only in the text', async () => {
    const owner = newOwner();
    await diary.write(owner, { date: '2026-11-01', content: '오랜만에 펌 했다', tags: [] });

    expect(await diary.search(owner, { keywords: ['펌'], limit: 20 })).toMatchObject([{ content: '오랜만에 펌 했다' }]);
  });

  it('lists every entry in a day range without keywords, and treats % literally', async () => {
    const owner = newOwner();
    await diary.write(owner, { date: '2026-11-01', content: 'a', tags: [] });
    await diary.write(owner, { date: '2026-11-08', content: 'b', tags: [] });
    await diary.write(owner, { date: '2026-11-15', content: 'c', tags: [] });

    const week = await diary.search(owner, { from: '2026-11-02', to: '2026-11-15', limit: 20 });

    expect(week.map((entry) => entry.content)).toEqual(['c', 'b']);
    expect(await diary.search(owner, { keywords: ['%'], limit: 20 })).toEqual([]);
  });

  it("never returns another owner's entries", async () => {
    const owner = newOwner();
    await diary.write(newOwner(), { date: '2026-11-01', content: '미용실', tags: ['미용실'] });

    expect(await diary.search(owner, { keywords: ['미용실'], limit: 20 })).toEqual([]);
  });
});

describe('write', () => {
  it('stores trimmed tags without repeats', async () => {
    const owner = newOwner();

    const entry = await diary.write(owner, { date: '2026-11-01', content: '산책', tags: [' 산책 ', '산책', '공원'] });

    expect(entry).toMatchObject({ date: '2026-11-01', content: '산책', tags: ['산책', '공원'] });
  });
});

describe('update and delete', () => {
  it('change only the given fields, and fail for an entry of another owner', async () => {
    const owner = newOwner();
    const entry = await diary.write(owner, { date: '2026-11-01', content: '산책', tags: ['산책'] });

    expect(await diary.update(owner, entry.id, { content: '산책하고 카페' })).toEqual({
      ...entry,
      content: '산책하고 카페',
    });
    await expect(diary.update(newOwner(), entry.id, { content: 'x' })).rejects.toThrow(NotFoundException);
    await expect(diary.delete(newOwner(), entry.id)).rejects.toThrow(NotFoundException);

    expect(await diary.delete(owner, entry.id)).toMatchObject({ id: entry.id });
    expect(await diary.search(owner, { limit: 20 })).toEqual([]);
  });
});
