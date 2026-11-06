# Brain Configuration Subsystem Specification (Production Major Version)

---
- **문서 버전**: 2.0.0 (Enterprise Configuration Architecture)
- **대상 레이어**: `config/` (Declarative Policies & Profiles) & `src/infra/config/`
- **상위 연계**: [`docs/HARNESS.md`](./HARNESS.md) & [`docs/APP.md`](./APP.md)
- **핵심 목표**: 5단계 계층형 설정 오버라이드, Zod 기반 부팅 유효성 검증, 시크릿 보안 마스킹, 런타임 정책 핫 리로딩
---

## 1. 개요 및 계층형 우선순위 모델 (Hierarchical Override Model)

Brain Configuration Subsystem은 시스템 전체의 설정(데이터 디렉터리, 모델 키, 보안 정책, 레이트 리미트)을 단일 인터페이스로 관리합니다.

설정 값은 아래의 우선순위 사다리(Ladder)에 따라 높은 레벨이 낮은 레벨을 덮어씁니다(Override):

```
 [Level 5: Per-Request Options] (최고 우선순위 - API 인입 옵션 / CLI 플래그)
               ▲
 [Level 4: Agent Profile Runtime] (profile.json 내 runtime 설정)
               ▲
 [Level 3: Project Local .env] (<workspace>/.env 파일)
               ▲
 [Level 2: Global User .env] (~/.brain/.env 글로벌 환경 설정)
               ▲
 [Level 1: Configuration Policies] (config/harness-policy.json, config/models.json)
               ▲
 [Level 0: Factory Defaults] (최하위 우선순위 - 코드 내 기본값)
```

---

## 2. Zod 기반 부팅 검증 스키마 (`src/infra/config/`)

애플리케이션 부팅 시 필수 설정의 누락, 잘못된 URL 형식, 부적절한 포트 번호 등을 사전에 엄격히 검증하여 런타임 장애를 방지합니다.

```typescript
import { z } from 'zod';

export const AppConfigSchema = z.object({
  environment: z.enum(['development', 'test', 'production']).default('development'),
  
  paths: z.object({
    data: z.string().default('./data'),
    logs: z.string().default('./logs'),
    sessions: z.string().default('./data/sessions')
  }),

  server: z.object({
    port: z.number().int().min(1024).max(65535).default(3000),
    host: z.string().default('127.0.0.1'),
    corsOrigins: z.array(z.string()).default(['*'])
  }),

  keys: z.object({
    gemini: z.string().optional(),
    anthropic: z.string().optional(),
    openai: z.string().optional(),
    telegramBotToken: z.string().optional()
  }),

  harness: z.object({
    maxIterations: z.number().int().min(1).max(50).default(20),
    defaultModel: z.string().default('gemini-1.5-pro'),
    circuitBreakerThreshold: z.number().int().default(3)
  })
});
```

---

## 3. 시크릿 보안 마스킹 (Secret Masking)

`config.getAll()` 또는 로거를 통해 설정 객체를 출력할 때, `keys.*`, `*token*`, `*secret*`, `*password*` 패턴을 가진 필드는 자동으로 `***` 마스킹 처리되어 유출을 원천 방지합니다.

---

## 4. 런타임 정책 핫 리로딩 (Policy Hot Reloading)

보안 가드레일 정책 파일([`config/harness-policy.json`](file:///e:/withc/Documents/coding/brain/config/harness-policy.json))은 파일시스템 감시자(`fs.watch`)를 통해 변경 사항이 실시간으로 감지됩니다.
- 서버 재시작 없이 새로운 금지 명령어(`forbidden_commands`)나 탈옥 키워드가 즉시 인터셉터에 반영됩니다.