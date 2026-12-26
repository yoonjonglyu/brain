# Brain Core Engineering Rules — 개발 철학 및 코어룰

> **문서 버전**: 1.0.0
> **적용 범위**: `RyuisLabs` · `Brain Harness` 전 영역 설계, 구현, 리팩토링, 코드 리뷰
> **연계 문서**: [`CORE_ARCHITECTURE.md`](./CORE_ARCHITECTURE.md) · [`CORE_ARCHITECTURE_ATLAS.md`](./CORE_ARCHITECTURE_ATLAS.md)
> **저작 (Author)**: **Isa (Yoonjong Ryu / [@yoonjonglyu](https://github.com/yoonjonglyu))** · **RyuisLabs (류이즈랩스)**

---

## 서문 — 왜 이 코어룰을 세우는가

> **"느려도 정교하고 확실해야 한다. 경계가 선명한 시스템만이 오래 살아남는다."**

소프트웨어는 빨리 만드는 것보다 **무너지지 않게 세우는 것**이 훨씬 어렵습니다.
당장의 속도를 위해 경계를 허물고, 임시 플래그를 우겨넣고, 검증 없이 넘어간 타협은 결국 시스템 전체의 신뢰를 갉아먹습니다.

이 문서는 **RyuisLabs**와 **Brain**을 구축하며 체득한 실전 엔지니어링 규율입니다. 추상적인 구호가 아니라, 매 커밋과 아키텍처 결정에서 **무엇을 허용하고 무엇을 단호히 거부할지**를 가르는 코어룰입니다.

---

## 6대 코어 엔지니어링 룰 (Core Engineering Rules)

### Rule 1. 느려도 정교하고 확실해야 한다 (Precision & Certainty Over Speed)
- **속도는 정확성과 완결성 뒤에 온다.** "일단 돌아가게" 만드는 땜질, 증상만 가리는 핫픽스, 검증되지 않은 완료 선언을 거부한다.
- 문제의 표면이 아니라 **근본 원인(Root Cause)**을 끝까지 추적해 고치며, 한 번 손댄 경계와 계약은 다시 흔들리지 않도록 테스트·문서·불변식까지 함께 마감한다.
- 불확실한 추측으로 채워 넣지 않는다. 모르면 확인하고, 확인이 끝나지 않은 것은 확인 전이라고 정직하게 기록한다.

### Rule 2. 복잡성과 단순함의 경계를 칼같이 가른다 (Asymmetric Complexity — Zone A / Zone B)
- `KISS`와 `SOLID`를 모든 파일에 기계적으로 일괄 적용하지 않는다.
- **Zone A (통합·조율 영역 — 대뇌 피질)**: 여러 제약(예산·보안·상태·복구·정책)이 만나는 곳은 본질적 복잡성을 피하지 않고 정면으로 수용하되, **명시적 상태 머신·타입 계약(DTO)·불변식**으로 정교하게 봉인한다.
- **Zone B (단일 기능·아토믹 영역 — 근섬유·반사궁)**: 하나의 기능을 수행하는 모듈은 상위 세션·루프·프롬프트 문맥을 전혀 모르는 **극단적 단순함과 결정론**으로 잠근다. 단일 도구 안에 몰래 재시도·폴백·판단 로직을 숨기지 않는다.

### Rule 3. 경계면이 무너지면 시스템은 병든다 (Membrane-First Boundary Integrity)
- 시스템의 수명은 내부 구현보다 **데이터 형식·신뢰 등급·실행 권한이 전환되는 경계면(Membrane)**을 얼마나 엄격히 지키느냐에서 결정된다.
- 내부 계통은 순수 타입 객체(DTO/JSON)로만 통신하고, 외부 포맷(LLM Wire XML, 메신저 페이로드, 벤더 API)은 오직 **지정된 경계 코덱**에서만 직렬화·역직렬화한다 (**Invariant #6**).
- 신뢰할 수 없는 입력·출력·외부 도구는 **Zero-Trust 가드(혈액-뇌 장벽)**를 통과하지 않고 OS나 영속 상태에 직접 닿지 못하며, 핵심 코어는 선택적 확장 모듈을 직접 import하지 않고 **역전된 계약/훅(IoC)**으로만 결합한다.

### Rule 4. 주장이 아니라 검증된 인과로 말한다 (Verified Causality Over Unverified Claims)
- 그럴듯한 설명이나 허영 지표보다 **재현 가능하고 검증 가능한 과정과 결과**를 신뢰한다.
- 아키텍처 규칙은 문서에만 적어 두지 않고 **CI 불변식 테스트(`tests/core/invariants.test.ts`)**로 코드 레벨에서 강제한다.
- 에이전트의 판단과 기억은 추측이 아니라 **검증된 사실 앵커(`FactLedger`)·격리 검증(Worktree)·감사 로그**에 근거한다.

### Rule 5. 빈 자리는 억지로 채우지 않고 정직하게 비워 둔다 (Honest Architecture & Planned Slots)
- 인체 해부학이나 자연의 질서처럼, 각 계통과 모듈은 자기 이름에 걸맞은 단일한 역할만 맡는다.
- 아직 구현할 때가 아닌 기능(예정 계통)을 기존 코어 파일에 임시 조건문이나 편법으로 우겨넣지 않는다. 아키텍처 지도 위에 **예정 슬롯(`Planned Slot`)**으로 명확히 비워 두고, 때가 되었을 때 독립 모듈과 경계 계약으로 정식 승격한다.

### Rule 6. 로컬 주권과 절제된 밀도를 지킨다 (Local Sovereignty & Austere Engineering)
- 사용자의 데이터·기억·추론 통제권은 가능한 한 **사용자의 기기 안(Local-First)**에 머물러야 한다. 특정 클라우드나 단일 프로바이더에 종속되지 않도록 독립성과 격리를 기본값으로 설계한다.
- 불필요한 추상 계층, 과잉 의존성, 요란한 장식을 덜어 내고 **의도가 선명한 최소한의 밀도**만 남긴다. 코드는 읽는 사람의 인지 부하를 줄이고, 구조 자체로 의도를 설명해야 한다.

---

## 실전 커밋 & 설계 리뷰 게이트 (6-Point Engineering Gate)

새로운 기능, 리팩토링, 버그 수정을 머지하기 전에 아래 6문항을 통과해야 한다.

1. **확실성 (Rule 1)**: 임시 땜질이 아닌 근본 해결이며, 경계 조건과 부작용까지 검증했는가?
2. **영역 분리 (Rule 2)**: 이 코드가 Zone A(통합), Boundary(경계), Zone B(단일 기능) 중 어디에 속하는지 한 문장으로 설명할 수 있는가?
3. **경계 무결성 (Rule 3)**: 외부 포맷(XML/벤더 JSON)이나 상위 세션 문맥이 경계 안팎으로 새지 않았는가?
4. **인과 검증 (Rule 4)**: "될 것이다"가 아니라 테스트·정적 검사·불변식 검증으로 증명했는가?
5. **구조적 정직성 (Rule 5)**: 예정 슬롯이나 다른 계통의 책임을 기존 모듈에 편법으로 얹지 않았는가?
6. **주권과 절제 (Rule 6)**: 불필요한 외부 종속이나 과잉 추상화 없이, 로컬 우선 원칙과 간결한 밀도를 유지했는가?

---

## 저작 및 서명 (Authorship & Signature)

```text
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  CORE ENGINEERING RULES · RYUISLABS / BRAIN HARNESS
  "Precision and certainty over speed. Boundaries define integrity."

  Authored & Signed by : Isa (Yoonjong Ryu / @yoonjonglyu)
  Studio / Ecosystem   : RyuisLabs (류이즈랩스)
  Repository           : https://github.com/yoonjonglyu/brain
  Official Archive     : https://archive.ryuislabs.com/brain/
  First Codified       : 2026-12-27
  License              : GPL-3.0-or-later
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```
