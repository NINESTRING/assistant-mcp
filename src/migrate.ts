/**
 * Applies the migrations in drizzle/ to DATABASE_URL, then exits: the container's initContainer runs it
 * before the server starts, so the runtime image needs neither drizzle-kit nor the TypeScript config.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { z } from 'zod';

const url = z.url().parse(process.env.DATABASE_URL, { error: () => 'Set DATABASE_URL to the database to migrate' });
const db = drizzle(url);
try {
  await migrate(db, { migrationsFolder: `${import.meta.dirname}/../drizzle` });
  console.log('Migrations applied');
} finally {
  await db.$client.end();
}
