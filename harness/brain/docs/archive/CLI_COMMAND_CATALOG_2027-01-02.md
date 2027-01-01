# Legacy static CLI command catalog — archived 2027-01-02

These tables are historical reference snapshots, not the current runtime command list. See [current command registry](../COMMAND_REGISTRY.md) and use live help.

## EN


| Domain | Command | Arguments | Description |
| :--- | :--- | :--- | :--- |
| **System** | `/help` | `[command]` | Display categorized command menu or inspect detailed help for a specific command (e.g. `/help doll`) |
| | `/setup` | `[1..8 \| gateway]` | Interactive guided wizard for keys, models, profiles, and gateways (`/setup 8`) |
| | `/budget` | `[status \| limit <daily\|monthly> <usd\|off> \| action <warn\|downgrade\|pause>]` | Inspect USD token cost ledger & set budget caps (aliases: `/cost`, `/usage`) |
| | `/sandbox` | `[status \| driver <name> \| cloud <url> \| test [cmd]]` | Inspect or switch virtual execution sandbox & run isolated probe commands |
| | `/rewind` | `[list \| diff \| <turn\|id>]` | Inspect checkpoint diff or roll back workspace & session (aliases: `/undo`, `/rollback`) |
| | `/doctor` | `[--fix \| --lock-integrity \| --verify-integrity]` | Run core/optional runtime (`config/runtime-deps.json`), SQLite, telemetry, API & SHA-256 integrity lockfile diagnostics |
| | `/receipt` | `[last \| session [n] \| call <id> \| --json]` | Inspect verifiable execution receipts, boundary decisions, touched files & retry chains (alias: `/receipts`) |
| | `/identity` | `[issue \| list [--all] \| bind <id> \| unbind \| revoke <id>]` | Manage scoped, short-lived, individually revocable Agent Identities (alias: `/id`) |
| | `/update` | `[check \| apply \| sync]` | Check updates, self-update (`git`/`npm`) & safely merge `~/.brain` |
| | `/backup` | `[create \| list \| verify \| storage \| clean]` | Single `.tar.gz` backups (`.env` excluded), SHA-256/SQLite verification & cleanup (`restore`/`reset`/`uninstall` CLI-only) |
| | `/desktop` | `[status \| resources \| snap \| windows \| focus \| allow \| stop \| resume \| help]` | Remote Desktop Cockpit, Host Resource Monitor (CPU/RAM/Disk/GPU/Top 5), Telegram Snapshot, Window Scope Lock & Kill-Switch (`/cu`, `/remote`) |
| | `/clear` | — | Clear active session history and reset working memory |
| | `/exit` | — | Gracefully terminate session and persist state |
| **Workspace & Session** | `/cd` | `<path>` | Change active working directory dynamically |
| | `/pwd` | — | Print current workspace directory |
| | `/workspace` | `[path]` | Inspect or switch workspace root |
| | `/status` | — | Inspect session context, active profile, token budget, Live Token Meter, Nociception fatigue state, and Proprioception host telemetry |
| | `/locale` | `[en\|ko\|auto\|response en\|ko\|auto]` | Set the session interface language or separate response preference ([guide](../I18N.md)) |
| | `/compact` | `[keepTurns] [focus]` | Manually compact conversation history while preserving focus constraints & key anchors |
| | `/scene` | `<description>` | View or override the dynamic scene state of the active persona |
| | `/profile` | `[list \| show \| create \| forge \| clone \| export \| delete \| <id>]` | Switch profiles, forge AI characters, or manage custom personas (alias `/switch`) |
| | `/plan` | `[on \| off \| info]` | Toggle autonomous multi-step planning mode |
| **Dolls Identity** | `/doll` | `[help \| init \| status \| on \| off \| traits \| beliefs \| drives \| journal \| heartbeat \| evolve \| history \| rollback \| export \| channel \| density]` | Manage mounted single-harness Doll (`Aria`), drives, evolution & SD sticker reaction density |
| **Models & Config** | `/model` | `[list \| help \| routing \| auto \| sync \| endpoint \| use \| add \| set \| remove \| default \| info]` | Inspect, switch, dynamically auto-route models, register custom models, manage vendor endpoints, and sync live vendor catalogs |
| | `/preset` | `[id \| index]` | Apply pre-configured model routing presets (`planner`, `fast`, `pro`) |
| | `/key` | `<provider> <key>` | Configure API key for Google, OpenAI, OpenRouter, NVIDIA |
| | `/env` | `[list \| set \| unset \| init \| path \| wizard]` | Manage `.env` environment variables and run onboarding wizard |
| | `/config` | `[list \| get \| set \| key \| endpoint]` | Inspect or update runtime and `.env` settings |
| **Tasks & 24/7 Secretary** | `/tasks` | `[list \| clear]` | Inspect or clear 24/7 autonomous secretary queue |
| | `/task` | `<title> \| <prompt> [--wt]` | Enqueue a background task (optional isolated git worktree) |
| | `/worktree` | `[list \| diff \| merge \| prune]` | Inspect diffs, merge, or clean isolated task worktrees (alias `/wt`) |
| | `/council` | `[--profiles=a,b] [--rounds=n] [--wt] <topic>` | Multi-profile collaboration handoff (`architect→developer→reviewer`) or roundtable |
| | `/briefing` | `[limit]` | Review the latest executive task briefing ledger |
| | `/cron` | `[list \| pause \| resume \| delete]` | Manage recurring scheduled background jobs |
| | `/rsi` | `[status \| list \| show <no\|id> [--full] \| promote \| reject \| reconcile \| boundary \| help]` | Inspect RSI boundary, manage isolated patch proposals & reconcile updates |
| | `/goal` | `<objective>` (alias `/project`) | Decompose a high-level goal into actionable milestones |
| | `/approve` | `[once \| session \| always \| mode <manual\|auto\|turbo> \| list \| revoke \| clear]` | Authorize Tier 4 operations, manage grants & switch HITL policy mode |
| | `/reject` | `[reason]` | Reject a high-risk operation and resume loop |
| | `/yolo` | `[on \| off]` (alias `/turbo`) | Toggle Turbo auto-approval mode (Hardline Blocklist enforced; destructive deletes/downloads still confirmed) |
| **Memory & Knowledge** | `/memory` | `[atoms \| policy \| timeline \| probe \| snapshot \| domains \| guidance \| reflect]` (alias `/memories`) | Inspect LTM, structured `MemoryAtoms`, `memoryPolicy`, cross-channel timeline, proactive check-ins, backups & `DomainLibrary` lessons |
| | `/remember` | `<text>` | Store permanent project constraint or user preference |
| | `/forget` | `<id>` | Delete a stored memory record |
| | `/ingest` | `[status \| scan \| <file\|url>]` | Absorb files, URLs, or `~/.brain/inbox/` into `MemoryAtoms` & `DomainLibrary` |
| | `/chronicle` | `[limit]` | Audit agent thought and decision journal |
| **Skills & Extensions** | `/skills` | — | Inspect loaded atomic tools and workflow skills |
| | `/mcp` | `[catalog \| install \| list \| add \| tools \| ping \| reload \| enable/disable \| env \| remove]` | Connect external MCP servers (`stdio` / `HTTP`) into `kernelToolRegistry` ([guide](../MCP.md)) |
| | `/logs` | `[stats \| tail \| errors \| audit \| clean]` | Inspect system logs and gateway RBAC/HITL audit trail (`audit.db`) |
| | `/skill-install` | `<path \| package>` | Dynamically install and verify a SKILL.md package |
| | `/skill-uninstall` | `<id>` | Safely remove an installed skill package |

---


## KO


대화형 터미널 모드(`brain` 또는 `pnpm start`) 실행 시 지원되는 슬래시 명령어 목록입니다:

| 도메인 | 명령어 | 인자 | 설명 |
| :--- | :--- | :--- | :--- |
| **시스템** | `/help` | `[명령어]` | 범주별 명령어 메뉴 출력 또는 특정 명령어 상세 도움말(`/help doll`) 조회 |
| | `/setup` | `[1..8 \| gateway]` | API 키, 모델, 프로파일, 게이트웨이(`/setup 8`) 대화형 설정 마법사 |
| | `/budget` | `[status \| limit <daily\|monthly> <usd\|off> \| action <warn\|downgrade\|pause>]` | API 비용 원장 조회 및 일/월 예산 상한 설정 (별칭: `/cost`, `/usage`) |
| | `/sandbox` | `[status \| driver <name> \| cloud <url> \| test [cmd]]` | 가상 실행 샌드박스 상태·드라이버 제어 및 격리 명령 테스트 실행 |
| | `/rewind` | `[list \| diff \| <turn\|id>]` | 체크포인트 변경 Diff 미리보기 및 워크스페이스/세션 롤백 (`/undo`, `/rollback`) |
| | `/doctor` | `[--fix \| --lock-integrity \| --verify-integrity]` | 필수/선택 런타임(`config/runtime-deps.json`), SQLite, 텔레메트리, API 및 SHA-256 무결성 락파일 진단 |
| | `/receipt` | `[last \| session [n] \| call <id> \| --json]` | 검증 가능한 실행 영수증, 정책 경계 결정, 변경 파일 및 재시도 체인 조회 (별칭: `/receipts`) |
| | `/identity` | `[issue \| list [--all] \| bind <id> \| unbind \| revoke <id>]` | 스코프 제한 단기·개별 폐기형 Agent Identity 발급 및 세션 바인딩 (별칭: `/id`) |
| | `/update` | `[check \| apply \| sync]` | 업데이트 확인, 자가 업데이트(`git`/`npm`) 및 `~/.brain` 설정 안전 병합 |
| | `/backup` | `[create \| list \| verify \| storage \| clean]` | 단일 `.tar.gz` 백업(`.env` 제외)·검증·용량 확인 및 임시 정리 (`restore`/`reset`/`uninstall`은 CLI 전용) |
| | `/desktop` | `[status \| resources \| snap \| windows \| focus \| allow \| stop \| resume \| help]` | 원격 데스크톱 조종석, 컴퓨터 자원 모니터(CPU/RAM/디스크/GPU/Top 5), 텔레그램 스냅샷, 앱 범위 잠금(Scope Lock) 및 긴급 정지 제어 (`/cu`, `/remote`) |
| | `/clear` | — | 현재 세션 기록 초기화 및 작업 기억 정리 |
| | `/exit` | — | 세션 정상 종료 및 상태 영구 저장 |
| **작업공간 & 세션** | `/cd` | `<경로>` | 현재 작업 디렉터리 동적 변경 |
| | `/pwd` | — | 현재 작업 공간 절대 경로 출력 |
| | `/workspace` | `[경로]` | 작업 공간 루트 확인 또는 전환 |
| | `/status` | — | 세션 컨텍스트, 활성 프로파일, 토큰 예산, 실시간 토큰 미터, 통각 피로 상태 및 고유수용감각 호스트 텔레메트리 점검 |
| | `/locale` | `[en\|ko\|auto\|response en\|ko\|auto]` | 세션 UI 언어 및 별도 응답 언어 선호 설정 ([가이드](../I18N.md)) |
| | `/compact` | `[keepTurns] [focus]` | 대화 히스토리를 수동 압축하면서 지정한 핵심 조건/앵커 보존 |
| | `/scene` | `<설명>` | 현재 페르소나의 동적 장면(Scene) 상태 조회 또는 전환 |
| | `/profile` | `[list \| show \| create \| forge \| clone \| export \| delete \| <id>]` | 프로파일 전환, AI 캐릭터 생성(`/profile forge`) 및 커스텀 페르소나 관리 |
| | `/plan` | `[on \| off \| info]` | 자율 다단계 플래닝 모드 토글 |
| **Dolls 정체성** | `/doll` | `[help \| init \| status \| on \| off \| traits \| beliefs \| drives \| journal \| heartbeat \| evolve \| history \| rollback \| export \| channel \| density]` | 단일 하네스 자아(`Aria`) 초기화, 자율 Heartbeat·유계 진화·채널 및 작업 중 SD 스티커 리액션 밀도 제어 |
| **모델 & 설정** | `/model` | `[list \| help \| routing \| auto \| sync \| endpoint \| use \| add \| set \| remove \| default \| info]` | LLM 모델 확인, 전환, 역량 기반 동적 라우팅 자동 배정(`/model auto`), 커스텀 등록, 벤더 엔드포인트 관리 및 실시간 벤더 카탈로그 동기화 |
| | `/preset` | `[아이디 \| 번호]` | 사전 구성된 라우팅 프리셋 적용 (`planner`, `fast`, `pro`) |
| | `/key` | `<제공자> <키>` | Google, OpenAI, OpenRouter, NVIDIA API 키 등록 |
| | `/env` | `[list \| set \| unset \| init \| path \| wizard]` | `.env` 환경 변수 관리 및 대화형 온보딩 마법사 |
| | `/config` | `[list \| get \| set \| key \| endpoint]` | 런타임 및 `.env` 설정 확인/수정 |
| **비서 & 태스크** | `/tasks` | `[list \| clear]` | 24/7 상시 자율 비서 작업 큐 확인 및 정리 |
| | `/task` | `<제목> \| <지시문> [--wt]` | 백그라운드 자율 작업 등록 (선택적 격리 Git Worktree 실행) |
| | `/worktree` | `[list \| diff \| merge \| prune]` | 격리 Worktree 변경사항 Diff 조회, 병합 및 정리 (별칭 `/wt`) |
| | `/council` | `[--profiles=a,b] [--rounds=n] [--wt] <주제>` | 멀티 프로파일 협업(`architect→developer→reviewer`) 또는 원탁 토론 |
| | `/briefing` | `[개수]` | 최신 경영/업무 브리핑 원장 확인 |
| | `/cron` | `[list \| pause \| resume \| delete]` | 주기적 예약 크론 작업 관리 |
| | `/rsi` | `[status \| list \| show <no\|id> [--full] \| promote \| reject \| reconcile \| boundary \| help]` | RSI 경계 점검, 격리 패치 제안 관리 및 업스트림 정합성 조정 |
| | `/goal` | `<목표>` | 고수준 목표를 마일스톤 단위로 분해 |
| | `/approve` | `[once \| session \| always \| mode <manual\|auto\|turbo> \| list \| revoke \| clear]` | Tier 4 승인 범위 지정, 그랜트 관리 및 승인 정책 모드 전환 |
| | `/reject` | `[사유]` | 고위험 작업 거절 및 루프 재개 |
| | `/yolo` | `[on \| off]` (별칭 `/turbo`) | Turbo 자동 승인 모드 토글 (Hardline Blocklist 강제, 삭제/다운로드 등 치명 작업은 확인 유지) |
| **메모리 & 지식** | `/memory` | `[atoms \| policy \| timeline \| probe \| snapshot \| domains \| guidance \| reflect]` | LTM, 구조화 `MemoryAtom`, `memoryPolicy`, 크로스 채널 타임라인, 선제 알림 점검, 스냅샷 백업 및 `DomainLibrary` 도메인 교훈 |
| | `/remember` | `<내용>` | 프로젝트 영구 제약조건 또는 사용자 선호도 저장 |
| | `/forget` | `<아이디>` | 저장된 기억 항목 삭제 |
| | `/ingest` | `[status \| scan \| <파일\|URL>]` | 파일, URL 또는 `~/.brain/inbox/` 문서를 `MemoryAtom` 및 `DomainLibrary`에 흡수 |
| | `/chronicle` | `[개수]` | 에이전트 사고 및 의사결정 일일 저널 열람 |
| **스킬 & 확장** | `/skills` | — | 로드된 아토믹 도구 및 워크플로우 스킬셋 점검 |
| | `/mcp` | `[catalog \| install \| list \| add \| tools \| ping \| reload \| enable/disable \| env \| remove]` | 표준 MCP 서버(`stdio`/`HTTP`) 연결 및 `kernelToolRegistry` 등록 ([가이드](../MCP.md)) |
| | `/logs` | `[stats \| tail \| errors \| audit \| clean]` | 시스템 로그 및 게이트웨이 RBAC/HITL 감사 로그(`audit.db`) 조회 |
| | `/skill-install` | `<경로 \| 패키지>` | `SKILL.md` 패키지 동적 설치 및 검증 |
| | `/skill-uninstall`| `<아이디>` | 설치된 스킬 패키지 안전 제거 |

---
