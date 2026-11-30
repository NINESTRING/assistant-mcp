import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { DrizzleModule } from '@nestjs/drizzle';
import { McpModule } from '@nestjs/mcp';
import { createObserveModule } from '@nestjs/observe';
import { drizzle } from 'drizzle-orm/node-postgres';
import { fileURLToPath } from 'node:url';
import { AccessTokenVerifier } from './auth/access-token.verifier.js';
import { AuthModule } from './auth/auth.module.js';
import { envSchema, type Env } from './config.js';
import { DiaryModule } from './diary/diary.module.js';
import { SchedulesModule } from './schedules/schedules.module.js';
import { SpendingModule } from './spending/spending.module.js';
import { WorkoutsModule } from './workouts/workouts.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // First, so it shuts down last and still sends what the other modules did.
    ObserveModule.forRoot({
      // Empty until `npx @nestjs/observe link` writes the key pair into .env: the SDK then sends nothing.
      appKey: process.env.OBSERVE_APP_KEY ?? '',
      appSecret: process.env.OBSERVE_APP_SECRET ?? '',
      serviceId: 'assistant-mcp',
    }),
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: envSchema,
      // The project's .env, whichever directory a local client starts the stdio server in.
      envFilePath: fileURLToPath(new URL('../.env', import.meta.url)),
    }),
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        drizzle,
        connection: config.get('DATABASE_URL', { infer: true }),
      }),
    }),
    McpModule.forRootAsync({
      imports: [AuthModule],
      inject: [ConfigService, AccessTokenVerifier],
      useFactory: (config: ConfigService<Env, true>, verifier: AccessTokenVerifier) => ({
        name: 'assistant',
        version: '0.1.0',
        instructions:
          "The user's personal assistant. Card spending: when they give you a card statement, turn every line into a transaction and store them with import-transactions. For questions about a month, use summarize-spending and compare-months, and report the numbers they return rather than adding transactions up yourself. Diary: when they tell you what they did, store it with write-diary in their own words; when they ask when they last did something or what they did on some days, answer from search-diary, never from memory. Workouts: when they tell you about a run or a yoga class, store it with log-workout, and with write-diary too when they are telling you about their day. For records and statistics use personal-records and summarize-workouts, and report the numbers they return. Schedules: when they tell you about an appointment with a time, store it with add-schedule; they get Telegram reminders a day and an hour before. When they ask what is coming up, answer from list-schedules, never from memory.",
        include: [SpendingModule, DiaryModule, WorkoutsModule, SchedulesModule],
        http: { allowedHosts: config.get('MCP_ALLOWED_HOSTS', { infer: true }) },
        auth: {
          verifier,
          resource: config.get('MCP_RESOURCE', { infer: true }),
          authorizationServers: [config.get('OIDC_ISSUER', { infer: true })],
          scopesSupported: ['spending:read', 'spending:write', 'diary:read', 'diary:write', 'workouts:read', 'workouts:write', 'schedules:read', 'schedules:write'],
          // Every request, from the first, needs the read scope.
          requiredScopes: ['spending:read'],
          resourceName: 'Assistant',
        },
      }),
    }),
    SpendingModule,
    DiaryModule,
    WorkoutsModule,
    SchedulesModule,
  ],
})
export class AppModule {}
