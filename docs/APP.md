# Application Layer

`app/` 디렉토리는 Brain Harness 시스템의 진입점(Entry Point)과 실행 엔진(Execution Engine)을 포함하는 애플리케이션 레이어입니다. 시스템의 초기화와 사용자 요청의 전체 라이프사이클을 관리합니다.

## 📂 구조

- `index.js`: 애플리케이션 진입점 및 시스템 초기화 관리
- `engine.js`: 에이전트 자율 구동 루프(Reasoning-Action-Observation) 엔진

---

## 🚀 주요 컴포넌트

### 1. BrainHarnessApplication (`index.js`)
시스템의 최상위 관리 클래스로, 하네스를 구성하는 모든 모듈러 시스템의 라이프사이클을 제어합니다.

- **주요 역할**:
  - **시스템 초기화**: 로거(`log`), 모델 매니저(`models`), 스킬북(`skillbook`) 등 핵심 모듈의 초기 설정을 수행합니다.
  - **진입점 제공**: 외부(API, CLI 등)에서 들어오는 사용자 쿼리를 받아 `BrainHarnessEngine`으로 전달합니다.
  - **에러 핸들링**: 애플리케이션 레벨의 최상위 예외 처리를 담당합니다.

### 2. BrainHarnessEngine (`engine.js`)
에이전트의 '사고-행동-관찰' 루프를 구현한 순수 실행 엔진입니다.

- **주요 역할**:
  - **자율 구동 루프**: `harnessCore`를 호출하여 추론(Reasoning)하고, 도구 호출(Action)이 있을 경우 이를 실행하여 결과(Observation)를 다시 피드백하는 루프를 관리합니다.
  - **도구 호출 파싱**: 모델의 출력에서 XML 형태의 `<execute_skill>` 태그를 추출하고 `skillbookManager`를 통해 실제 기능을 실행합니다.
  - **반복 제어**: 무한 루프 방지를 위해 `MAX_ITERATIONS` 제한을 둡니다.

---

## 🔄 실행 흐름 (Execution Flow)

사용자의 요청이 들어오면 다음과 같은 계층 구조를 통해 처리됩니다:

**`User Request`** $\rightarrow$ **`BrainHarnessApplication`** (초기화 및 요청 수신) $\rightarrow$ **`BrainHarnessEngine`** (루프 제어 및 도구 실행) $\rightarrow$ **`Harness Core`** (프롬프트 구성 및 LLM 추론) $\rightarrow$ **`Skillbook`** (실제 도구 기능 수행) $\rightarrow$ **`Feedback Loop`** (결과를 다시 엔진으로 전달)

## 🛠 리팩토링 포인트
- **관심사 분리**: 초기화 로직(`index.js`)과 실행 로직(`engine.js`)을 분리하여, 엔진을 다양한 인터페이스에서 재사용할 수 있도록 설계되었습니다.
- **모듈성**: 각 레이어가 명확한 인터페이스를 통해 통신함으로써 유지보수성과 확장성을 높였습니다.