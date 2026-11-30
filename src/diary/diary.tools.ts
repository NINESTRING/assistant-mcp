import { Injectable } from '@nestjs/common';
import { Tool, type McpContext } from '@nestjs/mcp';
import { z } from 'zod';
import { CurrentOwner, type Owner } from '../auth/owner.decorator.js';
import { DiaryService } from './diary.service.js';

const day = z.iso.date().describe('A calendar day as YYYY-MM-DD, such as 2026-11-03');
const content = z
  .string()
  .trim()
  .min(1)
  .max(5000)
  .describe("What the user did, in the user's own words. Do not summarize or rewrite it");
const tags = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .describe(
    'Short words to find the entry by later, in Korean: the places, people and activities in it, with the common words for them that the text does not use, such as ["미용실", "머리", "커트"] for "머리 잘랐다"',
  );

const writeDiarySchema = z.object({
  date: day.describe("The day it happened, as YYYY-MM-DD. Work out 오늘, 어제 and the like from today's date"),
  content,
  tags,
});

const searchDiarySchema = z.object({
  keywords: z
    .array(z.string().trim().min(1).max(40))
    .min(1)
    .max(20)
    .optional()
    .describe(
      'Words to look for: an entry matches when its text or tags contain any of them. Pass the word the user used and its synonyms and related words, such as ["미용실", "헤어", "머리", "커트", "펌", "염색"]. Leave it out to list every entry in the range',
    ),
  from: day.optional().describe('The first day to include, as YYYY-MM-DD'),
  to: day.optional().describe('The last day to include, as YYYY-MM-DD'),
  limit: z.number().int().min(1).max(100).default(20).describe('How many entries to return, newest first'),
});

// The id column's integer range.
const entryId = z.number().int().min(1).max(2_147_483_647).describe('The id search-diary returned for the entry');

const updateDiaryEntrySchema = z
  .object({
    id: entryId,
    date: day.optional(),
    content: content.optional(),
    tags: tags.optional().describe('The new tags, replacing all of the old ones'),
  })
  .refine(({ id: _id, ...changes }) => Object.values(changes).some((value) => value !== undefined), {
    message: 'Pass at least one field to change besides id',
  });

const deleteDiaryEntrySchema = z.object({ id: entryId });

const storedEntry = z.object({
  id: z.number().int(),
  date: z.string(),
  content: z.string(),
  tags: z.array(z.string()),
});

@Injectable()
export class DiaryTools {
  constructor(private readonly diary: DiaryService) {}

  @Tool({
    name: 'write-diary',
    description:
      'Store what the user did on a day, when they tell you about their day. One call per day: put everything they did that day in one entry. Returns the stored entry',
    inputSchema: writeDiarySchema,
    outputSchema: storedEntry,
    // Each call adds another entry.
    annotations: { destructiveHint: false, idempotentHint: false },
    scopes: ['diary:write'],
  })
  write(input: z.infer<typeof writeDiarySchema>, _ctx: McpContext, @CurrentOwner() owner: Owner) {
    return this.diary.write(owner.id, input);
  }

  @Tool({
    name: 'search-diary',
    description:
      'Find diary entries, newest first. For "when did I last ..." questions, pass the activity and its synonyms as keywords and answer from the newest match, with its date. For "what did I do last week", pass only the day range',
    inputSchema: searchDiarySchema,
    outputSchema: z.object({ entries: z.array(storedEntry) }),
    annotations: { readOnlyHint: true },
    scopes: ['diary:read'],
  })
  async search(input: z.infer<typeof searchDiarySchema>, _ctx: McpContext, @CurrentOwner() owner: Owner) {
    return { entries: await this.diary.search(owner.id, input) };
  }

  @Tool({
    name: 'update-diary-entry',
    description:
      'Correct one diary entry: pass its id from search-diary and only the fields to change. To add to a day already written, pass its whole content with the addition. Returns the entry as it is now',
    inputSchema: updateDiaryEntrySchema,
    outputSchema: storedEntry,
    annotations: { destructiveHint: true, idempotentHint: true },
    scopes: ['diary:write'],
  })
  update(
    { id, ...changes }: z.infer<typeof updateDiaryEntrySchema>,
    _ctx: McpContext,
    @CurrentOwner() owner: Owner,
  ) {
    return this.diary.update(owner.id, id, changes);
  }

  @Tool({
    name: 'delete-diary-entry',
    description: 'Delete one diary entry: pass its id from search-diary. Returns the deleted entry',
    inputSchema: deleteDiaryEntrySchema,
    outputSchema: storedEntry,
    annotations: { destructiveHint: true, idempotentHint: true },
    scopes: ['diary:write'],
  })
  delete({ id }: z.infer<typeof deleteDiaryEntrySchema>, _ctx: McpContext, @CurrentOwner() owner: Owner) {
    return this.diary.delete(owner.id, id);
  }
}
