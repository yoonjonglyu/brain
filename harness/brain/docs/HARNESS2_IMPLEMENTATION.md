# Google Research Harness² Architecture Implementation in Brain

## 1. 개요 (Overview)
본 문서는 Google Research의 **Harness²: Recursive Agent Harnessing for an Open World (arXiv:2610.14224)** 프레임워크의 핵심 철학과 2단계 재귀 아키텍처를 엔터프라이즈 하네스인 **Brain**에 통합 적용한 기술 구현 명세서입니다.

파운데이션 모델 가중치를 동결(Freeze)한 상태에서, 에이전트의 실행 환경(하네스)을 8대 컴포넌트 단위로 분해하고 **Task-Level Recursion(Propose–Probe–Compose)** 및 **Harnessing-Level Recursion(Experience Reflector & Domain Library)**을 통해 자율적으로 진화시킵니다.

---

## 2. 핵심 아키텍처 다이어그램 (Architecture)

```
[ Session / User Task Prompt ]
              │
              ▼
   ┌─────────────────────────────────────────────────────────────┐
   │ 1. Task-Level Recursion (PPC Engine: src/core/harness2-loop.ts) │
   │                                                             │
   │   [Base Harness Spec] (c1..c8 from Profile)                 │
   │          │                                                  │
   │          ├─────────────── PROPOSE ───────────────┐          │
   │          ▼                                       ▼          │
   │   [Invariant Candidate]                   [Domain Candidate]│
   │   (Safety & Tool Defense)                 (Domain Lessons)  │
   │          │                                       │          │
   │          └─────────────── PROBE ─────────────────┘          │
   │                   (Rollout & Scoring)                       │
   │                            │                                │
   │                            ▼                                │
   │               COMPOSE (Contrastive Synthesis)               │
   │                            │                                │
   │                            ▼                                │
   │                  [Refined Harness Spec]                     │
   └────────────────────────────┬────────────────────────────────┘
                                │
                                ▼
   ┌─────────────────────────────────────────────────────────────┐
   │ 2. Engine Execution Loop (src/core/execution/engine.ts)     │
   │    ReAct Execution with Refined XML Guidance                │
   └────────────────────────────┬────────────────────────────────┘
                                │ Trajectory & Results
                                ▼
   ┌─────────────────────────────────────────────────────────────┐
   │ 3. Harnessing-Level Recursion (src/core/memory/domain-library.ts) │
   │                                                             │
   │   Experience Reflector ➔ Evidence-Supported Lessons         │
   │          │                                                  │
   │          ▼                                                  │
   │   [Persistent Domain Library] (data/domain_library/*.json)  │
   │          │                                                  │
   │          └─► Next Task Propose Phase (Continuous Evolution) │
   └─────────────────────────────────────────────────────────────┘
```

---

## 3. 세부 구현 모듈 (Implementation Details)

### 3.1 8대 수정 가능 하네스 컴포넌트 (`src/core/harness2-spec.ts`)
Harness²의 8대 핵심 런타임 요소를 표준 클래스(`HarnessSpec`)로 정의:
- **`c1_prompt`**: 시스템 프롬프트 및 페르소나 정의
- **`c2_guards`**: 보안 필터, 제약 사항 및 차단 규칙 (`safety`, `coding` 등)
- **`c3_memory`**: 작업 지속성 레이어 (`working_memory`, `chat_summary`)
- **`c4_skills`**: 가용 도구/스킬 모듈 집합 (`file`, `shell`, `blender` 등)
- **`c5_tool_guidance`**: 도구 호출 요령 및 파라미터 사전 검증 지침
- **`c6_scripts`**: 환경 전처리/후처리 실행 스크립트
- **`c7_subagents`**: 위임 가능한 보조 에이전트 선언
- **`c8_plugins`**: 전후처리 라이프사이클 인터셉터

#### Omitted-is-Inherited (차분 상속) 메커니즘
`HarnessSpec.inherit(baseSpec, delta)`는 상속 원칙에 따라 delta에 명시되지 않은 컴포넌트는 베이스 하네스에서 그대로 유지하고, 변경이 필요한 컴포넌트만 정밀 오버라이드/합집합(Union)하여 불필요한 토큰 낭비를 원천 방지합니다.

---

### 3.2 Task-Level Recursion: Propose–Probe–Compose (`src/core/harness2-loop.ts`)
단일 태스크 내에서 대조적 탐색을 통해 하네스를 최적화:
1. **Propose (제안)**:
   - **Invariant Candidate**: 도메인과 무관하게 항상 요구되는 안전성 검증 및 툴 에러 복구 지침 주입.
   - **Domain Candidate**: 도메인 라이브러리에서 추출한 실증 교훈 및 전담 스킬(`blender` 등) 주입.
2. **Probe (탐침 롤아웃)**:
   - 두 후보 하네스의 안전성 점수(Safety Score)와 전문성 점수(Specificity Score)를 사전 측정.
3. **Compose (대조 기반 합성)**:
   - 각 후보의 장점을 결합하여 단일의 정제된 하네스(`Refined Harness`)를 합성.

---

### 3.3 Harnessing-Level Recursion: Domain Library & Reflector (`src/core/memory/domain-library.ts`)
- **Experience Reflector**: 태스크 종료 시 에이전트의 실행 궤적(Trajectory)과 도구 오류를 분석하여 실증 교훈을 도출.
- **Persistent Domain Library**:
  - `data/domain_library/{domain}.json`에 영속화.
  - 지원 도메인 자동 판별: `software-engineering`, `qa-testing`, `3d-graphics`, `devops`, `general`.
  - 다음 번 유사 태스크 실행 시 `propose` 단계에서 과거의 성공 패턴이 자동으로 주입되어 에이전트가 점진적으로 학습 및 진화.

---

## 4. 인터페이스 및 슬래시 커맨드 (CLI Usage)

Brain 콘솔 또는 Web UI에서 다음 명령어로 Harness² 기능을 관리할 수 있습니다:

| 명령어 | 설명 | 예시 |
|:---|:---|:---|
| `/harness2 status` | Harness² 2단계 재귀 아키텍처 구동 상태 및 도메인 수 조회 | `/harness2 status` |
| `/harness2 domains` | 축적된 도메인 지식 라이브러리 목록 확인 | `/harness2 domains` |
| `/harness2 guidance <도메인>` | 특정 도메인에 축적된 실증 교훈 및 팁 조회 | `/harness2 guidance software-engineering` |
| `/harness2 reflect <도메인> \| <내용>` | 도메인 라이브러리에 새로운 성공 패턴/교훈 수동 등록 | `/harness2 reflect devops \| 도커 빌드 전 포트 충돌 확인` |

---

## 5. 검증 테스트 (Validation)
Harness² 전 모듈은 단위 및 통합 테스트 스위트로 지속 검증됩니다:
```bash
pnpm exec tsx tests/test_harness2.js
pnpm exec tsx tests/test_autonomous_growth.js
```
- 8대 컴포넌트 스펙 및 Omitted-is-Inherited 차분 상속 검증 (통과 ✅)
- Domain Library 경험 성찰 및 도메인 자동 판별 검증 (통과 ✅)
- Propose–Probe–Compose 대조 기반 합성 검증 (통과 ✅)
- 슬래시 커맨드 `/harness2` 연동 검증 (통과 ✅)
