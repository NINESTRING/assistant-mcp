import { Injectable } from '@nestjs/common';
import { Tool, type McpContext } from '@nestjs/mcp';
import { z } from 'zod';
import { CurrentOwner, type Owner } from '../auth/owner.decorator.js';
import { KST_LOCAL, parseKst } from './kst.js';
import { SchedulesService } from './schedules.service.js';

const time = z
  .string()
  .regex(KST_LOCAL, 'Write the time as YYYY-MM-DDTHH:mm in Korea time')
  .refine((text) => {
    try {
      parseKst(text);
      return true;
    } catch {
      return false;
    }
  }, 'There is no such time')
  .describe('Korea time as YYYY-MM-DDTHH:mm, such as 2026-12-03T14:00. Work out 내일, 다음 주 화요일 and the like from today');
const title = z.string().trim().min(1).max(100).describe('What the appointment is, such as 서울정형외과 진료');
const place = z.string().trim().min(1).max(100).describe('Where it is, such as 강남역 3번 출구');
const memo = z.string().trim().min(1).max(200).describe('Anything else worth keeping, such as what to bring');
// The id column's integer range.
const scheduleId = z.number().int().min(1).max(2_147_483_647).describe('The id list-schedules returned for the appointment');

const addScheduleSchema = z.object({
  title,
  startsAt: time.describe('When it starts, in Korea time as YYYY-MM-DDTHH:mm. Work out 내일, 다음 주 화요일 and the like from today'),
  place: place.optional(),
  memo: memo.optional(),
});

const listSchedulesSchema = z.object({
  from: time.optional().describe('The earliest start to include, in Korea time as YYYY-MM-DDTHH:mm. Leave it out for from now on'),
  to: time.optional().describe('The latest start to include, in Korea time as YYYY-MM-DDTHH:mm'),
  limit: z.number().int().min(1).max(200).default(50).describe('How many appointments to return, soonest first'),
});

const updateScheduleSchema = z
  .object({
    id: scheduleId,
    title: title.optional(),
    startsAt: time.optional(),
    place: place.nullable().optional().describe('The place, or null to clear it'),
    memo: memo.nullable().optional().describe('The memo, or null to clear it'),
  })
  .refine(({ id: _id, ...changes }) => Object.values(changes).some((value) => value !== undefined), {
    message: 'Pass at least one field to change besides id',
  });

const deleteScheduleSchema = z.object({ id: scheduleId });

const reminderState = z.enum(['pending', 'sent', 'skipped']);
const storedSchedule = z.object({
  id: z.number().int(),
  title: z.string(),
  startsAt: z.string(),
  place: z.string().nullable(),
  memo: z.string().nullable(),
  reminders: z.object({ dayBefore: reminderState, hourBefore: reminderState }),
});

@Injectable()
export class SchedulesTools {
  constructor(private readonly schedules: SchedulesService) {}

  @Tool({
    name: 'add-schedule',
    description:
      'Store an appointment with a set time, such as a hospital visit. The user gets a Telegram reminder a day before and an hour before it. A reminder whose time has already passed when it is stored is skipped and shows as skipped in reminders: tell the user when that happens. Returns the appointment with its start in Korea time',
    inputSchema: addScheduleSchema,
    outputSchema: storedSchedule,
    annotations: { destructiveHint: false },
    scopes: ['schedules:write'],
  })
  add({ startsAt, ...rest }: z.infer<typeof addScheduleSchema>, _ctx: McpContext, @CurrentOwner() owner: Owner) {
    return this.schedules.add(owner.id, { ...rest, startsAt: parseKst(startsAt) });
  }

  @Tool({
    name: 'list-schedules',
    description:
      'List appointments by start time, soonest first; from now on when from is left out. Answer questions about what is coming up from this, never from memory. Times are Korea time',
    inputSchema: listSchedulesSchema,
    outputSchema: z.object({ schedules: z.array(storedSchedule) }),
    annotations: { readOnlyHint: true },
    scopes: ['schedules:read'],
  })
  async list({ from, to, limit }: z.infer<typeof listSchedulesSchema>, _ctx: McpContext, @CurrentOwner() owner: Owner) {
    return {
      schedules: await this.schedules.list(owner.id, {
        from: from === undefined ? undefined : parseKst(from),
        to: to === undefined ? undefined : parseKst(to),
        limit,
      }),
    };
  }

  @Tool({
    name: 'update-schedule',
    description:
      'Change one appointment: pass its id from list-schedules and only the fields to change. Moving it re-arms the reminders that are still to come. Returns the appointment as it is now',
    inputSchema: updateScheduleSchema,
    outputSchema: storedSchedule,
    annotations: { destructiveHint: true, idempotentHint: true },
    scopes: ['schedules:write'],
  })
  update({ id, startsAt, ...rest }: z.infer<typeof updateScheduleSchema>, _ctx: McpContext, @CurrentOwner() owner: Owner) {
    return this.schedules.update(owner.id, id, { ...rest, startsAt: startsAt === undefined ? undefined : parseKst(startsAt) });
  }

  @Tool({
    name: 'delete-schedule',
    description: 'Delete one appointment, and its reminders with it: pass its id from list-schedules. Returns the deleted appointment',
    inputSchema: deleteScheduleSchema,
    outputSchema: storedSchedule,
    annotations: { destructiveHint: true, idempotentHint: true },
    scopes: ['schedules:write'],
  })
  delete({ id }: z.infer<typeof deleteScheduleSchema>, _ctx: McpContext, @CurrentOwner() owner: Owner) {
    return this.schedules.delete(owner.id, id);
  }
}
