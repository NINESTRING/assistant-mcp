import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AppModule } from './app.module.js';
import { RemindersModule } from './reminders/reminders.module.js';

/** The HTTP server: the app plus what only a long-running process does, the minute-by-minute reminder job. */
@Module({
  imports: [AppModule, ScheduleModule.forRoot(), RemindersModule],
})
export class ServerModule {}
