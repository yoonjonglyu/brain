# Brain Component & Capability Specification (Production Major Version)

---
- **문서 버전**: 2.0.0 (Component Architecture)
- **대상 레이어**: `config/profiles/`, `src/agent-tools/`, `src/prompts/`, `data/domain_library/`
- **상위 연계**: [`docs/APP.md`](./APP.md) (Application Orchestrator) & [`docs/HARNESS.md`](./HARNESS.md) (Execution Core)
- **핵심 목표**: 에이전트 앱(전문가, 캐릭터 챗, 단순 도구)이 소비하는 4대 핵심 컴포넌트(Persona, Skills, Templates, Knowledge)의 표준화 및 플러그형 합성 규격
---

## 1. 컴포넌트 생태계 개요 (Overview & Component Ecosystem)

애플리케이션 오케스트레이터([`docs/APP.md`](./APP.md))가 최종 사용자에게 다양한 형태(CLI, Web, API)로 서빙되기 위해서는, 내부에 주입되는 핵심 자산들이 **선언적(Declarative)**이고 **재사용 가능(Reusable)**하며 **상호 독립적(Decoupled)**이어야 합니다.

Brain 시스템은 에이전트의 역량을 결정짓는 자산을 **4대 기둥(The 4 Pillars)**으로 정규화합니다.

```
┌────────────────────────────────────────────────────────────────────────┐
│                   Agent Profile Composition Layer                      │
│                                                                        │
│   ┌────────────────┐  ┌────────────────┐  ┌─────────────────────────┐  │
│   │ 1. Persona     │  │ 2. Skills      │  │ 3. Templates            │  │
│   │ (Role & Tone)  │+ │ (Capabilities) │+ │ (Task Instructions)     │  │
│   └───────┬────────┘  └───────┬────────┘  └────────────┬────────────┘  │
│           │                   │                        │               │
│           └───────────────────┼────────────────────────┘               │
│                               ▼                                        │
│                   ┌─────────────────────────┐                          │
│                 + │ 4. Knowledge & Context  │                          │
│                   │ (Domain Docs & Cache)   │                          │
│                   └─────────────────────────┘                          │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ Packaged into AgentProfile
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                          BRAIN HARNESS CORE                            │
│                 (Execution, Safety, Token Budgeting)                   │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Persona Engine 2.0 (역할 및 페르소나 명세)

페르소나는 단순한 한 줄 시스템 프롬프트가 아니라, **사고 방식, 어조, 도덕적/기술적 제약, 상호작용 스타일**을 규정하는 상태 정의체입니다.

### 2.1 3대 아키타입별 페르소나 설계 지침

```
               [Persona Archetype Continuum]
  Strict & Technical                               Expressive & Warm
 ◄──────────────────────────────────────────────────────────────────►
  [Specialist (전문가)]     [Utility (단순 도구)]    [Companion (캐릭터)]
  • 엄격한 객관성          • 무감정, 초고속         • 감정선 유지, 공감
  • 방어적 엔지니어링      • 결정론적 I/O 변환      • 1인칭 고유 어조
  • XML Protocol 강제       • JSON Schema 강제       • 자연어 / 마크다운
  • 도구 권한 최대화       • 도구 권한 차단         • 감정/기억 도구 한정
```

### 2.2 표준 프로파일 매니페스트 (`config/profiles/[profile-id].json`)
```json
{
  "profileId": "senior-security-auditor",
  "name": "시니어 보안 감사관",
  "version": "2.0.0",
  "archetype": "specialist",
  "description": "소스코드 및 시스템 설정의 취약점을 정밀 분석하고 개선안을 제시하는 전문가",

  "traits": {
    "tone": "critical, formal, thorough",
    "language": "ko",
    "confidenceLevel": "high_precision",
    "thinkingStyle": "chain-of-thought-exhaustive"
  },

  "coreInstruction": "너는 엔터프라이즈 환경의 수석 보안 감사관이다. 타협 없는 제로 트러스트 보안 원칙에 입각하여 코드를 분석하라. 잠재적 취약점(CWE, OWASP Top 10)을 추적하고, 결함을 명확한 근거와 함께 지적하라.",

  "constraints": [
    "추측에 기반한 보안 안전 선언을 절대 금지한다.",
    "모든 취약점 지적에는 재현 시나리오와 완화책(Mitigation)을 함께 제시해야 한다.",
    "민감 자격증명(API Key, Token) 발견 시 원문을 마스킹(***) 처리한다."
  ],

  "capabilities": {
    "allowedSkills": ["file", "shell", "git"],
    "deniedSkills": ["external_network"],
    "recommendedGuards": ["safety", "coding"]
  }
}
```

---

## 3. Skillbook 2.0 & Tooling Architecture (도구 규격 및 샌드박스)

도구(Skill)는 에이전트가 현실 세계(파일, 쉘, 데이터베이스, 외부 API)와 상호작용하는 물리적 팔과 다리입니다.  
메이저 버전에서는 **Model Context Protocol (MCP)**과의 호환성을 고려한 표준 매니페스트와 **런타임 샌드박스**를 강제합니다.

### 3.1 디렉토리 표준 구조
```text
skillbook/
├── index.js                  # Skillbook Registry: 자동 탐색, 권한 인가, 런타임 래퍼
└── [skill-name]/
    ├── index.js              # 실행 구현부 (Sandboxed Async Functions)
    └── skill.json            # 표준 툴 매니페스트 (Parameters & Risk Tier)
```

### 3.2 표준 도구 매니페스트 (`skill.json`)
```json
{
  "skill": "file",
  "version": "2.0.0",
  "description": "프로젝트 루트 내부 파일 시스템 조작 인터페이스",
  "functions": [
    {
      "name": "readFileAsync",
      "description": "지정된 경로의 파일 내용을 UTF-8 문자열로 읽어옵니다.",
      "riskTier": 1,
      "idempotent": true,
      "timeoutMs": 5000,
      "parameters": {
        "type": "object",
        "properties": {
          "filePath": {
            "type": "string",
            "description": "프로젝트 루트 기준 파일 상대 경로 (예: src/index.js)"
          }
        },
        "required": ["filePath"]
      }
    },
    {
      "name": "deleteFileAsync",
      "description": "지정된 경로의 파일을 삭제합니다. 복구 불가능하므로 주의하십시오.",
      "riskTier": 4,
      "idempotent": false,
      "timeoutMs": 3000,
      "parameters": {
        "type": "object",
        "properties": {
          "filePath": {
            "type": "string",
            "description": "삭제 대상 파일 경로"
          }
        },
        "required": ["filePath"]
      }
    }
  ]
}
```

### 3.3 도구 런타임 샌드박싱 원칙
1. **입력 경로 정규화 (`assertSafePath`)**: 모든 파일 I/O는 `path.resolve` 및 `path.relative`를 거쳐 프로젝트 루트 탈출(`../`)을 물리적으로 차단.
2. **실행 타임아웃 강제**: 개별 도구 호출에 `timeoutMs`를 적용하여 무한 대기 프로세스 방지.
3. **결과 요약 자동 생성 (`summary`)**: 출력 크기가 500바이트를 초과할 경우, 모델의 컨텍스트 윈도우 보존을 위해 압축 요약문을 자동 생성하여 반환.

---

## 4. Prompt & Template Engine 2.0 (프롬프트 템플릿 규약)

템플릿은 특정 목적의 작업(작업 플랜 수립, 코드 생성, 리팩토링, 코드 리뷰)을 수행할 때 모델에게 부여하는 **구체적인 워크플로우 지침**입니다.

### 4.1 표준 템플릿 구조 (`prompts/templates/[task-name].md`)
기존의 평문 텍스트(.txt) 방식을 마크다운(.md) 구조화 규격으로 고도화합니다.

```markdown
# Task Template: Code Patch & Edit (code-edit.md)

## Objective
사용자의 버그 수정 또는 기능 개선 요청을 분석하고, 최소한의 변경으로 안전하게 코드를 패치합니다.

## Operational Workflow
1. [Investigate]: <tool_call>을 사용하여 관련 소스 파일과 테스트 코드를 정독합니다.
2. [Verify]: 변경 대상 함수의 입출력 타입 및 의존성을 확인합니다.
3. [Patch]: 최소한의 라인 단위 수정을 적용합니다 (불필요한 전체 재작성 금지).
4. [Report]: 변경 사유와 테스트 검증 결과를 <final_response>에 보고합니다.

## Protocol Constraint
- 반드시 Brain Agent XML Protocol v2.0.0 규격을 준수하십시오.
- 코드를 작성하기 전 <thinking> 태그 내에서 잠재적 사이드 이펙트를 먼저 검토하십시오.
```

### 4.2 동적 슬롯 치환 엔진 (Dynamic Slot Binding)
프롬프트 조합기(`PromptBook`)는 다음 슬롯을 동적으로 주입합니다:
- `{{user_input}}`: 사용자의 순수 쿼리 본문
- `{{context_layer}}`: 누적된 대화 요약, 워킹 메모리, 활성 플랜
- `{{knowledge_cache}}`: 세션 중 발견된 파일 자산 및 중간 분석 결과
- `{{skill_library}}`: 현재 활성화된 역할에게 인가된 도구들의 XML 명세

---

## 5. Knowledge & Domain Asset Attachment (지식 자산 바인딩)

에이전트가 특정 프로젝트나 도메인에 특화된 동작을 수행할 수 있도록 지식 자산을 결합하는 규약입니다.

### 5.1 지식 자산의 형태
1. **Project Rule Assets (`GEMINI.md`, `AGENTS.md`, `README.md`)**:
   - 코딩 컨벤션, 브랜치 전략, 아키텍처 규칙.
2. **Domain Glossary & Schemas (`data/schemas/`, `data/dictionaries/`)**:
   - 도메인 전용 전문 용어집, DB 스키마 정의서.
3. **Session Knowledge Cache (`cache/`)**:
   - 세션 실행 중 발견된 자산(`discoveredAssets`), 가공 완료 자산(`processedAssets`), 핵심 결론(`findings`).

### 5.2 지식 주입 시 토큰 절약 원칙 (Sparse Injection)
- 수만 라인의 문서를 시스템 프롬프트에 무조건 주입하는 행위를 금지합니다.
- **Index-First 접근법**: 초기에는 문서의 목차 및 요약 색인만 주입하고, 모델이 상세 내용이 필요할 때 `readFileAsync` 도구를 통해 자율적으로 온디맨드 로드하도록 유도합니다.

---

## 6. 컴포넌트 레지스트리 및 의존성 주입 (Registry & Discovery)

시스템 시작 시 모든 자산은 전역 레지스트리에 의해 자동으로 로드되고 유효성이 검증됩니다.

```
                          ┌────────────────────────┐
                          │   ComponentRegistry    │
                          └───────────┬────────────┘
                                      │ auto-discover & validate
            ┌─────────────────────────┼─────────────────────────┐
            ▼                         ▼                         ▼
    [Profile Registry]        [Tool/Skill Registry]      [Template/Skill Registry]
     • profiles/*.json         • agent-tools/*/skill.json • skills/*/SKILL.md
     • Schema Validation       • Risk Tier Verification   • Slot / Instructions Check
            │                         │                         │
            └─────────────────────────┼─────────────────────────┘
                                      ▼
                        [Cross-Dependency Verification]
                         Profile.skills ⊆ Registered Skills
                         Profile.guards ⊆ Registered Guards
                                      ▼
                        Ready for Agent Profile Binding
```

### 6.1 의존성 정합성 검사 (Cross-Dependency Validation)
- 특정 역할(Role)이 `file`, `shell` 스킬을 요구할 경우, 해당 스킬이 `skillbook/`에 정상 등록되어 있는지 부팅 시점에 확인.
- 등록되지 않은 스킬이나 가드레일을 참조하는 프로파일은 초기화 단계에서 명확한 오류 리포트를 출력하여 런타임 오류 방지.

---

## 7. 주요 인터페이스 및 DTO 명세

```typescript
export interface RoleTrait {
  tone: string;
  language: string;
  confidenceLevel: 'conservative' | 'balanced' | 'high_precision';
  thinkingStyle: 'concise' | 'chain-of-thought-exhaustive';
}

export interface RoleManifest {
  roleId: string;
  name: string;
  version: string;
  archetype: 'specialist' | 'companion' | 'utility';
  description: string;
  traits: RoleTrait;
  coreInstruction: string;
  constraints: string[];
  capabilities: {
    allowedSkills: string[];
    deniedSkills?: string[];
    recommendedGuards?: string[];
  };
}

export interface ToolFunctionManifest {
  name: string;
  description: string;
  riskTier: 1 | 2 | 3 | 4;
  idempotent: boolean;
  timeoutMs: number;
  parameters: Record<string, any>; // JSON Schema
}

export interface SkillManifest {
  skill: string;
  version: string;
  description: string;
  functions: ToolFunctionManifest[];
}

export interface IComponentRegistry {
  getRole(roleId: string): RoleManifest;
  getSkill(skillName: string): SkillManifest;
  getTemplate(templateName: string): string;
  validateDependencies(profile: AgentProfile): { valid: boolean; errors: string[] };
}
```

## 컴포넌트 확장 & 역전 레지스트리 (v2.0.10 리팩터링)

도메인 컴포넌트 간 결합을 낮추기 위해 전역 `Symbol.for` 백채널 및 역방향 import를 제거하고 아래의 명시적 레지스트리로 통합했습니다.

- **`PromptContributorRegistry` (`src/prompts/contributors.ts`)**: `identityProvider`, `selfAwarenessProvider`, `dollMountedChecker` 및 우선순위 기반 `PromptSectionContribution` (`system`/`user`) 등록·격리 렌더링.
- **`ModelRuntimeHooks` (`src/models/runtime-hooks.ts`)**: 비용 가드(`costLedger`), 토큰 추정(`budgetManager`), 의도/시맨틱 분류(`intentDictionary`, `semanticMatcher`) 훅 주입.
- **`SelfIntrospectionHooks` (`src/agent-tools/self/introspection-hooks.ts`)**: `self.inspectAsync`가 도구·명령·플러그인·MCP·Doll 레지스트리를 순환 참조 없이 조회.
- **`RunnerFacade` (`src/kernel/contracts/runner.ts`)**: `modules/`(`council`, `dolls`, `tasks`)가 `core/engine/runner.ts`를 직접 import하지 않고 Layer-0 계약으로 호출.
- **매니페스트 정합성 자동 검증**: `tests/core/architecture-fitness.test.ts`가 모든 `agent-tools/*/skill.json`과 `*Async` export 간 1:1 정합성을 보장합니다.
