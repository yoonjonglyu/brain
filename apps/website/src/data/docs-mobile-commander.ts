import type { DocPage } from './docs';

export const MOBILE_COMMANDER_DOC_PAGE: DocPage = {
  slug: 'mobile-commander',
  group: 'interfaces',
  eyebrow: { ko: '인터페이스 · 모바일 & 오피스', en: 'Interfaces · Mobile & Office' },
  title: { ko: '모바일 커맨더 & Gateway /bot', en: 'Mobile Commander & Gateway /bot' },
  lead: {
    ko: '용연 /mobile 3탭 PWA와 Gateway /bot 명령으로 외부와 실내 어디서나 봇 상태를 확인하고, 작업을 지시하거나 중단할 수 있습니다.',
    en: 'Check bot status, dispatch tasks, and cancel running work from either the Yongyeon /mobile 3-tab PWA or the Gateway /bot command.',
  },
  sections: [
    {
      heading: { ko: '1. 이중 채널 구조', en: '1. Dual-channel layout' },
      body: {
        ko: '집 밖에서는 24/7 메신저 데몬(apps/gateway)을 쓰고, 같은 LAN이나 인증된 터널 안에서는 용연 /mobile PWA(:3299/mobile)를 씁니다. 두 경로 모두 Brain의 권한, 예산, 승인 규칙을 그대로 따릅니다.',
        en: 'Use the 24/7 messenger daemon (apps/gateway) while away, and open the Yongyeon /mobile PWA (:3299/mobile) on your LAN or authenticated tunnel. Both paths enforce Brain permissions, budgets, and approval gates.',
      },
      table: {
        headers: {
          ko: ['탭 / 명령', '역할', '핵심 기능'],
          en: ['Tab / Command', 'Purpose', 'Key capabilities'],
        },
        rows: {
          ko: [
            ['브리핑 (Briefing)', '현황 파악', 'Aria 및 BotRole 로스터, 일일 토큰 예산, 필터형 실시간 타임라인, 통합 TTS 브리핑 듣기'],
            ['지시/대화 (Dispatch)', '즉시 실행 및 중단', '대상 봇 선택, 대화(chat)/작업(task) 전환, Incognito 토글, STT 입력, 진행 작업 취소'],
            ['승인 (Action Center)', '개입 항목 처리', '브라우저 핸드오버(로그인/2FA/캡차), 컴퍼니 승인 큐, 월드 승인 게이트'],
            ['/bot [list|briefing|send]', '메신저 원격 제어', 'Telegram, Slack, Discord에서 Doll/BotRole 요약 조회 및 RBAC 기반 격리 세션 지시'],
          ],
          en: [
            ['Briefing', 'Live overview', 'Aria and BotRole roster, daily token budgets, filterable event timeline, unified TTS read-aloud'],
            ['Dispatch', 'Send and cancel', 'Target bot chips, chat/task mode toggle, Incognito mode, STT input, active task cancellation'],
            ['Action Center', 'Human intervention', 'Browser handovers (login/2FA/captcha), company approval queue, world approval gates'],
            ['/bot [list|briefing|send]', 'Messenger control', 'Inspect Doll/BotRole briefings and send RBAC-checked tasks to isolated sessions on Telegram, Slack, or Discord'],
          ],
        },
      },
    },
    {
      heading: { ko: '2. UI 독립 API 계약 (/api/mobile/*)', en: '2. UI-independent API contract (/api/mobile/*)' },
      body: {
        ko: '모바일 화면과 향후 React 클라이언트가 백엔드 수정 없이 같은 응답을 쓸 수 있도록 apps/yongyeon/src/contracts/api-contracts.d.ts에 스키마를 고정했습니다. 음성 합성은 /api/voice/tts에서 Brain /v1/voice/tts를 먼저 호출하고, 오프라인일 때만 로컬 TTS로 폴백합니다.',
        en: 'Response schemas are frozen in apps/yongyeon/src/contracts/api-contracts.d.ts so both the current PWA and future React clients share the same backend contract. Speech synthesis delegates to Brain /v1/voice/tts first and falls back to local TTS only when offline.',
      },
      code: {
        label: 'Mobile & Gateway usage',
        content: `# Yongyeon /mobile PWA (Asharyu Zero-Build Web UI, light/dark toggle)
http://127.0.0.1:3299/mobile

# API endpoints
GET  /api/mobile/briefing?limit=40&botId=ops-bot
POST /api/mobile/dispatch          # { targetId, mode: "task"|"chat", text, incognito? }
POST /api/mobile/dispatch/:id/cancel
GET  /api/mobile/companion
PUT  /api/mobile/companion
GET  /api/events?scope=mobile

# Gateway messenger commands (RBAC: owner/admin/operator for send)
/bot list
/bot briefing
/bot send ops-bot 배포 상태 확인해줘`,
      },
    },
    {
      heading: { ko: '3. 오피스 투영과 정직한 오프라인 표기', en: '3. Office projection and honest offline state' },
      bullets: {
        ko: [
          '등록된 BotRole은 provenance: "brain-bot-role"로 용연 2D/3D 오피스에 배치됩니다.',
          'Brain API가 끊기거나 스냅샷이 오래되면(stale) 자동으로 offline으로 내려가며, 가짜 "작업 중" 상태를 표시하지 않습니다.',
          '하트비트 완료/실패와 프로액티브 브리핑은 결정론적 연출(0 LLM 토큰)로 이동, 표정, 말풍선, 협업 빔에 반영됩니다.',
          'Incognito가 켜진 대화와 이벤트는 모바일 브리핑 로그, 저널, 말풍선 어디에도 남기지 않습니다.',
        ],
        en: [
          'Registered BotRoles appear in the 2D/3D office with provenance: "brain-bot-role".',
          'When Brain API disconnects or snapshots go stale, projected roles drop to offline instead of faking a working state.',
          'Heartbeat outcomes and proactive briefings drive deterministic zone movement, expressions, speech bubbles, and collab beams with 0 LLM tokens.',
          'Incognito turns and events are excluded from mobile briefing logs, journals, and speech bubbles.',
        ],
      },
    },
  ],
};
