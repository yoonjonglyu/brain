# `google/GNM` 연동 기술 검토 (모션 리타게팅 · 표정 사이드카)

> **Status**: Track A + Track B MVP Implemented (`apps/yongyeon` VRM motion player + `GNM Body` retargeter + `plugins/gnm-perception` OpenXR→VRM live mirror)  
> **Upstream**: [`google/GNM`](https://github.com/google/GNM) (Apache 2.0, Python 3.12+)  
> **Related Docs**: [`MONOREPO.md`](./MONOREPO.md) · [`YONGYEON_ARCHITECTURE.md`](./YONGYEON_ARCHITECTURE.md) · [`WORLD_MODEL_DECISION_PLAN.md`](./WORLD_MODEL_DECISION_PLAN.md)

---

## 1. `google/GNM` 요약 및 적합성 판단

`google/GNM`(Generative aNthropometric Model)은 구글이 **Apache 2.0**으로 공개한 실사 기반 3D 파라메트릭 인체 모델 및 모노큘러 인식 스택이다.

| 패키지 | 핵심 사양 | 런타임 특성 | Brain / 용연 적합도 |
| :--- | :--- | :--- | :--- |
| **`GNM Shape` (`GNM Head` / `GNM Body Preview`)** | 골격·연조직 정체성, 표정 383차원, **64관절 195 DoF** (신경망 레이어 0, 순수 선형 PCA/LBS) | NumPy / JAX / PyTorch / TF (CPU만으로 오프라인 연산 가능) | **높음** — 오프라인 자연 포즈·모션 리타게팅(`#3`)에 최적 |
| **`GNM Prediction` (`GLR` / `GMR`)** | 729개 밀집 2D 랜드마크, `vit_large` 및 경량 **`edge_xxs`** 프리셋, OpenXR 블렌드셰이프 추출 | Python 3.12+ 신경망 추론 (`edge_xxs` + ROI 트래커) | **중간 (옵트인)** — 로컬 웹캠 표정·시선·피로도 감지 사이드카(`#2`) |
| **아리아(Aria) 아바타 직접 대체** | 실사 인체 해부학 기반 3DMM (37,105 정점) | 카툰 애니메 비율·MToon 셰이더·헤어 카드와 불일치 | **낮음** — 현재 VRM(`@pixiv/three-vrm`) 파이프라인 유지 |

---

## 2. 모노레포 배치 구조 검토: 새 `tools/` 디렉터리가 필요한가?

결론부터 말하면 **새 최상위 `tools/` 디렉터리는 만들 필요가 없다.**  
현재 저장소([`MONOREPO.md`](./MONOREPO.md))는 이미 역할별 디렉터리가 명확히 분리되어 있다:

- `harness/brain` — 단일 런타임 하네스 (`ryuis-brain` npm 패키지)
- `apps/yongyeon` — 용연 3D 성역 · 월드 모델 · 에셋 저작 스크립트 (`apps/yongyeon/scripts/build_aria_vrm.py`)
- `plugins/` — 독립 버전·선택 설치형 플러그인 (`sdk` + 공식 번들 10종 + 비번들 확장 플러그인)
- `tooling/` — 워크스페이스 공통 개발·빌드 유틸리티
- `docs/` — 워크스페이스 횡단 설계 문서

GNM은 성격이 다른 두 트랙이므로 각각 **기존 디렉터리 규칙**에 맞추어 분리 배치하는 것이 가장 깔끔하다.

### 배치 비교 기준

| 대상 | 올바른 위치 | 이유 |
| :--- | :--- | :--- |
| **트랙 A (`#3` 오프라인 `GNM Body` → `.vrma` 변환기)** | **`apps/yongyeon/scripts/`** (또는 범용 확장 시 `tooling/`) | 이미 [`build_aria_vrm.py`](../apps/yongyeon/scripts/build_aria_vrm.py)가 같은 위치에 있는 용연 전용 오프라인 에셋 저작 스크립트. Python 3.12 `uv` 환경은 로컬 캐시(`.venv`)로 격리하고 결과물(`.vrma`/JSON)만 커밋·번들링 |
| **트랙 B (`#2` 옵트인 `GNM Prediction` 표정 사이드카)** | **`plugins/gnm-perception/`** *(비번들 선택 설치 플러그인)* | `plugins/yongyeon-bridge`와 동일한 브리지 패턴. `/plugin` 수명주기·권한 정책·도구 인터페이스를 그대로 재사용하면서도, **`post_build.js` 공식 번들 목록에서 제외**해 `ryuis-brain` npm 용량을 0바이트로 유지 |
| **새 최상위 `tools/`** | **비추천 (생성하지 않음)** | 기존 `tooling/`과 이름이 겹쳐 모노레포 규칙을 깨뜨리며, 런타임 기능(`plugins/`)과 에셋 스크립트(`apps/yongyeon/scripts/`)의 경계를 흐림 |

### 권장 디렉터리 구조

```text
brain/
├── harness/brain/                       # 순수 Node/TS 유지 (Python·GNM 의존성 0)
│   └── src/server/routes/               # (향후) POST /v1/dolls/interact (요약 숫자 신호만 수신)
│
├── apps/yongyeon/                       # 경량 웹 런타임 (GNM 없이도 100% 독립 동작)
│   ├── scripts/
│   │   ├── build_aria_vrm.py            # 기존 CC0 VRM 리텍스처 포지 (Python 3.9+)
│   │   └── retarget_gnm_motion.py       # [트랙 A · #3] GNM 64관절 -> VRM 1.0 .vrma 리타게팅 (uv Python 3.12)
│   └── src/renderers/web-play/
│       ├── vrm-avatar.js                # 기존 54본 VRM 엔진
│       ├── motion-player.js             # [트랙 A · #3] 경량 .vrma / JSON 클립 재생·레이어 블렌더
│       ├── openxr-vrm-mapper.js         # [트랙 B · #2] OpenXR 블렌드셰이프 -> VRM expressionManager 매퍼
│       └── motions/                     # [산출물 #3] 리타게팅된 경량 모션 클립 (클립당 ~20~50KB)
│           ├── idle_gentle.vrma.json
│           └── greeting_bow.vrma.json
│
└── plugins/gnm-perception/              # [트랙 B · #2 · 비번들 선택 플러그인]
    ├── package.json                     # @ryuislabs/brain-plugin-gnm-perception (npm 번들 제외)
    ├── index.js                         # gnm_perception 도구 + 사이드카 헬스/시작/중단 제어
    └── sidecar/                         # 격리된 Python 3.12 (uv) 런타임 — git/npm에 .venv·가중치 미포함
        ├── pyproject.toml               # Python >= 3.12, gnm-prediction (edge_xxs)
        ├── server.py                    # 127.0.0.1:3399 WS(고빈도 OpenXR) + HTTP(/health)
        └── affect_aggregator.py         # 5~10초 윈도우 감정/집중도 요약기 (과호출 방지)
```

> **번들 격리 원칙**: `harness/brain/scripts/post_build.js`에는 `motion-player.js`와 경량 `motions/*.json`만 포함하고, `plugins/gnm-perception/` 및 Python `.venv`·모델 가중치는 절대 `ryuis-brain` npm 타볼에 넣지 않는다.

---

## 3. 데이터 흐름

### 트랙 A — `#3` 오프라인 모션 리타게팅 (선도입 권장)

```text
[GNM Body (NumPy, 64 joints / 195 DoFs, CPU 전용)]
        │  (오프라인 1회 저작)
        ▼
apps/yongyeon/scripts/retarget_gnm_motion.py
  • GNM 관절 회전 -> VRM 1.0 정규화 쿼터니언 변환 (VRM 0.x는 vrm-avatar.js의 basis가 처리)
  • 발 접지(foot grounding) · 손가락 30본 매핑 · 15~20fps 양자화
        │
        ▼
apps/yongyeon/.../motions/*.json  ──▶  motion-player.js  ──▶  vrm-avatar.js
                                       (호흡·LookAt·여의주 연출 위에 레이어 블렌딩)
```

- 표준 **`@pixiv/three-vrm-animation` (`.vrma`)** 호환 포맷으로 맞추면 GNM뿐 아니라 Mixamo/Blender 모션도 동일한 `motion-player.js`로 재사용할 수 있다.

### 트랙 B — `#2` 옵트인 실시간 표정·감정 사이드카 (`plugins/gnm-perception`)

```text
[로컬 웹캠 (기본 OFF · 명시적 옵트인 ON)]
        │  (원본 RGB 프레임은 메모리 처리 후 즉시 폐기 — 저장/전송 금지)
        ▼
plugins/gnm-perception/sidecar/server.py  (127.0.0.1:3399, edge_xxs, 10~15fps)
        ├───(고빈도 WS: OpenXR 블렌드셰이프 + head quat)──▶ apps/yongyeon/openxr-vrm-mapper.js
        │                                                    • 아바타 표정 미러링 또는 사용자 방문객 구동
        │
        └───(저빈도 5~10초 집계: valence/arousal/gaze/fatigue)──▶ [WORLD_MODEL_DECISION_PLAN Phase 1~2]
                                                                  • System 1 Noul 게이트 통과 시에만
                                                                    POST /v1/dolls/interact 호출
```

- **고빈도/저빈도 분리 이유**: 3D 표정 렌더링은 `10~15fps`가 필요하지만 Brain DOLL/LLM에 동일 빈도로 이벤트를 보내면 토큰·DB가 과부하된다. 사이드카 `affect_aggregator.py`가 `5~10초` 윈도우·변화량 임계값으로 압축한 뒤 System 1 게이트를 거쳐 의미 있는 변화만 전달한다.

---

## 4. 기술 체크포인트

1. **Python 버전 격리**: 로컬 전역 Python은 `3.9.0`이며 `google/GNM`은 **`Python 3.12+`** 필수다. `uv venv --python 3.12`로 완전 격리해 기존 [`build_aria_vrm.py`](../apps/yongyeon/scripts/build_aria_vrm.py)(Python 3.9 호환)와 충돌하지 않게 유지한다.
2. **좌표계 단일화**: 리타게팅 출력은 **VRM 1.0 표준(`.vrma`)** 하나로 통일하고, VRM 0.x 좌표계 보정은 [`vrm-avatar.js`](../apps/yongyeon/src/renderers/web-play/vrm-avatar.js)의 `basis`(`armSign`/`fwdZ`/`leftX`)에서만 수행한다.
3. **하드웨어 예산 (GTX 1050 3GB 기준)**:
   - 트랙 A(`GNM Body`): 순수 NumPy 선형 연산 → CPU로 충분.
   - 트랙 B(`GNM Prediction`): `vit_large` 대신 **`edge_xxs` + 10~15fps 상한** 기본값, 추론 지연 `> 150ms` 시 자동 프레임 드롭.
4. **프라이버시 · 옵트인 계약**: 웹캠 기본 **OFF**, 사이드카 `127.0.0.1` 바인딩 고정, 원본 영상 디스크/SQLite/메신저 저장 금지, 중단 시 즉시 카메라 핸들 해제.

---

## 5. 추천 도입 순서

1. **1단계 (트랙 A · `#3` — 구현 완료)**: `apps/yongyeon/src/renderers/web-play/motion-player.js`, `apps/yongyeon/scripts/retarget_gnm_motion.py`, `apps/yongyeon/src/renderers/web-play/motions/`(기본 6종 `yongyeon.vrma.v1` 클립 + `manifest.json`)를 추가해 VRM 0.x/1.0 공통 모션 재생·크로스페이드·이모트 연동·UI 프리뷰(`#motion-clip-select`)를 완료했다.
2. **2단계 (트랙 B · `#2` — MVP 구현 완료)**: 비번들 플러그인 `plugins/gnm-perception/`(루프백 전용 Python 사이드카 `127.0.0.1:3399`, 기본 OFF)과 `apps/yongyeon/src/renderers/web-play/openxr-vrm-mapper.js` 라이브 표정 미러링을 연결했다. 향후 [`WORLD_MODEL_DECISION_PLAN.md`](./WORLD_MODEL_DECISION_PLAN.md)의 `POST /v1/dolls/interact`와 System 1 게이트가 추가되면 저빈도 감정 요약 전송까지 확장한다.
