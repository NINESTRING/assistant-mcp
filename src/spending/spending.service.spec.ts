import { PGlite } from '@electric-sql/pglite';
import { NotFoundException } from '@nestjs/common';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Category } from './categories.js';
import { SpendingService, type NewTransaction } from './spending.service.js';

// PostgreSQL in this process, with the real migrations: never the database in .env.
const client = new PGlite();
const db = drizzle({ client });
const spending = new SpendingService(db as unknown as NodePgDatabase);

beforeAll(() => migrate(db, { migrationsFolder: `${import.meta.dirname}/../../drizzle` }));
afterAll(() => client.close());

// Every method is scoped to its owner, so a new owner is an empty account.
let owners = 0;
const newOwner = () => `owner-${++owners}`;

const line = (date: string, merchant: string, amount: number, category: Category = '구독'): NewTransaction => ({
  date,
  merchant,
  amount,
  category,
});

const all = (owner: string) => spending.search(owner, { limit: 200 });

describe('update', () => {
  it('changes the given fields; importing the statement again neither adds the line nor undoes the edit', async () => {
    const owner = newOwner();
    const statement: NewTransaction[] = [
      { ...line('2026-10-02', '스타벅스 강남점', 4500, '카페·간식'), card: '신한 1234' },
      { ...line('2026-10-03', '쿠팡', 32000, '쇼핑'), card: '신한 1234', memo: '3개월 할부' },
    ];
    await spending.import(owner, statement);
    const [stored] = await spending.search(owner, { text: '쿠팡', limit: 1 });

    const updated = await spending.update(owner, stored.id, {
      date: '2026-10-04',
      amount: 23000,
      card: null,
      memo: '일시불',
    });

    const expected = {
      id: stored.id,
      date: '2026-10-04',
      merchant: '쿠팡',
      amount: 23000,
      category: '쇼핑',
      card: null,
      memo: '일시불',
    };
    expect(updated).toEqual(expected);
    expect(await spending.import(owner, statement)).toMatchObject({ inserted: 0, duplicates: 2 });
    const after = await all(owner);
    expect(after).toHaveLength(2);
    expect(after).toContainEqual(expected);
  });

  it('gives a renamed transaction the category its new merchant is filed under', async () => {
    const owner = newOwner();
    await spending.import(owner, [
      line('2026-10-01', '스타벅스 강남점', 4500, '카페·간식'),
      line('2026-10-02', '스타벅스 강남접', 5000, '식비'),
    ]);
    const [misspelled] = await spending.search(owner, { text: '강남접', limit: 1 });

    const updated = await spending.update(owner, misspelled.id, { merchant: '스타벅스 강남점' });

    expect(updated).toMatchObject({ merchant: '스타벅스 강남점', category: '카페·간식' });
  });

  it('keeps the category of a transaction renamed to a new merchant, and files the merchant under it', async () => {
    const owner = newOwner();
    await spending.import(owner, [line('2026-10-02', '블루보틀', 6000, '카페·간식')]);
    const [stored] = await all(owner);

    const updated = await spending.update(owner, stored.id, { merchant: '블루보틀 성수' });

    expect(updated).toMatchObject({ merchant: '블루보틀 성수', category: '카페·간식' });
    const later = await spending.import(owner, [line('2026-11-02', '블루보틀 성수', 6000, '식비')]);
    expect(later.recategorized).toEqual([{ merchant: '블루보틀 성수', from: '식비', to: '카페·간식' }]);
  });

  it("changes only this transaction's category when one is given, not its merchant's", async () => {
    const owner = newOwner();
    await spending.import(owner, [line('2026-10-01', '쿠팡', 12000, '쇼핑'), line('2026-10-05', '쿠팡', 30000, '쇼핑')]);
    const [newest] = await all(owner);

    await spending.update(owner, newest.id, { category: '생활' });

    expect((await all(owner)).map((row) => row.category)).toEqual(['생활', '쇼핑']);
    await spending.import(owner, [line('2026-11-01', '쿠팡', 9000, '쇼핑')]);
    expect(await spending.search(owner, { from: '2026-11-01', limit: 10 })).toMatchObject([{ category: '쇼핑' }]);
  });
});

describe('delete', () => {
  it('removes the transaction and returns it; importing its statement again stores it again', async () => {
    const owner = newOwner();
    const statement = [line('2026-10-01', '쿠팡', 12000, '쇼핑'), line('2026-10-05', '배달의민족', 23000, '식비')];
    await spending.import(owner, statement);
    const [removed, kept] = await all(owner);

    expect(await spending.delete(owner, removed.id)).toEqual(removed);

    expect(await all(owner)).toEqual([kept]);
    await expect(spending.delete(owner, removed.id)).rejects.toThrow(NotFoundException);
    expect(await spending.import(owner, statement)).toMatchObject({ inserted: 1, duplicates: 1 });
  });
});

describe("another owner's transaction", () => {
  it('is not found by update or delete, and nothing changes', async () => {
    const owner = newOwner();
    const other = newOwner();
    await spending.import(owner, [line('2026-10-01', '쿠팡', 12000, '쇼핑')]);
    const before = await all(owner);

    await expect(spending.update(other, before[0].id, { merchant: '이마트', amount: 1 })).rejects.toThrow(
      NotFoundException,
    );
    await expect(spending.delete(other, before[0].id)).rejects.toThrow(NotFoundException);

    expect(await all(owner)).toEqual(before);
    // The failed rename filed nothing for the caller either.
    expect((await spending.import(other, [line('2026-10-02', '이마트', 5000, '생활')])).recategorized).toEqual([]);
  });

  it('fails the same way as an id that does not exist', async () => {
    const owner = newOwner();

    await expect(spending.update(owner, 2_147_483_647, { amount: 1 })).rejects.toThrow(NotFoundException);
    await expect(spending.delete(owner, 2_147_483_647)).rejects.toThrow(NotFoundException);
  });
});

describe('listRecurring', () => {
  it('lists each payment of one amount charged once a month, the largest first', async () => {
    const owner = newOwner();
    await spending.import(owner, [
      line('2026-07-05', 'Netflix', 17000),
      line('2026-08-05', 'Netflix', 17000),
      line('2026-09-05', 'Netflix', 17000),
      line('2026-07-20', '유튜브 프리미엄', 14900),
      line('2026-08-20', '유튜브 프리미엄', 14900),
      line('2026-09-20', '유튜브 프리미엄', 14900),
      // A bill whose amount changes, and money coming back, are not recurring payments.
      line('2026-07-25', 'SKT', 55000, '주거·통신'),
      line('2026-08-25', 'SKT', 56000, '주거·통신'),
      line('2026-09-25', 'SKT', 54000, '주거·통신'),
      line('2026-07-28', '캐시백', -3000, '기타'),
      line('2026-08-28', '캐시백', -3000, '기타'),
      line('2026-09-28', '캐시백', -3000, '기타'),
    ]);

    expect(await spending.listRecurring(owner, { months: 6, minMonths: 3 })).toEqual({
      from: '2026-04',
      through: '2026-09',
      recurring: [
        {
          merchant: 'Netflix',
          category: '구독',
          amount: 17000,
          months: ['2026-07', '2026-08', '2026-09'],
          lastChargedOn: '2026-09-05',
        },
        {
          merchant: '유튜브 프리미엄',
          category: '구독',
          amount: 14900,
          months: ['2026-07', '2026-08', '2026-09'],
          lastChargedOn: '2026-09-20',
        },
      ],
    });
  });

  it('leaves out a merchant charged that amount more than once in a month', async () => {
    const owner = newOwner();
    await spending.import(owner, [
      line('2026-07-01', '메가커피', 4500, '카페·간식'),
      line('2026-08-01', '메가커피', 4500, '카페·간식'),
      line('2026-08-15', '메가커피', 4500, '카페·간식'),
      line('2026-09-01', '메가커피', 4500, '카페·간식'),
      line('2026-07-05', 'Netflix', 17000),
      line('2026-08-05', 'Netflix', 17000),
      line('2026-09-05', 'Netflix', 17000),
    ]);

    const { recurring } = await spending.listRecurring(owner, { months: 6, minMonths: 3 });

    expect(recurring.map((row) => row.merchant)).toEqual(['Netflix']);
  });

  it('leaves out a payment charged in fewer than minMonths months', async () => {
    const owner = newOwner();
    await spending.import(owner, [
      line('2026-08-01', '헬스장', 50000, '문화·여가'),
      line('2026-09-01', '헬스장', 50000, '문화·여가'),
    ]);

    expect((await spending.listRecurring(owner, { months: 6, minMonths: 3 })).recurring).toEqual([]);
    expect((await spending.listRecurring(owner, { months: 6, minMonths: 2 })).recurring).toMatchObject([
      { merchant: '헬스장', months: ['2026-08', '2026-09'] },
    ]);
  });

  it("counts only the owner's own transactions", async () => {
    const owner = newOwner();
    const other = newOwner();
    await spending.import(owner, [line('2026-07-05', 'Netflix', 17000), line('2026-08-05', 'Netflix', 17000)]);
    await spending.import(other, [
      line('2026-09-05', 'Netflix', 17000),
      line('2026-07-10', 'Spotify', 10900),
      line('2026-08-10', 'Spotify', 10900),
      line('2026-09-10', 'Spotify', 10900),
    ]);

    expect(await spending.listRecurring(owner, { months: 6, through: '2026-09', minMonths: 2 })).toMatchObject({
      recurring: [{ merchant: 'Netflix', months: ['2026-07', '2026-08'] }],
    });
    expect(await spending.listRecurring(owner, { months: 3, minMonths: 2 })).toMatchObject({ through: '2026-08' });
  });

  it("ends the window with the month of the owner's newest transaction when through is left out", async () => {
    const owner = newOwner();
    await spending.import(owner, [
      line('2025-01-05', 'Netflix', 17000),
      line('2025-02-05', 'Netflix', 17000),
      line('2025-03-05', 'Netflix', 17000),
      line('2025-06-15', '쿠팡', 12000, '쇼핑'),
    ]);

    expect(await spending.listRecurring(owner, { months: 3, minMonths: 3 })).toEqual({
      from: '2025-04',
      through: '2025-06',
      recurring: [],
    });
    expect(await spending.listRecurring(owner, { months: 3, through: '2025-03', minMonths: 3 })).toMatchObject({
      from: '2025-01',
      recurring: [{ merchant: 'Netflix' }],
    });
  });

  it('gives an owner with no transactions an empty list', async () => {
    expect(await spending.listRecurring(newOwner(), { months: 6, minMonths: 3 })).toEqual({
      from: null,
      through: null,
      recurring: [],
    });
  });
});
