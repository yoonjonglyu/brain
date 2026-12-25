# 용연(龍淵 · Yongyeon) — `apps/yongyeon`

청룡 `Aria`(Brain DOLL)의 보금자리이자 결정론적 **월드모델(World Model)**, 그리고 **v0.2 Claude Duet 스타일 3탭 동행 셸 + Three.js r187 3D 수묵화 산사(山水畵 山寺)** 웹 성역 앱입니다.  
아키텍처 상세: [docs/YONGYEON_ARCHITECTURE.md](../../docs/YONGYEON_ARCHITECTURE.md)

## 빠른 시작 (플레이 테스트)

루트 워크스페이스(`E:\withc\Documents\coding\brain`)에서 실행:

```bash
# 플레이 가능한 웹 성역 실행 (기본 http://127.0.0.1:3299)
npm run yongyeon:serve

# 헤드리스 CLI 인스펙터 / 시뮬레이션 / 리플레이
npm run yongyeon -- inspect
npm run yongyeon -- sim "다음 최적 행동 탐색"
npm run yongyeon -- tick
npm run yongyeon -- replay
```

## v0.2 주요 기능

### 1. Claude Duet 영감 3탭 동행 UI
- **`동행 피드`**: 시간대별 산사 브리핑 카드, 상태 배지(`진행 중` 쉬머 / `확인 필요` 호박색 / `완료`), 인라인 HITL 승인 게이트(`승인` / `거절`), 이중 입력 컴포저(`대화 | 행동 | 예측` + 옵트인 로컬 음성 입력/읽기).
- **`3D 용연 · 작업`**: Three.js r187 3D 수묵화 산사 성역(`전경` / `아리아` / `연못` / `객청` 카메라 프리셋, `3D/2D 전환`), 정자 클릭 이동, 구역 오브젝트 독, 정령·방문객 레일.
- **`만들기 · 예측`**: 실행 가능한 5종 루틴(`산사 아침 브리핑`, `성역 자동 돌봄`, `공방 유물 기록`, `정령 순찰`, `객청 손님 초대`), What-if 롤아웃 비교·커밋, 읽기 전용 로컬 설정 미러 카드(비밀 제외), 접이식 `<world_observation>` 다이제스트.
- **테마**: 기본 라이트 **`월백 청자` (Moonlit Paper & Celadon Ink)** + **`밤빛 수묵`** 다크 전환(`localStorage` 저장), `prefers-reduced-motion` 존중.

### 2. Three.js r187 1인칭 흑요석 절벽 & 수묵화 산사 (`stage-3d.js` + `canvas-stage.js`)
- **1인칭 산책 기본 시점 (`1인칭 산책`)**: 남쪽 디딤돌 길에서 출발해 `WASD`/방향키(느린 접지 보행, `Shift` 빠른 산책)와 마우스 드래그 시선 전환(포인터 락 없음)으로 성역을 둘러볼 수 있습니다. 짧은 클릭은 기존처럼 정자 클릭 Aria 이동으로 동작하며, `전경` / `아리아` / `연못` / `객청` 오빗 프리셋과 자유롭게 전환됩니다.
- **분위기 및 공간 구성**: 흑요석 절벽 원형 협곡(북동쪽 달빛 협곡 틈), 아래에서 은은하게 빛나는 거울 옥빛 연못(GLSL Fresnel 반사 + 심층 발광 + 잔물결), 물가·구역을 잇는 디딤돌 길(실제 높이 샘플링 `getWalkGroundHeight`), 피어오르는 수묵 운무 레이어, 굽이진 노송 8그루, 연못 위와 협곡 하늘로 고요히 떠오르는 금빛 한지 등롱 20개.
- 기와지붕(`기와`) 곡선 정자 6곳 + 먹선 윤곽(`EdgesGeometry`), `일주문` 격리 객청 다리, 회전 혼천의, 흔들리는 범종, 공전 유물, 호흡하는 Aria 3D 스프라이트(`SRGBColorSpace`).
- 외부 `npm install` 없이 브라우저 `<script type="importmap">`으로 `three@0.187.0` CDN을 로드하며, 오프라인이거나 WebGL이 없으면 자동으로 **`canvas-stage.js` 2D 수묵 캔버스**로 폴백합니다.

## 주요 HTTP 엔드포인트

| 메서드 | 경로 | 설명 |
| :--- | :--- | :--- |
| `GET` | `/api/world/state` | 전체 `WorldViewModel` + 브리지 상태 + 프리셋 계획 |
| `GET` | `/api/world/brief` | KST 인사 브리핑 및 `alreadyKnowsSetup` (비밀값 미포함) |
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

## Brain 하네스 연동 모드

용연은 아래 3단계로 자동 폴백 연결됩니다:
1. **`brain-api`**: `BRAIN_API_URL`(기본 `http://127.0.0.1:3199`)이 열려 있을 때 live REST 채팅(`/v1/sessions/:id/chat`) + 상태 동기화.
   - `brain serve 3199` 또는 게이트웨이 `BRAIN_GATEWAY_API=true`로 활성화.
2. **`local-db-mirror`**: Brain HTTP API가 꺼져 있어도 `<BRAIN_DATA_DIR>/dolls/dolls.db`, `tasks/tasks.db`, `gateway/heartbeat.json`, `<BRAIN_HOME>/config/models.json`을 **읽기 전용**(비밀 미노출)으로 미러링해 Aria 상태·크론/태스크 정령·설정 요약을 반영.
3. **`standalone`**: Brain 데이터 없이 독립 성역으로 즉시 플레이 가능.

## 테스트

```bash
npm run test:yongyeon
```
