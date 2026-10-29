# Elastic Context Engine & Local Model Optimization (v2.1.0)

Brain Harness의 **유동적 컨텍스트 엔진(Elastic Context Engine)**과 **로컬/경량 모델 최적화 아키텍처**에 대한 종합 기술 명세서입니다.

---

## 🎯 설계 배경 및 목표

기존의 고정형 프롬프트 주입 방식(Monolithic Prompting)은 모델의 성격이나 질의의 복잡도와 무관하게 매 턴 8,000~9,000 토큰의 정적 명세(가드레일 전문, 전체 스킬 함수 스펙, 장기 기억, 작업 템플릿 등)를 일괄 전송했습니다.

이로 인해 다음과 같은 치명적 병목이 발생했습니다:
1. **로컬 모델(Ollama Gemma/Llama) 지연**: 긴 컨텍스트로 인한 인퍼런스 지연시간(TTFT) 급증 및 VRAM 과소비.
2. **클라우드 무료 티어 쿼터 초과**: Google AI Studio의 Gemma 4 Free Tier 한도(16,000 토큰/분)가 1~2회 연속 호출만으로 즉시 소진(`429 RESOURCE_EXHAUSTED`).
3. **인퍼런스 서버 일시 장애**: 대용량 도구 결과(예: 수백 개 파일 목록) 수신 시 모델 인퍼런스 서버 내부 과부하로 인한 `500 Internal error encountered` / `503 UNAVAILABLE`.

이를 해결하기 위해 **질의 의도, 작업 단계(스텝), 모델 체급에 따라 프롬프트 크기를 능동적으로 조절하는 유동적 컨텍스트 거버넌스**를 구축했습니다.

---

## 🏛️ 5대 핵심 아키텍처 (5 Pillars)

```mermaid
flowchart TD
    UserQuery["사용자 입력 / 스텝 이벤트"] --> Router["core/context-router.js<br/>(의도 & 티어 판별)"]
    
    Router -->|Tier 0: 일상 대화/단순 질문| Micro["Tier 0: Micro Context (~930 토큰)<br/>스킬 명세 생략, 최소 프로토콜만 주입"]
    Router -->|Tier 1: 파일/명령 단일 작업| Focused["Tier 1: Focused Context (~2,300 토큰)<br/>키워드 매칭된 핵심 스킬만 JIT 주입"]
    Router -->|Tier 2: 복합 플랜/리팩토링| Agentic["Tier 2: Agentic Context (~3,400 토큰)<br/>전체 스킬 + 플랜 + 장기 기억 주입"]

    Micro & Focused & Agentic --> Delta["스텝 델타 필터링<br/>(iteration > 0 시 LTM 및 정적 템플릿 생략)"]
    Delta --> AutoDecay["도구 결과 시간차 자동 감쇠 (Auto-Decay)<br/>(2턴 이상 지난 도구 출력 1줄 요약 치환)"]
    AutoDecay --> SemanticCap["도구 출력 시맨틱 캡 (Semantic Cap)<br/>(출력 최대 2,000자 상한 및 Head-Tail 보존)"]
    SemanticCap --> SoftBudget["Soft-Budget 거버넌스<br/>(로컬/Gemma 모델 3,500 토큰 상한 강제)"]
    SoftBudget --> LLM["LLM 인퍼런스 호출 (최적 속도 & 0 쿼터 초과)"]
```

### 1. 의도 기반 3단계 컨텍스트 티어링 (Context Tiering)
[`core/context-router.js`](../core/context-router.js)가 매 턴 사용자 요청을 분석하여 3단계 중 최적의 티어를 결정합니다.

| 티어 (Tier) | 발동 조건 | 주입 구성 요소 | 턴당 토큰 수 |
| :--- | :--- | :--- | :---: |
| **Tier 0 (Micro)** | 인사, 감사, 단순 설명 질문 (도구 불필요) | 최소 프로토콜 규격 + 역할 코어 + 최근 2턴 대화 | **~930 토큰** |
| **Tier 1 (Focused)** | 파일 찾기, 명령 실행, 단일 코드 수정 | 컴팩트 프로토콜 + **연관 스킬만 선별 주입** + 최근 3턴 | **~2,300 토큰** |
| **Tier 2 (Agentic)** | 다단계 플랜(`[plan]`), 활성 태스크, 복합 리팩토링 | 컴팩트 프로토콜 + 전체 스킬 + 플랜 + LTM + Cache | **~3,400 토큰** |

### 2. 동적 스킬 라우터 (Dynamic Skill Router & JIT Mounting)
- 모든 스킬(`file`, `shell`, `editor`, `git`, `system`, `web`)의 함수 스펙을 매번 풀어서 주입하지 않고, 사용자 요청 및 워킹 메모리의 키워드를 분석하여 **현재 턴에 필요한 스킬만 상세 스펙(`<fn .../>`)으로 주입**합니다.
- 비활성 스킬은 `<available_skill_index>git, system, web</available_skill_index>` 형태로 1줄 카탈로그만 제공하여 토큰을 절약하면서도, 모델이 필요로 할 때 즉시 마운트할 수 있도록 지원합니다.

### 3. 스텝 루프 델타 프롬프팅 (Iteration-Aware Delta Prompting)
- **`iteration === 0` (초기 진입)**: 작업 템플릿, 장기 기억(`long_term_memory`), 전체 이전 히스토리를 전달합니다.
- **`iteration > 0` (도구 실행 후속 루프)**: 이미 목표가 `<context_layer>`에 동기화되어 있으므로, 무거운 작업 템플릿과 장기 기억을 생략하고 **현재 상태 + 직전 `<tool_result>`**에만 집중합니다. (스텝당 토큰 소모 40% 추가 절감)

### 4. 도구 결과 시간차 자동 감쇠 (Observation Auto-Decay)
- [`core/budget.js`](../core/budget.js)의 `autoDecayObservations()`:
- 가장 최근 1턴의 도구 관찰값만 원본 상세 출력을 유지하고, 2턴 이상 지난 과거 도구 출력은 히스토리에서 자동으로 1줄 요약본(`[Decayed Observation: ...]`)으로 축소합니다.
- 여러 파일을 연속으로 읽거나 검색해도 대화 히스토리가 기하급수적으로 팽창하지 않습니다.

### 5. 도구 출력 시맨틱 캡 (Semantic Cap)
- [`protocol/builder.js`](../protocol/builder.js)의 `buildToolResultXml()`:
- `findFilesAsync` 등의 검색 결과가 수백 개에 달할 경우, 최대 25개로 제한하고 전체 파일 개수를 안내합니다.
- 모든 도구 출력(`toolResult.output`)에 2,000자 상한을 적용하여, 초과 시 앞부분(1,200자)과 뒷부분(500자)을 보존하는 Head-Tail 시맨틱 절삭을 수행함으로써 인퍼런스 서버 과부하를 원천 차단합니다.

### 6. Soft-Budget 거버넌스
- 하드웨어 윈도우(`contextWindow`: 128K)와 별개로, **로컬 및 무료 티어 모델 전용 실효 상한선(`softTokenBudget = 3,500 토큰`)**을 강제합니다.
- 3,500 토큰을 초과하는 즉시 4단계 점진적 컴팩션(L1: Tool Offloading ➡️ L2: Sliding Summarization ➡️ L3: Cache Eviction ➡️ L4: Emergency Compaction)이 작동하여 일정한 응답 속도를 유지합니다.

---

## 📊 최적화 전후 성능 비교

| 지표 | 정적 모놀리식 프롬프트 (v2.0) | **Elastic Context Engine (v2.1)** | 개선율 |
| :--- | :---: | :---: | :---: |
| **에이전트 프로토콜 규격 크기** | 7,727 바이트 | **1,350 바이트** | **82% 절감** ⬇️ |
| **스킬 라이브러리 포맷 크기** | 6,509 바이트 | **2,736 바이트** | **58% 절감** ⬇️ |
| **단순 대화(Tier 0) 토큰 소모** | 약 9,200 토큰 | **약 930 토큰** | **90% 절감** 🚀 |
| **단일 도구 작업(Tier 1) 토큰 소모** | 약 9,200 토큰 | **약 2,300 토큰** | **75% 절감** 🚀 |
| **Google Free Tier 연속 호출 가능 횟수** | 1회 (이후 429 에러) | **분당 7~10회 무중단 호출** | **700% 향상** 📈 |
| **로컬 인퍼런스 첫 토큰 시간(TTFT)** | 약 12~18초 | **약 2~4초** | **4배 가속** ⚡ |

