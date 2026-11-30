# assistant-mcp

AI 어시스턴트가 개인 비서로 일할 때 쓰는 **MCP 서버**입니다. 지출 관리, 일기, 운동 기록, 일정 알림을 제공합니다. 카드 명세서를 주면 정리해서 DB에 쌓아 두고 "이번 달 지출 분석해 줘"라고 물어볼 수 있고, 오늘 한 일을 말해 두면 나중에 "최근 미용실 언제 갔었지?"라고 물어볼 수 있습니다. 달리기와 요가를 기록하면 최고 기록과 통계를 알려 줍니다.

NestJS와 [`@nestjs/mcp`](https://docs.nestjs.com/mcp/overview)로 만들었고, 구조는 [NestJS MCP 서버 튜토리얼](https://docs.nestjs.com/tutorials/mcp-server)을 따릅니다.

## 동작 방식

```
카드 명세서 (PDF · 엑셀 · 캡처 · 텍스트)
        │
        ▼
  AI 어시스턴트 (Claude)  ── 날짜·가맹점·금액·카테고리로 구조화
        │  MCP
        ▼
  assistant-mcp (NestJS)  ── 검증, 중복 제거, 집계
        │
        ▼
     PostgreSQL
```

- 명세서를 읽고 구조화하는 일은 AI가 합니다.
- 저장, 중복 제거, 합계와 전월 비교는 서버가 SQL로 합니다. AI가 수백 건을 직접 더하지 않으므로 숫자가 틀리지 않습니다.

## 제공하는 기능

| 이름 | 종류 | 역할 |
| --- | --- | --- |
| `import-transactions` | Tool (쓰기) | 명세서 거래를 한 번에 최대 200건 저장 |
| `search-transactions` | Tool (읽기) | 기간·가맹점·카테고리로 거래 조회 |
| `update-transaction` | Tool (쓰기) | 잘못 저장된 거래 한 건 수정 (명세서를 다시 넣어도 수정이 유지됨) |
| `delete-transaction` | Tool (쓰기) | 거래 한 건 삭제 (명세서를 다시 넣으면 다시 저장됨) |
| `summarize-spending` | Tool (읽기) | 한 달 총액, 카테고리별 합계, 지출 상위 가맹점 10곳 |
| `compare-months` | Tool (읽기) | 두 달을 카테고리별로 비교 (기본은 전월) |
| `list-recurring` | Tool (읽기) | 매달 같은 금액으로 나가는 구독 같은 정기 결제 찾기 |
| `set-merchant-category` | Tool (쓰기) | 가맹점 카테고리를 바꾸고 과거 거래에도 반영 |
| `analyze-month` | Prompt | 월간 분석 리포트 형식 |
| `write-diary` | Tool (쓰기) | 하루 한 일을 사용자 문장 그대로, 검색용 태그와 함께 저장 |
| `search-diary` | Tool (읽기) | 키워드(동의어 여러 개)와 기간으로 일기 조회, 최신순 |
| `update-diary-entry` | Tool (쓰기) | 일기 한 건 수정 |
| `delete-diary-entry` | Tool (쓰기) | 일기 한 건 삭제 |
| `log-workout` | Tool (쓰기) | 달리기(거리·시간 필수)나 요가 출석 저장 |
| `list-workouts` | Tool (읽기) | 기간·종목으로 운동 조회 |
| `summarize-workouts` | Tool (읽기) | 종목별 횟수, 달리기 총거리·평균 페이스·최장·최고 페이스, 월별 횟수 |
| `personal-records` | Tool (읽기) | 5K·10K·하프·풀 최고 기록 (해당 거리 +3% 이내 기록만) |
| `update-workout` | Tool (쓰기) | 운동 한 건 수정 |
| `delete-workout` | Tool (쓰기) | 운동 한 건 삭제 |
| `add-schedule` | Tool (쓰기) | 시각이 정해진 약속 저장 (하루 전·한 시간 전 텔레그램 알림) |
| `list-schedules` | Tool (읽기) | 다가오는 약속 조회, 기간 지정 가능 |
| `update-schedule` | Tool (쓰기) | 약속 한 건 수정 (시각을 바꾸면 남은 알림이 다시 잡힘) |
| `delete-schedule` | Tool (쓰기) | 약속 한 건 삭제 |

## 설계에서 신경 쓴 점

- **다시 넣어도 중복되지 않습니다.** 거래마다 사용자별 유니크 키를 만들어, 같은 명세서를 두 번 올려도 한 번만 저장됩니다. 같은 날 같은 가게에서 같은 금액을 두 번 쓴 경우는 명세서 안의 순번으로 구분해 두 건으로 저장합니다.
- **가맹점의 카테고리가 달마다 바뀌지 않습니다.** 가맹점은 처음 분류된 카테고리를 계속 유지합니다. AI가 이번에는 다르게 분류해도 서버가 기존 값으로 맞추고, 바꾼 내역을 결과로 알려 줍니다.
- **카테고리는 12개로 고정입니다.** 목록이 고정이어야 월별 비교가 의미가 있습니다. [`src/spending/categories.ts`](src/spending/categories.ts)에서 바꿀 수 있습니다.
- **모든 쿼리는 사용자 단위로 격리됩니다.** 사용자 조건은 조회 후 검사가 아니라 SQL의 `WHERE` 절에 들어갑니다. AI가 어떤 인자를 넘기든 다른 사용자의 데이터에는 닿지 않습니다.
- **카드 번호 전체는 저장하지 않습니다.** 카드는 "신한 1234"처럼 카드사와 끝 4자리 라벨로만 받습니다.
- **금액은 원화 정수입니다.** 취소와 환불은 음수로 저장되어 합계에서 자동으로 빠집니다.
- **일기는 키워드 + 태그로 찾습니다.** "머리 잘랐다"처럼 본문에 없는 단어로도 찾을 수 있도록, 저장할 때 AI가 `미용실`, `머리` 같은 태그를 붙이고, 물어볼 때는 동의어 여러 개로 검색합니다.
- **운동 통계는 서버가 계산합니다.** 거리(m)와 시간(초)을 숫자로 저장하고, 페이스와 합계는 SQL로 계산해 `52:30`, `5:15/km`처럼 읽기 쉬운 형태로 돌려줍니다. 종목별 필수 값은 [`src/workouts/workouts.service.ts`](src/workouts/workouts.service.ts)의 `KINDS`에 모여 있어, 종목을 추가할 때 여기에 한 항목을 더합니다.
- **운동도 다시 넣어도 중복되지 않습니다.** 달리기는 날짜·거리·시간이 같으면, 요가는 같은 날이면 같은 기록으로 봅니다.
- **일정 알림은 한 번씩만 갑니다.** HTTP 서버가 1분마다 보낼 알림을 찾아, DB에서 먼저 선점한 뒤 텔레그램으로 보냅니다. 서버가 재시작되거나 여러 대여도 중복되지 않고, 전송에 실패하면 다음 분에 다시 보냅니다. 하루 전 알림을 놓친 채 한 시간 전이 되면 한 시간 전 알림만 보냅니다. 시각은 한국 시간 기준이고, stdio로 띄운 서버는 알림을 보내지 않습니다.

## 연결 방식

| 방식 | 실행 | 인증 | 사용자 식별 |
| --- | --- | --- | --- |
| stdio | `node dist/stdio.js` | 없음 (로컬 프로세스) | 환경변수 `ASSISTANT_OWNER` |
| HTTP | `POST /mcp` | OAuth 2.1 액세스 토큰 (JWT) | 토큰의 `sub` |

HTTP에서 모든 요청은 `spending:read`, 지출 쓰기 Tool은 `spending:write`, 일기 Tool은 `diary:read`와 `diary:write`, 운동 Tool은 `workouts:read`와 `workouts:write`, 일정 Tool은 `schedules:read`와 `schedules:write` 스코프가 필요합니다.

## 시작하기

Node.js 22.18 이상과 접속할 수 있는 PostgreSQL 18 데이터베이스가 필요합니다. 로컬, 홈랩, 클라우드(RDS 등) 어디에 있든 `.env`의 `DATABASE_URL`만 그 주소로 맞추면 됩니다.

```bash
pnpm install
cp .env.example .env      # DATABASE_URL을 사용할 DB 주소로 수정
pnpm db:migrate
pnpm build
```

일정 알림을 받으려면 `.env`에 `TELEGRAM_BOT_TOKEN`(@BotFather에서 만든 봇 토큰)과 `TELEGRAM_CHAT_ID`(알림을 받을 채팅 ID)를 넣습니다. 둘 중 하나라도 없으면 알림만 꺼지고 일정 Tool은 그대로 동작합니다.

`pnpm db:migrate`에서 `ECONNREFUSED`가 나오면 `DATABASE_URL`의 호스트·포트에 DB가 열려 있지 않은 것입니다. 사설망 안의 DB라면 포트포워딩이나 VPN이 먼저 연결돼 있어야 합니다.

### Claude Code에 연결

```bash
claude mcp add assistant --env ASSISTANT_OWNER=me -- node /절대/경로/assistant-mcp/dist/stdio.js
```

`ASSISTANT_OWNER`는 데이터 주인을 구분하는 이름입니다(영문 소문자, 숫자, `-`). 등록 후 새 세션에서 다음처럼 씁니다.

- "이 카드 명세서 저장해 줘" (파일이나 텍스트 첨부)
- "이번 달 지출 분석해 줘"
- "지난달보다 뭘 더 썼어?"
- "쿠팡은 생활 카테고리로 바꿔 줘"
- "오늘 미용실 가서 머리 자르고 친구랑 저녁 먹었어"
- "최근 미용실 언제 갔었지?"
- "오늘 10키로 52분 30초에 뛰었어", "오늘 요가 다녀왔어"
- "10K 최고 기록 알려 줘", "이번 달 운동 통계 내 줘"
- "다음 주 화요일 오후 2시 서울정형외과 예약 있어", "이번 주 일정 뭐 있어?"

### 다른 MCP 클라이언트

`mcpServers` 설정을 쓰는 클라이언트(Claude Desktop, Cursor 등)는 다음과 같이 등록합니다.

```json
{
  "mcpServers": {
    "assistant": {
      "command": "node",
      "args": ["/절대/경로/assistant-mcp/dist/stdio.js"],
      "env": { "ASSISTANT_OWNER": "me" }
    }
  }
}
```

## 배포

`main`에 push하면 GitHub Actions(`.github/workflows/image.yml`)가 linux/arm64와 linux/amd64 이미지를 빌드해 `ghcr.io/ninestring/assistant-mcp:YYYY.MM.DD.N`으로 올리고, homelab-gitops의 `kubernetes/apps/assistant/deployment.yaml` 이미지 태그를 그 버전으로 바꿉니다. `latest` 태그는 쓰지 않습니다. 태그를 바꾸는 데는 이 레포의 `GITOPS_DEPLOY_KEY` 시크릿(homelab-gitops에 쓰기 권한이 있는 deploy key의 개인키)이 필요합니다.

컨테이너는 `node` 사용자로 `PORT`(기본 3000)에서 HTTP 서버를 띄웁니다. 마이그레이션은 같은 이미지에서 `node dist/migrate.js`로 적용하며, `DATABASE_URL`만 있으면 됩니다. Kubernetes에서는 initContainer로 실행합니다. 서버에 필요한 환경변수는 `src/config.ts`에 있고, 컨테이너에는 `.env` 파일 대신 환경변수로 넣습니다.

## 프로젝트 구조

```
src/
├── main.ts                  HTTP 진입점 (ServerModule: 앱 + 일정 알림 작업)
├── stdio.ts                 stdio 진입점
├── app.module.ts            설정, DB, MCP 모듈 조립
├── config.ts                환경변수 스키마 (Zod)
├── auth/                    JWT 액세스 토큰 검증, 호출한 사용자 식별
├── database/schema.ts       테이블 정의 (Drizzle)
└── spending/                지출 관리 도메인
    ├── spending.tools.ts    Tool과 Prompt 정의
    ├── spending.service.ts  저장, 조회, 집계 쿼리
    └── categories.ts        카테고리 목록
└── diary/                   일기 도메인
    ├── diary.tools.ts       Tool 정의
    └── diary.service.ts     저장, 검색 쿼리
└── workouts/                운동 기록 도메인
    ├── workouts.tools.ts    Tool 정의
    ├── workouts.service.ts  종목 규칙, 저장, 통계, 최고 기록 쿼리
    └── duration.ts          시간·페이스 변환
└── schedules/               일정 도메인
    ├── schedules.tools.ts   Tool 정의
    ├── schedules.service.ts 저장, 조회, 알림 상태
    └── kst.ts               한국 시간 변환
└── reminders/               일정 알림 (HTTP 서버에서만)
    ├── reminder.service.ts  보낼 알림 찾기, 선점, 전송
    ├── reminder-message.ts  알림 문구
    └── telegram.client.ts   텔레그램 Bot API
```

스키마를 바꾼 뒤에는 마이그레이션을 만들고 적용합니다.

```bash
pnpm db:generate --name=변경-내용
pnpm db:migrate
```

## 기술 스택

NestJS 12 · `@nestjs/mcp` · MCP TypeScript SDK · PostgreSQL 18 · Drizzle ORM · Zod

## 현재 상태

- [x] stdio 연결로 저장·중복 방지·월별 집계·전월 비교·카테고리 변경 동작 확인
- [x] HTTP 엔드포인트가 토큰 없는 요청을 401로 거절
- [ ] 개발용 토큰 발급 스크립트와, 유효한 토큰으로의 HTTP 호출 검증
- [ ] 자동화 테스트 (인메모리 MCP 클라이언트, HTTP, stdio)
- [ ] 배포
