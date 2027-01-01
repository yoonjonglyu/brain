# Live Voice & Realtime Desktop Control Architecture (Skydive-Style Roadmap)

> [발화 안정화 검증과 다음 단계](VOICE_STABILIZATION_2027-01-01.md)에서 채널별 실제 재생·중단 경계와 미검증 범위를 확인할 수 있다. Cockpit 채팅은 로컬 음성을 사용하고 Live Studio는 별도 서비스로 동작한다.

> **Current implementation status:** Phase 1 ships explicit `voice` tools (`speakAsync`, `synthesizeAudioFileAsync`, `listenOnceAsync`, `transcribeAudioFileAsync`, `analyzeVideoFileAsync`, `triggerKillSwitchAsync`, `getVoiceStatusAsync`) and the `voice-control` skill, backed by unified `voice.*` configuration (`voice.tts.*`, `voice.stt.*`, `voice.channels.*`, `voice.safety.*`) shared across Desktop, Telegram, Slack, Discord, Web Cockpit, and Yongyeon. Gateway channels transcribe voice/audio via explicit STT adapters, analyze video/`video_note` attachments via Gemini multimodal, and support Telegram outbound voice replies (`sendVoice`/`sendAudio` via `GatewayManager.sendVoiceToPlatform`, controlled by `voice.channels.telegram.outboundVoiceReply`), alongside RBAC-checked inline remote stop (`🛑 중단`). Phase 2 includes the Gemini Live WebSocket client (`live-session-client.ts`), desktop orchestrator prototype (`live-orchestrator.ts`, `screen-streamer.ts`, `live-safety-gate.ts`, `overlay-bridge.ts`), and the standalone **Live Control Studio** (`apps/live-control`, `/v1/live/*`). Native OS global PTT / double-Esc hotkeys, native OS click-through HUD overlay, and non-browser native Node audio capture remain **planned**. See [Config](CONFIG.md), [Models](MODELS.md), [Gateway](GATEWAY.md), and [MCP](MCP.md).
> **현재 구현 범위:** 통합 음성 설정(`voice.*`)을 기반으로 1단계 음성 I/O 도구(`synthesizeAudioFileAsync` 포함), 멀티채널 인바운드 STT·영상 분석, **Telegram 아웃바운드 음성 답장**(`sendVoice`/`sendAudio`, `mirror-voice`/`on-request` 정책), 인라인 원격 중단이 구현되어 있습니다. 2단계에서는 Gemini Live 클라이언트와 **독립 Live Control Studio**(`apps/live-control`, `/v1/live/*`)가 분리되어 있으며, OS 전역 PTT/더블-Esc 훅과 네이티브 투명 오버레이는 향후 과제입니다.

> Browser media stays opt-in. Closing the studio or disconnecting releases local capture/playback; pending permission requests cannot attach to ended sessions. Gateway file-media tools enforce the workspace path boundary and require critical authorization because configured fallback services may receive file contents. WebSocket setup cancellation and transport failures are covered in hermetic tests; actual browser device/provider playback has not been validated.

## 1. 개요 및 설계 원칙

본 문서는 `ryuis-brain`에 OpenAI Skydive / Gemini Live 기반 실시간 음성·화면 제어 경험을 단계적으로 도입하기 위한 아키텍처 설계서입니다.

핵심 경계는 다음과 같습니다.
- **1단계 (Agent Tool + Skill + 경량 훅)**: 기존 턴제 `Runner` (`src/core/engine/runner.ts`)와 `desktop-driver.ts` 파이프라인을 유지한 채, 음성 입력/출력 도구·스킬과 전역 Push-to-Talk(PTT)·중단(Barge-in / `Esc` 2회 킬스위치) 훅만 추가합니다.
- **2단계 (전용 런타임 모듈 `src/modules/live-control/`)**: 기존 REST 턴제 루프를 우회해 **WebSocket 양방향 스트리밍 세션(마이크 PCM 오디오 + 변경 감지 화면 프레임 + 실시간 Function Calling + Windows 투명 오버레이)**을 상시 관리하는 독립 모듈로 분리합니다.

### 현재 `brain`에 이미 존재하는 기반 자산
- **로컬 TTS & 웹 마이크 받아쓰기**: `src/server/web/companion-ui.js` (`window.speechSynthesis` 로컬 음성 출력 및 클릭 기반 웹 받아쓰기 — `docs/DOLL_EMBODIMENT.md` 참고)
- **데스크톱 제어 및 중간 검증**: `src/modules/desktop/desktop-driver.ts`, `windows-bridge-executor.ts` (중간 액션 검증, 드리프트·Stale SoM 가드, DPI 좌표 정렬, `PrintWindow` 폴백, 잠금 감지)
- **프레임 변경 감지**: `src/modules/desktop/frame-diff.ts` (2단계 변경 기반 프레임 전송에 재사용 가능)
- **보안 가드**: `src/modules/desktop/computer-use-guard.ts` (민감 창·금융/결제 차단)
- **모델 SDK**: `@google/genai` (워크스페이스에 이미 포함 — 2단계 Gemini Live API WebSocket 연동 기반)

---

## 2. 1단계: Agent Tool + Skill 기반 실용형 보이스 컨트롤

1단계는 별도 대형 런타임 모듈을 만들지 않고 **에이전트 툴 + 표준 스킬 + 경량 호스트 훅**으로 구성합니다.

### 2.1 구성 요소
| 구분 | 위치 | 역할 |
| --- | --- | --- |
| **Agent Tool** | `src/agent-tools/voice/` (`index.ts`, `skill.json`) | `speakAsync`(로컬 OS 스피커), `synthesizeAudioFileAsync`(통합 `voice.tts.*` 기반 오디오 버퍼 합성), `listenOnceAsync`, `transcribeAudioFileAsync`, `analyzeVideoFileAsync`, `triggerKillSwitchAsync`, `getVoiceStatusAsync` |
| **Gateway Outbound Voice** | `src/gateway/providers/telegram.ts`, `src/gateway/index.ts`, `src/gateway.ts` | `sendVoice`(OGG/OPUS) / `sendAudio`(WAV/MP3/M4A 자동 분기) 및 `voice.channels.<platform>.outboundVoiceReply` (`disabled` / `on-request` / `mirror-voice`) 정책 연동 |
| **Standard Skill** | `skills/voice-control/SKILL.md` | 음성 명령 해석 규칙(짧은 구어체 확인, 파괴적 작업 전 음성 확인, 실행 중 중단 대응 지침) |
| **Web Cockpit Live Studio** | `src/modules/live-control/live-bridge.ts`, `src/server/routes/live-routes.ts`, `src/server/web/live-stream.js` | 브라우저 마이크(16kHz PCM) + 카메라/화면(1fps JPEG) 업스트림 및 SSE 24kHz PCM 오디오 재생 브릿지 |
| **실행 중 Barge-in & 중단** | `src/core/engine/runner.ts`, `agent-loop.ts`, `plan-coordinator.ts`, `response-dispatcher.ts` | `AbortSignal`을 LLM·에이전트/플랜/도구 루프·자식 세션·MCP·게이트웨이 큐·Live 세션까지 연쇄 전파 |

### 2.2 1단계 데이터 흐름
1. 사용자가 전역 PTT 단축키(`Alt+Space`)를 누르고 말함 → 로컬 STT(Whisper 로컬 바이너리 또는 OS/브라우저 Speech API)로 텍스트 변환.
2. 현재 활성 세션(`developer` 등)에 실행 중인 턴이 있으면 `AbortController`로 즉시 중단(Barge-in) 후 새 사용자 입력 주입.
3. 기존 `Runner` → `desktop-driver.ts` + `computer-use-guard.ts`가 중간 검증과 함께 화면 조작 수행.
4. `Esc` 2회 연타 시 `windows-bridge-executor.ts`가 즉시 진행 중인 입력/클릭 시퀀스를 차단하고 세션에 중단 알림.

### 2.3 1단계의 장단점
- **장점**: 기존 보안 가드·HITL 승인·세션 히스토리·토큰 예산 관리(`budget.db`)를 100% 재사용하며, 대기 중 토큰 소모가 0입니다.
- **한계**: 턴제 스크린샷-분석-클릭 루프 구조이므로 Skydive 수준의 초저지연 연속 반응(말하는 도중 첫 클릭 시작)에는 도달하지 못합니다.

---

## 3. 2단계: 전용 모듈 (`src/modules/live-control/`) 기반 실시간 제어

2단계는 기존 REST 요청-응답 파이프라인으로는 처리할 수 없는 **연속 오디오/비디오 스트림 + 실시간 도구 실행 + OS 오버레이**를 담당하므로 독립 모듈이 필요합니다.

### 3.1 모듈 및 파일 구조 (예정)
```text
harness/brain/src/
├── models/
│   └── live-session-client.ts        # Gemini Live API (WebSocket) 양방향 스트리밍 클라이언트
└── modules/
    └── live-control/
        ├── index.ts                  # 모듈 퍼사드 (startSession / stopSession / getStatus)
        ├── live-orchestrator.ts      # 오디오+영상 스트림과 도구 호출(Function Calling) 조율
        ├── audio-stream.ts           # 마이크 PCM 캡처(16kHz), VAD(음성 구간 감지), Barge-in 신호
        ├── screen-streamer.ts        # 1~2fps 캡처 + desktop/frame-diff.ts 기반 변경 시 전송
        ├── overlay-bridge.ts         # Windows 투명 최상단(Click-through) 오버레이 (원형 하이라이트, 상태 배너)
        └── live-safety-gate.ts       # computer-use-guard.ts 재사용 + 음성 오인식/외부 오디오 방어
```

> **참고 (`src/models/taxonomy.ts`, `src/models/vendor-sync.ts`)**: Model Taxonomy v2(`schemaVersion: 2`) 도입으로 `vendor-sync.ts`는 더 이상 `realtime`/`tts`/`stt` 모델을 제외하지 않습니다. 4-Tier 분류기를 통해 `kind: 'realtime' | 'tts' | 'stt'`로 동기화하고 `models.json`의 `features.{realtime, tts, stt}` 슬롯에 바인딩하며, 채팅 폴백 체인에서는 자동 격리됩니다.

### 3.2 2단계 실시간 루프 아키텍처
1. **세션 연결 (`live-session-client.ts`)**: Gemini Live API WebSocket 세션을 열고 `desktop` 도구 스키마(클릭, 입력, 단축키, 스크롤, 앱 실행, 오버레이 주석)를 등록합니다.
2. **이중 입력 스트림**:
   - **오디오**: `audio-stream.ts`가 마이크 PCM을 스트리밍하되, 기본 모드는 **PTT 또는 로컬 VAD 게이트**를 거쳐 무음/배경 소음 구간에서 토큰 낭비와 오작동을 방지합니다.
   - **비디오**: `screen-streamer.ts`가 1~2fps로 화면을 샘플링하고 `modules/desktop/frame-diff.ts`로 유의미한 변화가 감지될 때(또는 액션 직후)만 프레임을 전송해 대역폭·토큰 비용을 절감합니다.
3. **실시간 실행 및 검증 (`live-orchestrator.ts`)**:
   - 모델이 Function Call을 반환하면 `live-safety-gate.ts` → `computer-use-guard.ts` 검사를 거쳐 `windows-bridge-executor.ts`로 즉시 실행합니다.
   - 실행 직전·직후 `overlay-bridge.ts`가 클릭 좌표에 원형 표시와 상태 텍스트를 그려 사용자가 동작을 눈으로 추적하고 언제든 개입할 수 있게 합니다.
4. **즉시 개입 & 킬스위치**:
   - 사용자가 말을 걸거나(Barge-in) `Esc` 2회를 누르면 진행 중인 모델 응답·도구 큐·오버레이를 즉시 비웁니다.

---

## 4. 안전·프라이버시·비용 불변식 (Invariants)

1. **원본 미디어 비보관 (Zero Retention)**: 실시간 화면 프레임과 마이크 오디오 버퍼는 메모리 내에서만 처리하며 디스크·로그·`sessions.db`에 저장하지 않습니다(안전 가드 차단 시 텍스트 이벤트 요약만 감사 로그에 기록).
2. **외부 오디오 주입 방어**: 스피커 출력이나 화상 통화 음성이 마이크로 재유입되어 임의 동작을 유발하지 않도록, 기본값은 **Push-to-Talk** 또는 **에코 캔슬링 + 명시적 승인 게이트**를 적용합니다.
3. **고위험 동작 차단 재사용**: 결제·송금·메일 발송·파일 삭제·시스템 권한 변경은 2단계 실시간 모드에서도 `computer-use-guard.ts` 및 HITL 승인(또는 명시적 음성+키 확인) 없이는 자동 실행하지 않습니다.
4. **비용/쿼터 보호**: 세션 최대 유휴 시간(예: 무음·무변화 2분 경과 시 자동 일시정지)과 프레임 상한(기본 1fps, 액션 직후 2fps 버스트)을 강제해 실시간 스트리밍으로 인한 과도한 토큰 소진을 막습니다.

---

## 5. 단계별 구현 로드맵

1. **Phase 1A (음성 툴 & 스킬)**: `src/agent-tools/voice/` + `skills/voice-control/SKILL.md` 추가 및 로컬 STT/TTS 연결.
2. **Phase 1B (인터럽트 & 킬스위치)**: `windows-bridge-executor.ts` 전역 `Esc` 2회 중단 + `runner.ts` Barge-in `AbortController` 연동.
3. **Phase 2A (Live 스트리밍 코어)**: `live-session-client.ts` + `src/modules/live-control/` (`screen-streamer.ts`, `audio-stream.ts`, `live-orchestrator.ts`) 구현.
4. **Phase 2B (Windows 오버레이 & 안전 게이트)**: `overlay-bridge.ts` 투명 클릭스루 오버레이 + `live-safety-gate.ts` 통합 및 단위/통합 테스트 추가.

## Windows local voice process lifecycle

Local speech commands use the shared `src/infra/local-voice.ts` process manager. Commands are launched without a shell and with `windowsHide: true`; stdout and stderr remain separate. Cancellation, timeout, gateway shutdown, and process exit clean up only child processes started by Brain (including their Windows process tree). Existing independent servers are not taken over.

For the standard Windows SenseVoice `stt_cli.py` / `stt_server.py` pair, Brain checks the expected loopback health endpoint (`BRAIN_STT_PORT`, default 8765), starts one shared hidden worker if necessary (using `pythonw.exe` when available), and waits for readiness before invoking the client. Concurrent calls share the same owned worker; it is reused until shutdown. Custom voice providers retain their configured executable and arguments. No cloud fallback or microphone permission changes are introduced.

Regression coverage: `tests/gateway/local-voice-process.test.ts` covers separate stdout/stderr, errors, timeout, abort, existing-server reuse, concurrent startup and owned-worker cleanup with an isolated local fixture. Live microphone and actual provider playback still require operational verification.