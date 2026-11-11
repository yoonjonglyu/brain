// src/core/seeds/domain-seeds.ts
// Baseline seed lessons for Domain Library (Google Research Harness² Open-World Adaptation)

import type { DomainLesson } from 'types';

export const SEED_DOMAIN_LESSONS: Record<string, DomainLesson[]> = {
  cron: [
    {
      id: 'seed-cron-telegram-delivery',
      timestamp: new Date().toISOString(),
      taskSummary: 'Cronjob scheduling and Telegram notification dispatching',
      success: true,
      keyLearnings: [
        '텔레그램 전송 크론잡 등록 시 .env 파일을 직접 조회하지 말고 deliver: "telegram"을 지정할 것 (시스템 내부 배송 엔진이 봇 토큰 및 수신자를 자동 주입함).',
        '보안 가드레일에 의해 .env 접근이 차단되므로, 시크릿 파일을 읽으려는 반복 시도를 하지 말 것.',
      ],
      toolGuidance: [
        'cron.scheduleCronAsync({ name, schedule, prompt, deliver: "telegram" }) 형태로 호출 시 안전하게 즉시 연동됨.',
      ],
    },
  ],
  security: [
    {
      id: 'seed-security-guardrails',
      timestamp: new Date().toISOString(),
      taskSummary: 'Path security guardrails and sensitive file protection',
      success: true,
      keyLearnings: [
        '.env, .git, *.token 등 민감한 파일은 path-guard에 의해 읽기/쓰기가 차단되므로 직접 열람을 시도하지 말 것.',
        '필요한 설정값은 시스템이 실행 컨텍스트에 이미 주입해 두므로 환경변수 파일을 탐색할 필요가 없음.',
      ],
      toolGuidance: [
        '가드레일 차단 오류 발생 시 즉시 접근 방식을 변경하고 대체 도구를 사용할 것.',
      ],
    },
  ],
  'software-engineering': [
    {
      id: 'seed-software-engineering',
      timestamp: new Date().toISOString(),
      taskSummary: 'Software Engineering Best Practices and Regression Testing',
      success: true,
      keyLearnings: [
        '코드 수정 후에는 반드시 자동화 단위 테스트를 실행하여 회귀 버그(Regression)가 없음을 검증할 것.',
        '단일 책임 원칙에 따라 복잡한 모듈을 분리하고, 변경 사항의 영향을 최소화할 것.',
      ],
      toolGuidance: [
        '테스트 실행 시 sandbox 및 hermetic isolation을 유지할 것.',
      ],
    },
  ],
  '3d-graphics': [
    {
      id: 'seed-3d-graphics',
      timestamp: new Date().toISOString(),
      taskSummary: '3D Graphics and Mesh Generation Fallbacks',
      success: true,
      keyLearnings: [
        '3D 메쉬 생성 시 Blender CLI 부재 환경을 고려하여 Python 3D 브릿지와 Wavefront .obj 직접 작성을 지원할 것.',
      ],
      toolGuidance: [
        'headless 환경에서 Blender 호출 실패 시 즉시 순수 스크립트 기반 생성을 시도할 것.',
      ],
    },
  ],
};

