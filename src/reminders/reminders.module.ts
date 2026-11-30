import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Env } from '../config.js';
import { ReminderService } from './reminder.service.js';
import { RemindersJob } from './reminders.job.js';
import { TelegramClient } from './telegram.client.js';

/** Schedule reminders over Telegram. Imported by ServerModule only: the stdio server never sends them. */
@Module({
  providers: [
    {
      provide: ReminderService,
      inject: [getDrizzleToken(), ConfigService],
      useFactory: (db: NodePgDatabase, config: ConfigService<Env, true>) => {
        const logger = new Logger(ReminderService.name);
        const token = config.get('TELEGRAM_BOT_TOKEN', { infer: true });
        const chatId = config.get('TELEGRAM_CHAT_ID', { infer: true });
        if (!token || !chatId) logger.warn('TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID not set: schedule reminders are off');
        return new ReminderService(db, token && chatId ? new TelegramClient(token, chatId) : null, logger);
      },
    },
    RemindersJob,
  ],
})
export class RemindersModule {}
