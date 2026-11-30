import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, gte, lte, or, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { diaryEntries } from '../database/schema.js';

export interface NewDiaryEntry {
  date: string;
  content: string;
  tags: string[];
}

export interface SearchDiaryQuery {
  keywords?: string[];
  from?: string;
  to?: string;
  limit: number;
}

/** The fields to change; the rest stay. */
export interface DiaryEntryChanges {
  date?: string;
  content?: string;
  tags?: string[];
}

/** An entry as the tools show it. */
const listed = {
  id: diaryEntries.id,
  date: diaryEntries.happenedOn,
  content: diaryEntries.content,
  tags: diaryEntries.tags,
};

/** Every method takes the owner, and never reads or changes another owner's entries. */
@Injectable()
export class DiaryService {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  async write(owner: string, { date, content, tags }: NewDiaryEntry) {
    const [entry] = await this.db
      .insert(diaryEntries)
      .values({ ownerId: owner, happenedOn: date, content, tags: normalizeTags(tags) })
      .returning(listed);
    return entry;
  }

  /** Entries in a day range whose text or tags contain any of the keywords, newest first. */
  search(owner: string, { keywords = [], from, to, limit }: SearchDiaryQuery) {
    const conditions: (SQL | undefined)[] = [eq(diaryEntries.ownerId, owner)];
    if (from) conditions.push(gte(diaryEntries.happenedOn, from));
    if (to) conditions.push(lte(diaryEntries.happenedOn, to));
    if (keywords.length > 0) {
      conditions.push(
        or(
          ...keywords.map((keyword) => {
            // The keyword is matched literally: % and _ in it are not wildcards.
            const pattern = `%${keyword.replace(/[\\%_]/g, '\\$&')}%`;
            return sql`(${diaryEntries.content} ilike ${pattern} or array_to_string(${diaryEntries.tags}, ' ') ilike ${pattern})`;
          }),
        ),
      );
    }
    return this.db
      .select(listed)
      .from(diaryEntries)
      .where(and(...conditions))
      .orderBy(desc(diaryEntries.happenedOn), desc(diaryEntries.id))
      .limit(limit);
  }

  async update(owner: string, id: number, { date, content, tags }: DiaryEntryChanges) {
    const [updated] = await this.db
      .update(diaryEntries)
      .set({ happenedOn: date, content, tags: tags && normalizeTags(tags) })
      .where(and(eq(diaryEntries.ownerId, owner), eq(diaryEntries.id, id)))
      .returning(listed);
    if (!updated) throw new NotFoundException(`There is no diary entry ${id}`);
    return updated;
  }

  async delete(owner: string, id: number) {
    const [deleted] = await this.db
      .delete(diaryEntries)
      .where(and(eq(diaryEntries.ownerId, owner), eq(diaryEntries.id, id)))
      .returning(listed);
    if (!deleted) throw new NotFoundException(`There is no diary entry ${id}`);
    return deleted;
  }
}

/** Trimmed, NFKC, without repeats. */
function normalizeTags(tags: string[]): string[] {
  return [...new Set(tags.map((tag) => tag.normalize('NFKC').trim()).filter(Boolean))];
}
