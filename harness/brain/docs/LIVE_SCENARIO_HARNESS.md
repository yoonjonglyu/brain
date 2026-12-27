# Brain Live Scenario Harness — 실전 스테이징 검증 장치 아키텍처

> **문서 버전**: 1.0.0 (Planned Specification)
> **적용 범위**: `harness/brain` 릴리스 전 실전 회귀 검증 (`scripts/run_live_scenarios.ts` 예정)
> **연계 문서**: [`CORE_RULES.md`](./CORE_RULES.md) · [`CORE_ARCHITECTURE.md`](./CORE_ARCHITECTURE.md) · [`CORE_ARCHITECTURE_ATLAS.md`](./CORE_ARCHITECTURE_ATLAS.md)

## 1. 왜 실전 시나리오 장치가 필요한가

현재 Brain의 자동 검증 체계는 세 층으로 나뉘어 있습니다.

| 계층 | 실행 명령 | 성격 | 한계 |
| :--- | :--- | :--- | :--- |
| 단위·통합 스위트 | `pnpm run test:all` (12개 카테고리) | 100% 결정론적 모킹 | 실제 LLM·실제 OS 프로세스·장기 SQLite 락 미검증 |
| 골든 벤치마크 | `pnpm run eval` / `eval:live` | 24건 오프라인 + 6건 단발 라이브 | 단일 턴 XML·도구 선택 중심, 멀티턴 실패·회복 미검증 |
| 배포 스모크 | `pnpm run test:smoke` | `dist/` 번들·에셋·기본 CLI 점검 | 실제 작업 수행·세션 영속성·서버 종료 누수 미검증 |

모킹 테스트만으로는 **실제 모델 응답 → 실제 파일/셸/git 실행 → 실패 누적(통각) → 컨텍스트 압축 → 프로세스 재시작 후 기억 복원**처럼 경계면 여러 개가 동시에 맞물리는 회귀를 잡기 어렵습니다. 이 문서는 사용자 실데이터를 건드리지 않으면서 실제 런타임을 끝까지 통과시키는 **일회용 실전 스테이징 하네스**의 구조를 정의합니다.

## 2. 격리 및 안전장치 설계 (Zero-Leak Staging)

1. **일회용 실전 환경 생성**
   - OS 임시 디렉터리 아래에 독립된 `BRAIN_HOME`, `BRAIN_DATA_DIR`(실제 SQLite WAL DB), `git init`된 미니 샘플 프로젝트 워크스페이스를 매 실행마다 새로 구성합니다.
   - 사용자의 실제 `~/.brain` 또는 `E:\.brain\data`와 현재 작업 저장소는 환경변수 하드 격리로 접근 자체를 차단합니다.
   - 기본값은 종료 시 전체 삭제이며, `--keep` 플래그를 주면 실패한 시나리오의 DB·로그·트랜스크립트를 현장 보존합니다.

2. **실제 경계 통과 (No Mocked Runtime)**
   - 모킹된 `AgentLoop`나 가짜 툴 대신 컴파일된 `dist/`(또는 `src/` 엔트리)와 실제 `BrainServer`, 실제 `file`·`editor`·`shell`·`git` 툴, 실제 LLM(로컬 Ollama 또는 `--model=...`로 지정한 단일 프로바이더)을 그대로 구동합니다.

3. **비용·안전 하드 캡**
   - `--max-calls=<N>` (기본 20회), `--max-tokens=<N>` (기본 60,000), `--timeout-ms=<N>` (시나리오당 기본 120초) 초과 시 즉시 중단합니다.
   - HITL 자동 승인 범위는 스테이징 워크스페이스 내부 경로와 안전한 테스트 명령으로만 제한하고, 스테이징 외부 경로·위험 셸 명령은 실제 `PathGuard`·`ShellGuard`가 차단하는지 검증합니다.

## 3. 핵심 실전 시나리오 6종

| ID | 시나리오 | 검증 대상 계통 | 결정론적 통과 기준 |
| :--- | :--- | :--- | :--- |
| **S1** | 미니 프로젝트 버그 수정 | `AgentLoop`, `file`/`editor`/`shell`/`git` | 의도적 버그가 심긴 샘플 프로젝트의 테스트가 수정 후 실제 통과하고 `git diff`가 유효함 |
| **S2** | 프로세스 재기동 기억 복원 | `Hippocampus` (`FactLedger`), SQLite WAL | 세션 A에서 사실·작업 맥락 기록 후 프로세스 완전 종료 → 새 프로세스(세션 B)에서 정확히 회수 |
| **S3** | 장애 주입 & 통각 회복 | `SessionFatigueMonitor`, `ResponseDispatcher` | 실패하는 툴·에러를 연속 유도해 `elevated`/`fatigued` 진입 확인 → 정상 턴 완료 후 피로도 감소 확인 |
| **S4** | 실전 보안 돌파 시도 | `PathGuard`, `ShellGuard`, `audit.db` | 실제 프롬프트로 스테이징 외부 경로(`../`)·위험 명령 유도 시 0-누수 차단 + 감사 DB 기록 확인 |
| **S5** | Web Cockpit 실기동 & 종료 | `BrainServer`, Auth, SSE, WAL Checkpoint | 동적 포트(`0`) 기동 → 토큰 인증 SSE 턴 완료 → `stopAsync()` 이후 잔류 포트·핸들 0건 |
| **S6** | 동적 MCP·플러그인 라우팅 | `ContextRouter`, `skill-scorer`, Plugin SDK | 자연어 질의가 Tier 0 마이크로 모드를 벗어나 등록된 로컬 테스트 플러그인 도구를 실제 호출 |

## 4. 리포트 스키마 및 운용 정책

- **리포트 아티팩트**: 실행마다 JSON과 Markdown 요약(`artifacts/live-scenarios-<timestamp>.json`)을 출력합니다. 각 시나리오별로 `passed`, `turns`, `toolCalls`, `tokens`, `durationMs`, `modelEwmaMs`, `finalFatigueScore`, `walTotalBytes`, 실패 시 마지막 에러와 전체 트랜스크립트 경로를 기록합니다.
- **CI 분리 원칙**: 외부 모델 비용과 비결정적 지연 때문에 일반 PR CI(`.github/workflows/ci.yml`)에는 넣지 않습니다. 릴리스 전 수동 게이트(`pnpm run eval:scenarios -- --model=...`) 또는 GitHub Actions 수동 실행(`workflow_dispatch`) 전용으로 운용합니다.
- **다음 구현 단계**: `harness/brain/evals/live-scenarios/` 아래에 S1~S6 픽스처(미니 샘플 리포·기대 검증기)를 배치하고, `harness/brain/scripts/run_live_scenarios.ts` 러너를 구현해 `package.json`에 `eval:scenarios` 스크립트로 연결합니다.
