# 일정과 텔레그램 알림

## 목적

병원 예약처럼 날짜와 시각이 정해진 약속을 등록해 두고, 약속 하루 전과 한 시간 전에 텔레그램으로 알림을 받는다. "이번 주 일정 뭐 있어?" 같은 질문에는 저장된 일정으로 답한다.

## 목표 / 비목표

- 목표: 일정 등록·조회·수정·삭제 Tool, 하루 전·한 시간 전 텔레그램 알림, 서버가 재시작돼도 알림이 빠지거나 두 번 가지 않을 것.
- 비목표: 반복 일정, 종일 일정, 알림 시점 사용자 설정, 텔레그램에서 답장으로 일정 등록하기, 구글 캘린더 연동.
- 실패로 보는 경우: 같은 알림이 두 번 오는 것, 이미 지난 약속에 대한 알림이 오는 것.

## 접근 방식

| 방식 | 장단점 |
|---|---|
| **A. 1분마다 DB 확인 (선택)** | `@nestjs/schedule`로 1분마다 보낼 알림을 조회한다. 재시작해도 밀린 알림을 보내고, 수정·삭제가 바로 반영되며, 조건부 UPDATE로 인스턴스가 여러 개여도 한 번만 보낸다. 최대 1분 늦을 수 있다. |
| B. 일정별 `setTimeout` | 시각은 정확하지만 재시작하면 타이머가 사라진다. 결국 DB에서 다시 불러와야 해서 A보다 복잡하다. |
| C. BullMQ 지연 작업 | Redis가 새로 필요하다. 이 기능 하나 때문에 들이기엔 과하다. |

사용자가 A를 골랐다.

## 동작

**데이터** (`schedules` 테이블): `id`, `owner_id`, `title`, `starts_at`(timestamptz), `place`(선택), `memo`(선택), `day_before_sent_at`, `hour_before_sent_at`, `created_at`. `(owner_id, starts_at)`에 인덱스를 둔다.

**Tool** (`src/schedules/`, 기존 도메인과 같은 구조, 모든 쿼리는 owner로 거른다)
- `add-schedule`: title, startsAt, place?, memo?
- `list-schedules`: from?, to?로 기간을 지정한다. 기본값은 지금부터 앞으로의 일정이다.
- `update-schedule` / `delete-schedule`: id로 지정한다.
- startsAt은 `2026-12-03T14:00`처럼 시간대 없이 받아 Asia/Seoul로 해석하고, 응답도 KST로 돌려준다.
- scope: `schedules:read`, `schedules:write`. 서버 instructions에 "일정 질문에는 list-schedules로 답하라"는 문장을 추가한다.

**알림 규칙** (1분마다 실행)
- 하루 전 알림: `now >= starts_at - 24h`, 아직 안 보냈고, `now < starts_at - 1h`일 때 보낸다.
- 한 시간 전 알림: `now >= starts_at - 1h`, 아직 안 보냈고, `now < starts_at`일 때 보낸다.
- 하루 전 알림을 놓친 채 한 시간 전 구간에 들어오면 하루 전 알림은 보내지 않고 건너뛴 것으로 표시한다. 알림이 연달아 두 개 오지 않게 하기 위해서다.
- 이미 시작한 약속에는 아무 알림도 보내지 않는다.
- 약속 23시간 전에 등록하면 한 시간 전 알림만 가고, 30분 전에 등록하면 알림이 가지 않는다. Tool 응답에서 이를 알려 준다.
- 시각을 수정하면 새 시각 기준으로 아직 오지 않은 알림의 "보냄" 표시를 초기화한다.
- 중복 방지: `UPDATE ... SET x_sent_at = now() WHERE id = ? AND x_sent_at IS NULL RETURNING`으로 먼저 선점한 뒤 보낸다. 전송에 실패하면 선점을 되돌려 다음 실행 때 다시 시도하고 오류를 로그로 남긴다.
- 메시지 예: `내일 14:00 · 서울정형외과 진료 (강남역 3번 출구)` / `1시간 후 14:00 · 서울정형외과 진료`

**텔레그램**: `fetch`로 Bot API `sendMessage`를 호출한다. 환경 변수 `TELEGRAM_BOT_TOKEN`과 `TELEGRAM_CHAT_ID`를 쓴다.

## 제약

- 알림은 HTTP 서버(`src/main.ts`)에서만 돈다. stdio 프로세스는 클라이언트를 여는 동안에만 살아 있으므로 알림 작업을 돌리지 않는다.
- ESM, drizzle, 스키마 변경 후 `pnpm db:generate --name=add-schedules` 실행.

## 내가 정한 것 (확인 필요)

- 텔레그램 채팅은 하나다. 개인 서버라서 모든 owner의 일정 알림을 `TELEGRAM_CHAT_ID` 한 곳으로 보낸다.
- 텔레그램 환경 변수가 비어 있으면 알림만 꺼지고(시작할 때 경고 로그 한 줄) Tool은 그대로 동작한다.
- 기준 시간대는 Asia/Seoul로 고정한다.

## 구현자가 정할 것

stdio에서 알림 작업을 끄는 구체적인 방법, 메시지 문구 세부, 테스트 구성(시각은 주입 가능한 clock으로 고정해 서비스 단위 테스트를 쓰고, 텔레그램은 목으로 대체).
