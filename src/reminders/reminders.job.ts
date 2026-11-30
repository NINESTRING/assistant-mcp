import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ReminderService } from './reminder.service.js';

/** Checks for due reminders every minute. */
@Injectable()
export class RemindersJob {
  private readonly logger = new Logger(RemindersJob.name);

  constructor(private readonly reminders: ReminderService) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'schedule-reminders' })
  async run() {
    try {
      const { sent, failed } = await this.reminders.tick(new Date());
      if (sent || failed) this.logger.log(`Schedule reminders: ${sent} sent, ${failed} failed`);
    } catch (error) {
      // A database that is down for a minute is tried again the next minute.
      this.logger.error('Could not check for schedule reminders', error);
    }
  }
}
