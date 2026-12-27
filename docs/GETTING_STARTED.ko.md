# Brain 시작 가이드 (v2.1.0)

> **언어**: [ [English](./GETTING_STARTED.md) | 한국어 ] · [코어룰](../harness/brain/docs/CORE_RULES.md) · [아키텍처 아틀라스](../harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md) · [문서 허브](./README.md)

**Brain**은 정교한 경계와 로컬 주권 위에 세운 **생체 모사형 로컬 퍼스트 퍼스널 AGI(Personal AGI) 하네스**입니다. 설치부터 초기 마법사, 웹 콕핏, 24/7 메신저 게이트웨이, 로컬 오픈소스 음성 인식(STT), 용연(龍淵) 3D 성역까지 처음 사용하는 분 기준으로 정리했습니다.

---

## 1. 사전 요구 사항 및 설치

모든 필수·선택 런타임 최소 버전은 단일 매니페스트([`harness/brain/config/runtime-deps.json`](../harness/brain/config/runtime-deps.json))에서 관리되며 `brain doctor` 및 `brain update apply`가 자동으로 점검합니다.

| 구분 | 런타임 / 패키지 | 최소 버전 | 사용처 |
| :--- | :--- | :--- | :--- |
| **필수 (Core)** | **Node.js** + npm | `>= 22.12.0` | Brain CLI, 게이트웨이, 웹 콕핏, 용연 서버 |
| **필수 (Git 모드)** | **Git** | `>= 2.30.0` | 소스 설치, `brain update apply`, `git-insights` |
| **선택 (Optional)** | **Python 3** (`python` / `py -3` / `python3`) | `>= 3.9.0` (`3.12+` 권장) | Python 샌드박스·문법 검증, 용연 VRM/TTS, GNM 사이드카 |
| **선택 (Optional)** | **`pillow`**, **`edge-tts`** | `>= 10.0.0`, `>= 6.1.0` | 용연 CC0 VRM 아바타 생성 및 Neural 한/영 TTS |
| **선택 (Optional)** | **`uv`** / 로컬 STT `.venv` | `>= 0.4.0` | GNM 표정 웹캠 사이드카 / 오프라인 Whisper STT |

### 방법 A — npm 전역 설치 (권장)

```sh
npm install -g ryuis-brain@2.1.0
```

### 방법 B — 통합 설치 스크립트 (저장 드라이브 직접 지정 가능)

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.ps1 | iex
# 다른 드라이브에 데이터 저장 시:
.\install.ps1 -BrainHome "E:\.brain"
```

**macOS / Linux / WSL:**
```sh
curl -fsSL https://raw.githubusercontent.com/yoonjonglyu/brain/main/install.sh | bash
# 경로 직접 지정 시:
./install.sh --brain-home /data/.brain
```

> **Windows PowerShell 팁 (`AllSigned` / `Restricted` 정책 환경):**  
> `brain` 실행 시 `brain.ps1` 서명 오류가 발생하면 **`brain.cmd`**로 실행하세요 (예: `brain.cmd doctor`, `brain.cmd init`).

### 방법 C — 로컬 소스 체크아웃에서 링크 설치

```sh
pnpm install --frozen-lockfile
pnpm run build
npm link --workspace=ryuis-brain   # Windows에 VS Build Tools가 없다면 --ignore-scripts 추가
```

---

## 2. 2분 초기 설정 마법사 (`brain init`)

```sh
brain init        # 동일 명령: brain setup | brain env wizard
```

대화형 마법사가 5단계로 설정을 안내합니다.

1. **언어 (`system.locale`)**: 한국어(`ko`) / English(`en`) 선택
2. **AI 모델 프로바이더 (복수 등록 지원)**: OpenRouter, OpenAI, Anthropic, Google Gemini/Gemma 4, NVIDIA NIM 키를 여러 개 넣어 자동 폴백 구성 가능. API 키 없이 쓰려면 **Ollama 로컬** 선택.
3. **모델 파이프라인 & 승인 모드(HITL)**:
   - 자동 매칭 3단계 파이프라인(`Planner → Worker → Verifier`), 단일 기본 모델, 오프라인 Ollama 중 선택
   - 안전 수준: `manual`(가장 안전) / `auto`(균형, 권장) / `turbo`(빠른 실행 — 치명적 삭제·다운로드는 여전히 확인)
4. **24/7 메신저 게이트웨이 (선택)**: Telegram, Slack(Socket Mode), Discord 토큰 입력 후 **즉시 연결 테스트** 실행.
5. **로컬 음성 STT · 저장 경로 · 웹 포트**: `<BRAIN_HOME>/tools/stt/stt_cli.py`가 있으면 자동 감지해 연결 제안, `BRAIN_HOME`/`BRAIN_DATA_DIR`/`BRAIN_WORKSPACE` 및 웹 콕핏 포트(기본 `3199`) 설정.

설정 점검:

```sh
brain doctor
```

---

## 3. 일상에서 쓰는 인터페이스

| 인터페이스 | 실행 명령 | 기본 주소 / 설명 |
| --- | --- | --- |
| **터미널 REPL** | `brain` | 대화형 세션 (`/help`, `/status`, `/model`, `/profile`, `/compact`) |
| **단발 실행** | `brain "이 저장소 구조 요약해줘"` | 1회 실행 후 종료 |
| **프로젝트 지정 실행** | `brain -C /경로/프로젝트` | 해당 폴더를 워크스페이스 루트로 고정 |
| **웹 콕핏 (Web Cockpit)** | `brain serve 3199` | `http://127.0.0.1:3199` (Mission Control, RSI 콘솔, Dolls, Memory Hub, Profile Studio) |
| **24/7 게이트웨이** | `brain gateway setup` → `brain gateway start` | Telegram / Slack / Discord 상시 봇 |
| **Windows 자동 시작** | `brain gateway startup` | 창 없는 로그온 작업 등록 (`BrainHarnessGatewayInteractive`) |
| **용연(龍淵) 3D 성소** | `brain yongyeon` | `http://127.0.0.1:3299` (Three.js 수묵 3D 성소 + Aria VRM + 월드 모델) |

> **로컬 데이터 원칙:** 세션, 장기 기억, SQLite DB, 로그는 모두 `BRAIN_HOME`(기본 `~/.brain`)에 저장됩니다. 클라우드 LLM, 원격 MCP, 메신저 게이트웨이는 직접 설정해 사용할 때만 외부로 통신합니다.

### 설치 후 첫 5분: 바로 해볼 수 있는 것들

```sh
# 1. 결정론적 도구로 로컬 프로젝트 구조 파악하기
brain -C /경로/프로젝트 "이 저장소의 아키텍처와 핵심 모듈을 요약해줘"

# 2. 대화형 REPL(`brain`) 안에서 실시간 통각 피로 상태 & 호스트 텔레메트리 확인
/status

# 3. 직무 프로파일 전환 또는 선택적 단일 자아(Aria) 장착
/profile list
/doll init Aria

# 4. Mission Control 웹 콕핏 또는 용연(龍淵) 3D 성역 열기
brain serve 3199
brain yongyeon
```

---

## 4. 음성 인식(STT) — 로컬 오픈소스 우선 & 클라우드 폴백

텔레그램 보이스(`.ogg`/`.opus`), 오디오 파일, 마이크 입력을 다음 우선순위로 처리합니다.

1. **로컬 오픈소스 STT (`BRAIN_STT_CMD`)** — API 비용 0원, 오프라인·저지연
2. **Google Gemini Audio** (`gemini-3.5-flash-lite` → `gemini-3.8-flash` 404 자동 폴백)
3. **OpenAI Whisper API** (`whisper-1`, `OPENAI_API_KEY`)
4. **Groq Whisper API** (`whisper-large-v3-turbo`, `GROQ_API_KEY`)

### 권장 로컬 오픈소스 조합 (`sherpa-onnx` + `SenseVoiceSmall int8` + `Silero VAD`)

- 한국어·영어 혼용 시 반드시 다국어 기본판 **`sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17`**을 사용하세요 (`2025-09-09` 버전은 광둥어 특화판이라 한국어/영어를 오인식합니다).
- `silero_vad.onnx`로 25초 초과 음성을 자동 분할하고 마이크 녹음 종료 시점을 감지합니다.
- `<BRAIN_HOME>/.env`에 아래 한 줄을 추가합니다:
  ```env
  BRAIN_STT_CMD=E:\.brain\tools\stt\.venv\Scripts\python.exe E:\.brain\tools\stt\stt_cli.py
  ```
- Windows에서도 한글 깨짐 없이 동작하도록 Brain이 `PYTHONUTF8=1`, `PYTHONIOENCODING=utf-8`을 자동 주입합니다.

---

## 5. 확장하기

- **MCP 서버**: `/mcp catalog`로 프리셋 목록 확인 → `/mcp install <이름>` 설치 또는 `/mcp add`로 직접 연결.
- **공식 플러그인 10종**: `code-graph`, `markdown-vault`, `git-insights`, `sqlite-explorer`, `yongyeon-bridge` 등 내장.
- **프로필 & Dolls**: `/profile` 또는 웹 콕핏 Profile Studio에서 직무·캐릭터 프로필 관리, `/doll`·`#/dolls`에서 단일 하네스 동행자 **Aria (`dolls.db`)** 연결.
- **공식 제품 웹사이트**: Asharyu 디자인 시스템(React) 기반 인터랙티브 사이트 & 문서 허브는 **[archive.ryuislabs.com/brain](https://archive.ryuislabs.com/brain/)**에서 바로 확인할 수 있습니다 (소스: [`apps/website`](../apps/website), 디자인 시스템: [docs.ryuislabs.com](https://docs.ryuislabs.com/)).

---

## 6. 운영 · 백업 · 문제 해결

```sh
brain backup create     # 단일 .tar.gz 백업 (.env 제외)
brain update check      # 업데이트 확인
brain update sync       # 사용자 데이터를 보존하며 템플릿 동기화
brain uninstall         # 게이트웨이 중지 및 CLI 링크 해제 (~/.brain 기본 보존)
```

| 증상 | 원인 | 해결 방법 |
| --- | --- | --- |
| Windows에서 `brain.ps1` 실행 차단 | PowerShell `AllSigned` / `Restricted` 정책 | `brain` 대신 `brain.cmd` 사용 |
| `npm install -g` 중 `better-sqlite3` 빌드 실패 | VS C++ Build Tools 미설치 | 소스에서 `npm link --ignore-scripts`로 링크 |
| 텔레그램 보이스가 HTTP 404 반환 | 구버전 `gemini-2.5-flash` 종료 | 최신 빌드 적용(`gemini-3.5-flash-lite`→`gemini-3.8-flash`) 또는 로컬 `BRAIN_STT_CMD` 연결 |
| 웹 콕핏 API 호출이 `401` 반환 | 보호 API의 Bearer 인증 | `brain serve` 콘솔에 출력되는 토큰으로 인증 |
| `.env` 수정 후에도 게이트웨이에 미반영 | 실행 중인 데몬이 기존 env 캐시 유지 | `brain gateway restart`로 게이트웨이 재시작 |

---

## 7. 다음으로 읽어볼 문서

- **[코어 엔지니어링 룰 (`CORE_RULES.md`)](../harness/brain/docs/CORE_RULES.md)** — Brain을 지탱하는 6대 개발 철학(*느려도 정교하고 확실하게 · Two-Zone · 경계 우선*)
- **[아키텍처 아틀라스 (`CORE_ARCHITECTURE_ATLAS.md`)](../harness/brain/docs/CORE_ARCHITECTURE_ATLAS.md)** — 인체 전신·뇌 17개 부위 1:1 모형도 SVG, 턴 신호 흐름도, Kernel IoC DAG
- **[게이트웨이 운영 가이드](../harness/brain/docs/GATEWAY_OPERATIONS.ko.md)** — Telegram · Slack · Discord 24/7 상시 운영 및 HITL 승인 구성
- **[MCP 연동 가이드](../harness/brain/docs/MCP.md)** — 외부 Model Context Protocol 도구·리소스·프롬프트 연결 방법
