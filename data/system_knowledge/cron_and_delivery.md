# 비서 크론(Cron) 스케줄링 및 멀티채널 전송(Delivery) 아키텍처

## 1. 개요
Brain 시스템의 비서(Secretary) 및 크론(Cron) 엔진은 사용자가 요청한 정기 업무, 모닝 브리핑, 모니터링 작업을 백그라운드에서 주기적으로 자율 실행하고, 그 결과를 텔레그램(Telegram), 웹훅(Webhook), 또는 로컬 로그로 자동 디스패치합니다.

---

## 2. 핵심 원칙: 시크릿 파일(.env) 직접 접근 금지 & 자동 주입 원리
> [!IMPORTANT]
> **에이전트는 텔레그램 봇 토큰이나 채팅 ID를 찾기 위해 `.env` 파일을 직접 읽어서는 안 되며, 그럴 필요도 없습니다.**
- 텔레그램 봇 토큰(`TELEGRAM_BOT_TOKEN`)과 기본 채팅 ID는 시스템 기동 시 이미 내부 환경설정(`config`)에 안전하게 로드되어 있습니다.
- 보안 가드레일(`path-guard`)은 에이전트의 시크릿 파일(`.env`, `.git` 등) 직접 접근을 엄격히 차단합니다.
- 따라서 에이전트는 크론이나 태스크를 등록할 때 `deliver` 파라미터만 지정하면, Brain의 내부 배송 엔진(`src/modules/tasks/delivery.ts`)이 시스템 설정에서 토큰과 수신 대상을 자동으로 결합하여 메시지를 발송합니다.

---

## 3. 크론 등록 방법 (`cron.scheduleCronAsync`)

### 함수 시그니처 및 주요 파라미터
```typescript
cron.scheduleCronAsync({
  name: string,       // 고유한 크론잡 식별 이름 (예: 'daily-fortune-telegram')
  schedule: string,   // 표준 5자리 크론 표현식 (예: '0 8 * * *' -> 매일 오전 8시)
  prompt?: string,    // LLM 에이전트가 매 실행 시 수행할 프롬프트
  script?: string,    // deterministic 스크립트 실행 경로 (예: 'node scripts/report.js')
  noAgent?: boolean,  // true 설정 시 LLM 호출 없이 스크립트 stdout만 전송 (토큰 0 소모)
  deliver?: string,   // 전송 대상 채널 ('telegram', 'telegram:<chatId>', 'webhook:<url>')
  profileId?: string, // 실행 프로파일 ('developer', 'general' 등)
})
```

### 전송 채널 (`deliver`) 지정 규격
- **`'telegram'`**: 시스템 기본 텔레그램 채널로 발송 (가장 권장되는 표준 방식).
- **`'telegram:123456789'`**: 특정 텔레그램 채팅 ID로 지정 발송.
- **`'webhook:https://example.com/api'`**: 외부 HTTP 엔드포인트로 JSON 결과 발송.
- **`null` 또는 `'local'`**: 외부 전송 없이 로컬 태스크 결과로만 저장.

### 실전 예시: 매일 오전 8시 텔레그램 운세 발송 크론 등록
```xml
<tool_call>
  <tool_name>cron.scheduleCronAsync</tool_name>
  <parameters>
    <name>daily-telegram-fortune</name>
    <schedule>0 8 * * *</schedule>
    <prompt>오늘의 사용자 운세와 유익한 하루 시작 조언을 따뜻하고 명확하게 작성해줘.</prompt>
    <deliver>telegram</deliver>
  </parameters>
</tool_call>
```

---

## 4. 백그라운드 태스크 큐 등록 (`task.enqueueTaskAsync`)
주기적 실행이 아닌 1회성 비동기 백그라운드 작업도 동일하게 `deliver` 채널을 지원합니다:
```xml
<tool_call>
  <tool_name>task.enqueueTaskAsync</tool_name>
  <parameters>
    <title>장기 리포트 생성</title>
    <prompt>프로젝트 전체 소스코드와 테스트 로그를 종합 분석하여 리포트를 작성해줘.</prompt>
    <deliver>telegram</deliver>
  </parameters>
</tool_call>
```

