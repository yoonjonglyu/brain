# Brain Harness Gateway

> Telegram Bot 기반 배포 게이트 승인 워크플로우. Harness 파이프라인 실행 중단/승인/거절을 Telegram에서 바로 처리.

---

## Quick Start

### 1. 설치
```bash
cd /e/withc/Documents/coding/brain
pnpm install
```

### 2. 환경변수 설정 (`.env`)
```env
TELEGRAM_BOT_TOKEN=8440502769:***
TELEGRAM_CHAT_ID=8091068068428
HARNESS_API_URL=https://app.harness.io/api
HARNESS_API_KEY=your-harness-api-key
DATA_DIR=./data/gateway
```

### 3. 게이트웨이 실행
```bash
# 포그라운드 (개발용)
node src/index.js

# 백그라운드 데몬 (운영용)
node scripts/run_gateway.js
```

### 4. 첫 Telegram 요청 테스트
Telegram에서 봇에게 메시지 전송:
```
/gate create --pipeline=my-pipeline --stage=deploy --approver=@username --gateId=gate-001
```
→ 봇이 승인/거절 버튼 포함 메시지 전송 → 버튼 클릭 시 Harness 파이프라인 재개

---

## Usage

### 게이트 생성 (CLI / 코드)
```javascript
const HarnessGateway = require('./gateway');
const config = require('./config');

const gateway = new HarnessGateway({
  botToken: config.get('gateway.telegram.botToken'),
  chatId: config.get('gateway.telegram.chatId'),
});

await gateway.createGate({
  gateId: 'gate-001',
  pipelineName: 'my-pipeline',
  stageName: 'deploy',
  approver: '@devops-team',
  description: '프로덕션 배포 승인 필요',
  executionId: 'exec-123',
  stageId: 'stage-456'
});
```

### Telegram 명령어
| 명령어 | 설명 |
|--------|------|
| `/gate create --pipeline=X --stage=Y --approver=Z --gateId=G` | 새 배포 게이트 생성 |
| `/gate list` | 전체 게이트 목록 조회 |
| `/gate status <gateId>` | 특정 게이트 상태 조회 |

### 인라인 버튼 액션
게이트 생성 시 전송되는 메시지에 포함된 버튼:
- **✅ Approve** → `approve:{gateId}` callback → Harness 파이프라인 재개 (`action: approve`)
- **❌ Reject** → `reject:{gateId}` callback → Harness 파이프라인 중단 (`action: reject`)

---

## Config

### 환경변수 (`.env`)
| 변수 | 필수 | 기본값 | 설명 |
|------|------|--------|------|
| `TELEGRAM_BOT_TOKEN` | ✅ | - | BotFather에서 발급받은 토큰 |
| `TELEGRAM_CHAT_ID` | ✅ | - | 알림 수신 채팅 ID (개인/그룹) |
| `HARNESS_API_URL` | ❌ | `https://app.harness.io/api` | Harness API 엔드포인트 |
| `HARNESS_API_KEY` | ❌ | - | Harness API 키 (파이프라인 재개용) |
| `DATA_DIR` | ❌ | `./data/gateway` | 게이트 상태 저장 디렉토리 |

### 게이트 상태 저장 구조
```
data/gateway/
├── gates/
│   ├── gate-001.json    # 게이트 메타데이터
│   └── gate-002.json
└── approvals/
    ├── gate-001_1700000000000.json  # 승인/거절 감사 로그
    └── gate-002_1700000000000.json
```

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                      Brain Harness Gateway                       │
│  (Single Process, asyncio-style Event Loop in Node.js)          │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  ┌──────────────────┐    ┌──────────────────┐                  │
│  │ TelegramAdapter  │    │  GateStore       │                  │
│  │ (node-telegram-  │    │ (File-based JSON │                  │
│  │  bot-api polling)│    │  + Audit Logs)   │                  │
│  └────────┬─────────┘    └────────┬─────────┘                  │
│           │                       │                             │
│           ▼                       ▼                             │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │ HarnessGateway (Core Orchestrator)                       │   │
│  │ - createGate / approveGate / rejectGate                  │   │
│  │ - handleTelegramCallback (inline button handler)        │   │
│  │ - registerTelegramHandlers / _registerShutdown          │   │
│  │ - startIpcServer (Unix socket for CLI)                 │   │
│  └────────────────────────┬────────────────────────────────┘   │
│                           │                                      │
│                           ▼                                      │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │ HarnessClient (REST API Wrapper)                         │   │
│  │ - resumeExecution(executionId, stageId, action)         │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

### 핵심 플로우

1. **게이트 생성** → `createGate()` → 파일 저장 + Telegram 승인 키보드 전송
2. **사용자 버튼 클릭** → `callback_query` 이벤트 → `handleTelegramCallback()`
3. **승인/거절 처리** → 상태 변경 + 감사 로그 + `HarnessClient.resumeExecution()`
4. **결과 알림** → Telegram 채팅에 결과 메시지 전송

### 설계 원칙
- **Single Source of Truth**: 게이트 상태는 파일 시스템(JSON) 단일 저장소
- **Graceful Shutdown**: SIGTERM/SIGINT 시 `bot.stopPolling()` 호출 후 종료
- **Callback Query 분리**: 인라인 버튼은 별도 이벤트 핸들러로 처리 (메시지 핸들러와 분리)
- **Idempotent Operations**: 동일 게이트 중복 승인/거절 방지 (상태 체크)
- **IPC Communication**: Unix 소켓으로 CLI ↔ Gateway 통신

---

## Scripts

```bash
# 게이트웨이 데몬 실행 (백그라운드)
node scripts/run_gateway.js start

# 게이트웨이 중지
node scripts/run_gateway.js stop

# 게이트웨이 재시작
node scripts/run_gateway.js restart

# 게이트웨이 상태 확인
node scripts/run_gateway.js status

# 게이트웨이 상태 확인 (코드)
node -e "
const HarnessGateway = require('./gateway');
const config = require('./config');
const gw = new HarnessGateway({ botToken: config.get('gateway.telegram.botToken'), chatId: config.get('gateway.telegram.chatId') });
console.log(gw.getStatus());
"

# 게이트 수동 생성 테스트
node -e "
const HarnessGateway = require('./gateway');
const config = require('./config');
const gw = new HarnessGateway({ botToken: config.get('gateway.telegram.botToken'), chatId: config.get('gateway.telegram.chatId') });
gw.createGate({ gateId: 'test-001', pipelineName: 'test', stageName: 'deploy', approver: '@me' });
"

# IPC 클라이언트 사용
node -e "
const GatewayClient = require('./gateway/gatewayClient');
const client = new GatewayClient();
console.log(await client.getStatus());
"
```
