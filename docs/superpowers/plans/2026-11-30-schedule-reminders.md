# 일정과 텔레그램 알림 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 시각이 정해진 일정을 MCP Tool로 등록·조회·수정·삭제하고, HTTP 서버가 1분마다 확인해 약속 하루 전과 한 시간 전에 텔레그램으로 알린다.

**Architecture:** `src/schedules/`는 기존 도메인처럼 Service(owner로 거르는 drizzle 쿼리)와 Tools로 구성한다. `src/reminders/`는 알림만 맡는다. `ReminderService.tick(now)`가 보낼 알림을 조건부 UPDATE로 선점한 뒤 `TelegramClient`로 보낸다. `@Cron`은 `main.ts`에서만 쓰는 `ServerModule`에만 등록하므로 stdio에서는 알림이 돌지 않는다.

**Tech Stack:** NestJS 12, `@nestjs/mcp`, `@nestjs/drizzle` + drizzle-orm (PostgreSQL), `@nestjs/schedule` 12, zod 4, Vitest + PGlite.

**Spec:** `docs/superpowers/specs/2026-11-30-schedule-reminders-design.md`

## Global Constraints

- ESM: 상대 import는 `.js`로 끝나고, `__dirname` 대신 `import.meta.dirname`을 쓴다.
- 모든 `SchedulesService` 메서드는 owner를 받아 `WHERE`에 넣는다. 예외는 `ReminderService`로, 모든 owner의 일정을 한 채팅(`TELEGRAM_CHAT_ID`)으로 보낸다.
- 시간대는 Asia/Seoul로 고정한다(UTC+9, 서머타임 없음). Tool 입출력은 `YYYY-MM-DDTHH:mm` 형식의 KST이고, DB에는 timestamptz로 저장한다.
- 알림 시점: 하루 전 = `starts_at - 24h`, 한 시간 전 = `starts_at - 1h`.
- scope: `schedules:read`, `schedules:write`.
- 환경 변수: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`(둘 다 optional). 둘 중 하나라도 없으면 알림은 꺼지고(시작할 때 경고 한 줄) Tool은 그대로 동작한다.
- 스키마를 바꾼 뒤 `pnpm db:generate --name=add-schedules`를 실행한다. 테스트는 PGlite에 실제 마이그레이션을 적용해서 돌리고, `.env`의 DB에는 접근하지 않는다.
- 커밋은 `type(scope): 한국어 설명` 형식을 따른다.

## Review Focus

1. **시간대가 붙은 입력:** `2026-12-03T14:00Z`나 `+09:00`이 붙은 값은 KST로 오해하지 말고 입력 검증에서 거부한다. → Task 1, `parseKst` 테스트
2. **달·해가 바뀌는 경계:** 12/31 15:00에 보내는 하루 전 알림은 "내일 1월 1일(금)"이어야 한다. 하루 전 알림을 늦게 보내서 약속이 같은 날이 되면 "오늘"이라고 써야 한다. → Task 3, `formatReminder` 테스트
3. **텔레그램 전송 실패:** 선점을 되돌려서 다음 tick에 다시 보내야 하고, 알림이 사라지면 안 된다. → Task 3 테스트
4. **tick이 동시에 두 번 도는 경우**(인스턴스 2개 또는 느린 tick): 알림은 한 번만 나가야 한다. → Task 3 테스트
5. **다른 owner의 id로 수정·삭제하는 경우:** NotFound가 나야 하고 그 일정은 바뀌면 안 된다. → Task 1 테스트

---

### Task 0: 브랜치

- [ ] `git switch -c feat/schedules`를 실행한 뒤 설계 문서와 이 계획을 커밋한다: `git add docs/superpowers && git commit -m "docs(schedules): 일정 알림 설계와 구현 계획 추가"`

### Task 1: 스키마, KST 변환, SchedulesService

**Files:**
- Modify: `src/database/schema.ts` (끝에 `schedules` 추가)
- Create: `drizzle/<생성됨>_add-schedules/` (`pnpm db:generate --name=add-schedules`)
- Create: `src/schedules/kst.ts`, `src/schedules/schedules.service.ts`
- Test: `src/schedules/kst.spec.ts`, `src/schedules/schedules.service.spec.ts`

**Interfaces:**
- Produces:
  - `schedules` 테이블: `id` identity, `ownerId`, `title`, `startsAt`(timestamptz, mode `'date'`), `place` null 허용, `memo` null 허용, `dayBeforeSentAt` null 허용, `hourBeforeSentAt` null 허용, `createdAt`. `index('schedules_owner_id_starts_at_idx').on(ownerId, startsAt)`, `index('schedules_starts_at_idx').on(startsAt)`(tick 조회용).
  - `kst.ts`: `KST_LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/`, `parseKst(local: string): Date`(형식이 맞지 않거나 존재하지 않는 날짜면 `RangeError`), `formatKst(at: Date): string`(`YYYY-MM-DDTHH:mm`).
  - `export const DAY_BEFORE_MS = 24 * 3600_000`, `export const HOUR_BEFORE_MS = 3600_000` (schedules.service.ts)
  - `export const CLOCK = Symbol('CLOCK'); export type Clock = () => Date;`
  - `export interface StoredSchedule { id: number; title: string; startsAt: string /* KST */; place: string | null; memo: string | null; reminders: { dayBefore: 'pending' | 'sent' | 'skipped'; hourBefore: 'pending' | 'sent' | 'skipped' } }`. 상태 계산: 보낸 알림은 항상 `sentAt >= fireAt`이고, 건너뛴 알림은 `sentAt = fireAt - 1ms`로 표시한다. 따라서 `sentAt >= fireAt`이면 `sent`, `sentAt < fireAt`이면 `skipped`다. `sentAt`이 null이면 기본은 `pending`이지만, 보낼 구간이 이미 끝났으면(dayBefore는 `now >= startsAt - 1h`, hourBefore는 `now >= startsAt`) `skipped`로 보여 준다.
  - `class SchedulesService { constructor(db: NodePgDatabase, clock: Clock) }`. DI에서는 `@Inject(CLOCK)`으로 받는다.
    - `add(owner: string, s: { title: string; startsAt: Date; place?: string; memo?: string }): Promise<StoredSchedule>`. `startsAt <= now`면 `BadRequestException`.
    - `list(owner: string, q: { from?: Date; to?: Date; limit: number }): Promise<StoredSchedule[]>`. `from`의 기본값은 now이고, `startsAt` 오름차순으로 정렬한다.
    - `update(owner: string, id: number, c: { title?: string; startsAt?: Date; place?: string | null; memo?: string | null }): Promise<StoredSchedule>`. 없거나 남의 일정이면 `NotFoundException`이다. `startsAt`이 바뀌면 두 표시를 아래 규칙으로 다시 계산한다.
    - `delete(owner: string, id: number): Promise<StoredSchedule>`
  - 표시 규칙(add와 startsAt 변경에 공통): 각 알림의 `fireAt = startsAt - offset`이다. `now >= fireAt`이면 `fireAt - 1ms`(skipped)로, 아니면 null(pending)로 둔다.

- [ ] **Step 1: 실패하는 테스트 작성** (`kst.spec.ts`)
  - `parseKst('2026-12-03T14:00').toISOString() === '2026-12-03T05:00:00.000Z'`
  - `formatKst(new Date('2026-12-31T15:30:00Z')) === '2027-01-01T00:30'`
  - `parseKst('2026-12-03T14:00Z')`, `parseKst('2026-12-03T14:00+09:00')`, `parseKst('2026-02-30T10:00')`는 모두 throw한다.
- [ ] **Step 2: 실패하는 테스트 작성** (`schedules.service.spec.ts`, workouts spec처럼 PGlite + migrate를 쓰고, 고정 시계는 `let now = new Date('2026-12-01T00:00:00Z'); new SchedulesService(db, () => now)`)
  - add로 이틀 뒤 일정을 넣으면 `reminders`가 `{ dayBefore: 'pending', hourBefore: 'pending' }`이고 `startsAt`이 넣은 KST 문자열 그대로다.
  - 23시간 뒤 일정은 `{ dayBefore: 'skipped', hourBefore: 'pending' }`, 30분 뒤 일정은 둘 다 `'skipped'`다.
  - 지난 시각으로 add하면 `BadRequestException`이다.
  - list는 기본으로 now 이후 일정만 오름차순으로 돌려준다. `from`/`to`로 범위를 지정할 수 있고, 다른 owner의 일정은 나오지 않는다.
  - update로 startsAt을 23시간 뒤에서 3일 뒤로 옮기면 dayBefore가 `'pending'`으로 돌아온다.
  - update에서 title만 바꾸면 표시가 바뀌지 않는다(DB에서 `dayBeforeSentAt`을 sent 값으로 직접 세팅한 뒤 확인한다).
  - 다른 owner로 update나 delete를 하면 `NotFoundException`이고, 원래 일정은 그대로다. (Review Focus 5)
- [ ] **Step 3: 실패 확인.** `pnpm test src/schedules`를 실행하면 모듈이 없어서 FAIL해야 한다.
- [ ] **Step 4: 스키마를 추가하고 `pnpm db:generate --name=add-schedules`를 실행한다.** `drizzle/`에 새 폴더가 생기는지 확인한다.
- [ ] **Step 5: `kst.ts`와 `schedules.service.ts`를 구현한다.** KST 변환은 고정 오프셋 `+9h` 계산으로 하고, `parseKst`는 정규식 검사 후 왕복 변환해서 날짜가 존재하는지 확인한다.
- [ ] **Step 6: `pnpm test src/schedules`를 실행해 PASS를 확인한다.**
- [ ] **Step 7: 커밋.** `feat(schedules): 일정 테이블과 서비스 추가`

### Task 2: SchedulesTools와 AppModule 등록

**Files:**
- Create: `src/schedules/schedules.tools.ts`, `src/schedules/schedules.module.ts`
- Modify: `src/app.module.ts` (`include`, `imports`, `scopesSupported`, `instructions`)

**Interfaces:**
- Consumes: Task 1의 `SchedulesService`, `CLOCK`, `parseKst`, `KST_LOCAL`, `StoredSchedule`
- Produces: `SchedulesModule`(`providers: [SchedulesService, SchedulesTools, { provide: CLOCK, useValue: () => new Date() }]`. ReminderService는 테이블을 직접 조회하므로 export할 것이 없다.)

- [ ] **Step 1: Tool 네 개를 구현한다.** `workouts.tools.ts`와 같은 모양으로 만든다.
  - 입력의 시각은 `z.string().regex(KST_LOCAL)`로 받고 `.describe('Korea time as YYYY-MM-DDTHH:mm, such as 2026-12-03T14:00. Work out 내일, 다음 주 화요일 and the like from today')`를 붙인다. handler 안에서 `parseKst`로 변환한다.
  - `add-schedule`: title(1~100자), startsAt, place?(≤100자), memo?(≤200자). scope는 `schedules:write`다. description에 "하루 전·한 시간 전 텔레그램 알림이 가고, 이미 지난 알림은 reminders에 skipped로 나온다. skipped가 있으면 사용자에게 알려라"를 넣는다.
  - `list-schedules`: from?, to?, limit(1~200, 기본 50). scope는 `schedules:read`, `readOnlyHint`. description에 "일정 질문에는 기억이 아니라 이걸로 답하라"를 넣는다.
  - `update-schedule`(id와 바꿀 필드만, place/memo는 null 허용, 최소 한 필드 필요), `delete-schedule`(id). scope는 `schedules:write`, `destructiveHint`.
- [ ] **Step 2: `app.module.ts`를 수정한다.** `SchedulesModule`을 `include`와 `imports`에 넣고, `scopesSupported`에 `'schedules:read', 'schedules:write'`를 추가한다. `instructions` 끝에 다음 문장을 덧붙인다: ` Schedules: when they tell you about an appointment with a time, store it with add-schedule; they get Telegram reminders a day and an hour before. When they ask what is coming up, answer from list-schedules, never from memory.`
- [ ] **Step 3: `pnpm build && pnpm test`를 실행한다.** 빌드가 성공하고 기존 테스트를 포함해 전부 PASS해야 한다.
- [ ] **Step 4: 커밋.** `feat(schedules): 일정 등록·조회·수정·삭제 Tool 추가`

### Task 3: 텔레그램 전송과 ReminderService

**Files:**
- Create: `src/reminders/telegram.client.ts`, `src/reminders/reminder.service.ts`, `src/reminders/reminder-message.ts`
- Modify: `src/config.ts` (`TELEGRAM_BOT_TOKEN: z.string().min(1).optional()`, `TELEGRAM_CHAT_ID: z.string().min(1).optional()`)
- Test: `src/reminders/reminder-message.spec.ts`, `src/reminders/reminder.service.spec.ts`, `src/reminders/telegram.client.spec.ts`

**Interfaces:**
- Consumes: Task 1의 `schedules`, `DAY_BEFORE_MS`, `HOUR_BEFORE_MS`, `formatKst`
- Produces:
  - `export type ReminderKind = 'dayBefore' | 'hourBefore'`
  - `formatReminder(kind: ReminderKind, s: { title: string; startsAt: Date; place: string | null }, now: Date): string`
  - `interface Messenger { send(text: string): Promise<void> }`. `TelegramClient implements Messenger`이고 생성자는 `(botToken: string, chatId: string, fetchFn = fetch)`다. `https://api.telegram.org/bot<token>/sendMessage`로 `{ chat_id, text }`를 JSON POST로 보내고, 응답이 `!ok`면 status를 담아 throw한다. 에러 메시지에 토큰을 넣지 않는다.
  - `class ReminderService { constructor(db: NodePgDatabase, messenger: Messenger | null, logger?: Logger); tick(now: Date): Promise<{ sent: number; failed: number }> }`. `messenger`가 null이면 아무것도 하지 않고 `{0,0}`을 돌려준다.

- [ ] **Step 1: 실패하는 테스트 작성** (`reminder-message.spec.ts`, 시각은 모두 KST로 생각한다)
  - 약속 12/03 14:00, now 12/02 14:00, dayBefore → `'[일정 알림] 내일 12월 3일(목) 14:00 · 서울정형외과 진료 (강남역 3번 출구)'`
  - place가 null이면 괄호 부분이 없다.
  - 약속 2027-01-01 15:00, now 12/31 15:00 → `'내일 1월 1일(금) 15:00'`을 포함한다. (Review Focus 2)
  - 약속 12/03 10:00, now 12/03 08:30, dayBefore(늦게 보냄) → `'오늘 12월 3일(목) 10:00'`을 포함한다.
  - hourBefore, 남은 시간 60분 → `'[일정 알림] 1시간 후 14:00 · 서울정형외과 진료 (강남역 3번 출구)'`. 남은 시간이 40분이면 `'40분 후 14:00'`이다. 55분 이상은 "1시간 후"로 쓴다.
- [ ] **Step 2: 실패하는 테스트 작성** (`reminder.service.spec.ts`, PGlite를 쓰고, 일정은 `SchedulesService`로 넣거나 `db.insert`로 직접 넣는다. 가짜 messenger는 `{ sent: string[], fail: false, send(t) { if (this.fail) throw …; this.sent.push(t) } }`)
  - 약속 T. now = T−25h이면 아무것도 보내지 않는다. now = T−24h이면 dayBefore 1건을 보내고, 같은 now로 다시 tick하면 0건이다.
  - now = T−1h이면 hourBefore 1건, now = T 이후면 0건이다.
  - 서버 다운을 가정해서 dayBefore가 pending인 채 now = T−30m이면 hourBefore만 1건 보낸다.
  - owner가 다른 일정 두 개가 모두 보내진다(채팅 하나).
  - 전송이 실패하면 `{ sent: 0, failed: 1 }`이고, 실패를 끈 뒤 다음 tick에서 1건 보낸다. (Review Focus 3)
  - 같은 now로 `Promise.all([tick(now), tick(now)])`를 돌려도 messenger.sent 길이는 1이다. (Review Focus 4)
  - messenger가 null이면 `{ sent: 0, failed: 0 }`이고 DB 표시도 바뀌지 않는다.
- [ ] **Step 3: `pnpm test src/reminders`를 실행해 FAIL을 확인한다.**
- [ ] **Step 4: 구현한다.** 각 kind마다 다음 순서로 처리한다.
  1. 후보 조회: `sentAt is null and startsAt - offset <= now and now < startsAt - (kind === 'dayBefore' ? HOUR_BEFORE_MS : 0)`
  2. 후보마다 선점: `update … set sentAt = now where id = ? and sentAt is null returning`
  3. 선점에 성공하면 `send`를 호출한다. 실패하면 `set sentAt = null where id = ? and sentAt = now`로 되돌리고 `logger.error`를 남긴다. 
- [ ] **Step 4b: `TelegramClient` 테스트** (`telegram.client.spec.ts`). 가짜 `fetchFn`으로 두 가지를 확인한다. URL이 `https://api.telegram.org/bot<token>/sendMessage`이고 body가 `{ chat_id, text }`인지. 응답이 400이면 throw하고, 에러 메시지에 토큰 문자열이 없는지.
- [ ] **Step 5: `pnpm test`를 실행해 PASS를 확인한다.**
- [ ] **Step 6: 커밋.** `feat(reminders): 일정 하루 전·한 시간 전 텔레그램 알림 전송 추가`

### Task 4: 1분 주기 실행을 HTTP 서버에만 연결

**Files:**
- Create: `src/reminders/reminders.module.ts`, `src/reminders/reminders.job.ts`, `src/server.module.ts`
- Modify: `src/main.ts` (`AppModule` 대신 `ServerModule`), `package.json` (`pnpm add @nestjs/schedule`), `README.md` (환경 변수 설명에 텔레그램 두 개 추가)

**Interfaces:**
- Consumes: Task 3의 `ReminderService`, `TelegramClient`, `Messenger`
- Produces: `ServerModule`(`imports: [AppModule, ScheduleModule.forRoot(), RemindersModule]`). `stdio.ts`는 계속 `AppModule`만 쓴다.

- [ ] **Step 1: `pnpm add @nestjs/schedule`를 실행한다.**
- [ ] **Step 2: `RemindersModule`을 만든다.** `ReminderService`를 factory provider로 등록한다. `ConfigService`에서 두 값을 읽어, 둘 다 있으면 `new TelegramClient(...)`, 아니면 null을 넘긴다. null이면 `Logger.warn('TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID not set: schedule reminders are off')`을 한 번 남긴다. drizzle 인스턴스는 다른 서비스와 같은 방식으로 주입받는다.
- [ ] **Step 3: `RemindersJob`을 만든다.** `@Cron(CronExpression.EVERY_MINUTE)`에서 `reminders.tick(new Date())`를 호출한다. 결과의 sent/failed가 0보다 크면 log를 남기고, 예외가 나면 잡아서 `logger.error`로 남긴다. 예외가 cron 밖으로 나가지 않게 한다.
- [ ] **Step 4: `server.module.ts`를 만들고 `main.ts`를 `ServerModule`로 바꾼다.**
- [ ] **Step 5: 검증.** `pnpm build && pnpm test`가 PASS해야 한다. 이어서 `.env`에 텔레그램 값이 없는 상태로 `pnpm start`를 실행하면 경고 한 줄이 찍히고 서버가 떠야 한다(DB가 닿지 않으면 이 단계는 건너뛰었다고 보고한다). `node dist/stdio.js`를 실행했을 때 그 경고가 찍히지 않으면 stdio에서 알림이 돌지 않는다는 뜻이다.
- [ ] **Step 6: 커밋.** `feat(reminders): HTTP 서버에서 1분마다 일정 알림 확인`

### Task 5: 실제 텔레그램으로 확인 (사용자와 함께)

- [ ] 사용자가 `.env`에 `TELEGRAM_BOT_TOKEN`과 `TELEGRAM_CHAT_ID`를 넣고 `pnpm db:migrate`를 실행한다.
- [ ] `pnpm start` 상태에서 MCP로 1시간 1분 뒤 일정을 add하고, 약 1분 뒤 "1시간 후" 알림이 텔레그램으로 오는지 확인한다. 확인한 뒤 일정은 delete한다.
