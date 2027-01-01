# Cognitive Methodology Next — Phase 4–5 상세 설계

> Draft · 2026-12-31 · 기준 Brain 2.2.1 (33650c6) · 구현 전
> 상위 규격: [인지 방법론](../COGNITIVE_METHODOLOGY.md), [코어 아키텍처](../CORE_ARCHITECTURE.md), [코어 규칙](../CORE_RULES.md), [기억 분류](../MEMORY_AND_METHODOLOGY_TAXONOMY.md).

## 목적

Brain의 도구를 추가하는 것이 아니라, 하네스 스스로 어떤 상황에서 무엇을 관찰하고, 관찰을 개념화하고, 그 내용을 근거로 판단하고, 실행하고, 결과를 비교하고, 실패했다면 어느 단계로 돌아갈지 운영할 수 있도록 한다. 도메인 전문 작업만이 아니라 모델 라우팅·기억·컨텍스트·도구·복구 등 내부 모듈의 작동 방법론이다.

칸트의 인식론을 구조적 기본으로, 형식논리와 실증적 검증을 공학적 판단 규격으로 삼는다. 인간의 철학적 인식 구조와 프로그램을 동일시하거나 LLM에 인간적 의식을 부여했다고 주장하지 않는다.

| 문서 | 내용 |
|---|---|
| [01](01-epistemic-foundation.md) | 인식론·판단력·이성·인식의 한계 |
| [02](02-logic-and-judgment.md) | 논리 게이트, 명제·증거·타당성 |
| [03](03-methodology-contract.md) | 선언형 방법론 패키지·조건부 그래프 |
| [04](04-runtime-and-module-orchestration.md) | 하네스 내부 모듈의 판단 및 실행 |
| [05](05-working-memory-and-evidence.md) | 분기 작업 기억, 영속성, 증거와 복구 |
| [06](06-decision-and-learning.md) | 판단 모델, 방법론 학습 및 승격 |
| [07](07-scenario-playbooks.md) | 내외부 방법론 사례 및 반례 |
| [08](08-delivery-and-validation.md) | 단계적 도입, 검증, 롤백 |
| [09](09-self-awareness-and-rsi.md) | 자기 상태 인식, 효과 영수증, 진단·RSI 폐루프 |
| [10](10-model-training-research.md) | 월드모델·판단모델·소형 sLLM 자체 학습 연구 (미착수) |

## 결정사항 초안

- v1 L0~L5, 6대 archetype, CompletionGate, fatigue/proprioception 폐루프는 유지한다. 거시적 작업 단계 안에 구체 상황·판정·검증·분기 그래프를 배치한다.
- 철학은 인식 계약, 형식 논리는 후보의 타당성, 도메인 규칙은 절차, 내부 어댑터는 실제 관찰과 효과의 수행을 담당한다.
- Zone A는 조율 복잡성을 수용하되 Zone B 원자 기능은 단순하고 결정론적이어야 한다. 외부 형식은 기존 boundary에서만 변환한다.
- 모든 코드에 별도의 workflow를 씌우지 않는다. 결정이 필요한 지점에만 규칙/게이트를 사용한다. 즉각 차단 및 원자 기능은 독립 유지.
- 모델의 높은 확신은 근거, 증명, 권한이 아니다. 어떤 방법론도 Hardline/HITL/RSI/tenant 경계를 우회할 수 없다.
- 판단 방법을 재사용하고 예제의 특정 답을 전역 규칙으로 학습하지 않는다. 도메인 규칙은 출처와 권리, revision, 적용 조건을 보존한다.

## 코드 기준선

실제 읽은 core/methodology/types.ts, gate.ts, playbooks.ts, core/engine/methodology-loop-bridge.ts는 현재 거시 상태·단계별 directive·턴 시각과 최근 60개 저널 기록 및 마지막 변이 뒤 검증을 이용한 gate를 제공한다. 상세 가설/증거 연결이나 분기 노드·scope별 검증은 새 설계 범위다. 기존 FactLedger, ToolExecutionJournal, DecisionEngine, checkpoint-manager, IntentDictionary, DomainLibrary를 재사용한다. 구현 완료나 새 테스트 통과를 주장하지 않는다.

## 참고 원전 및 자료

- Immanuel Kant, Kritik der reinen Vernunft (1781/1787), [공개 번역](https://www.gutenberg.org/files/4280/4280-h/4280-h.htm). A/B 페이지 표기는 원전 판본의 공통 인용 표기.
- Aristotle, [Prior Analytics](https://classics.mit.edu/Aristotle/prior.1.i.html), 형식 논리적 도출의 참고.
- [Anime Character AI Guide](https://github.com/toyxyz/Anime-Character-AI-Guide), toyxyz, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), [라이선스](https://github.com/toyxyz/Anime-Character-AI-Guide/blob/main/LICENSING.md). 참조 정합·가설 반증·수정 단계·다각도 검증의 일반 원리를 독립적인 하네스 설계로 재구성. 원본 데이터/에셋/코드/캐릭터 설정은 포함하지 않음.
