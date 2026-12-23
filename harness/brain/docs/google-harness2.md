# Google Research: Harness² (Recursive Agent Harnessing) 분석 보고서

> **원문 출처**: [google-research/harness2 (GitHub)](https://github.com/google-research/harness2)  
> **논문**: [Harness²: Recursive Agent Harnessing for an Open World (arXiv:2610.14224)](https://arxiv.org/abs/2610.14224)  
> **공식 사이트**: [harness2.github.io](https://harness2.github.io)  
> **작성일**: 2026-10-20  

---

## 1. 개요 및 핵심 개념 (Executive Summary)

### 1.1 하네스(Harness)와 하네싱(Harnessing)이란?
* **하네스(Harness)**: 사전 학습된 파운데이션 모델이 자율적인 에이전트로 동작할 수 있도록 감싸는 전체 소프트웨어 환경 체계(시스템 프롬프트, 가드레일, 메모리, 도구 인터페이스, 스킬, 서브에이전트, 미들웨어 등).
* **하네싱(Harnessing)**: 모델 가중치(Weight)는 동결(Freeze)한 상태에서, 에이전트의 수행 성능과 신뢰성을 극대화하기 위해 이 하네스 환경을 최적화하고 진화시키는 프로세스.

### 1.2 Harness²의 핵심 미션
* 전통적인 프롬프트 엔지니어링이나 정적 에이전트 프레임워크는 설계 당시 예상하지 못한 새로운 문제(Open World)에 직면했을 때 취약함.
* **Harness²**는 정답 레이블(Ground-truth)이 주어지지 않는 실제 개방형 환경에서, **2단계 재귀(Two-level Recursion)**를 통해 에이전트 실행 환경을 자율적으로 진화시키는 플러그앤플레이 프레임워크.

---

## 2. 2단계 재귀 아키텍처 (Two-Level Recursion Architecture)

Harness²의 아키텍처는 모델 가중치는 고정한 채 두 개의 재귀 계층을 연결합니다:

```mermaid
flowchart TD
    subgraph TaskLevel ["1. Task-Level Recursion (태스크 수준 재귀)"]
        Base["Base Harness Rollout\n(초기 실행)"] --> Propose["Propose (후보 제안)\nInvariant(일반) + Domain(도메인)"]
        Propose --> Probe["Probe (후보 탐침 실행)\n실제 롤아웃 수행 및 실행 증거 수집"]
        Probe --> Compose["Compose (대조 기반 합성)\n행동 차이 대조 후 정제된 하네스 도출"]
        Compose --> Select["Select & Adopt (최적 하네스 채택)"]
    end

    subgraph HarnessingLevel ["2. Harnessing-Level Recursion (하네싱 수준 재귀)"]
        Select --> Reflect["Experience Reflector (성찰)"]
        Reflect --> Library[("Domain Library\n(채택된 하네스 & 증거 기반 교훈)")]
        Library -.->|"다음 태스크의 개선 하네스로 전파"| Propose
    end
```

### 2.1 Task-Level Recursion (태스크 수준 재귀)
동일한 단일 태스크 내에서 대조적 **Propose–Probe–Compose** 단계를 거쳐 실행 하네스를 정제합니다.
1. **Propose (제안)**: 베이스 실행 증거(Trajectory, Deliverable, Tool error 등)를 분석하여 두 가지 스코프로 하네스 수정안을 제안:
   * **Invariant (일반적/불변)**: 도메인에 무관하게 항상 지켜져야 할 안전성, 정밀 검증, 툴 에러 복구 규칙.
   * **Domain-Specific (도메인 특화)**: 법률, 데이터 분석, 코딩 등 해당 업무에 특화된 가이드와 스킬.
2. **Probe (탐침 실행)**: 제안된 후보 하네스를 실제 환경에서 구동(Rollout)하여 실증적인 동작 궤적(Trajectory)과 중간 산출물을 수집.
3. **Compose (대조 기반 합성)**: 각 후보 하네스 간의 행동 차이와 결과 대조(Contrastive Analysis)를 통해 장점을 결합한 최종 정제 하네스 합성.

#### 두 가지 확장 모드 (Scaling Recursion)
* **Parallel Mode (병렬 확장, Width)**:
  * 예산 $k$가 주어지면 $k$개의 Invariant 후보와 $k$개의 Domain 후보(총 $2k$개)를 병렬 탐침 후, 공유된 실행 증거로부터 $k$개의 독립된 합성을 수행. (넓은 탐색)
* **Sequential Mode (직렬 확장, Depth)**:
  * $k$단계에 걸쳐 직전 단계에서 정제된 하네스와 누적된 실행 증거를 다음 단계의 Propose-Probe-Compose로 넘겨 점진적으로 깊게 개선. (깊은 정제)

### 2.2 Harnessing-Level Recursion (하네싱 수준 재귀)
* 태스크가 종료되고 최종 산출물 및 하네스가 채택되면, **Experience Reflector**가 실행 과정을 성찰(Reflection)함.
* 검증된 교훈(Evidence-supported lessons)과 성공 패턴을 도메인별 영속적 라이브러리(`Domain Library`)에 축적하여, **다음 태스크의 개선 하네스(Improvement Harness)** 가이드로 활용.

---

## 3. 8대 수정 가능 하네스 컴포넌트 (c1..c8 Editable Components)

Harness²는 에이전트의 런타임을 구성하는 8가지 핵심 컴포넌트를 명확히 분리하여 조작합니다:

| 번호 | 컴포넌트 | 런타임 역할 | 주요 파일/경로 예시 |
|:---:|:---|:---|:---|
| **c1** | **System Prompt** | 에이전트의 기본 정체성 및 시스템 지침 | `systemprompt.md` |
| **c2** | **Guardrails** | 보안, 제약 사항 및 위험 작업 차단 규칙 | `guardrails.md` |
| **c3** | **Memory** | 장기 컨텍스트 및 작업 지속성 메모리 | `LongTermMEMORY.md` |
| **c4** | **Skills** | 특정 전문 워크플로우를 처리하는 절차적 모듈 | `skills/<name>/SKILL.md` |
| **c5** | **Tool Guidance** | 개별 도구의 호출 방식 및 사용 요령 | `tool_descriptions/tool_guidance.md` |
| **c6** | **Scripts** | 컨텍스트 및 환경 처리를 위한 실행 스크립트 | `scripts/*.py` |
| **c7** | **Subagents** | 독립된 역할로 위임되는 보조 에이전트 정의 | `sub_agents/<name>/AGENT.md` |
| **c8** | **Plugins (Hooks)** | 도구 루프 전후 미들웨어 및 이벤트 훅 | `plugin/*.ts`, `hooks.json` |

* **Omitted-is-Inherited 원칙**: 하네스 수정 제안 시 변경하지 않는 컴포넌트는 기본 베이스 하네스로부터 그대로 상속받아 불필요한 컨텍스트 낭비를 방지.

---

## 4. 실행 기판(Substrate) 및 평가 체계

### 4.1 하위 런타임 서브스트레이트 (Substrates)
* **OpenCode Substrate**: 경량 CLI 기반 에이전트 실행 환경.
* **Codex Substrate**: 샌드박스 및 전문 실행 엔진 기반 환경.

### 4.2 지원 벤치마크 (Professional Benchmarks)
1. **LAB (Legal Analysis Benchmark)**:
   * 업스트림: Harvey AI (`harveyai/harvey-labs`)
   * 법률 분야 고난도 실무 태스크 (반독점, 기업법무 등 실무 문서 분석 및 루브릭 기반 채점).
2. **JobBench**:
   * 업스트림: `Job-Bench/job-bench-eval` (Hugging Face 데이터셋)
   * 다양한 직업군/직무별 전문 실무 문제 해결 능력 평가.
3. **WorkBuddy-Bench**:
   * 오피스 업무, 웹 리서치, 자율 소프트웨어 엔지니어링 복합 태스크.

### 4.3 블라인드 선택 및 심사 (Selection & Judging)
* **익명화 블라인드 선택(Selection)**: 합성된 여러 결과물 중 최적 산출물을 선택할 때, 모델 이름이나 하네스 라벨을 은닉하여 편향(Bias) 방지.
* **사후 채점(Judging)**: 평가 및 루브릭 정보가 제안자(Proposer)에게 절대 유출되지 않도록 엄격히 격리하며, 최종 선택이 끝난 후에만 독립된 채점자가 평가.

---

## 5. 핵심 실험 결과 (Key Results)

| 벤치마크 | 대상 모델 | 개선 폭 | 주요 특징 |
|:---|:---|:---:|:---|
| **WorkBuddy-Bench** | GLM-5 / Gemini 3.5 Flash | **최대 +11.5 pt** | 복합 오피스/웹 자동화 태스크에서 획기적 향상 |
| **JobBench** | GLM-5 / Gemini 3.5 Flash | **최대 +4.5 pt** | 직무별 도메인 가이드 및 스크립트 정제 효과 |
| **LAB** | GLM-5 / Gemini 3.5 Flash | **최대 +11.8%p** | 법률 부분 통과율(Partial pass rate) 대폭 개선 |

* 단 1회의 하네싱 스텝($k=1$)만으로도 기본 하네스 대비 뚜렷한 성능 향상을 달성.
* 태스크 수준 재귀 예산($k$)을 확장할수록 성능이 비례하여 증가하는 스케일링 특성 확인.

---

## 6. Brain 프로젝트와의 비교 및 시사점 (Implications for Brain)

### 6.1 아키텍처 비교표

| 비교 항목 | Google Research Harness² | 우리 Brain 에이전트 시스템 |
|:---|:---|:---|
| **기본 철학** | 모델 가중치 고정, 하네스 자체를 자율 최적화 | 엔터프라이즈 모듈형 하네스 & 멀티 채널 게이트웨이 |
| **컴포넌트 체계** | 8대 컴포넌트 (Prompt, Guard, Memory, Skill, Tool, Script, Subagent, Plugin) | 프로파일, 역할(Role), 템플릿, 스킬북, 캐시, 가드레일, 상태, 게이트웨이 |
| **실행 루프** | Propose → Probe → Compose (대조 기반 정제) | Reasoning → Action → Observation (ReAct Loop) |
| **인간 개입 (HITL)** | 익명화 선택기 및 사후 자동 심사 중심 | 실시간 Tier 4 위험 감지 및 승인/거절 브로커링 (Web / Telegram) |
| **컨텍스트 최적화**| Omitted-is-Inherited (차분 상속) | 4단계 슬롯 예산 관리(Static, Anchor, Memory, Buffer) & 실시간 압축 |
| **지식 축적** | Domain Library (채택 하네스 & 경험 성찰) | Knowledge Cache & 세션 히스토리 슬라이딩 윈도우 |

### 6.2 Brain 고도화를 위한 핵심 제언
1. **자가 개선 루프 (Self-Harnessing Capability) 도입 검토**:
   * 현재 Brain은 정적으로 정의된 프로파일(`developer`, `chat`, `reviewer`)을 실행하지만, 복잡한 프로젝트를 만났을 때 하네스 자체를 복제하여 가드레일·스크립트·도구 가이드를 임시 정제하고 검증하는 `make-plan` 확장형 Probe–Compose 패턴 도입 가능.
2. **8대 컴포넌트(c1..c8) 표준 규격 동기화**:
   * Brain의 `guards/`, `config/profiles/`, `prompts/`, `agent-tools/` 자산 체계를 Harness²의 8대 분류 체계와 매핑하여, 향후 외부 에이전트(Codex, OpenCode) 규격과의 양방향 상호운용성(Interoperability) 확보.
3. **도메인 경험 라이브러리(Domain Library) 강화**:
   * 작업 완료 후 `reflection` 단계를 거쳐 해당 레포지토리나 도메인에서 획득한 성공 패턴을 `knowledge/` 또는 프로파일 라이브러리에 누적 반영하는 파이프라인 구체화.
