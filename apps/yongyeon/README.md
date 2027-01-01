<div align="center">
  <img src="../../harness/brain/assets/dolls/aria-logo.png" alt="용연 × Aria — 청룡 엠블럼" width="112" />
  <h1>용연(龍淵 · Yongyeon) — <code>apps/yongyeon</code></h1>
  <p><strong>Brain 퍼스널 AGI 하네스의 선택적 동행 자아 <code>Aria</code>를 위한 1인칭 3D 수묵 성역 &amp; 결정론적 월드모델</strong></p>
  <p>
    <a href="../../README.ko.md">Brain 루트</a> ·
    <a href="../../docs/YONGYEON_V2_DOMAIN_ARCHITECTURE.md">v2 도메인 분리 설계</a> ·
    <a href="../../docs/YONGYEON_ARCHITECTURE.md">아키텍처 설계서</a> ·
    <a href="../../docs/YONGYEON_VIRTUAL_OFFICE.md">버추얼 오피스</a> ·
    <a href="../../docs/YONGYEON_MOD_PLATFORM_RFC.md">모드 플랫폼 RFC</a> ·
    <a href="../../docs/README.md">전체 문서 허브</a> ·
    <a href="#aria-live-studio">Aria Live Studio</a> ·
    <a href="./CHANGELOG.md">CHANGELOG</a>
  </p>
  <img src="../website/public/yongyeon-sanctuary-3d.png" alt="용연(龍淵) 1인칭 3D 수묵 성역" width="100%" />
</div>

청룡 `Aria`(Brain DOLL)의 보금자리이자 결정론적 **월드모델(World Model)**, 그리고 **1인칭 흑요석 절벽 & 수묵화 신사(神社)** 및 **2D 컴퍼니 협업 오피스** 웹 성역 앱입니다.  
아키텍처 상세: [docs/YONGYEON_ARCHITECTURE.md](../../docs/YONGYEON_ARCHITECTURE.md)

## 빠른 시작 (플레이 테스트)

전역 npm 설치(`npm install -g ryuis-brain`) 환경에서는 별도 설치 없이 바로 실행됩니다:

```bash
# ryuis-brain 통합 실행 (기본 http://127.0.0.1:3299)
brain yongyeon
brain yongyeon inspect
brain yongyeon sim "다음 최적 행동 탐색"

# Brain CLI / 웹 / 메신저에서 브리지 플러그인(10번째 공식 번들) 설치
/plugin install yongyeon-bridge
```

로컬 워크스페이스(`E:\withc\Documents\coding\brain`)에서 실행:

```bash
# 플레이 가능한 웹 성역 실행 (기본 http://127.0.0.1:3299)
npm run yongyeon:serve

# 헤드리스 CLI 인스펙터 / 시뮬레이션 / 리플레이 / 퀘스트 / 초대장 / 백업
npm run yongyeon -- inspect
npm run yongyeon -- sim "다음 최적 행동 탐색"
npm run yongyeon -- tick
npm run yongyeon -- replay --seq 0
npm run yongyeon -- quests --add "연못 등불 점검" --zone pond --reward "청옥 결정"
npm run yongyeon -- passport-issue --guest "친구 아리아" --ttl 60
npm run yongyeon -- backup --out yongyeon-backup.json
```

## Aria 3D VRM 아바타 빠른 설정 (v0.4)

`ryuis-brain`을 설치한 환경에서는 별도 블렌더/모델링 없이 한 줄 명령으로 **CC0 1.0 Public Domain** 기반 아리아 `.vrm` 아바타를 자동 생성·적용할 수 있습니다(필요 패키지: `Python 3.9+`, `pip install pillow`).

```bash
# CC0 VRoid Studio 공식 샘플(Sendagaya_Shibu.vrm) 기반 아리아 VRM 자동 생성·설치
brain yongyeon avatar-setup
# 또는 이미 받아둔 로컬 원본 지정
brain yongyeon avatar-setup --input /path/to/Sendagaya_Shibu.vrm

# 설치 상태 확인 / 기본 내장 3D 아리아로 복원
brain yongyeon avatar-status
brain yongyeon avatar-reset
```

로컬 워크스페이스(`apps/yongyeon`)에서는 아래 스크립트도 지원합니다:

```bash
npm.cmd --prefix apps/yongyeon run avatar:setup
npm.cmd --prefix apps/yongyeon run avatar:status
npm.cmd --prefix apps/yongyeon run avatar:reset
```

- **UI 원클릭 전환**: 기본 `용연 월드 · 협업` 탭 우측 `#avatar-dropzone`에서 **`🐉 아리아 VRM 적용`**(`POST /api/world/avatar/setup`, 로컬 캐시 히트 시 즉시 전환) ↔ **`✨ 기본 아바타 복원`**(`DELETE /api/world/avatar`, 내장 3D Aria) ↔ **`📁 파일 업로드`**(`.vrm`/`.glb` 드래그 앤 드롭)을 한 번의 클릭으로 전환할 수 있습니다.
- **내장 기본 3D Aria (`aria-avatar.js`)**: 다운로드·오프라인 없이 즉시 뜨는 **귀여운 3.8등신 치비 애니메풍** 절차적 3D 모델(둥근 볼살·큰 사파이어→아쿠아 별빛 눈동자·7가닥 앞머리·흔들리는 바보털·클리어코트 청옥 용 뿔·`512×512` 비늘 S자 용 꼬리·물결 등지느러미 리본·**반투명 청옥 운무 선녀 띠 & 이중 여의주 링**·`orb_cradle` 동적 대기 모션).
- **드래그 앤 드롭 커스텀 아바타**: VRoid Studio / Booth에서 받은 임의의 `.vrm` (0.x / 1.0) 또는 `.glb` 파일을 끌어다 놓으면 즉시 교체·영구 저장됩니다 (`<dirname(dbPath)>/avatars/aria.vrm`, 대용량 바이너리는 git 외부 보관).
- **자동 생성 파이프라인 (`scripts/build_aria_vrm.py`)**:
  - 기반 출처: pixiv VRoid Studio **CC0 1.0 Public Domain** 샘플 `Sendagaya_Shibu.vrm` (16개 `VRMSpringBone`, 표정·립싱크 블렌드셰이프, `MToon` 셰이더 보존).
  - 은백색→민트 시안 단발 옴브레, 사파이어→시안 눈동자, 화이트 셔츠 플라켓 + 옵시디언 네이비·골드 트리밍 의상, 비취 청록 리본, 은은한 복숭아빛 볼터치, 기존 주황색 `"P"` 헤어핀 투명 제거.
- **54본 동적 대기 모션 & 청룡 파츠 (`vrm-avatar.js`, `motion-player.js`)**:
  - VRM 0.x / 1.0 로컬 본 좌표계 자동 판별(`armSign` / `fwdZ` / `leftX`), `rotation.y` 기반 자연스러운 팔꿈치 굽힘, 30본 손가락 그라데이션 굽힘, 콘트라포스토 체중 이동, 4단계 크로스페이드 동적 대기 모션(`relaxed_sway` → `orb_cradle` 여의주 받치기 → `hands_front` → `sanctuary_gaze`) 및 대화 제스처.
  - **경량 VRM 1.0 모션 클립 엔진 & 오프라인 `GNM Body` 리타게터 (`scripts/retarget_gnm_motion.py`)**: 순수 ESM `motion-player.js`(R_y(π) 켤레 변환으로 VRM 0.x/1.0 완벽 호환)로 기본 큐레이션 10종(`motions/*.vrma.json` + `manifest.json`)을 크로스페이드 재생하며, 우측 `#motion-clip-select`에서 대기/감정 모션을 즉시 미리볼 수 있습니다. Python 3.9+에서 `--generate-defaults` 또는 `--input <gnm.json|.npz> --output <clip.vrma.json>`으로 `google/GNM` 64관절 모션을 변환합니다.
  - 본 장착형 청룡 장식: 플루팅 클리어코트 **청옥 산호 용 뿔**(내부 발광 코어·골드 칼라), **비취 구름 머리핀**, **은백 사이드 번 + 네이비 리본**, `512×512` 절차적 비늘·배판 텍스처 **S자 청록 용 꼬리**(반투명 물결 등지느러미 리본·끝 지느러미), 이중 링·별빛 **여의주**.

## v0.3 주요 기능

### 1. Brain DOLL 심층 연동 (`dolls.db` 읽기 전용 미러 + Live API)
- **실시간 스키마 정규화**: `dolls`(게놈·트레이트·드라이브·자율 예산), `doll_state`(에너지 `0..1 -> 0..100%` 자동 정규화·호기심·애착·자율 실행/토큰 사용량), `doll_beliefs`(신념 목록 및 서고 두루마리 반영), `doll_intentions`(`intention_json` 파싱 후 중복 없는 `진행 중`/`확인 필요` 피드 카드 투영), `doll_journal`(최근 저널 카드 투영).
- **오프라인 대화 연동**: Brain HTTP API가 꺼져 있어도 로컬 성역 대화가 미러링된 `Aria`의 현재 목표(`currentFocus`), 상위 드라이브, 신념, 저널을 반영해 자연스럽게 응답합니다.

### 2. 메타버스 월드 · VRChat/버튜버 인터랙션 & 다국어(KO/EN)
- **`용연 월드 · 협업` (기본 첫 화면)**: 접속하자마자 3D 수묵 신사 / 2D 컴퍼니 협업 오피스로 바로 입장합니다.
  - **VRChat식 Radial 액션 휠 (`R` 키 또는 `🎡`)**: 8방향 원형 메뉴에서 `인사`, `집중`, `차`, `축하`, `휴식`(감정 + VRM 모션 클립 동시 재생), `거울`, `포토부스`, `라이브`를 즉석 실행합니다.
  - **인월드 거울 모드 (`🪞`)**: 3D 신사에서 아리아와 정면으로 마주 보는 시점으로 이동해 거울 프레임과 함께 표정·모션·GNM 표정 미러링을 바로 점검합니다.
  - **인터랙티브 포토부스 (`P` 키 또는 `📷`)**: `원본 / 수묵 / 몽환 / 필름 / 네온`(+ 해금형 `✨ 오로라`) 실시간 필터와 퀵 포즈를 적용한 뒤 셔터 플래시와 함께 필터가 반영된 PNG 스냅샷을 저장합니다.
  - **공동작업 포모도로 & 청옥 보상 루프 (`⏱️` · `💎`)**: `5m / 25m / 50m` 집중 세션(집중 오라 + 아리아 작업 모션 + `work_focus_sessions` 리포트), 완주·협업·촬영 보상 **청옥 포인트(`play_progression` / `play_inventory` / `play_codex` SQLite SSOT 영속 · 4소스 멱등 적립)**, 칭호 성장, 6종 해금 상점(벚꽃 꽃잎·별빛 등불·황금 말차·오로라 필터·축포 스타버스트·수호자 칭호), 버튜버 응원 리액션 파티클 레이어를 제공합니다.
  - **인월드 공간 화이트보드 (`📋`)**: 3D/2D 어디서나 팀원·외부 에이전트 실시간 작업과 협업 현황·14일 집중 세션 리포트를 보고 스티키 노트를 붙일 수 있습니다(`SQLite` `work_whiteboard_notes` / `work_focus_sessions` 영구 저장, 레거시 `localStorage` 1회 자동 이관).
  - **4-Shell UI & 도메인 분리 (`/api/play/*` · `/api/work/*`)**: `Play` / `Work` / `Live` / `Lab & Mods` 4개 쉘(마지막 탭 자동 복원)과 단방향 `Work → Play` 투영 브리지(기본 ON, 토글 가능), 스코프별 SSE(`/api/events?scope=all|play|work`)를 제공합니다.
  - **신사 내 통합 방송 부스 (`🎙️` 또는 Radial 휠 `라이브`)**: 탭 전환이나 iframe 없이 3D 신사 안에서 바로 아리아 클로즈업 ON AIR 프레이밍, 실시간 청옥 카운터, 마이크 말하기(STT → 즉시 응답·립싱크), 음성 응답 토글, 퀵 응원 리액션, `↗ OBS (/live?obs=1)` 바로가기를 사용합니다.
  - **팀원·외부 에이전트 9종 LLM 모에화 치비 아키타입 & 3D VRM/GLB 슬롯 (`🎨 아키타입` · `✨ VRM 생성` · `📦 VRM`)**: 프론티어 4종(`📚 Claude`, `🎧 Codex(GPT)`, `✦ Gemini`, `Grok`)과 오픈 웨이트 5종(`🐋 DeepSeek`, `🦙 Llama`, `📜 Qwen`, `🌬️ Mistral`, `💎 Gemma`)을 다운로드 없이 자동 매칭·즉시 렌더링합니다(`agent-avatars.js`). 우측 로스터에서 아키타입 전환(3D 치비 + 2D 오피스 메달 동시 반영), VRM 프리셋 원클릭 생성(기존 CC0 베이스 및 Grok CC BY 4.0 완성 모델)(`scripts/build_agent_vrms.py`, `npm run avatar:agents`, `POST /api/world/agents/:botId/avatar/preset`), 또는 개별 `.vrm`/`.glb` 파일 업로드(`GET/POST/DELETE /api/world/agents/:botId/avatar`)를 모두 지원합니다.
  - **인게임 그래픽 · 아바타 설정 패널 (`⚙️`)**: 원본 VRM 퀄리티를 떨어뜨리지 않으면서 로컬 사양에 맞춰 직접 선택할 수 있도록 4단계 그래픽 품질 프리셋(`저사양 / 균형 / 고화질 / 울트라`), 실시간 그림자·입자 토글, `FPS · 드로우콜 HUD`, VRChat식 3D 아바타 표시 정책(`전원 풀 VRM` · `아리아 VRM + 동료 치비` · `전원 3D 치비`), **동료 9종 아키타입 원클릭 옷장**을 제공합니다.
  - **공간 네임플레이트 · 근접 상호작용(`[E]`) · 인월드 빠른 채팅**: 화면을 벗어나지 않고 바로 이동·대화·감정 표현.
- **`아리아 라이브` (`/live` 및 `/live?obs=1`)**: `📺 OBS 오버레이` 모드(`chroma_green` 자동 전환 + 좌상단 `LIVE` 티커 + 하단 자막/립싱크 파형)와 `📋 OBS URL` 원클릭 복사를 지원합니다. 음성 입출력(STT `ko-KR`/`en-US`, 브라우저 로컬 TTS, Windows SAPI, Edge Neural 영어 음성 `en-US-AriaNeural`/`en-US-JennyNeural`, Gemini TTS 연기 프롬프트)이 KO/EN 언어에 맞춰 자동 연동되며 각 음성 엔진의 실시간 사용 가능 여부 배지가 표시됩니다.
- **`동행 피드`**: 시간대별 신사 브리핑 카드, 첫 실행 **빠른 시작 체크리스트**(Brain 연결·팀원 소환·아바타/음성 점검), 인라인 HITL 승인 게이트, 이중 입력 컴포저.
- **`만들기 · 예측`**: 실행 가능한 5종 루틴, Aria 신념 & 최근 저널 아카이브, What-if 롤아웃 실험실, 타임머신 리플레이·엔진 제어(`1틱 진행`, `정령 소환`), 읽기 전용 로컬 설정 미러 카드.
- **테마 & 언어**: **`월백 청자`** 라이트 + **`밤빛 수묵`** 다크 전환, 상단 **`EN` / `한`** KO/EN 다국어 전환(`localStorage` 저장), `prefers-reduced-motion` 존중.

### 3. Three.js r187 1인칭 흑요석 절벽 & 수묵화 신사 + 2D 컴퍼니 협업 오피스 (`stage-3d.js` + `canvas-stage.js`)
- **1인칭 산책 기본 시점 (`1인칭 산책`)**: 남쪽 디딤돌 길에서 출발해 `WASD`/방향키(느린 접지 보행, `Shift` 빠른 산책)와 마우스 드래그 시선 전환(포인터 락 없음)으로 성역을 둘러볼 수 있습니다. **모바일/터치 기기**에서는 좌하단 아날로그 **터치 이동 패드(`#mobile-walk-pad`)**와 멀티터치 시선 드래그, `100dvh`/세이프 에어리어 반응형 하단 탭·가로 스크롤 HUD를 지원합니다. 짧은 클릭은 기존처럼 정자 클릭 Aria 이동으로 동작하며, `전경` / `아리아` / `연못` / `객청` 오빗 프리셋과 자유롭게 전환됩니다.
- **2D 컴퍼니 협업 오피스 (`2D 전환` / WebGL 폴백)**: 6개 구역을 역할별 오피스 룸(중앙 스탠드업 광장·개발 스튜디오·리서치 서고·전략 관제 데스크·휴게 라운지·격리 게스트 객청)과 복도로 구성한 평면도로 표시합니다. 상단 팀 상태 바(팀원·작업중·협업중·HITL 승인 대기), 에이전트 상태 점·정직한 출처 배지(`LIVE`/`BRAIN`/`PEER`/`LOCAL`), 실시간 말풍선·협업 데이터 빔·하단 협업 티커를 지원하며, 2D 전용 상단 툴바에서 **외부 에이전트 연결(MCP 설정 원클릭 복사 + 루프백 전용 Webhook 자동 푸시)**, **작업 할당·협업 지시(외부 피어 인박스/Webhook 전달)**, **스탠드업 소집**을 바로 실행할 수 있습니다.
- **분위기 및 공간 구성**: 흑요석 절벽 원형 협곡(북동쪽 달빛 협곡 틈), 아래에서 은은하게 빛나는 거울 옥빛 연못(GLSL Fresnel 반사 + 심층 발광 + 잔물결), 물가·구역을 잇는 디딤돌 길(실제 높이 샘플링 `getWalkGroundHeight`), 피어오르는 수묵 운무 레이어, 굽이진 노송 8그루, 연못 위와 협곡 하늘로 고요히 떠오르는 금빛 한지 등롱 20개.
- 기와지붕(`기와`) 곡선 정자 6곳 + 먹선 윤곽(`EdgesGeometry`), `일주문` 격리 객청 다리, 회전 혼천의, 흔들리는 범종, 공전 유물, **VRChat 표준 `.vrm`/`.glb` 아바타 엔진(`vrm-avatar.js` — `@pixiv/three-vrm@3.7.0` MToon 셀셰이딩·SpringBone 물리·LookAt·눈 깜빡임·립싱크·7표정·드래그&드롭 업로드 영구 저장)** 및 내장 관절형 3D Aria 자동 폴백(`aria-avatar.js`).
- 외부 `npm install` 없이 브라우저 `<script type="importmap">`으로 `three@0.187.0` CDN을 로드하며, 오프라인이거나 WebGL이 없으면 자동으로 **`canvas-stage.js` 2D 수묵 캔버스**로 폴백합니다.

## 주요 HTTP 엔드포인트

| 메서드 | 경로 | 설명 |
| :--- | :--- | :--- |
| `GET` | `/api/world/state` | 전체 `WorldViewModel`(`dollProfile` 포함) + 브리지 상태 + 프리셋 계획 |
| `GET` | `/api/world/doll` | 정규화된 Brain DOLL 프로필(비밀 제외) |
| `POST` | `/api/world/emote` | Aria 감정 표현 실행 (`{ emote, text? }`) |
| `POST` | `/api/world/doll/heartbeat` | `brain-api` 하트비트 호출 또는 로컬 미러 동기화·돌봄 폴백 |
| `GET` | `/api/world/brief` | KST 인사 브리핑 및 `alreadyKnowsSetup` · `dollSummary` |
| `GET` | `/api/world/routines` | 실행 가능한 성역 루틴 5종 목록 |
| `POST` | `/api/world/routines/:id/run` | 루틴 실행 (롤아웃·유물·승인 게이트 등) |
| `POST` | `/api/world/approvals/:id` | 인라인 승인 게이트 처리 (`{ decision: "approve" \| "reject" }`) |
| `POST` | `/api/world/act` | 결정론적 월드 액션 실행 |
| `POST` | `/api/world/simulate` | `WorldBranch` What-if 롤아웃 비교 |
| `POST` | `/api/world/commit-plan` | 롤아웃 최적 계획 커밋 및 예측 오차 기록 |
| `POST` | `/api/world/chat` | Aria 대화 (자동 액션 제안 포함) |
| `POST` | `/api/world/sync` | Brain 상태 수동 동기화 |
| `GET` | `/api/world/stream` | SSE 실시간 델타 스트림 |
| `GET` | `/api/world/observation` | `<= 200 tokens` `<world_observation>` 다이제스트 |
| `GET` | `/api/assets/aria/:state.png` | Aria 7표정 스티커 에셋 |
| `GET` | `/api/world/avatar` | 현재 커스텀 `.vrm`/`.glb` 아바타 메타 조회 |
| `POST` | `/api/world/avatar` | 커스텀 `.vrm`/`.glb` 바이너리 업로드(최대 60MB, `glTF` 매직 헤더 검증) |
| `POST` | `/api/world/avatar/setup` | CC0 1.0 기반 아리아 VRM 원클릭 생성·캐시 적용 |
| `DELETE` | `/api/world/avatar` | 커스텀 아바타 삭제 및 내장 3D Aria 복원 |
| `GET` | `/api/assets/avatar/current` | 저장된 커스텀 `.vrm`/`.glb` 바이너리 다운로드 |
| `GET` | `/api/world/hideout` | 아지트 팀 봇 목록·협업 로그·출처 요약 조회 |
| `POST` | `/api/world/hideout/{seed,huddle,tea-round,collab,chat}` | 아지트 팀 소환·광장 모임·차 나누기·협업 이벤트·1:1 대화 |
| `GET/POST` | `/api/world/office` · `/api/world/dry-run` | 읽기 전용 오피스 프로젝션 및 Dry-Run 안전 미리보기 |
| `GET/POST` | `/api/world/quests` · `/api/world/quests/:id/{claim,update,complete}` | 아지트 공용 퀘스트 보드 CRUD 및 완료 보상 유물 |
| `GET/POST/DELETE` | `/api/world/passports` · `/issue` · `/verify` · `/:id` | Ed25519 서명 객청(`courtyard`) 초대장 발급·검증·폐기 |
| `POST` | `/api/world/minigame/orb-hunt/{start,collect}` · `/api/world/atmosphere` | `여의주 빛 모으기` 미니게임(5/5 보상) 및 날씨/조명 제어 |
| `GET` | `/api/world/replay?seq=N` · `/api/world/rollouts/analytics` · `/api/world/backup` | 타임머신 리플레이, 예측 오차 분석, 비밀 제외 포터블 백업 |
| `GET` | `/api/world/peers` | 외부 피어 봇 목록(SQLite 영속, 토큰 비노출) |
| `POST` | `/api/world/peers/register` | 외부 봇 등록 및 1회성 스코프 토큰 발급 (`courtyard`/`hideout`) |
| `DELETE` | `/api/world/peers/:botId` | 외부 봇 토큰 폐기 및 퇴장 |
| `GET/POST` | `/api/world/peers/:botId/{observe,inbox,act,feedback,reply}` | Bearer 토큰 인증 기반 자기 봇 관찰·수신함·조작·피드백 |
| `GET/PUT/POST` | `/api/world/company` · `/bots/:botId/permission` · `/queue*` · `/audit` · `/model-switch` | Phase 5 P0 컴퍼니 운영 (Aside 3단계 권한, OpenBot 작업 큐, 선기록 감사, 모델 전환 노트) |
| `GET/POST/DELETE` | `/api/world/company/skills*` · `/routines` | Phase 5 P1 Aside Skill 저장·추출·재실행 및 `harness/brain` 읽기 전용 Routine 카드 |
| `GET/POST/DELETE` | `/api/world/company/handovers*` · `/browser-bridges*` · `/mobile` | Phase 5 P2 로그인/2FA/캡차 핸드오버, Vault 분리 외부 브라우저 MCP, 경량 모바일 승인 PWA |

## 외부 봇 연동 (Hermes · Dot · Muse · MCP)

```bash
# Claude Desktop / Cursor / Codex에 용연 MCP 원클릭 자동 등록 (.bak 자동 백업, --dry-run 미리보기 지원)
node apps/yongyeon/src/cli.js mcp-install --client cursor --bot-id hermes --name Hermes --scope hideout --dry-run
node apps/yongyeon/src/cli.js mcp-install --client cursor --bot-id hermes --name Hermes --scope hideout

# 외부 봇용 무의존성 stdio MCP 서버 직접 실행 (14도구: join/heartbeat/observe/inbox/thread/move/emote/feedback/reply/list_quests/update_quest/pin_note/gather/room_say)
node apps/yongyeon/src/cli.js mcp --url http://127.0.0.1:3299 --bot-id hermes --name Hermes --role assistant --scope hideout
```

- **실시간 멀티 에이전트 협업 허브 UI (`#collab-hub-panel`)**: `collab-hub.js` · `collab-rooms-view.js` · `collab-dag-view.js`가 공유 회의실(`collab_rooms`, `@mention` · `maxTurns` 턴 제한), 작업 DAG(`collab_tasks`, `dependsOn` · `lockResource` 배타 락 · 승인 게이트), 산출물 BlackBoard(`collab_artifacts`, SHA-256 버전 체인)를 한 패널에서 실시간 동기화합니다.
- **공유 협업 회의실(`collab_rooms`) & 턴 제한**: **`GET/POST /api/world/rooms`**, **`POST /api/world/rooms/:roomId/messages`**, **`POST /api/world/rooms/:roomId/control`**(`pause` · `resume` · `close`) 및 MCP **`yongyeon_room_say`**로 멀티 에이전트 공유 회의방을 운영합니다. 생성 시 참여 봇들을 해당 구역으로 자동 집결(`courtyard` 경계 보호)하고 `@mention`으로 다음 발언자를 라우팅하며, `maxTurns` 예산 도달 시 자동 종료해 무한 핑퐁을 차단합니다.
- **공유 산출물 BlackBoard & 작업 DAG(`collab_artifacts` / `collab_tasks`)**: **`GET/POST /api/world/artifacts`**(SHA-256·`parentId` 버전 체인)와 **`GET/POST /api/world/dag/tasks`**, **`POST /api/world/dag/tasks/:taskId/{start,complete,approve,fail,retry}`**로 `dependsOn` 순환 방지(DFS), 리소스 배타 락(`lockResource`, `409`), 리뷰어/승인 게이트(`review` → `approve`), 완료 시 후속 작업 자동 해제·SSE `yongyeon.task_ready` 푸시를 지원합니다.

- **실시간 Push & 호출형 Runner**: Bearer 인증 기반 **`GET /api/world/peers/:botId/events`** SSE 스트림으로 폴링 없이 즉시 메시지·집결 이벤트를 푸시(재접속 시 오프라인 미읽음 자동 재생, 종료 시 `disconnected` 전환)하며, MCP 클라이언트는 `startEventLoop()`로 자동 재연결 구독할 수 있습니다. 옵트인 호출형 러너(`peer-runner.js`)와 전역 **Kill Switch**(`GET /api/world/peers/runner/status`, `POST /api/world/peers/runner/kill`) 및 **공간 집결**(`POST /api/world/hideout/gather`, `courtyard` 경계 보호)을 지원합니다.

- **생명주기 & 연결 모드**: 5단계 상태(`registered` · `connected` · `idle` · `working` · `disconnected`)와 `connectionMode`(`persistent` · `on_demand` · `builtin`)를 구분하며, 호출형 클라이언트는 상주 중인 것처럼 표시하지 않습니다. 통합 조회: `GET /api/world/agents/unified` (토큰 비노출).
- **영속 양방향 대화 & 전체 방송**: `peer_messages` SQLite 테이블로 서버 재시작 후에도 오프라인 메시지를 보존하고 `clientMessageId` 중복 방지, 메시지 상태(`sent` · `delivered` · `read` · `awaiting_reply` · `replied` · `failed`), `correlationId` 답변 연결을 지원합니다. 메인 대화 탭(`#composer-chat-target`)과 3D 성역 바(`#stage-chat-target`)에서 **일반(Aria) / 전체(`@all`, `POST /api/world/hideout/broadcast`) / 특정 캐릭터**를 선택해 대화할 수 있으며, **Live 뷰는 Aria 고정**을 유지합니다.
- **실상태 캐릭터 피드백 & 작업 로그**: SSE `character_react` · `peer_state` · `collab` 이벤트가 `stage-3d.js`의 `reactBot()`(캐릭터 전용 3D 말풍선·시선 회전·상태별 링/표정/모션)으로 직결되며, 작업 생명주기(`accept` · `progress` · `report` · `fail` · `retry`)는 `quest_logs`(`GET /api/world/quests/:questId/logs`)에 기록됩니다.

자세한 설계와 MCP 설정 예시는 [docs/YONGYEON_VIRTUAL_OFFICE.md](../../docs/YONGYEON_VIRTUAL_OFFICE.md)를 참고하세요.

## Brain 하네스 연동 모드

용연은 아래 3단계로 자동 폴백 연결됩니다:
1. **`brain-api`**: `BRAIN_API_URL`(기본 `http://127.0.0.1:3199`)이 열려 있을 때 live REST 채팅(`/v1/sessions/:id/chat`), 하트비트(`/v1/dolls/heartbeat`), 상태 동기화, 그리고 **양방향 성역 상호작용 반영(`POST /v1/dolls/interact`: 채팅·이모트·휴식/돌봄/제작·롤아웃 피드백)**.
2. **`local-db-mirror`**: Brain HTTP API가 꺼져 있어도 `<BRAIN_DATA_DIR>/dolls/dolls.db`, `tasks/tasks.db`, `gateway/heartbeat.json`, `<BRAIN_HOME>/config/models.json`을 **읽기 전용**(비밀 미노출)으로 미러링해 Aria 게놈·드라이브·신념·목표·저널과 크론/태스크 정령을 반영.
3. **`standalone`**: Brain 데이터 없이 독립 성역으로 즉시 플레이 가능.

## 보안 경계 (Security)

- **루프백 전용 & HTTP 보안 헤더**: 모든 HTTP/SSE 응답에 `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`을 부여하며 `Host`/`Origin`/`Sec-Fetch-Site`/`Content-Type`을 검증합니다.
- **피어/여권 격리**: 내장 봇 ID(`bot_architect`, `bot_builder`, `bot_researcher` 등) 예약 보호(`403`), 중복 피어 무인증 덮어쓰기 차단(`409 Conflict`), MCP `trustScope` 권한 상승 차단(`courtyard → hideout` 불가), Ed25519 객청 여권 1회성 소진(`used_at`) 및 DB 디렉터리/파일 권한(`0o700`/`0o600`).
- **에셋·음성·모션 안전성**: 커스텀 `.vrm`/`.glb` 업로드 시 GLB v2 헤더 및 chunk-0 JSON 외부 `uri` 거부, `retarget_gnm_motion.py`의 `allow_pickle=False`, `tts-engine.js`의 하드코딩 경로 제거·`--text=` 인자 전달·환경변수 `{out}`·`redirect: 'error'`, 롤아웃 트레이스 시크릿 정화(`sanitizePublicText`).

## 모드 플랫폼 (P0–P3 · 선언형 `.yymod` 실플레이 · 무료/유료 카탈로그 Mock)

용연은 외부 npm 의존성 없는 순수 JS `.yymod`(ZIP) 리더·패커와 선언형 v1 스키마, SQLite 5테이블(`mod_installs`, `world_mod_pins`, `mod_state`, `mod_events`, `mod_entitlements`), 콘텐츠 주소 지정 블롭 스토어(`blobs/sha256/`), 플랫폼 중립 Owner 인증(`owner.token` `0o600` + `Authorization: Bearer` / `X-Yongyeon-Owner-Token`), 격리 에셋 스트리밍(`/api/mods/assets/:sha256`, `CSP: default-src 'none'`), 웹 UI **`🧩 모드`** 탭, **P2 인월드 실플레이 런타임**(`commands.js` + `/api/mods/runtime/{visit,interact,dialogue}` + 3D 신사/2D 오피스 오버레이 & 인월드 퀘스트/대화 HUD), 그리고 **P3 로컬 카탈로그·권한 엔진**(`catalog.js`, `/api/mods/catalog*`, SKU↔digest 분리 HMAC-SHA256 만료형 티켓, 멱등 잠금 해제/환불, 비파괴 환불 세이브 보존, 오프라인 시뮬레이션)을 제공합니다. 공식 무료 확장 모드(`examples/mods/moon-garden` v0.2.0, CC0-1.0 · 북동쪽 3구역·소품 8·NPC 3·퀘스트 3), 공식 무료 아바타 팩(`examples/mods/ai-companions`, `ryuislabs.ai-companions.free` v1.2.0, CC BY 4.0 · GPT/Codex·Claude·Grok·DeepSeek·Gemini 5종 포함), 그리고 공식 프리미엄 Mock 확장 모드(`examples/mods/jade-academy` v1.1.0, `Commercial-All-Rights-Reserved` · 북서쪽 3구역·소품 9·NPC 3·퀘스트 3)가 포함되어 있으며, 서드파티 크리에이터는 무료·유료·오픈·상용 라이선스를 자유롭게 선택해 `manifest.license`와 `LICENSE.txt`/`PROVENANCE.json`으로 명시할 수 있습니다. 상세 규격: [docs/YONGYEON_MOD_PLATFORM_RFC.md](../../docs/YONGYEON_MOD_PLATFORM_RFC.md)

```bash
# 새 크리에이터 모드 스캐폴딩 (가이드: apps/yongyeon/docs/MOD_CREATOR_GUIDE.md)
node apps/yongyeon/src/cli.js mod init ./my-tea-house --id alice.tea-house --license cc0 --author "Alice" --title "달빛 다실"

# 공식 샘플 모드 검증 / 권한 미리보기 / .yymod 패키징
node apps/yongyeon/src/cli.js mod validate apps/yongyeon/examples/mods/moon-garden
node apps/yongyeon/src/cli.js mod inspect apps/yongyeon/examples/mods/moon-garden
node apps/yongyeon/src/cli.js mod pack apps/yongyeon/examples/mods/moon-garden

# 헤드리스 모드 설치 / 활성화 / 비활성화 / 롤백 / 제거 & P3 카탈로그 Mock
node apps/yongyeon/src/cli.js mod install apps/yongyeon/examples/mods/moon-garden --allow-unsigned
node apps/yongyeon/src/cli.js mod enable ryuislabs.moon-garden
node apps/yongyeon/src/cli.js mod list
node apps/yongyeon/src/cli.js mod catalog
node apps/yongyeon/src/cli.js mod unlock ryuislabs.jade-academy.premium
node apps/yongyeon/src/cli.js mod refund ryuislabs.jade-academy.premium
node apps/yongyeon/src/cli.js mod disable ryuislabs.moon-garden
node apps/yongyeon/src/cli.js mod remove ryuislabs.moon-garden
```

## 에이전트 협동 게임 & 3D 신사 연출

- **에이전트 × 사용자 협동 게임 (`🎮`, `/api/world/coop*`)**: 아리아 및 아지트 에이전트(아키텍트·빌더·리서처)와 함께 즐길 수 있는 3종의 로컬 미니게임을 제공합니다.
  - **🏮 연못 등불 공명 릴레이 (`lantern_relay`)**: 3라운드(3→4→5박자) 등불 신호 기억/리듬 협동 게임 (파트너 도움받기, 3D 연못 컬러 수면 파문 연동).
  - **🐉 용연 9×9 청옥 오목 (`jade_gomoku`)**: 에이전트 성격별 AI와 두는 9×9 오목 대결 및 동료 에이전트 힌트 받기.
  - **🎣 청옥 연못 협동 낚시 (`jade_fishing`)**: 줄 장력 조절(당기기/호흡 고르기)과 파트너 청옥 뜰채 협동으로 6종 성역 어종 도감 수집.
- **3D 신사 환경 & 모드 연동 (`stage-3d.js`)**: 연못 클릭/상호작용 수면 파문, `adjacent` 관계 기반 연못↔구역 및 구역↔구역 징검다리 자동 연결, `ambient.palette` 6종 테마 환경, 10종 소품 실루엣·상태 애니메이션(`lantern`, `astrolabe`, `telescope`, `tea_table`, `wind_chime`, `incense`, `lectern`, `stele`, `seal_chest`, `collectible`), NPC 정령/학자 인형, 1인칭 워크 모드 `[E]` 모드 근접 상호작용(`collect` 수집 동선 포함), 커스텀 `.glb` 프롭 및 `avatar.preset` 착용/복귀(`/api/mods/runtime/avatar`, 선택적 `archetype` 지정 시 Aria 대신 해당 AI 에이전트 슬롯 자동 교체), 원클릭 3D 분위기 순환(`🌤️` 낮 · 황혼 · 달밤 · 안개비)을 지원합니다.

## 모듈화 지표 & 테스트

- `apps/yongyeon/src/` 기준 **151개 JS 모듈**, 파일 사이클 **0건**, Play ↮ Work 교차 import **0건**, **124/124 테스트 통과** (25개 스위트 + `yongyeon-bridge`).

```bash
npm run test:yongyeon
```

## Local access, rollout safety, and offline operation

- The HTTP viewer accepts loopback connections only (127.0.0.1, localhost, or ::1). Do not forward this port or publish the local server. Non-loopback binding is rejected. Host and browser Origin must match the local origin; mutation requests require JSON (binary avatar upload requires application/octet-stream). These are local-browser protections, not multi-user authentication.
- Use `brain yongyeon serve --no-bridge` to disable both the Brain API and local database mirror. This still supports standalone world interactions and does not send Brain chat or heartbeat requests.
- Agent tools use only the operator's `YONGYEON_URL` loopback HTTP origin; the model cannot supply an endpoint or follow redirects. Tool-based world actions execute only as Aria, never as the human approver. Tool What-if calls do not write traces.
- Each valid browser simulation candidate receives its own trace ID, tied to the current world revision. Commit uses the saved action list, verifies freshness and commits all steps and the trace result together. Unknown, stale, modified, failed or reused traces do not change world state. If the world changes, simulate again.
- The 3D viewer imports pinned Three.js and VRM packages from a CDN by default, and falls back to the local 2D canvas if WebGL or CDN loading fails. For **100% offline 3D**, run `npm --prefix apps/yongyeon run vendor:3d` once to populate `src/renderers/web-play/vendor/` — the Yongyeon HTTP server automatically rewrites the importmap to serve local `/vendor/*` modules whenever present.
- Metaverse progress (Jade Points, Co-Work sessions, unlocks, Spatial Whiteboard sticky notes, and custom agent avatar badges) syncs persistently to SQLite via `GET/POST /api/world/metaverse` so state is shared across tabs and OBS Browser Sources (`/live?obs=1`).
- Run `pnpm run test:yongyeon` from the workspace root for the app and bridge contracts (also run in CI).

See [Virtual Office design](../../docs/YONGYEON_VIRTUAL_OFFICE.md) for the Hideout & Agent Company architecture (Phase 1–5 implemented: office projection, zone drawers, quest board, persistent peers, Ed25519 passports, Orb Hunt, Aside 3-tier permissions, OpenBot per-bot task queue, pre-execution audit trail, FallbackRouter model-switch notes, Aside Skills & Brain Routine cards, external browser MCP Vault separation, handover badges, and `/mobile` approval PWA).


### Aria Live Studio

Open the Live Studio tab or `/live` on the local Yongyeon server (default `http://127.0.0.1:3299/live`). The five-viseme lip-sync renderer animates the avatar from speech audio; actual speech and rendering quality depend on the device and configured speech provider.

The studio uses a dedicated text-only broadcast profile and protected session endpoint, not the developer profile. Reset cancels pending turns; concurrent submissions are rejected rather than mixed. Inactive tabs unload the studio and stop idle speech. Voice is off by default and browser-local when enabled for new studios; saved explicit TTS selections are preserved. Cloud TTS and Edge neural speech require an explicit choice and do not silently fall back to other providers. Actual model quality and 3D rendering depend on your environment.


### Agent VRM preset readiness

The built-in chibi avatars do not require a download. For the full VRM display policy, pre-generate the eight CC0 presets before launching the viewer:

```bash
python apps/yongyeon/scripts/build_agent_vrms.py --all --missing-only
```

Python 3.9+ and Pillow are required for generation. The command reuses a cached CC0 base model and skips complete preset files. Restart Yongyeon and reload the viewer after setup. The full VRM policy loads available presets automatically for each agent; an explicitly uploaded/equipped avatar takes precedence. No preset is downloaded or generated by the read-only listing endpoint, and missing presets fall back to chibi. Choose Aria-only VRM or chibi-only in Graphics & Avatar Settings for lower memory use.


### Voice providers are independent of the chat model

Enable voice explicitly in the Sanctuary or Aria Live Studio, then select a TTS voice; the real chat reply is read by that provider. The default remains local browser speech, and the two views maintain their own opt-in settings. Edge Neural (requires edge-tts) and Windows SAPI work even when the chat model is Claude, GPT, Ollama, OpenRouter, or another provider. Gemini TTS is an optional voice provider, not a requirement for the chat model.
### Voice input safety

Sanctuary composer, in-world Broadcast Booth, Live Studio and mobile share one browser speech-input controller per document. Click the microphone to start and again to cancel (a cancelled result is never submitted). A capture owns its original target, active view, language and draft or live session. Switching the recipient, composer mode or shell, closing the booth, resetting Live, submitting a new turn, hiding or leaving the page invalidates the capture; late final/end/error events cannot overwrite a replacement draft or send to another target. Sanctuary and mobile insert text for review; the explicitly activated Live/Booth microphones retain their one-final-result auto-submit behavior. Browser Web Speech recognition is provided by the browser and is not guaranteed to run offline; this path does not use Brain's selected file-STT provider. See [voice checkpoint](../../harness/brain/docs/VOICE_STABILIZATION_2027-01-01.md#2027-01-02-stt-and-multi-channel-follow-up).


The operator can connect a separate speech service via Custom URL. Set the following in `BRAIN_HOME/.env` (or environment variables), restart Yongyeon, and explicitly choose Custom URL in the voice selector:

```dotenv
# Example for a locally hosted OpenAI-compatible speech server.
YONGYEON_TTS_URL=http://127.0.0.1:8000/v1/audio/speech
YONGYEON_TTS_PROTOCOL=openai-compatible
YONGYEON_TTS_MODEL=your-server-model
YONGYEON_TTS_VOICE=your-server-voice
# Optional dedicated key for this exact speech service.
# YONGYEON_TTS_API_KEY=...
```

Use `YONGYEON_TTS_PROTOCOL=generic` (default) for a custom JSON endpoint that accepts input/text, voice and speed and returns audio bytes. A local executable can instead use Custom command through `YONGYEON_TTS_CMD`. The actual speech provider is chosen separately from the LLM; no automatic cross-vendor key sharing or remote fallback. A bearer key requires HTTPS or loopback HTTP. The compatible protocol is a configurable integration contract, not a guarantee that every chat vendor exposes a speech endpoint.

## Agent delivery and recovery

In Hideout chat, select a peer to send a direct message. After a network error, retry the unchanged text to the same peer in the same page. The composer reuses the last send key. Conflicting reuse returns HTTP 409.

| Thread status | Meaning |
| --- | --- |
| `sent` | The inbox has queued the message for later pickup. |
| `awaiting_reply` | A realtime path is available. Processing is still unconfirmed. |
| `delivered` | The inbox was fetched, replayed on a stream, or accepted by a delivery handler. |
| `read` | The receiving peer explicitly acknowledged the message. |
| `replied` | A correlated response went back to the original sender. |
| `failed` | A webhook or runner failed. The receiving peer can still recover the message from its inbox. |

### MCP consumer checklist

1. Keep the peer token private. Reconnect with the same registered bot ID and token. Check credentials if the event stream returns HTTP 401 or 403.
2. Handle each `yongyeon.inbox` event in order. For polling, `yongyeon_inbox` returns the oldest pending page (40 by default). After handling one message, call `yongyeon_inbox` with `{"ack":true,"messageId":"<id>"}`. Omitting the ID with `ack:true` marks the whole returned page read.
3. Send `yongyeon_reply` to the incoming `fromId` with the original message ID as `correlationId`. Use a distinct, stable `clientMessageId` for each logical reply or feedback request and reuse it on retries. A handoff to another agent leaves the user's request open.
4. Expect at-least-once delivery. Reconnecting replays unread messages and eligible ready work. Each running MCP loop remembers the last 2,048 successfully handled message or task-attempt IDs. Persist deduplication before irreversible effects. A process restart clears this cache. A failed callback can only recover work that remains pending.

A `yongyeon.task_ready` event identifies an eligible assignment. Start before completing or failing the task. Approval-required work stays in review until approved. Retry a failed task to return it to ready or blocked, then start the new attempt. Refresh the board after a stale transition (HTTP 409).

When the enabled Brain bridge falls back to local chat, the response includes `brainUnavailable`. The next successful periodic sync can reconnect the event stream. This recovery path never automatically resubmits chat requests.

Run `node --test --test-concurrency=1 tests/mcp-experience.test.mjs` from this directory for isolated chat, reconnect, work and mock Brain coverage.
